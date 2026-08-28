import {
  Action,
  Alert,
  confirmAlert,
  getPreferenceValues,
  Icon,
  Keyboard,
  showHUD,
  showToast,
  Toast,
} from "@raycast/api";
import type { SessionBackend } from "../lib/backend";
import { openInZed, type Session } from "../lib/opencode";

type Prefs = { ghosttyApp?: string };

export function SessionActions({
  session,
  backend,
  onDeleted,
}: {
  session: Session;
  backend: SessionBackend;
  onDeleted?: () => void;
}) {
  const { ghosttyApp } = getPreferenceValues<Prefs>();
  const app = ghosttyApp?.trim() || "/Applications/Ghostty.app";

  async function handleDelete() {
    const confirmed = await confirmAlert({
      title: "Delete this session?",
      message: `"${session.title || session.id}" and its entire conversation will be permanently deleted.`,
      icon: Icon.Trash,
      primaryAction: {
        title: "Delete",
        style: Alert.ActionStyle.Destructive,
      },
    });
    if (!confirmed) return;
    try {
      await backend.deleteSession(session.id);
      await showHUD("Session deleted");
      onDeleted?.();
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Failed to delete session",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <>
      <Action
        title="Resume in Ghostty"
        icon={Icon.Terminal}
        onAction={async () => {
          try {
            await backend.resumeInGhostty(app, session.directory, session.id);
            await showHUD("Resuming session in Ghostty…");
          } catch (err) {
            await showToast({
              style: Toast.Style.Failure,
              title: "Failed to open Ghostty",
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }}
      />
      <Action.CopyToClipboard
        title="Copy Resume Command"
        content={backend.resumeCommand(session.directory, session.id)}
        shortcut={Keyboard.Shortcut.Common.Copy}
      />
      <Action.CopyToClipboard title="Copy Session ID" content={session.id} />
      <Action
        title="Open Project in Zed"
        icon={Icon.Code}
        shortcut={Keyboard.Shortcut.Common.Open}
        onAction={async () => {
          try {
            await openInZed(session.directory);
            await showHUD("Opened project in Zed");
          } catch (err) {
            await showToast({
              style: Toast.Style.Failure,
              title: "Failed to open Zed",
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }}
      />
      <Action.ShowInFinder path={session.directory} />
      <Action
        title="Delete Session"
        icon={Icon.Trash}
        style={Action.Style.Destructive}
        shortcut={{ modifiers: ["ctrl"], key: "x" }}
        onAction={handleDelete}
      />
    </>
  );
}
