import { execFile } from "node:child_process";
import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { SessionBackend } from "./backend";
import type {
  ExportData,
  ExportMessage,
  ExportPart,
  Session,
} from "./opencode";

const execFileAsync = promisify(execFile);

export const CLAUDE = join(homedir(), ".local/bin/claude");
const OSASCRIPT = "/usr/bin/osascript";

const CLAUDE_HOME = join(homedir(), ".claude");
const PROJECTS_DIR = join(CLAUDE_HOME, "projects");
const FILE_HISTORY_DIR = join(CLAUDE_HOME, "file-history");
const SESSION_ENV_DIR = join(CLAUDE_HOME, "session-env");
const TASKS_DIR = join(CLAUDE_HOME, "tasks");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertSafeId(id: string): void {
  if (!UUID_RE.test(id)) throw new Error(`Unsafe claude session id: ${id}`);
}

type ClaudeLine = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  cwd?: string;
  timestamp?: string;
  aiTitle?: string;
  lastPrompt?: string;
  message?: {
    role?: string;
    content?:
      | string
      | {
          type?: string;
          text?: string;
          thinking?: string;
          name?: string;
        }[];
  };
};

function parseLines(raw: string): ClaudeLine[] {
  const out: ClaudeLine[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as ClaudeLine);
    } catch {
      // skip malformed lines
    }
  }
  return out;
}

// Session files can be tens of MB; for the list we only need cwd (near the
// head) and the latest ai-title (near the tail). Read bounded chunks.
async function readChunk(
  file: string,
  position: number,
  length: number,
): Promise<string> {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, position);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

const HEAD_BYTES = 128 * 1024;
const TAIL_BYTES = 128 * 1024;

async function listProjectDirs(): Promise<string[]> {
  try {
    const entries = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => join(PROJECTS_DIR, e.name));
  } catch {
    return [];
  }
}

export async function listClaudeSessions(): Promise<Session[]> {
  const dirs = await listProjectDirs();
  const sessions: Session[] = [];

  await Promise.all(
    dirs.map(async (dir) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      await Promise.all(
        entries
          .filter((e) => e.isFile() && e.name.endsWith(".jsonl"))
          .map(async (e) => {
            const file = join(dir, e.name);
            const id = basename(e.name, ".jsonl");
            if (!UUID_RE.test(id)) return;

            const stat = await fsp.stat(file);
            const head = parseLines(
              await readChunk(file, 0, Math.min(HEAD_BYTES, stat.size)),
            );
            let tail: ClaudeLine[] = head;
            if (stat.size > HEAD_BYTES) {
              // drop the first partial line of the tail chunk
              const raw = await readChunk(
                file,
                Math.max(0, stat.size - TAIL_BYTES),
                TAIL_BYTES,
              );
              tail = parseLines(raw.slice(raw.indexOf("\n") + 1));
            }

            const cwd = head.find((l) => l.cwd)?.cwd;
            const title =
              [...tail].reverse().find((l) => l.type === "ai-title")?.aiTitle ??
              [...tail].reverse().find((l) => l.type === "last-prompt")
                ?.lastPrompt;
            // Skip empty shells: sessions whose only "user" lines are meta /
            // injected caveats and that never got an assistant reply.
            const hasContent = head.some((l) => {
              if (l.type === "assistant") return true;
              if (l.type !== "user" || l.isMeta || l.isSidechain) return false;
              const c = l.message?.content;
              const texts =
                typeof c === "string"
                  ? [c]
                  : (c ?? [])
                      .filter((p) => p.type === "text" && p.text)
                      .map((p) => p.text!);
              return texts.some((t) => t.trim() && !/^\s*</.test(t));
            });
            if (!hasContent) return;

            sessions.push({
              id,
              title: title ?? "Untitled",
              created: stat.birthtimeMs || stat.mtimeMs,
              updated: stat.mtimeMs,
              projectId: "claude",
              directory: cwd ?? homedir(),
            });
          }),
      );
    }),
  );

  sessions.sort((a, b) => b.updated - a.updated);
  return sessions;
}

