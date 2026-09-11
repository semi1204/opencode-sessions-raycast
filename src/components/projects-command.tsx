import {
  Action,
  ActionPanel,
  Alert,
  confirmAlert,
  Icon,
  List,
  showHUD,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { groupIntoProjects, type Project } from "../lib/git";
import type { Session, SessionBackend } from "../lib/session";
import { errorMessage } from "../lib/util";
import { SessionsList } from "./sessions-list";

export function ProjectsCommand({
  listSessions,
  backend,
  emptyTitle,
  emptyDescription,
}: {
  listSessions: () => Promise<Session[]>;
  backend: SessionBackend;
  emptyTitle: string;
  emptyDescription: string;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sessions = await listSessions();
        const grouped = await groupIntoProjects(sessions);
        if (!cancelled) setProjects(grouped);
      } catch (err) {
        if (!cancelled) {
          await showToast({
            style: Toast.Style.Failure,
            title: "Failed to load sessions",
            message: errorMessage(err),
          });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [listSessions, backend]);

  async function deleteProject(project: Project) {
    const count = project.sessions.length;
    const confirmed = await confirmAlert({
      title: `Delete all ${count} sessions in "${project.name}"?`,
      message: `Every conversation in ${project.directory} will be permanently deleted.`,
      icon: Icon.Trash,
      primaryAction: {
        title: "Delete All",
        style: Alert.ActionStyle.Destructive,
      },
    });
    if (!confirmed) return;

    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Deleting ${count} sessions…`,
    });
    let done = 0;
    try {
      for (const s of project.sessions) {
        await backend.deleteSession(s.id);
        done += 1;
        toast.title = `Deleting ${done}/${count} sessions…`;
      }
      await toast.hide();
      await showHUD(`Deleted ${done} sessions`);
      setProjects((prev) => prev.filter((p) => p.key !== project.key));
    } catch (err) {
      toast.style = Toast.Style.Failure;
      toast.title = `Deleted ${done}/${count}, then failed`;
      toast.message = errorMessage(err);
      // Drop the successfully-deleted sessions so a retry only hits survivors.
      setProjects((prev) =>
        prev.map((p) =>
          p.key === project.key
            ? { ...p, sessions: p.sessions.slice(done) }
            : p,
        ),
      );
    }
  }

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter projects">
      {!isLoading && projects.length === 0 ? (
        <List.EmptyView
          title={emptyTitle}
          description={emptyDescription}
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
                  target={<SessionsList project={p} backend={backend} />}
                />
                <Action.ShowInFinder path={p.directory} />
                <Action
                  title="Delete All Sessions in Project"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={{ modifiers: ["ctrl"], key: "x" }}
                  onAction={() => deleteProject(p)}
                />
              </ActionPanel>
            }
          />
        ))
      )}
    </List>
  );
}
