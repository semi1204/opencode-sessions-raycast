import { ProjectsCommand } from "./components/projects-command";
import { codexBackend, listCodexSessions } from "./lib/codex";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listCodexSessions}
      backend={codexBackend}
      emptyTitle="No Codex sessions found"
      emptyDescription="Sessions are read from ~/.codex (Codex CLI 0.15+). If you use CODEX_HOME, set it in preferences."
    />
  );
}
