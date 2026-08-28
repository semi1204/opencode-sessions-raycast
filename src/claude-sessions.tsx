import { ProjectsCommand } from "./components/projects-command";
import { claudeBackend, listClaudeSessions } from "./lib/claude";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listClaudeSessions}
      backend={claudeBackend}
      emptyTitle="No Claude Code sessions found"
    />
  );
}
