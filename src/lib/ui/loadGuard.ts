// A tab that loads through a server action must never spin forever (Puja 09-12-2026: order "PO AWAITED –
// ADV-33SETS" › Drawings & mapping stayed at "Loading the item mapping…"). A server action that throws on the way
// (server restarted / new version deployed while the page was open, proxy time-out, a response the browser cannot
// read) rejects the promise instead of returning { success: false } – the tab then kept its spinner and showed no
// error. guardedLoad turns every outcome into a result with a message the user can act on.
// Pure (no React / server imports) – tests/order29Drawings.test.ts. Rule book R194 names this file.

export type LoadResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Default wait before a tab says the server did not answer (ms). */
export const LOAD_TIMEOUT_MS = 90_000;

export async function guardedLoad<T>(
  fn: () => Promise<{ success: true; data: T } | { success: false; error: string } | null | undefined>,
  opts: { timeoutMs?: number; what?: string } = {},
): Promise<LoadResult<T>> {
  const what = opts.what ?? 'this tab';
  const ms = opts.timeoutMs ?? LOAD_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), ms);
  });
  try {
    const r = await Promise.race([fn(), timeout]);
    if (r === 'TIMEOUT') return { ok: false, error: `The server did not answer within ${Math.round(ms / 1000)} s while loading ${what}. Press Retry; if it happens again, reload the page.` };
    if (!r || typeof r !== 'object' || !('success' in r)) return { ok: false, error: `No answer from the server for ${what} (the app may have been updated) – reload the page.` };
    if (!r.success) return { ok: false, error: r.error || `Could not load ${what}.` };
    return { ok: true, data: r.data };
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : String(e ?? '');
    return { ok: false, error: `Could not load ${what}${msg ? ` – ${msg}` : ''}. Reload the page and try again.` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
