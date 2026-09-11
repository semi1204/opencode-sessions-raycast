import { getPreferenceValues } from "@raycast/api";
import { homedir } from "node:os";
import { join } from "node:path";
import { exists, firstExisting } from "./files";

// Raycast launches extensions without the user's shell PATH, so binaries must
// be located explicitly: an optional preference first, then the places the
// official installers and package managers put things.
const BIN_DIRS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  join(homedir(), ".local/bin"),
  join(homedir(), ".npm-global/bin"),
  join(homedir(), ".opencode/bin"),
  join(homedir(), ".bun/bin"),
  join(homedir(), ".volta/bin"),
];

export const prefs = () => getPreferenceValues<Preferences>();

export async function resolveBinary(
  name: string,
  override: string | undefined,
): Promise<string> {
  const custom = override?.trim();
  if (custom) {
    if (await exists(custom)) return custom;
    throw new Error(
      `${custom} not found — check the "${name} Path" preference`,
    );
  }
  const found = await firstExisting(BIN_DIRS.map((d) => join(d, name)));
  if (!found)
    throw new Error(
      `${name} not found in ${BIN_DIRS.join(", ")} — set its path in the extension preferences`,
    );
  return found;
}

// Tools honor an env var for their data directory (CLAUDE_CONFIG_DIR,
// CODEX_HOME, XDG_DATA_HOME); Raycast can't see it, so expose it as a
// preference and fall back to the documented default.
export const dataDir = (
  override: string | undefined,
  fallback: string,
): string => override?.trim() || fallback;
