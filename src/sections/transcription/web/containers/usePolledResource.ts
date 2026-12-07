import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../../../web/api/http.ts";

export const POLL_INTERVAL_MS = 3000;

/** Calls `callback` every `intervalMs` until the returned function is called. */
export type Scheduler = (callback: () => void, intervalMs: number) => () => void;

export const intervalScheduler: Scheduler = (callback, intervalMs) => {
  const timer = setInterval(callback, intervalMs);
  return () => clearInterval(timer);
};

export interface PolledResource<Value> {
  /** Null until the first load answers. */
  value: Value | null;
  /** Why the latest load failed, or null when it succeeded. */
  error: string | null;
  refresh(): Promise<void>;
  /** Use a value the server just returned instead of loading it again. */
  replace(value: Value): void;
}

/**
 * Loads a value from the server and reloads it every 3 seconds while
 * `keepsChanging` says the server is still working on it. Only the answer to
 * the latest request is used, and nothing runs after the component goes away.
 *
 * `load` must keep its identity between renders (wrap it in `useCallback`).
 */
export function usePolledResource<Value>(
  load: () => Promise<Value>,
  keepsChanging: (value: Value) => boolean,
  schedule: Scheduler,
): PolledResource<Value> {
  const [value, setValue] = useState<Value | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const loaded = await load();
      if (request !== latestRequest.current) return;
      setValue(loaded);
      setError(null);
    } catch (failure) {
      if (request === latestRequest.current) setError(errorMessage(failure));
    }
  }, [load]);

  const replace = useCallback((replacement: Value) => {
    latestRequest.current++;
    setValue(replacement);
    setError(null);
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      latestRequest.current++;
    };
  }, [refresh]);

  const polling = value !== null && keepsChanging(value);
  useEffect(() => {
    if (!polling) return;
    return schedule(() => void refresh(), POLL_INTERVAL_MS);
  }, [polling, refresh, schedule]);

  return { value, error, refresh, replace };
}
