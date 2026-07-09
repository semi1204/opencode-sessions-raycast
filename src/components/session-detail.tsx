import { ActionPanel, Detail, useNavigation } from "@raycast/api";
import type { Session } from "../lib/opencode";
import { renderSessionFlow } from "../lib/render";
import { useSession } from "../lib/use-session";
import { SessionActions } from "./session-actions";
import { useViewOpts } from "./view-toggles";

export function SessionDetail({ session }: { session: Session }) {
  const { pop } = useNavigation();
  const { opts, toggleActions } = useViewOpts();
  const { data, diff, isLoading, error } = useSession(session.id);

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
          <SessionActions session={session} onDeleted={pop} />
          {toggleActions}
        </ActionPanel>
      }
    />
  );
}
