import { useCallback, useEffect, useRef, useState } from 'react';
import { AntApp } from '../components/ui';

/** Loads data, and keeps refreshing it if an interval is given. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = [], everyMs?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef(load);
  latest.current = load;
  const asked = useRef(0);

  const reload = useCallback(async () => {
    // Only the newest request may update the screen.
    const mine = ++asked.current;
    try {
      const result = await latest.current();
      if (mine === asked.current) {
        setData(result);
        setError('');
      }
    } catch (err) {
      if (mine === asked.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    setData(undefined);
    // The next refresh is timed from when the last one finished, so a slow
    // answer is never overtaken by the following request.
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      await reload();
      if (everyMs && !stopped) timer = setTimeout(tick, everyMs);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [...deps, everyMs]);

  return { data, error, loading, reload };
}

/** Runs a button action, showing a spinner and a message for success or failure. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const { message } = AntApp.useApp();
  async function act(fn: () => Promise<unknown>, success?: string) {
    setBusy(true);
    try {
      await fn();
      if (success) message.success(success);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, act };
}
