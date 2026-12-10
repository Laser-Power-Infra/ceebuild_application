'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NO_CUT_FILTER, cutFilterOn, readCutFilter, withCutFilter, type CutFilter } from '@/lib/factory/cutFilter';

/**
 * Section / cut-length filter of a client cutting list (Puja 10-12-2026): its own state (the list filters at once, in
 * memory) and the same fsec / flen in the URL, so the filter carries to the other cutting screens and survives a reload.
 *
 * - `initial`: the filter the server page read from the URL (no flash); without it the URL is read after mount.
 * - `server`: the page also has server-drawn lists on the same filter – the URL change goes through the router so they
 *   are drawn again (client state such as the plan date is kept); else only the address bar is updated.
 */
export function useCutFilter(initial?: CutFilter | null, server = false): [CutFilter, (f: CutFilter) => void] {
  const router = useRouter();
  const [f, setF] = useState<CutFilter>(initial ?? NO_CUT_FILTER);
  useEffect(() => {
    if (initial) return;
    const sp = new URLSearchParams(window.location.search);
    const x = readCutFilter({ fsec: sp.get('fsec'), flen: sp.get('flen') });
    if (cutFilterOn(x)) setF(x);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = useCallback(
    (x: CutFilter) => {
      setF(x);
      const next = withCutFilter(`${window.location.pathname}${window.location.search}${window.location.hash}`, x);
      if (server) router.replace(next, { scroll: false });
      else window.history.replaceState(window.history.state, '', next);
    },
    [router, server],
  );
  return [f, set];
}
