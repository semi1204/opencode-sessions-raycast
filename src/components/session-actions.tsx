import {
  Action,
  Alert,
  confirmAlert,
  Icon,
  Keyboard,
  showHUD,
  showToast,
  Toast,
} from "@raycast/api";
import { prefs } from "../lib/prefs";
import type { Session, SessionBackend } from "../lib/session";
import { errorMessage } from "../lib/util";

const failToast = (title: string) => (err: unknown) =>
  showToast({ style: Toast.Style.Failure, title, message: errorMessage(err) });

export function SessionActions({
  session,
  backend,
  onDeleted,
}: {
  session: Session;
  backend: SessionBackend;
  onDeleted?: () => void;
}) {
  const { editorApp } = prefs();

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
    await backend
      .deleteSession(session.id)
      .then(() => showHUD("Session deleted"))
      .then(onDeleted)
      .catch(failToast("Failed to delete session"));
  }

  return (
    <>
      <Action
        title="Resume in Terminal"
        icon={Icon.Terminal}
        onAction={() =>
          backend
            .resumeInTerminal(session.directory, session.id)
            .then(() => showHUD("Resuming session…"))
            .catch(failToast("Failed to resume session"))
        }
      />
      <Action.CopyToClipboard
        title="Copy Resume Command"
        content={backend.resumeCommand(session.directory, session.id)}
        shortcut={Keyboard.Shortcut.Common.Copy}
      />
      <Action.CopyToClipboard title="Copy Session ID" content={session.id} />
      {editorApp && (
        <Action.Open
          title={`Open Project in ${editorApp.name}`}
          icon={Icon.Code}
          target={session.directory}
          application={editorApp}
          shortcut={Keyboard.Shortcut.Common.Open}
        />
      )}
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
