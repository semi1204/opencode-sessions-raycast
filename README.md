# OpenCode Sessions

Built with vibe coding — 이 프로젝트는 바이브코딩으로 만들었습니다.


Browse your local [opencode](https://opencode.ai), [Codex CLI](https://developers.openai.com/codex) and [Claude Code](https://claude.ai/code) sessions from Raycast — grouped by project, previewed as markdown, resumed in your terminal, and deleted when you want the disk space back.

Everything is read from the tools' own on-disk state. Nothing leaves your machine and no server or API key is needed.

## Commands

| Command | Reads from |
| --- | --- |
| **Browse OpenCode Sessions** | `~/.local/share/opencode/opencode.db` (opencode 1.15+) |
| **Browse Codex Sessions** | `~/.codex/sessions`, `session_index.jsonl` (Codex CLI 0.15+) |
| **Browse Claude Code Sessions** | `~/.claude/projects/*/*.jsonl` (Claude Code 2.x) |

Each command drills down `Projects → Sessions → Full transcript`:

- **Projects** are the git repo root of each session's working directory (or the directory itself). Sessions started from your home directory land in a `Home` bucket.
- **Sessions** show a live markdown preview: the net git diff of the session (opencode) and the user ↔ assistant flow. Toggle `⌘D` diffs, `⌘T` tool calls, `⌘R` reasoning.
- **Actions**: `↵` Resume in Terminal · `⌘O` Open Project in your editor · `⌘C` Copy Resume Command · Copy Session ID · Show in Finder · `⌃X` Delete Session (with confirmation, files go to the Trash).
- On a project: **Delete All Sessions in Project** (`⌃X`, with confirmation).

Deleting removes every local trace of a session — transcript, subagent transcripts, file snapshots, index and history entries — so the tool's own session list stays consistent.

## Requirements

- macOS.
- At least one of opencode, Codex CLI or Claude Code, installed and used at least once.
- To resume sessions: [Ghostty](https://ghostty.org) 1.3+ (default), Terminal, or iTerm — pick one in preferences.

## Preferences

- **Terminal** — app used by *Resume in Terminal*.
- **Editor** — app used by *Open Project in …* (Zed, VS Code, Cursor, …). The action is hidden until set.
- **Max Sessions Per Project** — display cap per project (default `100`).
- **opencode / codex / claude Path** — only needed if a binary is installed somewhere unusual. By default Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`), `~/.local/bin`, `~/.npm-global/bin`, `~/.opencode/bin`, `~/.bun/bin` and `~/.volta/bin` are searched.
- **opencode Data Directory / Codex Home / Claude Config Directory** — set these if you use `XDG_DATA_HOME`, `CODEX_HOME` or `CLAUDE_CONFIG_DIR`. Raycast does not see your shell environment.

## How it works

- **opencode** — sessions, messages and parts are read straight from opencode's SQLite store (`sqlite3 -readonly`), which is ~40× faster than shelling out to `opencode export`. The per-session diff comes from `storage/session_diff/<id>.json`. Deleting uses `opencode session delete`.
- **Codex** — titles come from `session_index.jsonl`; the working directory from each rollout's `session_meta` line (only the first line is read, rollouts can be hundreds of MB). Subagent threads are hidden. Deleting trashes the rollout (and its subagent rollouts) and drops the session from the index, `history.jsonl` and `thread_history_1.sqlite`.
- **Claude Code** — only the first and last 128 KB of each transcript are read for the list (working directory, latest AI title, "is this an empty shell"). Injected `<system-reminder>` / slash-command messages are hidden from previews.

Tested with opencode 1.18, Codex CLI 0.153 and Claude Code 2.1. The on-disk formats are those tools' internal state and may change between versions.

## Development

```bash
npm install
npm run dev      # installs into Raycast; persists after you stop it
npm run build    # typecheck + distribution build
npm run lint     # eslint + prettier
```

## License

MIT
