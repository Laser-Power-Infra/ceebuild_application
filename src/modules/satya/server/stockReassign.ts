import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { getPlanSettings } from '@/modules/settings/server';
import { assignedOrderId } from '@/lib/stores/stockReservation';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { applyStockAssign, assignCandidates, autoAssignFreeStock, heldStockIds, type AutoAssignRow } from '@/modules/satya/server/assign';
import { execSettings } from '@/modules/orderExec/server/common';
import { barsNeeded, scrapOnBar } from '@/lib/stores/barsNeeded';

// Rule 286 (Puja 21-12-2026: "agr koi stock available h jiska cutting ni hua wo ho skta h reassign and auto assign agr
// usse wastage reduce hoti ho to" / "wo bhi auto hoga kyunki cutting sheet daily bn rhi h"): every working day before
// the 6 am cutting review, (1) free store stock is auto-assigned at the lowest scrap and (2) an uncut bar assigned to an
// order moves to the open order that cuts it with less scrap – always when its own order no longer needs it, and also
// when it still needs it but would waste more on it (Puja: "wastage reduce hogi, plan betterise"; the order's need goes
// back to its plan / indent). Only scrap at or below exec_settings STOCK_REASSIGN_MAX_SCRAP_PCT (2 %). A bar on the day's
// cutting card (job planned for today or earlier and not closed, or a card started) is never changed.

export interface ReassignRow {
  stockId: number;
  section: string;
  lengthMm: number;
  fromOrder: string;
  bars: number;
  toOrder: string | null;
  scrapPct: number | null;
  note: string;
}

/** Uncut assigned bars moved to the order that cuts them with less scrap (dry = the same list, nothing saved). */
export async function reassignSurplusStock(admin: AuthUser, opts: { dry: boolean; maxScrapPct: number }): Promise<ReassignRow[]> {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [held, ps, rows, jobRows] = await Promise.all([
    heldStockIds().then((x) => new Set(x)),
    getPlanSettings(),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, reservedIndentNo: { endsWith: '-STOCK' } }, orderBy: { id: 'asc' } }),
    prisma.productionJob.findMany({ where: { sourceType: 'STOCK', sourceId: { not: null } }, select: { sourceId: true, plannedDate: true, cards: { select: { status: true } } } }),
  ]);
  // On the day's cutting card: planned for today (or earlier, still open) or a card already started.
  const onCard = new Set(
    jobRows.filter((j) => j.cards.some((c) => c.status === 'IN_PROGRESS') || (j.plannedDate && j.plannedDate.toISOString().slice(0, 10) <= today)).map((j) => j.sourceId),
  );
  const { orderOpenFacts, openNeeds } = await import('@/modules/production/server/openNeed');
  const facts = await orderOpenFacts();
  const out: ReassignRow[] = [];
  for (const s of rows) {
    const from = assignedOrderId(s.reservedIndentNo);
    if (!from || held.has(s.id) || onCard.has(s.id)) continue;
    const base = { stockId: s.id, section: s.section, lengthMm: s.lengthMm, fromOrder: worksOrderNo(from) };
    const { lines, notLive } = await openNeeds({ sectionKey: s.sectionKey, excludeStockIds: [s.id], facts }).catch(() => ({ lines: [], notLive: [] }));
    const live = !notLive.some((o) => o.orderId === from);
    const own = lines.filter((l) => l.orderId === from && l.sectionKey === s.sectionKey).map((l) => ({ len: l.lengthMm, open: Math.max(0, l.need.open) }));
    const need = live ? barsNeeded(own, s.lengthMm, ps.endAllowanceMm, ps.kerfMm, s.qty) : 0;
    const ownScrap = need > 0 ? scrapOnBar(own, s.lengthMm, ps.endAllowanceMm, ps.kerfMm) : null;
    const { candidates } = await assignCandidates(s.id, { facts }).catch(() => ({ candidates: [] }));
    const surplus = s.qty - need;
    // Surplus bars: any open order within the cap. Bars the order still needs: only to an order that wastes less.
    const c = candidates.find((x) => x.scrapPct <= opts.maxScrapPct && (surplus > 0 || (ownScrap !== null && x.scrapPct < ownScrap)));
    if (!c) {
      if (surplus > 0) out.push({ ...base, bars: surplus, toOrder: null, scrapPct: candidates[0]?.scrapPct ?? null, note: candidates.length ? `Not needed by ${base.fromOrder}; best use ${candidates[0].scrapPct} % scrap is above ${opts.maxScrapPct} % – stays` : `Not needed by ${base.fromOrder}; no open order uses it – stays` });
      continue;
    }
    const movable = surplus > 0 && !(ownScrap !== null && c.scrapPct < ownScrap) ? surplus : s.qty;
    const bars = Math.min(movable, Math.ceil(c.openPcs / c.piecesPerBar));
    const why = !live ? `${base.fromOrder} not live` : surplus > 0 && movable === surplus ? `not needed by ${base.fromOrder}` : `${c.scrapPct} % scrap vs ${ownScrap} % on ${base.fromOrder}`;
    let note = `Will move – ${why}`;
    if (!opts.dry) {
      note = await applyStockAssign(c.orderId, { stockId: s.id, fromIndent: s.reservedIndentNo, pcs: bars }, `Auto-reassign of uncut stock, ${why} (rule 286, Puja 21-12-2026)`, admin).catch((e: Error) => `Not moved: ${e.message}`);
      if (!/^Not moved/.test(note) && live) {
        // The order that gave the bars gets its plan refreshed (its need goes back to its plan / indent).
        const { generateProductionPlan } = await import('@/modules/production/server/jobs');
        await generateProductionPlan(from, admin, 'INCREMENTAL').catch(() => null);
      }
    }
    out.push({ ...base, bars, toOrder: worksOrderNo(c.orderId), scrapPct: c.scrapPct, note });
  }
  return out;
}

