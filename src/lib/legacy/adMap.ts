// Old AD Report → app entries (Puja 06-12-2026: "before production entry or material movement in app it was on the
// AD report gsheet – pull possible entries from there and map in the app"; "use the same with legacy data provided –
// if conflict in data internally, highlight same for approval from Puja").
//
// Every S6 row (lg_s6_movement: OUT / IN-OUT challans) becomes an app entry of its type, or is linked to the app entry
// that already has it. The row is checked against the other legacy data of the same challan (S1 movement lines,
// old dispatch register lg_dispatch, the same challan twice in the AD Report). Any conflict = waits for Puja (Admin);
// no conflict and the order known = created at once ("Auto – within Puja rules"). Pure; tests in tests/adMap.test.ts.

import type { S6Type } from './s6Map';

export type AdTarget = 'GALV_OUT' | 'GALV_IN' | 'JOB_OUT' | 'JOB_IN' | 'DISPATCH' | 'SCRAP' | 'ZINC' | 'PURCHASE' | 'NONE';

export const AD_TARGET_LABEL: Record<AdTarget, string> = {
  GALV_OUT: 'Galvanising challan – out',
  GALV_IN: 'Galvanising challan – in',
  JOB_OUT: 'Job-work challan – out',
  JOB_IN: 'Job-work challan – in',
  DISPATCH: 'Dispatch to the client',
  SCRAP: 'Scrap sale',
  ZINC: 'Zinc issue to galvaniser',
  PURCHASE: 'Steel purchase (receipt)',
  NONE: 'Type not known',
};

export function targetOf(t: string): AdTarget {
  switch (t as S6Type) {
    case 'GI_OUT':
      return 'GALV_OUT';
    case 'GI_IN':
      return 'GALV_IN';
    case 'JOB_OUT':
      return 'JOB_OUT';
    case 'JOB_IN':
      return 'JOB_IN';
    case 'DISPATCH_GI':
    case 'DISPATCH_BLACK':
      return 'DISPATCH';
    case 'SCRAP_SALE':
      return 'SCRAP';
    case 'ZINC_ISSUE':
      return 'ZINC';
    case 'PURCHASE':
      return 'PURCHASE';
    default:
      return 'NONE';
  }
}

/** Entries that need an app order (one entry per order). */
export const NEEDS_ORDER: readonly AdTarget[] = ['GALV_OUT', 'GALV_IN', 'DISPATCH'];
/** Entries that need the party from the party master (galvaniser / job worker). */
export const NEEDS_PARTY: readonly AdTarget[] = ['GALV_OUT', 'GALV_IN', 'JOB_OUT', 'JOB_IN', 'ZINC'];

export interface AdRow {
  lgRowId: number;
  tab: string;
  date: string | null;
  challanNo: string | null;
  challanKey: string | null;
  partyId: number | null;
  partyRaw: string | null;
  description: string | null;
  moveType: string;
  kg: number | null;
  amount: number | null;
  mapStatus: string;
  bySection: Record<string, number>;
}

/** S1 movement line of the same challan (old sheet): order via the old PO link, mark, pcs, kg. */
export interface S1Ref {
  orderId: number | null;
  lgOrderId: number | null;
  poLabel: string | null;
  markNo: string | null;
  pcs: number | null;
  kg: number | null;
  partyId: number | null;
  date: string | null;
}

/** Old dispatch register line of the same challan (lg_dispatch). */
export interface OldDispatch {
  date: string | null;
  kg: number | null;
  orderId: number | null;
  partyId: number | null;
}

/** App entry that may already hold the row. */
export interface AppCand {
  ref: string;
  label: string;
  target: AdTarget;
  date: string | null;
  kg: number | null;
  partyId: number | null;
  challanKey: string | null;
  orderId: number | null;
  /** Created from this AD Report row earlier (marker in the remarks). */
  fromRow: number | null;
}

export interface AdOrderPart {
  orderId: number;
  poLabel: string | null;
  kg: number;
  lines: { markNo: string; pcs: number }[];
}

export interface AdPlan {
  target: AdTarget;
  orders: AdOrderPart[];
  /** Conflicts between the AD Report and the other legacy data – wait for Puja. */
  conflicts: string[];
  /** Data missing to create the entry (order, party, kg, date). */
  missing: string[];
  /** Already in the app's old dispatch register (lg_dispatch) and consistent – nothing to create. */
  inOldRegister: boolean;
  /** Plain-words notes (header only, no marks …). */
  notes: string[];
}

const DAY = 86400000;
export const daysApart = (a: string | null, b: string | null) => (a && b ? Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / DAY : null);
const r1 = (n: number) => Math.round(n * 10) / 10;
const pctOff = (a: number, b: number) => (Math.max(a, b) > 0 ? (Math.abs(a - b) / Math.max(a, b)) * 100 : 0);
const kgTxt = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;

