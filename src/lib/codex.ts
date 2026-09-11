import { trash } from "@raycast/api";
import { createReadStream } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import {
  exists,
  filterJsonlFile,
  listDirIfExists,
  mapLimit,
  parseJson,
  parseJsonl,
  readFirstLine,
  readTextIfExists,
} from "./files";
import { dataDir, prefs, resolveBinary } from "./prefs";
import {
  assertUuid,
  byUpdated,
  type ExportData,
  type ExportMessage,
  type ExportPart,
  type Session,
  type SessionBackend,
} from "./session";
import { execFileAsync, openInTerminal, SQLITE } from "./shell";
import { isPresent } from "./util";

// Phase 1: scan ~/.codex sessions and session index
// Phase 2: parse rollout JSONL into transcript flow
// Phase 3: clean local session traces on delete

const codexBin = () => resolveBinary("codex", prefs().codexPath);
const codexHome = () => dataDir(prefs().codexHome, join(homedir(), ".codex"));
const sessionsDir = () => join(codexHome(), "sessions");
const archivedDir = () => join(codexHome(), "archived_sessions");
const indexFile = () => join(codexHome(), "session_index.jsonl");
const historyFile = () => join(codexHome(), "history.jsonl");
const threadDb = () => join(codexHome(), "thread_history_1.sqlite");

// Bound simultaneous open files: heavy users have thousands of rollouts.
const CONCURRENCY = 32;

// rollout-2026-08-29T00-48-44-<uuid>.jsonl → <uuid>
const uuidFromRollout = (file: string): string | null =>
  basename(file).match(/([0-9a-f-]{36})\.jsonl$/)?.[1] ?? null;

// sessions/YYYY/MM/DD/rollout-*.jsonl — walk the day directories in parallel.
const listRolloutFiles = async (dir: string): Promise<string[]> =>
  (
    await Promise.all(
      (await listDirIfExists(dir)).map((e) =>
        e.isDirectory()
          ? listRolloutFiles(join(dir, e.name))
          : e.name.endsWith(".jsonl")
            ? [join(dir, e.name)]
            : [],
      ),
    )
  ).flat();

type RolloutMeta = {
  id?: string;
  session_id?: string;
  cwd?: string;
  thread_source?: string;
  timestamp?: string;
};

// The first line of a rollout is its session_meta; anything else (or an
// unreadable file) is not a session we can show.
const readMeta = async (file: string): Promise<RolloutMeta | null> => {
  const obj = parseJson<{ type?: string; payload?: RolloutMeta }>(
    await readFirstLine(file).catch(() => ""),
  );
  return obj?.type === "session_meta" ? (obj.payload ?? null) : null;
};

type IndexEntry = { id: string; thread_name?: string; updated_at?: string };

const readIndex = async (): Promise<IndexEntry[]> =>
  parseJsonl<IndexEntry>((await readTextIfExists(indexFile())) ?? "").filter(
    (e) => e.id,
  );

// List top-level Codex sessions: titles/timestamps come from the index,
// working directories from each rollout file's session_meta first line.
export async function listCodexSessions(): Promise<Session[]> {
  const [entries, files] = await Promise.all([
    readIndex(),
    listRolloutFiles(sessionsDir()),
  ]);
  const fileByUuid = new Map(
    files.flatMap((f) => {
      const u = uuidFromRollout(f);
      return u ? [[u, f] as const] : [];
    }),
  );
  const sessions = await mapLimit(
    entries,
    CONCURRENCY,
    async (e): Promise<Session | null> => {
      const file = fileByUuid.get(e.id);
      const meta = file ? await readMeta(file) : null; // no file: rollout deleted
      if (!meta || meta.thread_source === "subagent") return null;
      return {
        id: e.id,
        title: e.thread_name ?? "Untitled",
        updated: e.updated_at ? Date.parse(e.updated_at) : 0,
        directory: meta.cwd ?? homedir(),
      };
    },
  );
  return byUpdated(sessions.filter(isPresent));
}

const findRolloutFile = async (id: string): Promise<string | null> =>
  (await listRolloutFiles(sessionsDir())).find(
    (f) => uuidFromRollout(f) === id,
  ) ?? null;

type RolloutLine = {
  timestamp?: string;
  type?: string;
  payload?: {
    type?: string;
    role?: string;
    content?: { type?: string; text?: string }[];
    summary?: { type?: string; text?: string }[];
    name?: string;
    cwd?: string;
    timestamp?: string;
  };
};

// Codex injects context blocks as extra user messages: <environment_context>,
// <user_instructions>, <recommended_plugins>, AGENTS.md instructions
// ("# AGENTS.md instructions\n<INSTRUCTIONS>…"), skill lists, etc. Hide them.
const isInjectedUserText = (text: string): boolean => {
  const head = text.slice(0, 300);
  return (
    /^\s*</.test(text) ||
    head.includes("<INSTRUCTIONS>") ||
    head.includes("<user_instructions>") ||
    head.includes("<environment_context>") ||
    /^#\s*(AGENTS|CLAUDE)\.md/i.test(text)
  );
};

