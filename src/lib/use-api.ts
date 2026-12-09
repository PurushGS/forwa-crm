"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

type Entry = { data?: unknown; error?: Error; promise?: Promise<unknown>; at: number; version: number; listeners: Set<() => void> };

// Tiny stale-while-revalidate cache keyed by string. Enough for this app; no extra dependency.
const cache = new Map<string, Entry>();

function entry(key: string): Entry {
  let e = cache.get(key);
  if (!e) {
    e = { at: 0, version: 0, listeners: new Set() };
    cache.set(key, e);
  }
  return e;
}

function notify(e: Entry) {
  e.version++;
  for (const l of e.listeners) l();
}

async function load<T>(key: string, fetcher: () => Promise<T>) {
  const e = entry(key);
  if (e.promise) return e.promise as Promise<T>;
  const p = fetcher()
    .then((data) => {
      e.data = data;
      e.error = undefined;
      return data;
    })
    .catch((err: Error) => {
      e.error = err;
      throw err;
    })
    .finally(() => {
      e.promise = undefined;
      e.at = Date.now();
      notify(e);
    });
  e.promise = p;
  notify(e);
  return p;
}

/** Revalidate every cached key that starts with `prefix`. */
export function invalidate(prefix: string) {
  for (const [key, e] of cache) {
    if (key.startsWith(prefix)) {
      e.at = 0;
      notify(e);
    }
  }
}

/** Optimistically replace cached data for a key. */
export function mutateCache<T>(key: string, updater: (prev: T | undefined) => T | undefined) {
  const e = entry(key);
  e.data = updater(e.data as T | undefined);
  notify(e);
}

const STALE_MS = 15_000;

export function useApi<T>(key: string | null, fetcher: () => Promise<T>) {
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const subscribe = useCallback(
    (cb: () => void) => {
      if (!key) return () => {};
      const e = entry(key);
      e.listeners.add(cb);
      return () => e.listeners.delete(cb);
    },
    [key],
  );
  // Every notify bumps the entry version, so any change (load, error, optimistic write) re-renders.
  const getSnapshot = useCallback(() => (key ? entry(key).version : -1), [key]);
  useSyncExternalStore(subscribe, getSnapshot, () => -1);

  const e = key ? entry(key) : undefined;

  useEffect(() => {
    if (!key) return;
    const cur = entry(key);
    if (!cur.promise && Date.now() - cur.at > STALE_MS) load(key, () => fetcherRef.current()).catch(() => {});
  });

  const reload = useCallback(() => {
    if (!key) return Promise.resolve(undefined as T | undefined);
    return load(key, () => fetcherRef.current()).catch(() => undefined) as Promise<T | undefined>;
  }, [key]);

  return {
    data: e?.data as T | undefined,
    error: e?.error,
    loading: !!e && e.data === undefined && !e.error,
    validating: !!e?.promise,
    reload,
  };
}
