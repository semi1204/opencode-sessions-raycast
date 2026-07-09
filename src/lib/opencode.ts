import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promises as fsp } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const OPENCODE = "/opt/homebrew/bin/opencode";
export const OPEN = "/usr/bin/open";
export const CODE_CLI = "/usr/local/bin/code";

const SESSION_DIFF_DIR = join(
  homedir(),
  ".local/share/opencode/storage/session_diff",
);

export type Session = {
  id: string;
  title: string;
  created: number;
  updated: number;
  projectId: string;
  directory: string;
};

export type FileDiff = {
  file: string;
  patch?: string;
  additions?: number;
  deletions?: number;
  status?: string;
};

export type ExportPart = {
  type: string;
  text?: string;
  tool?: string;
  name?: string;
  state?: { status?: string; title?: string };
};

export type ExportMessage = {
  info: {
    role?: string;
    time?: { created?: number };
    summary?: { diffs?: FileDiff[] };
  };
  parts: ExportPart[];
};

export type ExportData = {
  info: {
    title?: string;
    directory?: string;
    agent?: string;
    model?: { id?: string };
    cost?: number;
    summary?: { additions?: number; deletions?: number; files?: number };
    time?: { created?: number; updated?: number };
  };
  messages: ExportMessage[];
};

// opencode exits without draining its stdout pipe, so piped capture truncates
// at the 64KB pipe buffer. Redirect stdout straight to a temp file instead.
async function opencodeToString(args: string[]): Promise<string> {
  const tmp = join(tmpdir(), `ocs-${randomBytes(6).toString("hex")}.json`);
  const fd = await fsp.open(tmp, "w");
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(OPENCODE, args, {
        stdio: ["ignore", fd.fd, "ignore"],
      });
      child.on("error", reject);
      child.on("close", (code) =>
        code === 0
          ? resolve()
          : reject(
              new Error(`opencode ${args.join(" ")} exited with code ${code}`),
            ),
      );
    });
    return await fsp.readFile(tmp, "utf8");
  } finally {
    await fd.close();
    fsp.unlink(tmp).catch(() => {});
  }
}

function stripToJson(out: string): string {
  const brace = out.indexOf("{");
  const bracket = out.indexOf("[");
  const candidates = [brace, bracket].filter((i) => i >= 0);
  if (candidates.length === 0) return out;
  return out.slice(Math.min(...candidates));
}

export async function listSessions(maxCount: string): Promise<Session[]> {
  const raw = await opencodeToString([
    "session",
    "list",
    "--format",
    "json",
    "-n",
    maxCount,
  ]);
  return JSON.parse(stripToJson(raw)) as Session[];
}

export async function exportSession(id: string): Promise<ExportData> {
  const raw = await opencodeToString(["export", id]);
  return JSON.parse(stripToJson(raw)) as ExportData;
}

// The net diff opencode records for a whole session (git snapshots). Tiny file,
// missing when the session made no tracked changes.
export async function readSessionDiff(id: string): Promise<FileDiff[]> {
  try {
    const raw = await fsp.readFile(
      join(SESSION_DIFF_DIR, `${id}.json`),
      "utf8",
    );
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FileDiff[]) : [];
  } catch {
    return [];
  }
}

export function resumeCommand(dir: string, id: string): string {
  return `opencode ${dir} --session ${id}`;
}

const OSASCRIPT = "/usr/bin/osascript";

// `open -na Ghostty --args ... -e ...` is unreliable: -n spawns a second app
// instance and its args never reach a running Ghostty, so the working directory
// is ignored and macOS state-restoration duplicates tabs. Ghostty 1.3+ exposes a
// scripting API — create one new window in the RUNNING instance with the correct
// cwd and command instead.
export async function openInGhostty(
  _ghosttyApp: string,
  dir: string,
  id: string,
): Promise<void> {
  // Set cwd via `initial working directory` and resume by session id only, so
  // paths with spaces don't need shell quoting (session ids are always safe).
  const command = `${OPENCODE} --session ${id}`;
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

export async function openInVSCode(dir: string): Promise<void> {
  await execFileAsync(CODE_CLI, [dir]);
}

export async function deleteSession(id: string): Promise<void> {
  await execFileAsync(OPENCODE, ["session", "delete", id]);
}