async function findSessionFile(id: string): Promise<string | null> {
  for (const dir of await listProjectDirs()) {
    const file = join(dir, `${id}.jsonl`);
    try {
      await fsp.access(file);
      return file;
    } catch {
      // keep looking
    }
  }
  return null;
}

// Claude injects caveats and slash-command transcripts as user messages
// (<local-command-caveat>, <command-name>, <system-reminder>, …). Hide them.
function isInjectedUserText(text: string): boolean {
  return /^\s*</.test(text);
}

export async function exportClaudeSession(id: string): Promise<ExportData> {
  assertSafeId(id);
  const file = await findSessionFile(id);
  if (!file) throw new Error(`Session file for ${id} not found`);

  const lines = parseLines(await fsp.readFile(file, "utf8"));
  const info: ExportData["info"] = {};
  const messages: ExportMessage[] = [];

  for (const l of lines) {
    if (l.type === "ai-title" && l.aiTitle) info.title = l.aiTitle;
    if (l.cwd && !info.directory) info.directory = l.cwd;

    if (l.type !== "user" && l.type !== "assistant") continue;
    if (l.isMeta || l.isSidechain) continue;
    const created = l.timestamp ? Date.parse(l.timestamp) : undefined;
    const content = l.message?.content;
    const parts: ExportPart[] = [];

    if (l.type === "user") {
      const texts: string[] = [];
      if (typeof content === "string") texts.push(content);
      else
        for (const c of content ?? [])
          if (c.type === "text" && c.text?.trim()) texts.push(c.text);
      for (const t of texts)
        if (t.trim() && !isInjectedUserText(t))
          parts.push({ type: "text", text: t.trim() });
    } else {
      for (const c of Array.isArray(content) ? content : []) {
        if (c.type === "text" && c.text?.trim())
          parts.push({ type: "text", text: c.text.trim() });
        else if (c.type === "thinking" && c.thinking?.trim())
          parts.push({ type: "reasoning", text: c.thinking.trim() });
        else if (c.type === "tool_use")
          parts.push({ type: "tool", name: c.name ?? "tool" });
      }
    }

    if (parts.length)
      messages.push({ info: { role: l.type, time: { created } }, parts });
  }

  const times = lines.map((l) => l.timestamp).filter(Boolean) as string[];
  if (times.length)
    info.time = {
      created: Date.parse(times[0]),
      updated: Date.parse(times[times.length - 1]),
    };
  return { info, messages };
}

// Precisely remove every local trace of a Claude Code session:
//   1. projects/<enc>/<id>.jsonl        — the conversation
//   2. projects/<enc>/<id>/             — subagent transcripts
//   3. file-history/<id>/               — file snapshots
//   4. session-env/<id>/                — session environment
//   5. tasks/session-<id[:8]>/          — task state
export async function deleteClaudeSession(id: string): Promise<void> {
  assertSafeId(id);
  const file = await findSessionFile(id);
  if (file) {
    await fsp.unlink(file).catch(() => {});
    await fsp
      .rm(file.slice(0, -".jsonl".length), { recursive: true, force: true })
      .catch(() => {});
  }
  await fsp.rm(join(FILE_HISTORY_DIR, id), { recursive: true, force: true });
  await fsp.rm(join(SESSION_ENV_DIR, id), { recursive: true, force: true });
  await fsp.rm(join(TASKS_DIR, `session-${id.slice(0, 8)}`), {
    recursive: true,
    force: true,
  });
}

export function claudeResumeCommand(_dir: string, id: string): string {
  return `claude --resume ${id}`;
}

async function claudeResumeInGhostty(
  _app: string,
  dir: string,
  id: string,
): Promise<void> {
  const command = `${CLAUDE} --resume ${id}`;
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

export const claudeBackend: SessionBackend = {
  exportSession: exportClaudeSession,
  readSessionDiff: async () => [], // claude records no per-session diff files
  deleteSession: deleteClaudeSession,
  resumeCommand: claudeResumeCommand,
  resumeInGhostty: claudeResumeInGhostty,
};
