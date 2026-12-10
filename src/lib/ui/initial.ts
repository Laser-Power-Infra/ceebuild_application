import { useEffect, useRef } from 'react';
import type { ActionResult } from '@/lib/actionResult';

// First page data is read on the server (page.tsx calls the read actions) and handed to the client screen as
// `initial`, so the screen paints with its data instead of fetching after it loads. Reloads stay as they were.

/** Data of a server-read result, else `d` (nothing passed / the read failed). */
export const okOr = <T, D>(r: ActionResult<T> | undefined, d: D): T | D => (r?.success ? r.data : d);

/** Error text of a server-read result ('' when fine or nothing passed). */
export const errOf = (r: ActionResult<unknown> | undefined) => (r && !r.success ? r.error : '');

// Browser Back / Forward re-shows a page from the browser's copy, so its `initial` is the data of the earlier visit
// (a row saved since would be missing). The screen then reloads on mount, as it did before the server read.
let lastTraverse = 0;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => (lastTraverse = Date.now()));

/** Every server read in `initial` succeeded (one result, or an object of results; other values ignored). */
const allOk = (initial: unknown): boolean => {
  if (!initial || typeof initial !== 'object') return false;
  if ('success' in initial) return initial.success === true;
  return Object.values(initial).every((v) => !v || typeof v !== 'object' || !('success' in v) || v.success === true);
};

/**
 * True when the server sent `initial` with this page load / menu click and every read in it succeeded; false after
 * Back / Forward, when absent, or when a read failed (the screen then loads by itself and retries that read).
 */
export const isFresh = (initial: unknown) => allOk(initial) && Date.now() - lastTraverse > 2000;

/** Runs `load` when it changes (date / filter); the first run is skipped when the server just sent the data. */
export function useLoadEffect(load: () => unknown, initial: unknown) {
  const skip = useRef(isFresh(initial));
  useEffect(() => {
    if (skip.current) {
      skip.current = false;
      return;
    }
    void load();
  }, [load]);
}
