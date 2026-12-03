import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * Loads and refreshes every `ms` only while the tab is visible (Page Visibility API);
 * reloads when returning to the foreground and on a push. The ESP32 uploads every ~60 s,
 * so intervals of 30 s or more are enough and save D1 rows_read.
 */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const load = async () => {
    try {
      setData(await fnRef.current());
      setError(null);
    } catch (e) {
      setError(e);
    }
  };
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), ms);
    const vis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', vis);
    const msg = (e: MessageEvent) => e.data?.type === 'push' && load();
    navigator.serviceWorker?.addEventListener('message', msg);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      navigator.serviceWorker?.removeEventListener('message', msg);
    };
  }, deps);
  return { data, error, reload: load };
}
