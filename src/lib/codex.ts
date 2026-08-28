import { execFile } from "node:child_process";
import { createReadStream, promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { SessionBackend } from "./backend";
import type {
  ExportData,
  ExportMessage,
  ExportPart,
  Session,
} from "./opencode";
import { SQLITE } from "./opencode";

const execFileAsync = promisify(execFile);

export const CODEX = "/opt/homebrew/bin/codex";
const OSASCRIPT = "/usr/bin/osascript";

const CODEX_HOME = join(homedir(), ".codex");
const SESSIONS_DIR = join(CODEX_HOME, "sessions");
const ARCHIVED_DIR = join(CODEX_HOME, "archived_sessions");
const INDEX_FILE = join(CODEX_HOME, "session_index.jsonl");
const HISTORY_FILE = join(CODEX_HOME, "history.jsonl");
const THREAD_DB = join(CODEX_HOME, "thread_history_1.sqlite");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertSafeId(id: string): void {
  if (!UUID_RE.test(id)) throw new Error(`Unsafe codex session id: ${id}`);
}

// rollout-2026-08-29T00-48-44-<uuid>.jsonl → <uuid>
function uuidFromRollout(file: string): string | null {
  const m = basename(file).match(/([0-9a-f-]{36})\.jsonl$/);
  return m ? m[1] : null;
}

async function listRolloutFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith(".jsonl")) out.push(p);
    }
  }
  await walk(root);
  return out;
}

async function readFirstLine(file: string): Promise<string> {
  const stream = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) return line;
    return "";
  } finally {
    rl.close();
    stream.destroy();
  }
}

type RolloutMeta = {
  id?: string;
  session_id?: string;
  cwd?: string;
  thread_source?: string;
  timestamp?: string;
};

async function readMeta(file: string): Promise<RolloutMeta | null> {
  try {
    const line = await readFirstLine(file);
    const obj = JSON.parse(line) as { type?: string; payload?: RolloutMeta };
    return obj.type === "session_meta" ? (obj.payload ?? null) : null;
  } catch {
    return null;
  }
}

type IndexEntry = { id: string; thread_name?: string; updated_at?: string };

async function readIndex(): Promise<IndexEntry[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(INDEX_FILE, "utf8");
  } catch {
    return [];
  }
  const entries: IndexEntry[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as IndexEntry;
      if (e.id) entries.push(e);
    } catch {
      // skip malformed lines
    }
  }
  return entries;
}

// List top-level Codex sessions: titles/timestamps come from the index,
// working directories from each rollout file's session_meta first line.
export async function listCodexSessions(): Promise<Session[]> {
  const [entries, files] = await Promise.all([
    readIndex(),
    listRolloutFiles(SESSIONS_DIR),
  ]);
  const fileByUuid = new Map<string, string>();
  for (const f of files) {
    const u = uuidFromRollout(f);
    if (u) fileByUuid.set(u, f);
  }

  const sessions: Session[] = [];
  await Promise.all(
    entries.map(async (e) => {
      const file = fileByUuid.get(e.id);
      if (!file) return; // rollout already deleted
      const meta = await readMeta(file);
      if (!meta || meta.thread_source === "subagent") return;
      const updated = e.updated_at ? Date.parse(e.updated_at) : 0;
      const created = meta.timestamp ? Date.parse(meta.timestamp) : updated;
      sessions.push({
        id: e.id,
        title: e.thread_name ?? "Untitled",
        created,
        updated,
        projectId: "codex",
        directory: meta.cwd ?? homedir(),
      });
    }),
  );
  sessions.sort((a, b) => b.updated - a.updated);
  return sessions;
}

async function findRolloutFile(id: string): Promise<string | null> {
  const files = await listRolloutFiles(SESSIONS_DIR);
  for (const f of files) if (uuidFromRollout(f) === id) return f;
  return null;
}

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
function isInjectedUserText(text: string): boolean {
  if (/^\s*</.test(text)) return true;
  const head = text.slice(0, 300);
  return (
    head.includes("<INSTRUCTIONS>") ||
    head.includes("<user_instructions>") ||
    head.includes("<environment_context>") ||
    /^#\s*(AGENTS|CLAUDE)\.md/i.test(text)
  );
}

