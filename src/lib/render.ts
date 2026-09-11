import type { ExportData, ExportMessage, FileDiff } from "./session";

// Phase 1: extract user/assistant messages from transcript
// Phase 2: render markdown preview and diff sections

export type RenderOpts = {
  showReasoning: boolean;
  showTools: boolean;
  showDiffs: boolean;
};

function fmtDate(ms?: number): string {
  return ms ? new Date(ms).toLocaleString() : "";
}

// opencode prepends injected instruction files (AGENTS.md / CLAUDE.md / skills)
// to the first user message, separated from the real prompt by a run of 4+
// newlines. Strip that context so only the human's actual message shows.
function stripInjectedContext(text: string): string {
  // Remove opencode-injected <system-reminder>…</system-reminder> blocks.
  let t = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .trim();
  // The first user message also gets instruction files (AGENTS.md / CLAUDE.md /
  // skills) prepended, separated from the real prompt by a run of 4+ newlines.
  const segments = t.split(/\n{4,}/);
  if (segments.length >= 2) {
    const head = segments.slice(0, -1).join("\n\n");
    const tail = segments[segments.length - 1].trim();
    if (head.length > 800 && tail.length > 0) t = tail;
  }
  return t;
}

function blockquote(s: string): string {
  return s
    .split("\n")
    .map((l) => (l.length ? `> ${l}` : ">"))
    .join("\n");
}

function diffFence(patch?: string): string {
  if (!patch || !patch.trim()) return "";
  return "```diff\n" + patch.replace(/\n+$/, "") + "\n```";
}

function diffStat(f: FileDiff): string {
  const parts = [`+${f.additions ?? 0} −${f.deletions ?? 0}`];
  if (f.status) parts.push(f.status);
  return parts.join(" · ");
}

function userText(m: ExportMessage): string {
  const texts = (m.parts ?? [])
    .filter((p) => p.type === "text" && p.text?.trim())
    .map((p) => stripInjectedContext(p.text!.trim()));
  return texts.join("\n\n").trim();
}

function assistantBody(m: ExportMessage, opts: RenderOpts): string {
  const chunks: string[] = [];
  for (const p of m.parts ?? []) {
    if (p.type === "text" && p.text?.trim()) {
      chunks.push(p.text.trim());
    } else if (p.type === "reasoning" && opts.showReasoning && p.text?.trim()) {
      chunks.push(blockquote(`reasoning: ${p.text.trim()}`));
    } else if (p.type === "tool" && opts.showTools) {
      const name = p.tool || p.name || "tool";
      const status = p.state?.title || p.state?.status || "";
      chunks.push(`\`▸ ${name}\`${status ? ` — ${status}` : ""}`);
    }
  }
  return chunks.filter(Boolean).join("\n\n");
}

export function renderSessionFlow(
  data: ExportData,
  sessionDiff: FileDiff[],
  opts: RenderOpts,
): string {
  const info = data.info ?? {};
  const out: string[] = [];

  out.push(`# ${info.title || "Untitled session"}`);
  const meta: string[] = [];
  if (info.directory) meta.push(`\`${info.directory}\``);
  if (info.model?.id) meta.push(info.model.id);
  if (typeof info.cost === "number" && info.cost > 0)
    meta.push(`$${info.cost.toFixed(4)}`);
  if (info.time?.updated) meta.push(fmtDate(info.time.updated));
  if (meta.length) out.push(`_${meta.join(" · ")}_`);

  const sum = info.summary;
  if (sum && (sum.files || sum.additions || sum.deletions)) {
    out.push(
      `**+${sum.additions ?? 0} −${sum.deletions ?? 0}** in ${sum.files ?? 0} files changed`,
    );
  }

  // Changes: net session diff, one fenced block per file.
  if (opts.showDiffs && sessionDiff.length) {
    out.push(`\n## Changes`);
    for (const f of sessionDiff) {
      out.push(`\n### ${f.file}\n_${diffStat(f)}_`);
      const fence = diffFence(f.patch);
      if (fence) out.push(fence);
    }
  }

  // Conversation flow, grouped by user turn.
  out.push(`\n## Conversation`);
  let turn = 0;
  for (const m of data.messages ?? []) {
    const role = m.info?.role;
    if (role === "user") {
      const body = userText(m);
      if (!body) continue;
      turn += 1;
      out.push(`\n---\n\n#### ${turn} · You`);
      out.push(blockquote(body));
      const diffs = m.info?.summary?.diffs;
      if (opts.showDiffs && diffs?.length) {
        const files = diffs.map((d) => `\`${d.file}\``).join(", ");
        out.push(`_changed: ${files}_`);
      }
    } else if (role === "assistant") {
      const body = assistantBody(m, opts);
      if (body) out.push(`\n${body}`);
    }
  }

  return out.join("\n");
}
