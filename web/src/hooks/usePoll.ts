import { useCallback, useEffect, useState } from "react";
import { getJson } from "../api";

/** Loads a JSON endpoint and reloads it every few seconds while the screen is open. */
export function usePoll<T>(path: string, everyMs = 10_000): { data: T | undefined; receivedAt: number; error: boolean; reload: () => void } {
  const [state, setState] = useState<{ data?: T; receivedAt: number }>({ receivedAt: 0 });
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getJson<T>(path)
        .then((value) => {
          if (!alive) return;
          setState({ data: value, receivedAt: Date.now() });
          setError(false);
        })
        .catch(() => alive && setError(true));
    void load();
    const timer = window.setInterval(load, everyMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [path, everyMs, tick]);

  return { data: state.data, receivedAt: state.receivedAt, error, reload };
}

/** Seconds since an instant, ticking every second; `offsetMs` lines the browser clock up with the server's. */
export function useElapsed(since: string | undefined, offsetMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!since) return 0;
  return Math.max(0, Math.round((now + offsetMs - Date.parse(since)) / 1000));
}

export const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
