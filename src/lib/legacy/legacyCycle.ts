/**
 * Legacy cycle on every Tally load (rule 243, Puja 11-12-2026: "backward mapping of Tally to the legacy data which was to
 * be entered on the app is missing" / "update the legacy data in the app by backward mapping").
 * The cycle of BOM_BACKFILL_0612 step 3 (LEGACY indent line -> PO (Tally purchase) -> received -> assigned -> sold
 * (Tally sales of the order, FIFO)) as a plan over the existing legacy_cycle_entries, so new Tally purchases / sales
 * extend the cycles that are still open:
 *  - a line without an entry gets one (NEW) – exactly what the job's step 3 did;
 *  - a complete entry (PO mapped to a Tally purchase AND sold ≈ assigned) is never looked at again;
 *  - an open entry is re-evaluated only on its open side: PO (not PO_MAPPED: register PO without a Tally purchase /
 *    old stock / to confirm) with today's Tally purchases, sold (sold < assigned) with the order's Tally sales left
 *    after the entries that keep their sold kg (FIFO by line, a re-run never sells the same kg twice) – EXTEND when
 *    something changed, SAME otherwise. A PO already mapped, and sold kg already complete, are never changed.
 * Pure rules; the loader / writer is src/modules/legacy/server/legacyCycle.ts.
 */
import {
  cycleSoldDone,
  fifoSales,
  finishCycleLine,
  mapCyclePo,
  type CycleLineIn,
  type CycleLineOut,
  type CyclePurchase,
  type PoStatus,
} from './bomBackfill';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface CycleOrderLine extends CycleLineIn {
  orderId: number;
}

export interface CycleSale {
  id: string;
  date: string;
  kg: number;
}

/** A row of legacy_cycle_entries as stored. */
export interface CycleEntry {
  id: number;
  orderId: number;
  indentLineId: number | null;
  poRef: string | null;
  supplier: string | null;
  purchaseIds: string[];
  receivedKg: number;
  assignedKg: number;
  soldKg: number;
  salesIds: string[];
  poStatus: PoStatus;
  status: CycleLineOut['status'];
  candidates: CycleLineOut['candidates'] | null;
  note: string | null;
}

export interface CycleOptions {
  poWaitDays: number;
  qtyTolPct: number;
  poKey: (s: string | null | undefined) => string;
}

/** NEW = no entry yet; EXTEND = an open entry got more (PO / sold); SAME = re-evaluated, nothing new. */
export type CycleAction = 'NEW' | 'EXTEND' | 'SAME';

export interface CyclePlanLine extends CycleLineOut {
  orderId: number;
  action: CycleAction;
  entryId: number | null;
  before: CycleEntry | null;
}

export interface CyclePlan {
  /** Every line looked at, per order (lines in the order given, planned extra lines last). */
  byOrder: Map<number, CyclePlanLine[]>;
  /** Complete entries left as they are. */
  kept: number;
}

/** A complete entry: PO mapped to a Tally purchase and sold ≈ assigned. Never re-evaluated. */
export const cycleEntryComplete = (e: Pick<CycleEntry, 'poStatus' | 'soldKg' | 'assignedKg'>, qtyTolPct: number) =>
  e.poStatus === 'PO_MAPPED' && cycleSoldDone(e.soldKg, e.assignedKg, qtyTolPct);

/** The PO part of a stored note (the "; N kg not sold" tail is written from the sold kg). */
export const cyclePoNote = (note: string | null | undefined) => String(note ?? '').replace(/(?:^|;\s*)-?\d+(?:\.\d+)?(?:e-?\d+)? kg not sold$/, '');

/** The order's sales left after the kg kept by other entries (earliest first) – the job's "soldBefore" rule. */
export function salesAfterKept(sales: CycleSale[], keptKg: number): CycleSale[] {
  let used = keptKg;
  return [...sales]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((s) => {
      const take = Math.min(used, s.kg);
      used -= take;
      return { ...s, kg: s.kg - take };
    })
    .filter((s) => s.kg > 1e-6);
}

const sameIds = (a: string[], b: string[]) => [...a].sort().join(',') === [...b].sort().join(',');
const sameKg = (a: number, b: number) => Math.abs(r3(a) - r3(b)) < 1e-6;

