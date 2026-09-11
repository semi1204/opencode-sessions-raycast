export type Session = {
  id: string;
  title: string;
  updated: number;
  directory: string;
  // Extra search terms for Raycast's list filter (title is always searched).
  keywords?: string[];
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

// Abstraction over a session store (opencode, codex, claude) so the list /
// detail / action components can be shared between commands.
export type SessionBackend = {
  exportSession(id: string): Promise<ExportData>;
  readSessionDiff(id: string): Promise<FileDiff[]>;
  deleteSession(id: string): Promise<void>;
  resumeCommand(dir: string, id: string): string;
  resumeInTerminal(dir: string, id: string): Promise<void>;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isUuid = (id: string): boolean => UUID_RE.test(id);

// Ids are interpolated into shell commands and SQL — never trust them blindly.
export function assertUuid(id: string): void {
  if (!isUuid(id)) throw new Error(`Unsafe session id: ${id}`);
}

export const byUpdated = <T extends { updated: number }>(xs: T[]): T[] =>
  [...xs].sort((a, b) => b.updated - a.updated);
