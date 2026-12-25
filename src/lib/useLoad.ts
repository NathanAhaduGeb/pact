import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { friendlyError } from './supabase';

// Runs fn whenever the app comes back from the background. Returns the clean-up.
// (iOS also goes "inactive" for a glance at Control Center; that doesn't count.)
export function onReturn(fn: () => void): () => void {
  let away = false;
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'background') away = true;
    else if (state === 'active' && away) {
      away = false;
      fn();
    }
  });
  return () => sub.remove();
}

// Loads data when a screen gains focus or the app comes back to it, and on demand via reload().
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  const latest = useRef(0);
  useLayoutEffect(() => {
    loaderRef.current = loader;
  });

  const reload = useCallback(async () => {
    // Only the newest load may set state, so a slow older response can't overwrite fresher data.
    const n = ++latest.current;
    try {
      const next = await loaderRef.current();
      if (n !== latest.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (n !== latest.current) return;
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      if (n === latest.current) setLoading(false);
    }
  }, []);

  // When the inputs change (a different id, a new day), load again. Not on mount: the focus
  // effect below already does the first load, and both would fetch the same thing twice.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    reload();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useFocusEffect(
    useCallback(() => {
      reload();
      return onReturn(reload);
    }, [reload]),
  );

  return { data, error, loading, reload, setData };
}

// Re-renders every `ms` so countdowns stay current.
export function useNow(ms = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    const off = onReturn(() => setNow(Date.now()));
    return () => {
      clearInterval(t);
      off();
    };
  }, [ms]);
  return now;
}

// Unwraps a Supabase rpc/select call into data or a thrown error.
export async function must<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(friendlyError(error));
  return data as T;
}
