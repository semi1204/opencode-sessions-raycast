import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { Session } from "./opencode";

const execFileAsync = promisify(execFile);
const GIT = "/usr/bin/git";
const HOME = homedir();

export type Project = {
  key: string; // grouping path: git repo root or the session directory
  name: string;
  directory: string; // representative dir to open / resume in
  sessions: Session[];
  updated: number;
};

async function gitRoot(dir: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      GIT,
      ["-C", dir, "rev-parse", "--show-toplevel"],
      { timeout: 3000 },
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

function projectName(key: string): string {
  if (key === HOME) return "Home";
  return basename(key) || key;
}

// Sessions mostly report projectId "global" (launched from home), so the real
// per-project signal is the working directory. Group by the git repo root of
// that directory when available, otherwise the directory itself.
export async function groupIntoProjects(
  sessions: Session[],
): Promise<Project[]> {
  const dirs = Array.from(new Set(sessions.map((s) => s.directory)));
  const rootByDir = new Map<string, string>();
  await Promise.all(
    dirs.map(async (d) => {
      const root = (await gitRoot(d)) ?? d;
      rootByDir.set(d, root);
    }),
  );

  const map = new Map<string, Project>();
  for (const s of sessions) {
    const key = rootByDir.get(s.directory) ?? s.directory;
    let p = map.get(key);
    if (!p) {
      p = {
        key,
        name: projectName(key),
        directory: key,
        sessions: [],
        updated: 0,
      };
      map.set(key, p);
    }
    p.sessions.push(s);
    if (s.updated > p.updated) p.updated = s.updated;
  }

  const projects = Array.from(map.values());
  // Keep every session on the project (delete-all + accurate count need the
  // full set); the per-project display cap is applied in SessionsList.
  for (const p of projects) p.sessions.sort((a, b) => b.updated - a.updated);
  // Sort projects purely by most-recent conversation (Home included).
  projects.sort((a, b) => b.updated - a.updated);
  return projects;
}
