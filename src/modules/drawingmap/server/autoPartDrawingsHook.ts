// Backlog 1.9 (Puja 08/09-12-2026): the one-line hook the save code calls AFTER its transaction has committed
// (indent issued, PO placed on indent lines, lot allocation rebuilt, stock allocated / approved / reserved, BOM
// confirmed, RM received). It only says what happened; which orders run is decided by autoPdTargets (pure), the run
// itself (autoPartDrawings.ts, same rules as PART_DRAWINGS_1012) goes after the response (Next `after`), or in the
// background outside a request (scheduler / scripts). Never throws and never waits: a failure cannot break the save.
import 'server-only';
import { after } from 'next/server';
import { autoPdTargets, type AutoPdEvent } from '@/lib/drawingmap/autoPartDrawings';

/** Hook event: a pure event, or PO placed on these indent lines (their orders are read after the save). */
export type AutoPdHookEvent = AutoPdEvent | { kind: 'PO_PLACED_LINES'; indentLineIds: number[] };

async function work(e: AutoPdHookEvent): Promise<void> {
  const m = await import('./autoPartDrawings');
  const ev: AutoPdEvent = e.kind === 'PO_PLACED_LINES' ? { kind: 'PO_PLACED', lines: await m.poLineFacts(e.indentLineIds) } : e;
  const { trigger, orderIds } = autoPdTargets(ev);
  if (orderIds.length) await m.enqueueAutoPartDrawings(orderIds, trigger);
}

/** Missing part drawings of the order(s) of this event, generated in the background (see the header). */
export function autoPartDrawingsOnEvent(e: AutoPdHookEvent): void {
  const run = () => work(e).catch((err) => console.error('[auto part drawings] hook', e.kind, err));
  try {
    after(run);
  } catch {
    // Outside a request (scheduler, scripts): in the background.
    void run();
  }
}
