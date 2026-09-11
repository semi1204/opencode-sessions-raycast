import { trash } from "@raycast/api";
import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  listDirIfExists,
  mapLimit,
  onlyExisting,
  parseJsonl,
  readBytes,
} from "./files";
import { dataDir, prefs, resolveBinary } from "./prefs";
import {
  assertUuid,
  byUpdated,
  isUuid,
  type ExportData,
  type ExportMessage,
  type ExportPart,
  type Session,
  type SessionBackend,
} from "./session";
import { openInTerminal } from "./shell";
import { isPresent } from "./util";

// Phase 1: discover Claude Code session JSONL files
// Phase 2: parse transcript entries and subagent files
// Phase 3: locate session storage for precise deletion

const claudeBin = () => resolveBinary("claude", prefs().claudePath);
const claudeHome = () =>
  dataDir(prefs().claudeConfigDir, join(homedir(), ".claude"));
const projectsDir = () => join(claudeHome(), "projects");

// Bound simultaneous open files: heavy users have thousands of sessions.
const CONCURRENCY = 32;

type ContentBlock = {
  type?: string;
  text?: string;
  thinking?: string;
  name?: string;
};

type ClaudeLine = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  cwd?: string;
  timestamp?: string;
  aiTitle?: string;
  lastPrompt?: string;
  message?: { role?: string; content?: string | ContentBlock[] };
};

// Claude injects caveats and slash-command transcripts as user messages
// (<local-command-caveat>, <command-name>, <system-reminder>, …). Hide them.
const isInjectedUserText = (text: string): boolean => /^\s*</.test(text);

const isConversation = (l: ClaudeLine): boolean =>
  (l.type === "user" || l.type === "assistant") && !l.isMeta && !l.isSidechain;

const userTexts = (l: ClaudeLine): string[] => {
  const c = l.message?.content;
  const texts =
    typeof c === "string"
      ? [c]
      : (c ?? []).flatMap((b) => (b.type === "text" && b.text ? [b.text] : []));
  return texts.map((t) => t.trim()).filter((t) => t && !isInjectedUserText(t));
};

const assistantParts = (l: ClaudeLine): ExportPart[] => {
  const c = l.message?.content;
  return (Array.isArray(c) ? c : []).flatMap((b): ExportPart[] => {
    if (b.type === "text" && b.text?.trim())
      return [{ type: "text", text: b.text.trim() }];
    if (b.type === "thinking" && b.thinking?.trim())
      return [{ type: "reasoning", text: b.thinking.trim() }];
    if (b.type === "tool_use")
      return [{ type: "tool", name: b.name ?? "tool" }];
    return [];
  });
};

const toMessage = (l: ClaudeLine): ExportMessage[] => {
  if (!isConversation(l)) return [];
  const parts =
    l.type === "user"
      ? userTexts(l).map((text): ExportPart => ({ type: "text", text }))
      : assistantParts(l);
  if (parts.length === 0) return [];
  const created = l.timestamp ? Date.parse(l.timestamp) : undefined;
  return [{ info: { role: l.type, time: { created } }, parts }];
};

// Empty shells (a `/login` or `/model` and nothing else) never get an assistant
// reply nor a real user prompt.
const hasContent = (lines: ClaudeLine[]): boolean =>
  lines.some(
    (l) =>
      isConversation(l) && (l.type === "assistant" || userTexts(l).length > 0),
  );

const latestTitle = (lines: ClaudeLine[]): string | undefined =>
  lines.findLast((l) => l.type === "ai-title")?.aiTitle ??
  lines.findLast((l) => l.type === "last-prompt")?.lastPrompt;

// Session files can be tens of MB; for the list we only need cwd (near the
// head) and the latest title (near the tail). Read bounded chunks of each end
// and judge emptiness on both — a large pasted image can push the first real
// exchange well past the head chunk.
const CHUNK_BYTES = 128 * 1024;

const readChunk = async (
  file: string,
  position: number,
): Promise<ClaudeLine[]> =>
  parseJsonl<ClaudeLine>(
    (await readBytes(file, position, CHUNK_BYTES)).toString("utf8"),
  );

