import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
} from "@raycast/api";
import { useEffect, useState } from "react";
import type { Project } from "../lib/git";
import { renderSessionFlow } from "../lib/render";
import type { ExportData, FileDiff, SessionBackend } from "../lib/session";
import { errorMessage } from "../lib/util";
import { SessionActions } from "./session-actions";
import { SessionDetail } from "./session-detail";
import { useViewOpts } from "./view-toggles";

type Prefs = { maxCount?: string };

export function SessionsList({
  project,
  backend,
}: {
  project: Project;
  backend: SessionBackend;
}) {
  const { opts, toggleActions } = useViewOpts();
  const { maxCount } = getPreferenceValues<Prefs>();
  const max = Number.parseInt(maxCount?.trim() || "100", 10);
  const [sessions, setSessions] = useState(() =>
    Number.isFinite(max) && max > 0
      ? project.sessions.slice(0, max)
      : project.sessions,
  );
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
      sessions.map(
        async (s) =>
          [s.id, await backend.readSessionDiff(s.id).catch(() => [])] as const,
      ),
    ).then((pairs) => {
      if (!cancelled) setDiffCache(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [sessions, backend]);

  // Lazily export the selected session's transcript.
  useEffect(() => {
    if (!selectedId || exportCache[selectedId] || errorCache[selectedId])
      return;
    let cancelled = false;
    backend
      .exportSession(selectedId)
      .then((e) => {
        if (!cancelled) setExportCache((p) => ({ ...p, [selectedId]: e }));
      })
      .catch((err) => {
        if (!cancelled)
          setErrorCache((p) => ({ ...p, [selectedId]: errorMessage(err) }));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, exportCache, errorCache, backend]);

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
    const sum = (pick: (f: FileDiff) => number | undefined) =>
      d.reduce((n, f) => n + (pick(f) ?? 0), 0);
    return `+${sum((f) => f.additions)} −${sum((f) => f.deletions)}`;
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
            keywords={s.keywords}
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
                <Action.Push
                  title="Open Full Transcript"
                  icon={Icon.Maximize}
                  target={<SessionDetail session={s} backend={backend} />}
                />
                <SessionActions
                  session={s}
                  backend={backend}
                  onDeleted={() => handleDeleted(s.id)}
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
