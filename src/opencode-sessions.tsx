import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { SessionsList } from "./components/sessions-list";
import { groupIntoProjects, type Project } from "./lib/git";
import { listSessions } from "./lib/opencode";

type Prefs = { maxCount?: string };

export default function Command() {
  const { maxCount } = getPreferenceValues<Prefs>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sessions = await listSessions(maxCount?.trim() || "100");
        const grouped = await groupIntoProjects(sessions);
        if (!cancelled) setProjects(grouped);
      } catch (err) {
        if (!cancelled) {
          await showToast({
            style: Toast.Style.Failure,
            title: "Failed to load sessions",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [maxCount]);

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter projects">
      {!isLoading && projects.length === 0 ? (
        <List.EmptyView
          title="No opencode sessions found"
          icon={Icon.Message}
        />
      ) : (
        projects.map((p) => (
          <List.Item
            key={p.key}
            icon={p.name === "Home" ? Icon.House : Icon.Folder}
            title={p.name}
            subtitle={p.directory}
            keywords={[p.directory]}
            accessories={[
              { tag: `${p.sessions.length}` },
              { date: new Date(p.updated) },
            ]}
            actions={
              <ActionPanel>
                <Action.Push
                  title="View Sessions"
                  icon={Icon.ChevronRight}
                  target={<SessionsList project={p} />}
                />
                <Action.ShowInFinder path={p.directory} />
              </ActionPanel>
            }
          />
        ))
      )}
    </List>
  );
}
