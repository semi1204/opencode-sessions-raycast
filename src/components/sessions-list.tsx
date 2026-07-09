import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { useEffect, useState } from "react";
import type { Project } from "../lib/git";
import {
  exportSession,
  readSessionDiff,
  type ExportData,
  type FileDiff,
} from "../lib/opencode";
import { renderSessionFlow } from "../lib/render";
import { SessionActions } from "./session-actions";
import { SessionDetail } from "./session-detail";
import { useViewOpts } from "./view-toggles";

export function SessionsList({ project }: { project: Project }) {
  const { opts, toggleActions } = useViewOpts();
  const [sessions, setSessions] = useState(project.sessions);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exportCache, setExportCache] = useState<Record<string, ExportData>>(
    {},
  );
  const [errorCache, setErrorCache] = useState<Record<string, string>>({});
  const [diffCache, setDiffCache] = useState<Record<string, FileDiff[]>>({});

  // Preload the tiny session_diff files for accessory stats + Changes section.
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      sessions.map(async (s) => [s.id, await readSessionDiff(s.id)] as const),
    ).then((pairs) => {
      if (cancelled) return;
      const map: Record<string, FileDiff[]> = {};
      for (const [id, d] of pairs) map[id] = d;
      setDiffCache(map);
    });
    return () => {
      cancelled = true;
    };
  }, [sessions]);

  // Lazily export the selected session's transcript.
  useEffect(() => {
    if (!selectedId || exportCache[selectedId] || errorCache[selectedId])
      return;
    let cancelled = false;
    exportSession(selectedId)
      .then((e) => {
        if (!cancelled) setExportCache((p) => ({ ...p, [selectedId]: e }));
      })
      .catch((err) => {
        if (!cancelled)
          setErrorCache((p) => ({
            ...p,
            [selectedId]: err instanceof Error ? err.message : String(err),
          }));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, exportCache, errorCache]);

  function markdown(id: string): string {
    if (errorCache[id])
      return `# Failed to load transcript\n\n\`\`\`\n${errorCache[id]}\n\`\`\``;
    const e = exportCache[id];
    if (!e) return "Loading…";
    return renderSessionFlow(e, diffCache[id] ?? [], opts);
  }

  function statTag(id: string): string | undefined {
    const d = diffCache[id];
    if (!d || d.length === 0) return undefined;
    const a = d.reduce((n, f) => n + (f.additions ?? 0), 0);
    const del = d.reduce((n, f) => n + (f.deletions ?? 0), 0);
    return `+${a} −${del}`;
  }

  function handleDeleted(id: string) {
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }

  return (
    <List
      isShowingDetail
      navigationTitle={project.name}
      searchBarPlaceholder="Filter sessions by title"
      onSelectionChange={setSelectedId}
    >
      {sessions.map((s) => {
        const tag = statTag(s.id);
        return (
          <List.Item
            key={s.id}
            id={s.id}
            icon={Icon.Message}
            title={s.title || "Untitled"}
            accessories={[
              ...(tag ? [{ tag }] : []),
              { date: new Date(s.updated) },
            ]}
            detail={
              <List.Item.Detail
                markdown={markdown(s.id)}
                isLoading={!exportCache[s.id] && !errorCache[s.id]}
              />
            }
            actions={
              <ActionPanel>
                <SessionActions
                  session={s}
                  onDeleted={() => handleDeleted(s.id)}
                />
                <Action.Push
                  title="Open Full Transcript"
                  icon={Icon.Maximize}
                  shortcut={{ modifiers: ["cmd"], key: "return" }}
                  target={<SessionDetail session={s} />}
                />
                {toggleActions}
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}