// Desktop/browser contexts ("# Chrome tabs: …") are PREPENDED to the human's
// prompt inside the same message, with the real ask after "## My request:".
// Strip the prefix; hide fully-injected messages.
function cleanUserText(text: string): string | null {
  if (isInjectedUserText(text)) return null;
  const marker = text.match(/^## My request:[ \t]*\n?/m);
  if (marker && marker.index !== undefined) {
    const after = text.slice(marker.index + marker[0].length).trim();
    return after || null;
  }
  return text;
}

export async function exportCodexSession(id: string): Promise<ExportData> {
  assertSafeId(id);
  const file = await findRolloutFile(id);
  if (!file) throw new Error(`Rollout file for session ${id} not found`);

  const info: ExportData["info"] = {};
  const messages: ExportMessage[] = [];

  const stream = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj: RolloutLine;
    try {
      obj = JSON.parse(line) as RolloutLine;
    } catch {
      continue;
    }
    const p = obj.payload;
    if (!p) continue;

    if (obj.type === "session_meta") {
      info.directory = p.cwd;
      info.time = {
        created: p.timestamp ? Date.parse(p.timestamp) : undefined,
      };
      continue;
    }
    if (obj.type !== "response_item") continue;

    const created = obj.timestamp ? Date.parse(obj.timestamp) : undefined;
    const push = (role: string, parts: ExportPart[]) => {
      if (parts.length === 0) return;
      messages.push({ info: { role, time: { created } }, parts });
    };

    if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const texts = (p.content ?? [])
        .filter(
          (c) =>
            (c.type === "input_text" || c.type === "output_text") &&
            c.text?.trim(),
        )
        .map((c) => c.text!.trim());
      const visible =
        p.role === "user"
          ? texts
              .map((t) => cleanUserText(t))
              .filter((t): t is string => t !== null)
          : texts;
      push(
        p.role,
        visible.map((text) => ({ type: "text", text })),
      );
    } else if (p.type === "reasoning") {
      const summary = (p.summary ?? [])
        .filter((s) => s.text?.trim())
        .map((s) => s.text!.trim())
        .join("\n\n");
      if (summary) push("assistant", [{ type: "reasoning", text: summary }]);
    } else if (p.type === "custom_tool_call" || p.type === "function_call") {
      push("assistant", [{ type: "tool", name: p.name ?? "tool" }]);
    }
  }

  return { info, messages };
}

// Precisely remove every local trace of a Codex session:
//   1. its rollout file (and any subagent rollouts spawned from it)
//   2. archived copies
//   3. its session_index.jsonl entry
//   4. thread_history_1.sqlite projections
//   5. history.jsonl prompt entries
export async function deleteCodexSession(id: string): Promise<void> {
  assertSafeId(id);

  // 1+2. rollout files whose own id matches, or whose meta points at this
  // session (subagent threads), in both live and archived dirs.
  const files = [
    ...(await listRolloutFiles(SESSIONS_DIR)),
    ...(await listRolloutFiles(ARCHIVED_DIR)),
  ];
  await Promise.all(
    files.map(async (f) => {
      if (uuidFromRollout(f) === id) {
        await fsp.unlink(f).catch(() => {});
        return;
      }
      const meta = await readMeta(f);
      if (meta && meta.session_id === id) {
        await fsp.unlink(f).catch(() => {});
      }
    }),
  );

  // 3. session_index.jsonl — drop this session's line.
  await filterJsonlFile(INDEX_FILE, (o) => o.id !== id);

  // 4. sqlite projections.
  try {
    await execFileAsync(SQLITE, [
      THREAD_DB,
      `DELETE FROM thread_items WHERE thread_id = '${id}';
       DELETE FROM thread_turns WHERE thread_id = '${id}';
       DELETE FROM thread_history_projection_state WHERE thread_id = '${id}';`,
    ]);
  } catch {
    // db may be absent on older codex versions
  }

  // 5. history.jsonl prompt entries.
  await filterJsonlFile(HISTORY_FILE, (o) => o.session_id !== id);
}

async function filterJsonlFile(
  file: string,
  keep: (obj: Record<string, unknown>) => boolean,
): Promise<void> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, "utf8");
  } catch {
    return;
  }
  const kept = raw.split("\n").filter((line) => {
    if (!line.trim()) return false;
    try {
      return keep(JSON.parse(line) as Record<string, unknown>);
    } catch {
      return true; // never drop lines we can't parse
    }
  });
  await fsp.writeFile(file, kept.join("\n") + (kept.length ? "\n" : ""));
}

export function codexResumeCommand(_dir: string, id: string): string {
  return `codex resume ${id}`;
}

async function codexResumeInGhostty(
  _app: string,
  dir: string,
  id: string,
): Promise<void> {
  const command = `${CODEX} resume ${id}`;
  const script = `on run argv
  set d to item 1 of argv
  set c to item 2 of argv
  tell application "Ghostty"
    set cfg to new surface configuration
    set initial working directory of cfg to d
    set command of cfg to c
    set win to new window with configuration cfg
    activate window win
  end tell
end run`;
  await execFileAsync(OSASCRIPT, ["-e", script, dir, command]);
}

export const codexBackend: SessionBackend = {
  exportSession: exportCodexSession,
  readSessionDiff: async () => [], // codex records no per-session diff files
  deleteSession: deleteCodexSession,
  resumeCommand: codexResumeCommand,
  resumeInGhostty: codexResumeInGhostty,
};
