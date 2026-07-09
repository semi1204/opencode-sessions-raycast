# OpenCode Sessions

A personal, local-only [Raycast](https://raycast.com) extension to browse
[opencode](https://opencode.ai) sessions grouped by project, read each session's
git diffs and conversation flow as markdown, resume a session in
[Ghostty](https://ghostty.org), and delete sessions to reclaim space.

> Local-only: installed via `ray develop`, not published to the Raycast Store.

## Features

- **Drill-down by project** — `Projects → Sessions → Full transcript`.
  Sessions are grouped by the git repo root of their working directory (falling
  back to the directory itself). Real repos surface first; home-dir sessions land
  in a `Home` bucket.
- **Flow view** — each session renders as markdown:
  - `## Changes` — the net git diff of the session (per-file, syntax-highlighted
    ` ```diff ` blocks).
  - `## Conversation` — the real user↔assistant turns, grouped per user turn.
- **Toggles** (in-view actions, instant re-render):
  - `⌘D` diffs (on by default)
  - `⌘T` tool calls (off by default)
  - `⌘R` assistant reasoning (off by default)
- **Resume in Ghostty** (`↵`) — opens one new Ghostty window in the session's
  directory and resumes the session.
- **Delete session** (`⌃X`) — permanently deletes a session (with confirmation)
  to reclaim disk space.
- Copy resume command / session id, open project in VS Code, reveal in Finder.

## Requirements

- macOS. Hard-coded tool paths (edit `src/lib/opencode.ts` if yours differ):
  - opencode: `/opt/homebrew/bin/opencode`
  - VS Code CLI: `/usr/local/bin/code`
  - Ghostty: launched via AppleScript against the app named `Ghostty`
- opencode `1.15+` (uses `opencode session list`, `opencode export`,
  `opencode session delete`).
- Ghostty `1.3+` (uses its AppleScript scripting API).

## Install (local dev)

```bash
cd extension
npm install
npx ray build -e dist     # typecheck
npx ray lint --fix
npx ray develop           # installs into Raycast; persists after you stop it
```

Then search **OpenCode Sessions** (aliases `ocs`, `opencode`) in Raycast.

## Preferences

- **Max Sessions** — how many recent sessions to load (`-n`, default `100`).
- **Ghostty App Path** — currently unused; Ghostty is targeted by app name via
  AppleScript. Kept for a possible future fallback.

## How it works

All data is read offline — no `opencode serve` HTTP server is required.

| What | Source |
| --- | --- |
| Session list | `opencode session list --format json -n <n>` (top-level sessions) |
| Transcript + per-turn diffs | `opencode export <id>` |
| Net session diff (`## Changes`) | `~/.local/share/opencode/storage/session_diff/<id>.json` |
| Project grouping | `git -C <dir> rev-parse --show-toplevel` per distinct directory |
| Resume | Ghostty AppleScript `new surface configuration` + `new window` |
| Delete | `opencode session delete <id>` |

### Non-obvious things learned building this

- **64KB pipe truncation.** `opencode export` / `session list` exit without
  draining stdout, so a normal piped capture (`execFile`) truncates at the 64KB
  pipe buffer. Fix: redirect the child's stdout straight to a temp file, then
  read the file (`opencodeToString` in `src/lib/opencode.ts`).
- **Injected context in the first user message.** opencode prepends the project
  instruction files (`AGENTS.md` / `CLAUDE.md` / loaded skills) to the first user
  message, separated from the real prompt by a run of 4+ newlines. It also injects
  `<system-reminder>…</system-reminder>` blocks. Both are stripped in
  `src/lib/render.ts` so the transcript shows the actual conversation.
- **All sessions are `projectId: "global"`** when opencode is launched from a
  non-git directory (e.g. `~`). The real per-project signal is the working
  directory, hence the git-root grouping.
- **Ghostty must be launched via AppleScript, not `open -na … -e`.** On macOS
  `open -n` spawns a *second* Ghostty instance and its `--args` never reach the
  running app, so the working directory is ignored and macOS state-restoration
  duplicates tabs. The scripting API opens exactly one new window with the correct
  cwd. `window-save-state = never` in the Ghostty config prevents restored tabs on
  cold start.
- **SQLite space.** `opencode session delete` removes rows but SQLite doesn't
  shrink the DB file until `VACUUM`. To actually reclaim disk after bulk deletes:
  quit opencode, then `sqlite3 ~/.local/share/opencode/opencode.db "VACUUM;"`.

## Project layout

```
extension/
  src/
    opencode-sessions.tsx        # command entry: Projects list
    lib/
      opencode.ts                # data + actions (list/export/diff/delete/ghostty)
      git.ts                     # project grouping
      render.ts                  # flow + diff markdown
      use-session.ts             # per-session load hook
    components/
      sessions-list.tsx          # L2: sessions in a project
      session-detail.tsx         # L3: full-screen transcript
      session-actions.tsx        # shared actions (resume/copy/vscode/delete)
      view-toggles.tsx           # ⌘D / ⌘T / ⌘R toggles
```

## License

MIT
