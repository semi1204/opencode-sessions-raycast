import { ProjectsCommand } from "./components/projects-command";
import { listSessions, opencodeBackend } from "./lib/opencode";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listSessions}
      backend={opencodeBackend}
      emptyTitle="No opencode sessions found"
      emptyDescription="Sessions are read from opencode's SQLite store (opencode 1.15+). If you use XDG_DATA_HOME, set the data directory in preferences."
    />
  );
}
