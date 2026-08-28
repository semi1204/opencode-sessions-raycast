import { ProjectsCommand } from "./components/projects-command";
import { codexBackend, listCodexSessions } from "./lib/codex";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listCodexSessions}
      backend={codexBackend}
      emptyTitle="No Codex sessions found"
    />
  );
}
