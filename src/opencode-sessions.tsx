import { ProjectsCommand } from "./components/projects-command";
import { opencodeBackend } from "./lib/backend";
import { listSessions } from "./lib/opencode";

export default function Command() {
  return (
    <ProjectsCommand
      listSessions={listSessions}
      backend={opencodeBackend}
      emptyTitle="No opencode sessions found"
    />
  );
}
