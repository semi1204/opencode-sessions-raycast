import { Action, ActionPanel, Icon, Keyboard } from "@raycast/api";
import { useState } from "react";
import type { RenderOpts } from "../lib/render";

export function useViewOpts() {
  const [showReasoning, setShowReasoning] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [showDiffs, setShowDiffs] = useState(true);

  const opts: RenderOpts = { showReasoning, showTools, showDiffs };

  const toggleActions = (
    <ActionPanel.Section title="View">
      <Action
        title={showDiffs ? "Hide Diffs" : "Show Diffs"}
        icon={Icon.CodeBlock}
        shortcut={{ modifiers: ["cmd"], key: "d" }}
        onAction={() => setShowDiffs((v) => !v)}
      />
      <Action
        title={showTools ? "Hide Tool Calls" : "Show Tool Calls"}
        icon={Icon.Terminal}
        shortcut={{ modifiers: ["cmd"], key: "t" }}
        onAction={() => setShowTools((v) => !v)}
      />
      <Action
        title={showReasoning ? "Hide Reasoning" : "Show Reasoning"}
        icon={Icon.SpeechBubble}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => setShowReasoning((v) => !v)}
      />
    </ActionPanel.Section>
  );

  return { opts, toggleActions };
}
