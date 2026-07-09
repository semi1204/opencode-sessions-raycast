import { useEffect, useState } from "react";
import {
  exportSession,
  readSessionDiff,
  type ExportData,
  type FileDiff,
} from "./opencode";

export function useSession(id: string) {
  const [data, setData] = useState<ExportData | undefined>();
  const [diff, setDiff] = useState<FileDiff[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(undefined);
    Promise.all([exportSession(id), readSessionDiff(id)])
      .then(([e, d]) => {
        if (cancelled) return;
        setData(e);
        setDiff(d);
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return { data, diff, isLoading, error };
}
