import { promises as fsp } from "node:fs";

// Phase 1: expand paths and check file existence
// Phase 2: move session files safely to Trash

const isEnoent = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException).code === "ENOENT";

export const exists = (path: string): Promise<boolean> =>
  fsp.access(path).then(
    () => true,
    () => false,
  );

export const onlyExisting = async (paths: string[]): Promise<string[]> =>
  (
    await Promise.all(paths.map(async (p) => ((await exists(p)) ? [p] : [])))
  ).flat();

export const firstExisting = async (paths: string[]): Promise<string | null> =>
  (await onlyExisting(paths))[0] ?? null;

// Promise.all over thousands of files opens thousands of descriptors at once;
// run `fn` with at most `limit` in flight (workers share one iterator).
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [i, item] of queue) results[i] = await fn(item);
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

// Missing files/dirs are a normal state (nothing recorded yet); anything else
// is a real error and propagates.
export const readTextIfExists = (file: string): Promise<string | null> =>
  fsp.readFile(file, "utf8").catch((err) => {
    if (isEnoent(err)) return null;
    throw err;
  });

export const listDirIfExists = (dir: string) =>
  fsp.readdir(dir, { withFileTypes: true }).catch((err) => {
    if (isEnoent(err)) return [];
    throw err;
  });

export const parseJson = <T>(line: string): T | null => {
  try {
    return JSON.parse(line) as T;
  } catch {
    return null;
  }
};

// Lines that don't parse are dropped: partial writes and log noise are normal.
export const parseJsonl = <T>(raw: string): T[] =>
  raw
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => parseJson<T>(line))
    .filter(isPresentLine);

const isPresentLine = <T>(x: T | null): x is T => x !== null;

export async function readBytes(
  file: string,
  position: number,
  length: number,
): Promise<Buffer> {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, position);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// First line of a file without reading the rest (rollouts can be 100MB+).
export async function readFirstLine(
  file: string,
  chunk = 64 * 1024,
): Promise<string> {
  const buf = await readBytes(file, 0, chunk);
  const nl = buf.indexOf(10);
  if (nl !== -1) return buf.subarray(0, nl).toString("utf8");
  return buf.length < chunk
    ? buf.toString("utf8")
    : readFirstLine(file, chunk * 2);
}

// Rewrite a jsonl file keeping only the lines `keep` accepts. Lines that don't
// parse are kept — never destroy data we can't read. Written via a temp file +
// rename so a crash (or the owning tool writing concurrently) never leaves a
// half-written file behind.
export async function filterJsonlFile(
  file: string,
  keep: (obj: Record<string, unknown>) => boolean,
): Promise<void> {
  const raw = await readTextIfExists(file);
  if (raw === null) return;
  const kept = raw.split("\n").filter((line) => {
    if (!line.trim()) return false;
    const obj = parseJson<Record<string, unknown>>(line);
    return obj === null || keep(obj);
  });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, kept.map((l) => l + "\n").join(""));
  await fsp.rename(tmp, file);
}
