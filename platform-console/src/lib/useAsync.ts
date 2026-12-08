import { useCallback, useEffect, useState } from "react";
import { reportCaught } from "./error-reporting";

export type AsyncState<T> = {
  data: T | null;
  error: Error | null;
  loading: boolean;
  reload: () => void;
};

// Minimal load-once-with-reload hook. `deps` re-runs the loader (e.g. a slug).
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);

  const run = useCallback(() => {
    let live = true;
    setLoading(true);
    setError(null);
    loader()
      .then((d) => live && setData(d))
      .catch((e) => {
        // Reported whether or not the screen is still mounted: the failure
        // happened either way. Only failures on our side are sent.
        reportCaught(e, "useAsync");
        if (live) setError(e instanceof Error ? e : new Error(String(e)));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(run, [run]);
  const reload = useCallback(() => { run(); }, [run]);

  return { data, error, loading, reload };
}
