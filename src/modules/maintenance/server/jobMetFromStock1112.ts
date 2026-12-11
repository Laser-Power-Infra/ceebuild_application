// MET_FROM_STOCK_1112 (rule 237, Puja 11-12-2026: "Those indents met from stock will be auto allocated and issued
// production planning for the same"; drafts are never offered stock – ISSUED indents only). Run once for the orders whose
// primary RM indent is already ISSUED:
//  - allocation: their Start-from-stock requests of indent creation still PENDING (rule 224 sent them to Puja wholesale)
//    are decided by the met-from-stock rule – every line clear = approved by "Auto (rule)" through the same approve path
//    (in Puja's review: not OK = stock back); else the reasons are written on the request and it stays pending.
//  - production planning: cutting jobs re-planned, cards on the bars allocated to the order (store rows reserved to it,
//    received bars given to it) for its open pieces, released through the normal release path only when every gate
//    passes (Satya's validation, machine, approved drawing, drawing validation) – else Draft with the reason.
//  dry run = what would be allocated / planned per order; apply = do it. Undo: allocations per request in Puja's review;
//  the draft met-from-stock plans the run made (no production entered) are discarded.
import type { AuthUser } from '@/lib/auth/server';
import { MFS_JOB } from '@/lib/rm/metFromStock';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const MET_FROM_STOCK_LABEL = `${MFS_JOB} – met from stock on issued RM indents (rule 237, Puja 11-12-2026): for every live order with an ISSUED primary indent, its pending Start-from-stock requests of indent creation are decided by the rule (clear = approved by "Auto (rule)", in Puja's review; UPCL-earmarked / kept / galvanised / not open / wastage above stock_assign_auto_max_scrap_pct / stock no longer free = stay pending with reasons) and the pieces met from stock are put on production planning (cutting jobs + order-wise cards on the allocated bars, next working day, released only when every gate passes). Dry run = per order what would be allocated / planned; apply = do it. Drafts are never touched.`;