async function readSessionSummary(file: string): Promise<Session | null> {
  const id = basename(file, ".jsonl");
  const stat = await fsp.stat(file);
  const head = await readChunk(file, 0);
  // The tail chunk starts mid-line; parseJsonl drops that partial first line.
  const tail =
    stat.size > CHUNK_BYTES
      ? await readChunk(file, stat.size - CHUNK_BYTES)
      : [];
  const lines = [...head, ...tail];
  if (!hasContent(lines)) return null;
  const lastPrompt = lines.findLast(
    (l) => l.type === "last-prompt",
  )?.lastPrompt;
  return {
    id,
    title: latestTitle(lines) ?? "Untitled",
    updated: stat.mtimeMs,
    directory: head.find((l) => l.cwd)?.cwd ?? homedir(),
    keywords: lastPrompt ? [lastPrompt] : [],
  };
}

const listProjectDirs = async (): Promise<string[]> =>
  (await listDirIfExists(projectsDir()))
    .filter((e) => e.isDirectory())
    .map((e) => join(projectsDir(), e.name));

// projects/<encoded-cwd>/<uuid>.jsonl — anything else (orphaned copies,
// sessions-index.json, subagent dirs) is not a resumable session.
const listSessionFiles = async (dir: string): Promise<string[]> =>
  (await listDirIfExists(dir))
    .filter((e) => e.isFile() && e.name.endsWith(".jsonl"))
    .map((e) => join(dir, e.name))
    .filter((f) => isUuid(basename(f, ".jsonl")));

export async function listClaudeSessions(): Promise<Session[]> {
  const files = (
    await Promise.all((await listProjectDirs()).map(listSessionFiles))
  ).flat();
  // A file vanishing or being unreadable mid-scan drops that session only.
  const sessions = await mapLimit(files, CONCURRENCY, (f) =>
    readSessionSummary(f).catch(() => null),
  );
  return byUpdated(sessions.filter(isPresent));
}

async function findSessionFile(id: string): Promise<string | null> {
  const candidates = (await listProjectDirs()).map((d) =>
    join(d, `${id}.jsonl`),
  );
  const found = await Promise.all(
    candidates.map((f) =>
      fsp.access(f).then(
        () => f,
        () => null,
      ),
    ),
  );
  return found.find(isPresent) ?? null;
}

export async function exportClaudeSession(id: string): Promise<ExportData> {
  assertUuid(id);
  const file = await findSessionFile(id);
  if (!file) throw new Error(`Session file for ${id} not found`);

  const lines = parseJsonl<ClaudeLine>(await fsp.readFile(file, "utf8"));
  const times = lines.flatMap((l) =>
    l.timestamp ? [Date.parse(l.timestamp)] : [],
  );
  return {
    info: {
      title: lines.findLast((l) => l.type === "ai-title")?.aiTitle,
      directory: lines.find((l) => l.cwd)?.cwd,
      time: times.length
        ? { created: times[0], updated: times.at(-1) }
        : undefined,
    },
    messages: lines.flatMap(toMessage),
  };
}

// Move every local trace of a Claude Code session to the Trash:
//   1. projects/<enc>/<id>.jsonl        — the conversation
//   2. projects/<enc>/<id>/             — subagent transcripts
//   3. file-history/<id>/               — file snapshots
//   4. session-env/<id>/                — session environment
//   5. tasks/session-<id[:8]>/          — task state
// Already-missing paths are skipped; real failures propagate so the UI never
// reports a deletion that didn't happen.
export async function deleteClaudeSession(id: string): Promise<void> {
  assertUuid(id);
  const file = await findSessionFile(id);
  const home = claudeHome();
  const paths = await onlyExisting([
    ...(file ? [file, file.slice(0, -".jsonl".length)] : []),
    join(home, "file-history", id),
    join(home, "session-env", id),
    join(home, "tasks", `session-${id.slice(0, 8)}`),
  ]);
  if (paths.length) await trash(paths);
}

export const claudeBackend: SessionBackend = {
  exportSession: exportClaudeSession,
  readSessionDiff: async () => [], // claude records no per-session diff files
  deleteSession: deleteClaudeSession,
  resumeCommand: (_dir, id) => `claude --resume ${id}`,
  resumeInTerminal: async (dir, id) =>
    openInTerminal(dir, await claudeBin(), ["--resume", id]),
};