/** AD Report row → app entry plan, cross-checked with the other legacy data of the same challan. */
export function planAdRow(
  row: AdRow,
  ctx: { s1: S1Ref[]; oldDispatch: OldDispatch[]; sameChallanKg: number[]; tolPct: number; dayWindow: number; pickedOrderId?: number | null; pickedPoLabel?: string | null; partyIsVendor: boolean },
): AdPlan {
  const target = targetOf(row.moveType);
  const conflicts: string[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const kg = row.kg;
  if (target === 'NONE') missing.push('Type of movement not known – set the party type in the party master');
  if (!row.date) missing.push('Date not readable in the AD Report');
  if (kg === null || kg <= 0) missing.push('No weight (kg) in the AD Report');
  if (NEEDS_PARTY.includes(target) && !row.partyId) missing.push(`Party "${row.partyRaw ?? '?'}" not in the party master`);

  // Same challan twice in the AD Report with a different weight.
  const twins = ctx.sameChallanKg.filter((k) => kg !== null && pctOff(k, kg) > ctx.tolPct);
  if (twins.length) conflicts.push(`Same challan ${row.challanNo} is in the AD Report ${twins.length + 1} times with different weights (${[kg ?? 0, ...twins].map(kgTxt).join(' / ')})`);

  // S1 movement lines of the same challan.
  const s1 = ctx.s1;
  const s1Kg = s1.reduce((t, l) => t + (l.kg ?? 0), 0);
  if (s1.length && kg !== null && s1Kg > 0 && pctOff(s1Kg, kg) > ctx.tolPct) conflicts.push(`Weight differs: AD Report ${kgTxt(kg)}, old movement sheet (S1) ${kgTxt(s1Kg)} for the same challan`);
  const s1Dates = [...new Set(s1.map((l) => l.date).filter((d): d is string => !!d))];
  const farDate = s1Dates.find((d) => (daysApart(d, row.date) ?? 0) > ctx.dayWindow);
  if (farDate) conflicts.push(`Date differs: AD Report ${row.date}, old movement sheet ${farDate}`);
  const s1Parties = [...new Set(s1.map((l) => l.partyId).filter((p): p is number => p !== null))];
  if (row.partyId && s1Parties.length && !s1Parties.includes(row.partyId)) conflicts.push('Party differs between the AD Report and the old movement sheet');

  // Old dispatch register (dispatches only).
  let inOldRegister = false;
  if (target === 'DISPATCH' && ctx.oldDispatch.length) {
    const odKg = ctx.oldDispatch.reduce((t, d) => t + (d.kg ?? 0), 0);
    const odDate = ctx.oldDispatch.find((d) => d.date)?.date ?? null;
    const kgBad = kg !== null && odKg > 0 && pctOff(odKg, kg) > ctx.tolPct;
    const dateBad = (daysApart(odDate, row.date) ?? 0) > ctx.dayWindow;
    if (kgBad) conflicts.push(`Weight differs: AD Report ${kgTxt(kg!)}, old dispatch register ${kgTxt(odKg)}`);
    if (dateBad) conflicts.push(`Date differs: AD Report ${row.date}, old dispatch register ${odDate}`);
    const s1Orders = new Set(s1.map((l) => l.orderId).filter((o): o is number => o !== null));
    const odOrders = new Set(ctx.oldDispatch.map((d) => d.orderId).filter((o): o is number => o !== null));
    if (s1Orders.size && odOrders.size && ![...odOrders].every((o) => s1Orders.has(o))) conflicts.push('Order differs between the old movement sheet and the old dispatch register');
    if (!kgBad && !dateBad) inOldRegister = true;
  }

  // Orders: picked on the Fix screen, else from the S1 lines (old PO linked to an app order).
  let orders: AdOrderPart[] = [];
  if (NEEDS_ORDER.includes(target) && kg !== null) {
    if (ctx.pickedOrderId) {
      const lines = merge(s1.filter((l) => l.orderId === ctx.pickedOrderId || l.orderId === null));
      orders = [{ orderId: ctx.pickedOrderId, poLabel: ctx.pickedPoLabel ?? null, kg, lines }];
    } else {
      const byOrder = new Map<number, S1Ref[]>();
      let unlinkedKg = 0;
      const unlinkedPo = new Set<string>();
      for (const l of s1) {
        if (l.orderId === null) {
          unlinkedKg += l.kg ?? 0;
          if (l.poLabel) unlinkedPo.add(l.poLabel);
          continue;
        }
        byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), l]);
      }
      if (!s1.length) missing.push('Order not known – no old movement lines for this challan; pick the order');
      else if (!byOrder.size) missing.push(`Old PO ${[...unlinkedPo].join(', ') || '?'} is not linked to an app order – pick the order`);
      else {
        if (unlinkedKg > 0) conflicts.push(`Part of the challan (${kgTxt(unlinkedKg)}) is on an old PO not linked to an app order (${[...unlinkedPo].join(', ') || '?'})`);
        const known = [...byOrder.values()].reduce((t, ls) => t + ls.reduce((a, l) => a + (l.kg ?? 0), 0), 0);
        orders = [...byOrder].map(([orderId, ls]) => {
          const okg = ls.reduce((a, l) => a + (l.kg ?? 0), 0);
          // Weight split by the old sheet's kg per order (AD Report kg is the weighed total).
          const share = known > 0 ? (okg / known) * kg : kg / byOrder.size;
          return { orderId, poLabel: ls[0].poLabel, kg: r1(share), lines: merge(ls) };
        });
      }
    }
    if (orders.length && orders.every((o) => !o.lines.length)) notes.push('No marks in the old sheets – the entry is made with the weight only');
  }
  return { target, orders, conflicts, missing, inOldRegister, notes };
}

