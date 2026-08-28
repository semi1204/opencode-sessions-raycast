import { execFile } from "node:child_process";
import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const OPENCODE = "/opt/homebrew/bin/opencode";
export const OPEN = "/usr/bin/open";
export const ZED_CLI = "/opt/homebrew/bin/zed";
export const SQLITE = "/usr/bin/sqlite3";

const OPENCODE_DB = join(homedir(), ".local/share/opencode/opencode.db");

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

function assertSafeId(id: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error(`Unsafe session id: ${id}`);
  }
}

async function sqliteJson<T>(query: string): Promise<T[]> {
  const { stdout } = await execFileAsync(
    SQLITE,
    ["-readonly", "-json", OPENCODE_DB, query],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const trimmed = stdout.trim();
  // sqlite3 -json prints nothing for an empty result set.
  return trimmed ? (JSON.parse(trimmed) as T[]) : [];
}

// `opencode session list` only returns the CURRENT directory's project, and has
// no cross-project flag — so it silently hides every session started in another
// folder (VS Code, other terminals, etc). Read opencode's own SQLite store
// directly instead to enumerate top-level sessions across ALL projects. Every
// downstream action (export/delete/resume) resolves by id and is unaffected.
export async function listSessions(): Promise<Session[]> {
  const query =
    "SELECT id, title, time_created AS created, time_updated AS updated, " +
    "project_id AS projectId, directory FROM session " +
    "WHERE parent_id IS NULL ORDER BY time_updated DESC";
  try {
    return await sqliteJson<Session>(query);
  } catch (err) {
    throw new Error(
      `Failed to read opencode session database at ${OPENCODE_DB}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

type SessionInfoRow = {
  title: string | null;
  directory: string | null;
  agent: string | null;
  model: string | null;
  cost: number | null;
  additions: number | null;
  deletions: number | null;
  files: number | null;
  created: number | null;
  updated: number | null;
};

type MessageRow = { info: string; parts: string | null };

// `opencode export` spawns the full CLI (~1.6s cold start) and serializes every
// tool output (2MB+ per session). Read opencode's SQLite store directly and
// extract only the fields the renderer uses: ~40ms and ~10x smaller payload.
export async function exportSession(id: string): Promise<ExportData> {
  assertSafeId(id);
  const infoQuery =
    "SELECT title, directory, agent, model, cost, " +
    "summary_additions AS additions, summary_deletions AS deletions, " +
    "summary_files AS files, time_created AS created, time_updated AS updated " +
    `FROM session WHERE id = '${id}'`;
  const msgQuery =
    "SELECT m.data AS info, " +
    "(SELECT json_group_array(json(x.j)) FROM (" +
    "SELECT json_object(" +
    "'type', json_extract(p.data,'$.type'), " +
    "'text', CASE WHEN json_extract(p.data,'$.type') IN ('text','reasoning') " +
    "THEN json_extract(p.data,'$.text') END, " +
    "'tool', json_extract(p.data,'$.tool'), " +
    "'name', json_extract(p.data,'$.name'), " +
    "'state', json_object('status', json_extract(p.data,'$.state.status'), " +
    "'title', json_extract(p.data,'$.state.title'))" +
    ") AS j FROM part p WHERE p.message_id = m.id ORDER BY p.id) x) AS parts " +
    `FROM message m WHERE m.session_id = '${id}' ORDER BY m.time_created, m.id`;

  const [infoRows, msgRows] = await Promise.all([
    sqliteJson<SessionInfoRow>(infoQuery),
    sqliteJson<MessageRow>(msgQuery),
  ]);

  const row = infoRows[0];
  const messages: ExportMessage[] = msgRows.map((r) => ({
    info: JSON.parse(r.info) as ExportMessage["info"],
    parts: r.parts ? (JSON.parse(r.parts) as ExportPart[]) : [],
  }));

  return {
    info: {
      title: row?.title ?? undefined,
      directory: row?.directory ?? undefined,
      agent: row?.agent ?? undefined,
      model: row?.model
        ? (JSON.parse(row.model) as { id?: string })
        : undefined,
      cost: row?.cost ?? undefined,
      summary: {
        additions: row?.additions ?? undefined,
        deletions: row?.deletions ?? undefined,
        files: row?.files ?? undefined,
      },
      time: {
        created: row?.created ?? undefined,
        updated: row?.updated ?? undefined,
      },
    },
    messages,
  };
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

export async function openInZed(dir: string): Promise<void> {
  await execFileAsync(ZED_CLI, [dir]);
}

export async function deleteSession(id: string): Promise<void> {
  await execFileAsync(OPENCODE, ["session", "delete", id]);
}