/**
 * Free cut pieces -> open marks (Puja 23-12-2026 "auto-assign mein cut pieces – krdo"): the match of Start from stock (same
 * section, grade, length; finished parts only to their own mark; held / keep-for / unsettled old pieces never), booked
 * through the same request, approved by its rule. An order whose earlier request is still open is left alone.
 */
export async function assignCutPieces(admin: AuthUser): Promise<{ pcs: number; orders: number; notes: string[] }> {
  const { computeOpenStock, raiseAllocationRequest } = await import('./openStock');
  const mine = (await computeOpenStock()).allocations.filter((a) => a.sourceKind === 'CUT_PIECE');
  const out = { pcs: 0, orders: 0, notes: [] as string[] };
  for (const orderId of [...new Set(mine.map((a) => a.orderId))]) {
    if (await prisma.stockAllocation.findFirst({ where: { orderId, status: 'PENDING' }, select: { id: true } })) {
      out.notes.push(`${worksOrderNo(orderId)}: an earlier request is open`);
      continue;
    }
    const rows = mine.filter((a) => a.orderId === orderId);
    try {
      const r = await raiseAllocationRequest(orderId, rows, 'Free cut pieces auto-assigned (rule 286, Puja 23-12-2026)', admin);
      if (r.autoApproved) {
        out.pcs += r.pcs;
        out.orders++;
      } else out.notes.push(`${worksOrderNo(orderId)}: ${r.pcs} pc(s) waiting – request #${r.requestId}`);
    } catch (e) {
      out.notes.push(`${worksOrderNo(orderId)}: ${(e as Error).message.slice(0, 150)}`);
    }
  }
  return out;
}

/** Scheduler job 'stock-auto-assign' (rule 286): free stock auto-assigned, then uncut bars reassigned where scrap drops. */
export async function runStockAutoAssignJob(by: string): Promise<string> {
  const admin = { id: 0, username: 'scheduler', name: `${by} – rule 286`, role: 'Admin' } as AuthUser;
  const maxScrapPct = Number((await execSettings()).STOCK_REASSIGN_MAX_SCRAP_PCT) || 2;
  const free: AutoAssignRow[] = await autoAssignFreeStock(admin, { dry: false, maxScrapPct });
  const moved = await reassignSurplusStock(admin, { dry: false, maxScrapPct });
  const cut = await assignCutPieces(admin);
  const freeDone = free.filter((r) => r.bars > 0 && r.orderId && !/^Not assigned/.test(r.note));
  const movedDone = moved.filter((r) => r.toOrder && !/^Not moved/.test(r.note));
  const summary = `Free stock assigned: ${freeDone.reduce((t, r) => t + r.bars, 0)} bar(s) on ${freeDone.length} row(s). Uncut bars reassigned: ${movedDone.reduce((t, r) => t + r.bars, 0)} bar(s) on ${movedDone.length} row(s)${movedDone.length ? ` (${movedDone.map((r) => `${r.section} ${r.lengthMm} × ${r.bars} ${r.fromOrder} → ${r.toOrder}`).join('; ')})` : ''} Cut pieces: ${cut.pcs} pc(s) on ${cut.orders} order(s)${cut.notes.length ? ` – ${cut.notes.join('; ')}` : ''}.`;
  // Puja 21-12-2026 ("wo bhi app m inbuilt kro"): the result goes to Puja on WhatsApp through the app outbox, only when a
  // bar was assigned or moved (outbox rules pick the sending number; Puja's number any time).
  if (freeDone.length || movedDone.length) {
    try {
      const { getSatyaSettings } = await import('@/modules/satya/server/settings');
      const to = (await getSatyaSettings().catch(() => null))?.pujaMobile?.trim() || null;
      const lines = [
        ...freeDone.map((r) => `• Free ${r.section} ${r.lengthMm} × ${r.bars} → ${r.orderId ? worksOrderNo(r.orderId) : '–'} (${r.scrapPct ?? '–'} % scrap)`),
        ...movedDone.map((r) => `• Moved ${r.section} ${r.lengthMm} × ${r.bars}: ${r.fromOrder} → ${r.toOrder} (${r.scrapPct ?? '–'} % scrap)`),
      ];
      const body = `Stock auto-assign (rule 286), ${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}:\n${lines.slice(0, 30).join('\n')}${lines.length > 30 ? `\n… +${lines.length - 30} more (Factory › Stock)` : ''}`;
      const { queueWa } = await import('@/modules/stores/server/common');
      await queueWa(prisma, { kind: 'STOCK_AUTO_ASSIGN', to, toName: 'Puja', body, refTable: 'scheduled_jobs', refId: 0, autoSend: true, byName: by });
    } catch (e) {
      console.error('[stock-auto-assign wa]', e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