function merge(ls: S1Ref[]): { markNo: string; pcs: number }[] {
  const m = new Map<string, number>();
  for (const l of ls) {
    const k = (l.markNo ?? '').trim().toUpperCase();
    const p = Math.round(l.pcs ?? 0);
    if (!k || p <= 0) continue;
    m.set(k, (m.get(k) ?? 0) + p);
  }
  return [...m].map(([markNo, pcs]) => ({ markNo, pcs }));
}

/** App entries that may already hold the row, best first. Same challan no. = exact; else date + kg + party. */
export function matchAppEntries(row: AdRow, cands: AppCand[], tolPct: number, dayWindow: number): { c: AppCand; exact: boolean; ok: boolean; why: string }[] {
  const target = targetOf(row.moveType);
  const out: { c: AppCand; exact: boolean; ok: boolean; why: string; score: number }[] = [];
  for (const c of cands) {
    if (c.target !== target) continue;
    if (c.fromRow === row.lgRowId) {
      out.push({ c, exact: true, ok: true, why: 'Created from this AD Report row', score: 100 });
      continue;
    }
    const exact = !!row.challanKey && !!c.challanKey && c.challanKey === row.challanKey;
    const dd = daysApart(c.date, row.date);
    const kgOk = row.kg !== null && c.kg !== null ? pctOff(row.kg, c.kg) <= tolPct : null;
    const partyOk = row.partyId && c.partyId ? row.partyId === c.partyId : null;
    if (!exact && !(dd !== null && dd <= dayWindow && kgOk && partyOk !== false)) continue;
    const why: string[] = [];
    if (dd !== null && dd > dayWindow) why.push(`date ${dd} days apart`);
    if (kgOk === false) why.push(`weight ${kgTxt(c.kg!)} vs ${kgTxt(row.kg!)}`);
    if (partyOk === false) why.push('other party');
    out.push({ c, exact, ok: !why.length, why: why.length ? why.join(', ') : exact ? 'Same challan no.' : 'Same date, weight and party', score: (exact ? 50 : 0) + (why.length ? 0 : 30) - (dd ?? 0) });
  }
  return out.sort((a, b) => b.score - a.score).map(({ score: _s, ...x }) => x);
}

export type AdStatus = 'IN_APP' | 'OLD_REGISTER' | 'READY' | 'CONFLICT' | 'NEEDS_INFO' | 'HISTORY' | 'NOT_MOVEMENT';

export const AD_STATUS_LABEL: Record<AdStatus, string> = {
  IN_APP: 'Already in the app – link',
  OLD_REGISTER: 'In the old dispatch register – nothing to create',
  READY: 'Ready to create (within Puja rules)',
  CONFLICT: 'Conflict in old data – Puja approves',
  NEEDS_INFO: 'Needs the order / party',
  HISTORY: 'History only (before takeover)',
  NOT_MOVEMENT: 'Not a movement',
};

/** One status per row (closed rows are shown with their fix instead). */
export function adStatus(row: AdRow, plan: AdPlan, appMatch: { ok: boolean }[], takeoverDate: string | null): AdStatus {
  if (plan.target === 'NONE') return 'NOT_MOVEMENT';
  if (appMatch.some((m) => m.ok)) return 'IN_APP';
  if (plan.target === 'PURCHASE') return takeoverDate && row.date && row.date < takeoverDate ? 'HISTORY' : 'NEEDS_INFO';
  if (plan.conflicts.length) return 'CONFLICT';
  if (plan.inOldRegister) return 'OLD_REGISTER';
  if (plan.missing.length) return 'NEEDS_INFO';
  return 'READY';
}

/** Marker kept in the remarks of every entry created from the AD Report (never created twice). */
export const adMarker = (lgRowId: number) => `[AD Report row ${lgRowId}]`;
export const adMarkerRow = (remarks: string | null | undefined): number | null => {
  const m = /\[AD Report row (\d+)\]/.exec(remarks ?? '');
  return m ? Number(m[1]) : null;
};