// Desktop/browser contexts ("# Chrome tabs: …") are PREPENDED to the human's
// prompt inside the same message, with the real ask after "## My request:".
// Strip the prefix; hide fully-injected messages.
const cleanUserText = (text: string): string | null => {
  if (isInjectedUserText(text)) return null;
  const marker = text.match(/^## My request:[ \t]*\n?/m);
  if (marker?.index === undefined) return text;
  return text.slice(marker.index + marker[0].length).trim() || null;
};

const nonEmptyTexts = (blocks: { text?: string }[] | undefined): string[] =>
  (blocks ?? []).flatMap((b) => (b.text?.trim() ? [b.text.trim()] : []));

const toParts = (
  p: NonNullable<RolloutLine["payload"]>,
): [string, ExportPart[]] | null => {
  if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
    const texts = nonEmptyTexts(
      p.content?.filter(
        (c) => c.type === "input_text" || c.type === "output_text",
      ),
    );
    const visible =
      p.role === "user" ? texts.map(cleanUserText).filter(isPresent) : texts;
    return [p.role, visible.map((text) => ({ type: "text", text }))];
  }
  if (p.type === "reasoning") {
    const summary = nonEmptyTexts(p.summary).join("\n\n");
    return ["assistant", summary ? [{ type: "reasoning", text: summary }] : []];
  }
  if (p.type === "custom_tool_call" || p.type === "function_call")
    return ["assistant", [{ type: "tool", name: p.name ?? "tool" }]];
  return null;
};

const toMessage = (obj: RolloutLine): ExportMessage | null => {
  const parsed =
    obj.type === "response_item" && obj.payload ? toParts(obj.payload) : null;
  if (!parsed || parsed[1].length === 0) return null;
  const [role, parts] = parsed;
  const created = obj.timestamp ? Date.parse(obj.timestamp) : undefined;
  return { info: { role, time: { created } }, parts };
};

// Rollouts reach hundreds of MB, so stream line by line instead of readFile.
export async function exportCodexSession(id: string): Promise<ExportData> {
  assertUuid(id);
  const file = await findRolloutFile(id);
  if (!file) throw new Error(`Rollout file for session ${id} not found`);

  const info: ExportData["info"] = {};
  const messages: ExportMessage[] = [];
  const stream = createReadStream(file, { encoding: "utf8" });
  try {
    for await (const line of createInterface({
      input: stream,
      crlfDelay: Infinity,
    })) {
      const obj = parseJson<RolloutLine>(line);
      if (!obj?.payload) continue;
      if (obj.type === "session_meta") {
        info.directory = obj.payload.cwd;
        info.time = {
          created: obj.payload.timestamp
            ? Date.parse(obj.payload.timestamp)
            : undefined,
        };
        continue;
      }
      const message = toMessage(obj);
      if (message) messages.push(message);
    }
  } finally {
    stream.destroy();
  }
  return { info, messages };
}

// Remove every local trace of a Codex session:
//   1. its rollout file (and any subagent rollouts spawned from it) → Trash
//   2. archived copies → Trash
//   3. its session_index.jsonl entry
//   4. thread_history_1.sqlite projections (absent on older codex versions)
//   5. history.jsonl prompt entries
// Missing paths are a no-op; real failures propagate to the UI.
export async function deleteCodexSession(id: string): Promise<void> {
  assertUuid(id);

  const files = (
    await Promise.all([sessionsDir(), archivedDir()].map(listRolloutFiles))
  ).flat();
  const belongsToSession = async (f: string): Promise<boolean> =>
    uuidFromRollout(f) === id || (await readMeta(f))?.session_id === id;
  const owned = await mapLimit(files, CONCURRENCY, async (f) =>
    (await belongsToSession(f)) ? [f] : [],
  );
  const rollouts = owned.flat();
  if (rollouts.length) await trash(rollouts);

  await filterJsonlFile(indexFile(), (o) => o.id !== id);

  if (await exists(threadDb())) {
    await execFileAsync(SQLITE, [
      threadDb(),
      `DELETE FROM thread_items WHERE thread_id = '${id}';
       DELETE FROM thread_turns WHERE thread_id = '${id}';
       DELETE FROM thread_history_projection_state WHERE thread_id = '${id}';`,
    ]);
  }

  await filterJsonlFile(historyFile(), (o) => o.session_id !== id);
}

export const codexBackend: SessionBackend = {
  exportSession: exportCodexSession,
  readSessionDiff: async () => [], // codex records no per-session diff files
  deleteSession: deleteCodexSession,
  resumeCommand: (_dir, id) => `codex resume ${id}`,
  resumeInTerminal: async (dir, id) =>
    openInTerminal(dir, await codexBin(), ["resume", id]),
};
