export const isPresent = <T>(x: T | null | undefined): x is T => x != null;

export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);
