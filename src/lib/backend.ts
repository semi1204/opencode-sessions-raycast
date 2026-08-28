import {
  deleteSession,
  exportSession,
  openInGhostty,
  readSessionDiff,
  resumeCommand,
  type ExportData,
  type FileDiff,
} from "./opencode";

// Abstraction over a session store (opencode, codex, …) so the list /
// detail / action components can be shared between commands.
export type SessionBackend = {
  exportSession(id: string): Promise<ExportData>;
  readSessionDiff(id: string): Promise<FileDiff[]>;
  deleteSession(id: string): Promise<void>;
  resumeCommand(dir: string, id: string): string;
  resumeInGhostty(app: string, dir: string, id: string): Promise<void>;
};

export const opencodeBackend: SessionBackend = {
  exportSession,
  readSessionDiff,
  deleteSession,
  resumeCommand,
  resumeInGhostty: openInGhostty,
};
