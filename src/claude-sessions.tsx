import { ProjectsCommand } from "./components/projects-command";
import { claudeBackend, listClaudeSessions } from "./lib/claude";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listClaudeSessions}
      backend={claudeBackend}
      emptyTitle="No Claude Code sessions found"
      emptyDescription="Sessions are read from ~/.claude/projects (Claude Code 2.x). If you use CLAUDE_CONFIG_DIR, set it in preferences."
    />
  );
}