/** Did the re-evaluated line change anything on its stored entry? */
export function cycleChanged(e: CycleEntry, l: CycleLineOut): boolean {
  return (
    e.poStatus !== l.poStatus ||
    e.status !== l.status ||
    !sameKg(e.receivedKg, l.receivedKg) ||
    !sameKg(e.assignedKg, l.kg) ||
    !sameKg(e.soldKg, l.soldKg) ||
    !sameIds(e.purchaseIds, l.purchaseIds) ||
    !sameIds(e.salesIds, l.salesIds) ||
    JSON.stringify(e.candidates ?? []) !== JSON.stringify(l.candidates ?? []) ||
    (e.poRef ?? null) !== (l.newPo?.ref ?? l.poRef ?? null) ||
    (e.supplier ?? null) !== (l.newPo?.supplier ?? l.supplier ?? null) ||
    (e.note ?? '') !== l.note
  );
}

/**
 * Plan of one cycle run over every LEGACY indent line (+ the lines a dry run would make, indentLineId 0).
 * salesByOrder = the order's Tally sales lines (kg = billed kg × share, credit notes out).
 */
export function planLegacyCycle(
  input: { lines: CycleOrderLine[]; entries: CycleEntry[]; extra?: CycleOrderLine[]; purchases: CyclePurchase[]; salesByOrder: Map<number, CycleSale[]> },
  o: CycleOptions,
): CyclePlan {
  const latest = new Map<number, CycleEntry>();
  for (const e of input.entries) {
    if (!e.indentLineId) continue;
    const p = latest.get(e.indentLineId);
    if (!p || e.id > p.id) latest.set(e.indentLineId, e);
  }
  type Work = { line: CycleOrderLine; entry: CycleEntry | null; inPo: boolean; inSold: boolean };
  const work = new Map<number, Work[]>();
  let kept = 0;
  for (const line of [...input.lines, ...(input.extra ?? [])]) {
    const entry = line.indentLineId ? (latest.get(line.indentLineId) ?? null) : null;
    if (entry && cycleEntryComplete(entry, o.qtyTolPct)) {
      kept++;
      continue;
    }
    const w: Work = { line, entry, inPo: !entry || entry.poStatus !== 'PO_MAPPED', inSold: !entry || !cycleSoldDone(entry.soldKg, entry.assignedKg, o.qtyTolPct) };
    work.set(line.orderId, [...(work.get(line.orderId) ?? []), w]);
  }
  const entriesBy = new Map<number, CycleEntry[]>();
  for (const e of input.entries) entriesBy.set(e.orderId, [...(entriesBy.get(e.orderId) ?? []), e]);

  const byOrder = new Map<number, CyclePlanLine[]>();
  for (const [orderId, ws] of work) {
    // Sold kg kept by the order's other entries (complete ones, and open ones whose sold side is complete).
    const reSold = new Set(ws.filter((w) => w.inSold && w.entry).map((w) => w.entry!.id));
    const keptKg = (entriesBy.get(orderId) ?? []).filter((e) => !reSold.has(e.id)).reduce((a, e) => a + e.soldKg, 0);
    const all = (input.salesByOrder.get(orderId) ?? []).filter((s) => s.kg > 0);
    const first = all.length ? all.map((s) => s.date).sort()[0] : null;
    const sales = salesAfterKept(all, keptKg);
    const opts = { firstSaleDate: first, poWaitDays: o.poWaitDays, qtyTolPct: o.qtyTolPct, poKey: o.poKey };
    const strip = ({ orderId: _o, ...l }: CycleOrderLine): CycleLineIn => l;
    const poOut = mapCyclePo(ws.filter((w) => w.inPo).map((w) => strip(w.line)), input.purchases, opts);
    const soldOut = fifoSales(ws.filter((w) => w.inSold).map((w) => w.line.kg), sales);
    let pi = 0;
    let si = 0;
    const out: CyclePlanLine[] = [];
    for (const w of ws) {
      const e = w.entry;
      const po: CycleLineOut = w.inPo
        ? poOut[pi++]
        : { ...strip(w.line), poStatus: e!.poStatus, newPo: null, purchaseIds: [...e!.purchaseIds], candidates: [...(e!.candidates ?? [])], receivedKg: e!.receivedKg, soldKg: 0, salesIds: [], status: 'OPEN', note: cyclePoNote(e!.note) };
      const sold = w.inSold ? soldOut[si++] : { soldKg: e!.soldKg, salesIds: [...e!.salesIds] };
      po.soldKg = sold.soldKg;
      po.salesIds = sold.salesIds;
      finishCycleLine(po, o.qtyTolPct);
      out.push({ ...po, orderId, entryId: e?.id ?? null, before: e, action: !e ? 'NEW' : cycleChanged(e, po) ? 'EXTEND' : 'SAME' });
    }
    byOrder.set(orderId, out);
  }
  return { byOrder, kept };
}
