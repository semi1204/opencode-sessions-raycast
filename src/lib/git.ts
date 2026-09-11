import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { exists } from "./files";
import { byUpdated, type Session } from "./session";

const HOME = homedir();

export type Project = {
  key: string; // grouping path: git repo root or the session directory
  name: string;
  directory: string; // representative dir to open / resume in
  sessions: Session[];
  updated: number;
};

// `.git` is a directory for a normal checkout, or a "gitdir: <path>" file for
// worktrees and submodules — a repo only if that path still exists (stale
// pointer files, e.g. from Logseq, must not turn a plain folder into a repo).
async function isRepoRoot(dir: string): Promise<boolean> {
  const dotGit = join(dir, ".git");
  const stat = await fsp.stat(dotGit).catch(() => null);
  if (!stat) return false;
  if (stat.isDirectory()) return true;
  const target = (await fsp.readFile(dotGit, "utf8")).match(
    /^gitdir:\s*(.+)$/m,
  )?.[1];
  return target ? exists(resolve(dir, target.trim())) : false;
}

const findRepoRoot = async (dir: string): Promise<string | null> =>
  (await isRepoRoot(dir))
    ? dir
    : dirname(dir) === dir
      ? null
      : findRepoRoot(dirname(dir));

// `git rev-parse --show-toplevel` without spawning git (~100ms for 40 dirs vs
// ~2ms): walk up to the nearest .git. A vanished directory has no root, like git.
const gitRoot = async (dir: string): Promise<string | null> =>
  (await exists(dir)) ? findRepoRoot(dir) : null;

const projectName = (key: string): string =>
  key === HOME ? "Home" : basename(key) || key;

// Sessions mostly report the home directory as their project (launched from
// there), so the real per-project signal is the working directory. Group by the
// git repo root of that directory when available, otherwise the directory itself.
export async function groupIntoProjects(
  sessions: Session[],
): Promise<Project[]> {
  const dirs = [...new Set(sessions.map((s) => s.directory))];
  const rootByDir = new Map(
    await Promise.all(
      dirs.map(async (d) => [d, (await gitRoot(d)) ?? d] as const),
    ),
  );
  // Keep every session on the project (delete-all + accurate count need the
  // full set); the per-project display cap is applied in SessionsList.
  const byKey = sessions.reduce((m, s) => {
    const key = rootByDir.get(s.directory) ?? s.directory;
    return m.set(key, [...(m.get(key) ?? []), s]);
  }, new Map<string, Session[]>());
  return byUpdated(
    [...byKey].map(([key, group]) => {
      const sorted = byUpdated(group);
      return {
        key,
        name: projectName(key),
        directory: key,
        sessions: sorted,
        updated: sorted[0].updated,
      };
    }),
  );
}
