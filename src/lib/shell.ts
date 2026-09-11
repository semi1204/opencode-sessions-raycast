import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { prefs } from "./prefs";

export const execFileAsync = promisify(execFile);

export const SQLITE = "/usr/bin/sqlite3";
const OSASCRIPT = "/usr/bin/osascript";

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

// `open -na Ghostty --args … -e …` is unreliable: -n spawns a second app
// instance and its args never reach a running Ghostty, so the working directory
// is ignored and macOS state-restoration duplicates tabs. Ghostty 1.3+ exposes a
// scripting API — create one new window in the RUNNING instance with the correct
// cwd and command instead. Ghostty takes the command verbatim (no shell), so it
// is passed unquoted.
const GHOSTTY = `on run argv
  set d to item 1 of argv
  set c to item 2 of argv
  tell application "Ghostty"
    set cfg to new surface configuration
    set initial working directory of cfg to d
    set command of cfg to c
    set win to new window with configuration cfg
    activate window win
  end tell
end run`;

// Terminal and iTerm run the command through the user's shell.
const TERMINAL = `on run argv
  set d to item 1 of argv
  set c to item 2 of argv
  tell application "Terminal"
    activate
    do script "cd " & quoted form of d & " && " & c
  end tell
end run`;

const ITERM = `on run argv
  set d to item 1 of argv
  set c to item 2 of argv
  tell application "iTerm"
    activate
    set w to (create window with default profile)
    tell current session of w to write text ("cd " & quoted form of d & " && " & c)
  end tell
end run`;

const TERMINALS = {
  ghostty: { script: GHOSTTY, quote: false },
  terminal: { script: TERMINAL, quote: true },
  iterm: { script: ITERM, quote: true },
} as const;

export type TerminalApp = keyof typeof TERMINALS;

// Open a new window of the preferred terminal in `dir` running `bin args…`.
export async function openInTerminal(
  dir: string,
  bin: string,
  args: string[],
): Promise<void> {
  const { script, quote } =
    TERMINALS[prefs().terminalApp as TerminalApp] ?? TERMINALS.ghostty;
  const command = [bin, ...args]
    .map((a) => (quote ? shellQuote(a) : a))
    .join(" ");
  await execFileAsync(OSASCRIPT, ["-e", script, dir, command]);
}
