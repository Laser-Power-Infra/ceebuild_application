import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { getPlanSettings } from '@/modules/settings/server';
import { assignedOrderId } from '@/lib/stores/stockReservation';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { applyStockAssign, assignCandidates, autoAssignFreeStock, heldStockIds, type AutoAssignRow } from '@/modules/satya/server/assign';
import { stockAssignAutoSettings } from '@/modules/satya/server/stockAssignAuto';
import { barsNeeded } from '@/lib/stores/barsNeeded';

// Rule 286 (Puja 21-12-2026: "agr koi stock available h jiska cutting ni hua wo ho skta h reassign and auto assign agr
// usse wastage reduce hoti ho to" / "wo bhi auto hoga kyunki cutting sheet daily bn rhi h"): every working day before
// the 6 am cutting review, (1) free store stock is auto-assigned at the lowest scrap and (2) uncut bars assigned to an
// order that no longer needs them (BOM / plan changed, order closed or over-covered) move to the open order that cuts
// them with the least scrap. A bar the order still needs is never taken (that would only move the shortage to a new
// purchase), nor a bar picked for a cutting job; scrap above stock_assign_auto_max_scrap_pct stays where it is.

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

/** Surplus uncut bars of assigned rows moved to the order with the least scrap (dry = the same list, nothing saved). */
export async function reassignSurplusStock(admin: AuthUser, opts: { dry: boolean }): Promise<ReassignRow[]> {
  const [held, ps, auto, rows, jobRows] = await Promise.all([
    heldStockIds().then((x) => new Set(x)),
    getPlanSettings(),
    stockAssignAutoSettings(),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, reservedIndentNo: { endsWith: '-STOCK' } }, orderBy: { id: 'asc' } }),
    prisma.productionJob.findMany({ where: { sourceType: 'STOCK', sourceId: { not: null } }, select: { sourceId: true } }),
  ]);
  const inJob = new Set(jobRows.map((j) => j.sourceId));
  const { orderOpenFacts, openNeeds } = await import('@/modules/production/server/openNeed');
  const facts = await orderOpenFacts();
  const out: ReassignRow[] = [];
  for (const s of rows) {
    const from = assignedOrderId(s.reservedIndentNo);
    if (!from) continue;
    const base = { stockId: s.id, section: s.section, lengthMm: s.lengthMm, fromOrder: worksOrderNo(from) };
    if (held.has(s.id) || inJob.has(s.id)) continue; // on hold, or already picked for a cutting job – not touched
    const { lines, notLive } = await openNeeds({ sectionKey: s.sectionKey, excludeStockIds: [s.id], facts }).catch(() => ({ lines: [], notLive: [] }));
    const live = !notLive.some((o) => o.orderId === from);
    const own = lines.filter((l) => l.orderId === from && l.sectionKey === s.sectionKey).map((l) => ({ len: l.lengthMm, open: Math.max(0, l.need.open) }));
    const need = live ? barsNeeded(own, s.lengthMm, ps.endAllowanceMm, ps.kerfMm, s.qty) : 0;
    const surplus = s.qty - need;
    if (surplus <= 0) continue;
    const { candidates } = await assignCandidates(s.id, { facts }).catch(() => ({ candidates: [] }));
    const c = candidates.find((x) => x.scrapPct <= auto.maxScrapPct);
    if (!c) {
      out.push({ ...base, bars: surplus, toOrder: null, scrapPct: candidates[0]?.scrapPct ?? null, note: candidates.length ? `Not needed by ${base.fromOrder}; best use ${candidates[0].scrapPct} % scrap is above ${auto.maxScrapPct} % – stays` : `Not needed by ${base.fromOrder}; no open order uses it – stays` });
      continue;
    }
    const bars = Math.min(surplus, Math.ceil(c.openPcs / c.piecesPerBar));
    const why = live ? `not needed by ${base.fromOrder} (open pieces covered)` : `${base.fromOrder} not live`;
    let note = `Will move – ${why}`;
    if (!opts.dry) {
      note = await applyStockAssign(c.orderId, { stockId: s.id, fromIndent: s.reservedIndentNo, pcs: bars }, `Auto-reassign of uncut stock, ${why}, ${c.scrapPct} % scrap (rule 286, Puja 21-12-2026)`, admin).catch(
        (e: Error) => `Not moved: ${e.message}`,
      );
    }
    out.push({ ...base, bars, toOrder: worksOrderNo(c.orderId), scrapPct: c.scrapPct, note });
  }
  return out;
}

/** Scheduler job 'stock-auto-assign' (rule 286): free stock auto-assigned, then surplus uncut bars reassigned. */
export async function runStockAutoAssignJob(by: string): Promise<string> {
  const admin = { id: 0, username: 'scheduler', name: `${by} – rule 286`, role: 'Admin' } as AuthUser;
  const free: AutoAssignRow[] = await autoAssignFreeStock(admin, { dry: false });
  const moved = await reassignSurplusStock(admin, { dry: false });
  const freeDone = free.filter((r) => r.bars > 0 && r.orderId && !/^Not assigned/.test(r.note));
  const movedDone = moved.filter((r) => r.toOrder && !/^Not moved/.test(r.note));
  return `Free stock assigned: ${freeDone.reduce((t, r) => t + r.bars, 0)} bar(s) on ${freeDone.length} row(s). Uncut surplus reassigned: ${movedDone.reduce((t, r) => t + r.bars, 0)} bar(s) on ${movedDone.length} row(s)${movedDone.length ? ` (${movedDone.map((r) => `${r.section} ${r.lengthMm} × ${r.bars} ${r.fromOrder} → ${r.toOrder}`).join('; ')})` : ''}.`;
}