export async function runMetFromStock1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { decidePendingAllocation } = await import('@/modules/rm/server/metFromStock');
  const { ordersWithIssuedIndent, planMetFromStock } = await import('@/modules/production/server/metFromStock');
  const actor = (user ? { id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } : { id: 0, name: 'Maintenance (dry run)', username: 'maintenance', role: 'Admin' }) as unknown as AuthUser;
  const orders = await ordersWithIssuedIndent();
  const ids = orders.map((o) => o.id);
  const pending = ids.length
    ? (await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ALLOCATION', status: 'PENDING', orderId: { in: ids } }, select: { id: true, orderId: true, payload: true }, orderBy: { id: 'asc' } })).filter((r) => {
        const p = (r.payload ?? {}) as Record<string, unknown>;
        return p.stockFirst === 'INDENT';
      })
    : [];
  const alloc: Record<string, unknown>[] = [];
  let auto = 0;
  for (const r of pending) {
    try {
      const d = await decidePendingAllocation(r.id, { apply });
      if (d.decision === 'AUTO') auto++;
      alloc.push({ 'PO no.': d.poNumber, Request: `#${d.requestId}`, Stock: d.what, Decision: d.decision === 'AUTO' ? (apply ? (d.applied ? 'Allocated by rule (in Puja’s review)' : 'Auto – not applied') : 'Would allocate by rule') : d.decision === 'GONE' ? 'Stays pending – stock no longer free' : 'Stays pending – Puja decides', Reasons: d.reasons, Result: d.result ?? '' });
    } catch (e) {
      alloc.push({ 'PO no.': orders.find((o) => o.id === r.orderId)?.poNumber ?? '–', Request: `#${r.id}`, Stock: '–', Decision: 'Stays pending', Reasons: `Check failed: ${(e as Error).message}`, Result: '' });
    }
  }

  const perOrder: Record<string, unknown>[] = [];
  const cards: Record<string, unknown>[] = [];
  const bars: Record<string, unknown>[] = [];
  let made = 0;
  let released = 0;
  let held = 0;
  for (const o of orders) {
    try {
      const r = await planMetFromStock(o.id, actor, { dry: !apply });
      made += r.newCards.length;
      for (const b of r.bars) bars.push({ 'PO no.': o.poNumber, Indent: o.indentNo, Section: b.section, 'Length mm': b.lengthMm, 'Bars given': b.given, 'Bars to plan now': b.toPlan, Sources: b.sources, Note: b.note ?? '' });
      for (const c of [...r.newCards.filter((x) => x.status === 'Would make'), ...r.cards]) {
        if (c.status === 'Released') released++;
        if (c.status.startsWith('Draft')) held++;
        cards.push({ 'PO no.': o.poNumber, Plan: c.plan, Card: c.card, Section: c.section, 'Bar mm': c.barLengthMm, Bars: c.bars, Pcs: c.pcs, Status: c.status, 'Gate / source': c.reasons });
      }
      perOrder.push({ 'PO no.': o.poNumber, Indent: o.indentNo, 'Cutting jobs': r.jobs ?? '', 'New cards': r.newCards.length, 'Cut pieces from stock (booked as cut)': r.cutPieces, 'Held marks (drawing)': r.heldMarks.join(', '), Notes: r.notes.join(' | ') });
    } catch (e) {
      perOrder.push({ 'PO no.': o.poNumber, Indent: o.indentNo, 'Cutting jobs': '', 'New cards': 0, Notes: `Failed: ${(e as Error).message}` });
    }
  }
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – allocated by rule + cutting jobs / cards made, release tried through the gates' : 'Dry run – nothing saved' },
      { Item: 'Orders with an issued primary indent', Value: orders.length },
      { Item: 'Pending Start-from-stock requests (indent creation)', Value: pending.length },
      { Item: apply ? 'Allocated by rule' : 'Would allocate by rule', Value: auto },
      { Item: 'Stay pending for Puja', Value: pending.length - auto },
      { Item: apply ? 'Cards made' : 'Cards that would be made', Value: made },
      { Item: 'Met-from-stock cards released', Value: released },
      { Item: 'Met-from-stock cards Draft (gate reason shown)', Value: held },
      { Item: 'Rule', Value: 'Clear = stock still free, pieces within the open qty, wastage ≤ plan_settings.stock_assign_auto_max_scrap_pct, live order with validated BOM, no supply hold, not UPCL-earmarked / kept, not a galvanised part. Release only when Satya validated every card, every operation has a machine, the approved drawing is there (or the Admin card override) and the drawings are validated – never overridden by the job.' },
      { Item: 'Undo', Value: 'Allocations: per request in Puja’s review (Approval requests › Auto › Review: not OK = stock back). Draft met-from-stock plans made by the run (no production entered): discarded by Undo.' },
    ],
    Allocation: alloc,
    Orders: perOrder,
    Bars: bars,
    Cards: cards,
  };
}

/** Undo: the draft met-from-stock plans the run made (no production entered on them) are discarded. */
export async function undoMetFromStock1112(runUser: string, user: AuthUser): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const { dropDraftMfsPlans } = await import('@/modules/production/server/metFromStock');
  const { parseMfsMarker } = await import('@/lib/rm/metFromStock');
  const plans = await prisma.dailyPlan.findMany({ where: { status: 'DRAFT', createdBy: runUser, note: { contains: '[MFS o=' } }, select: { note: true } });
  const orderIds = [...new Set(plans.map((p) => parseMfsMarker(p.note)).filter((x): x is number => !!x))];
  const out: string[] = [];
  for (const id of orderIds) out.push(...(await dropDraftMfsPlans(id, user, { createdBy: runUser })));
  return out.length ? out : ['No draft met-from-stock plan of the run to discard (released plans stay – close them on Daily plan).'];
}
