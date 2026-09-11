import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseJson } from "./files";
import { dataDir, prefs, resolveBinary } from "./prefs";
import {
  type ExportData,
  type ExportMessage,
  type ExportPart,
  type FileDiff,
  type Session,
  type SessionBackend,
} from "./session";
import { execFileAsync, openInTerminal, SQLITE } from "./shell";
import { errorMessage } from "./util";

// Phase 1: open local opencode SQLite database
// Phase 2: read session rows and filter by project
// Phase 3: build message and diff transcript for preview

const opencodeBin = () => resolveBinary("opencode", prefs().opencodePath);
const dbPath = () =>
  join(
    dataDir(prefs().opencodeDataDir, join(homedir(), ".local/share/opencode")),
    "opencode.db",
  );
const sessionDiffDir = () =>
  join(
    dataDir(prefs().opencodeDataDir, join(homedir(), ".local/share/opencode")),
    "storage/session_diff",
  );

// opencode ids are not UUIDs (ses_…); they are still interpolated into SQL.
function assertSafeId(id: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Unsafe session id: ${id}`);
}

async function sqliteJson<T>(query: string): Promise<T[]> {
  const { stdout } = await execFileAsync(
    SQLITE,
    ["-readonly", "-json", dbPath(), query],
    { maxBuffer: 256 * 1024 * 1024 },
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
    "SELECT id, title, time_updated AS updated, directory FROM session " +
    "WHERE parent_id IS NULL ORDER BY time_updated DESC";
  try {
    return await sqliteJson<Session>(query);
  } catch (err) {
    throw new Error(
      `Failed to read ${dbPath()} (opencode 1.15+ keeps sessions in SQLite; ` +
        `if you use XDG_DATA_HOME, set the data directory in preferences): ${errorMessage(err)}`,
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

const toInfo = (row: SessionInfoRow): ExportData["info"] => ({
  title: row.title ?? undefined,
  directory: row.directory ?? undefined,
  agent: row.agent ?? undefined,
  model: row.model
    ? (parseJson<{ id?: string }>(row.model) ?? undefined)
    : undefined,
  cost: row.cost ?? undefined,
  summary: {
    additions: row.additions ?? undefined,
    deletions: row.deletions ?? undefined,
    files: row.files ?? undefined,
  },
  time: {
    created: row.created ?? undefined,
    updated: row.updated ?? undefined,
  },
});

const toMessage = (row: MessageRow): ExportMessage => ({
  info: JSON.parse(row.info) as ExportMessage["info"],
  parts: row.parts ? (JSON.parse(row.parts) as ExportPart[]) : [],
});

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

  const [[row], msgRows] = await Promise.all([
    sqliteJson<SessionInfoRow>(infoQuery),
    sqliteJson<MessageRow>(msgQuery),
  ]);
  if (!row) throw new Error(`Session ${id} not found in ${dbPath()}`);
  return { info: toInfo(row), messages: msgRows.map(toMessage) };
}

// The net diff opencode records for a whole session (git snapshots). Tiny file,
// missing when the session made no tracked changes.
export async function readSessionDiff(id: string): Promise<FileDiff[]> {
  try {
    const raw = await fsp.readFile(
      join(sessionDiffDir(), `${id}.json`),
      "utf8",
    );
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FileDiff[]) : [];
  } catch {
    return [];
  }
}

export async function deleteSession(id: string): Promise<void> {
  assertSafeId(id);
  await execFileAsync(await opencodeBin(), ["session", "delete", id]);
}

export const opencodeBackend: SessionBackend = {
  exportSession,
  readSessionDiff,
  deleteSession,
  resumeCommand: (dir, id) => `opencode ${dir} --session ${id}`,
  resumeInTerminal: async (dir, id) =>
    openInTerminal(dir, await opencodeBin(), ["--session", id]),
};
