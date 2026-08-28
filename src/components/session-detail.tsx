import { ActionPanel, Detail, useNavigation } from "@raycast/api";
import type { SessionBackend } from "../lib/backend";
import type { Session } from "../lib/opencode";
import { renderSessionFlow } from "../lib/render";
import { useSession } from "../lib/use-session";
import { SessionActions } from "./session-actions";
import { useViewOpts } from "./view-toggles";

export function SessionDetail({
  session,
  backend,
}: {
  session: Session;
  backend: SessionBackend;
}) {
  const { pop } = useNavigation();
  const { opts, toggleActions } = useViewOpts();
  const { data, diff, isLoading, error } = useSession(session.id, backend);

  const markdown = error
    ? `# Failed to load transcript\n\n\`\`\`\n${error}\n\`\`\``
    : data
      ? renderSessionFlow(data, diff, opts)
      : "Loading…";

  return (
    <Detail
      navigationTitle={session.title || "Session"}
      isLoading={isLoading}
      markdown={markdown}
      actions={
        <ActionPanel>
          <SessionActions session={session} backend={backend} onDeleted={pop} />
          {toggleActions}
        </ActionPanel>
      }
    />
  );
}
