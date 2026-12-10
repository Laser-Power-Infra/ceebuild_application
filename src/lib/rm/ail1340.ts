/**
 * Aanchal Ispat invoice AIL/P/26-27/1340 (04-12-2026, PO CB-PO/128/2026-27) – incomplete RM inward (Puja 09-12-2026).
 * Pure rules for the maintenance job AANCHAL_1340_0912 (src/modules/maintenance/server/jobAil1340.ts):
 *  - invoice lines vs what is already entered on the GRN (booked length may be the indent length, not the actual),
 *  - cuts per bar + remnant (kerf per cut, end trim),
 *  - Puja's PO revision spread over the indent lines of a length,
 *  - receipt bars spread over the PO lines (over-supply = Puja decides),
 *  - PO balance in kg / bars after a delivery in another length.
 * Tests: tests/ail1340.test.ts.
 */
import { receiptWtCheck } from '@/lib/stores/inward';

/**
 * Plan shares (bars per order, null = free) laid over the received lots: a lot first takes the share of its own
 * receipt's order, then the lots' spare bars take the remaining shares in plan order (orders first, free last).
 * Every lot's total = its bars; bars beyond the shares are free.
 */
export function sharesOverLotsOwnFirst(lots: { lotId: number; nos: number; orderId: number }[], shares: { orderId: number | null; bars: number }[]): Map<number, { orderId: number | null; bars: number }[]> {
  const left = shares.filter((s) => s.bars > 0).map((s) => ({ ...s }));
  const out = new Map<number, { orderId: number | null; bars: number }[]>(lots.map((l) => [l.lotId, []]));
  const cap = new Map(lots.map((l) => [l.lotId, l.nos]));
  const add = (lotId: number, orderId: number | null, n: number) => {
    const list = out.get(lotId)!;
    const prev = list.find((x) => x.orderId === orderId);
    if (prev) prev.bars += n;
    else list.push({ orderId, bars: n });
    cap.set(lotId, cap.get(lotId)! - n);
  };
  for (const l of lots) {
    const s = left.find((x) => x.orderId === l.orderId);
    if (!s) continue;
    const n = Math.min(s.bars, cap.get(l.lotId)!);
    if (n > 0) { add(l.lotId, s.orderId, n); s.bars -= n; }
  }
  const order = [...left.filter((s) => s.orderId !== null), ...left.filter((s) => s.orderId === null)];
  for (const l of lots) {
    for (const s of order) {
      const n = Math.min(s.bars, cap.get(l.lotId)!);
      if (n > 0) { add(l.lotId, s.orderId, n); s.bars -= n; }
    }
    if (cap.get(l.lotId)! > 0) add(l.lotId, null, cap.get(l.lotId)!);
  }
  return out;
}

/** Same allocation (order → bars, MANUAL only) as wanted? */
export function sameAllocation(have: { orderId: number | null; bars: number; basis: string }[], want: { orderId: number | null; bars: number }[]): boolean {
  if (have.some((h) => h.basis !== 'MANUAL')) return false;
  const k = (xs: { orderId: number | null; bars: number }[]) => xs.filter((x) => x.bars > 0).map((x) => `${x.orderId ?? 'F'}:${x.bars}`).sort().join(',');
  return k(have) === k(want);
}

export interface InvLine {
  no: number;
  /** Section key (normalised with the section master). */
  sectionKey: string;
  label: string;
  lengthMm: number;
  /** Pieces on the invoice; null = not on the invoice (factory count is an input). */
  pcs: number | null;
  kg: number;
}

/** Where an entered lot sits: on the GRN of this invoice, on another receipt with this invoice no., on a receipt without
 *  an invoice no., or on a receipt of another invoice (never matched). */
export type LotTag = 'GRN' | 'THIS' | 'NONE' | 'OTHER';

export interface EnteredLot {
  lotId: number;
  receiptNo: string;
  sectionKey: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  tag: LotTag;
}

export interface InvMatch {
  line: InvLine;
  status: 'ENTERED' | 'MISSING' | 'UNCLEAR';
  lots: EnteredLot[];
  /** Entered lots booked at another length than the invoice (actual) length. */
  lengthToCorrect: EnteredLot[];
  note: string;
}

const RANK: Record<LotTag, number> = { GRN: 0, THIS: 1, NONE: 2, OTHER: 9 };

/**
 * Invoice line -> entered lot(s). Same section, booked length within `tolMm` of the invoice length (a lot booked at the
 * indent length still matches), never a lot of another invoice. Pass 1: one lot with exactly the invoice pieces (GRN
 * first, then this invoice elsewhere, then receipts without an invoice no.; nearest length). Pass 2 (lines still open):
 * no candidate lot at all = MISSING; candidates with other pieces = UNCLEAR (e.g. 545 entered vs 227 on the invoice –
 * cannot tell whether the 227 are inside). Pieces unknown on the invoice: a candidate lot = ENTERED, else MISSING.
 * Each lot is used once.
 */
export function invoiceVsEntered(lines: InvLine[], lots: EnteredLot[], tolMm: number): InvMatch[] {
  const used = new Set<number>();
  const out = new Map<number, InvMatch>();
  const cands = (l: InvLine) =>
    lots
      .filter((x) => x.tag !== 'OTHER' && !used.has(x.lotId) && x.sectionKey === l.sectionKey && Math.abs(x.measuredLengthMm - l.lengthMm) <= tolMm)
      .sort((a, b) => RANK[a.tag] - RANK[b.tag] || Math.abs(a.measuredLengthMm - l.lengthMm) - Math.abs(b.measuredLengthMm - l.lengthMm) || a.lotId - b.lotId);
  const done = (l: InvLine, ls: EnteredLot[], note: string): InvMatch => {
    for (const x of ls) used.add(x.lotId);
    return { line: l, status: 'ENTERED', lots: ls, lengthToCorrect: ls.filter((x) => x.measuredLengthMm !== l.lengthMm), note };
  };
  // Pass 1: exact pieces.
  for (const l of lines) {
    if (l.pcs === null) continue;
    const hit = cands(l).find((x) => x.nos === l.pcs);
    if (hit) out.set(l.no, done(l, [hit], `entered on ${hit.receiptNo} at ${hit.measuredLengthMm} mm × ${hit.nos}`));
  }
  // Pass 2.
  for (const l of lines) {
    if (out.has(l.no)) continue;
    const c = cands(l);
    if (!c.length) {
      out.set(l.no, { line: l, status: 'MISSING', lots: [], lengthToCorrect: [], note: 'not entered' });
      continue;
    }
    if (l.pcs === null) {
      out.set(l.no, done(l, [c[0]], `a lot is entered on ${c[0].receiptNo} (${c[0].measuredLengthMm} mm × ${c[0].nos}) – pieces not on the invoice`));
      continue;
    }
    out.set(l.no, {
      line: l,
      status: 'UNCLEAR',
      lots: c,
      lengthToCorrect: [],
      note: `entered lot(s) of this section with other pieces: ${c.map((x) => `${x.receiptNo} ${x.measuredLengthMm} mm × ${x.nos}`).join(', ')} – cannot tell whether the ${l.pcs} pcs are inside`,
    });
  }
  return lines.map((l) => out.get(l.no)!);
}

/**
 * Pieces of one length per bar and the remnant (same arithmetic as lotMapping.barWaste): n pieces need n − 1 kerfs
 * between them, plus the kerf of the last cut when a remnant is left, plus the end trim.
 */
export function cutsPerBar(barMm: number, pieceMm: number, kerfMm: number, endAllowanceMm = 0): { cuts: number; remnantMm: number } {
  if (pieceMm <= 0 || barMm <= 0) return { cuts: 0, remnantMm: Math.max(0, barMm) };
  const usable = barMm - endAllowanceMm;
  let n = 0;
  while ((n + 1) * pieceMm + n * kerfMm <= usable) n++;
  const consumed = n ? n * pieceMm + (n - 1) * kerfMm : 0;
  const left = usable - consumed;
  return { cuts: n, remnantMm: Math.max(0, n && left > 0 ? left - kerfMm : left) };
}

export interface RevLine {
  id: number;
  lengthMm: number;
  /** Indented bars (bars + buffer). */
  bars: number;
}

/**
 * Puja's PO revision (bars per length) spread over the indent lines of that length in line order (each line at most
 * its indented bars, the rest on the last line of the length). A length not in the revision = 0 (cancelled).
 */
export function applyRevision(lines: RevLine[], revised: Record<string, number>): { id: number; orderedBars: number; note: string }[] {
  const left = new Map(Object.entries(revised).map(([k, v]) => [Number(k), Math.max(0, Math.round(Number(v) || 0))]));
  const byLen = new Map<number, RevLine[]>();
  for (const l of [...lines].sort((a, b) => a.id - b.id)) byLen.set(l.lengthMm, [...(byLen.get(l.lengthMm) ?? []), l]);
  const out: { id: number; orderedBars: number; note: string }[] = [];
  for (const [len, ls] of byLen) {
    if (!left.has(len)) {
      for (const l of ls) out.push({ id: l.id, orderedBars: 0, note: `${len} mm cancelled in the revision` });
      continue;
    }
    ls.forEach((l, i) => {
      const have = left.get(len)!;
      const take = i === ls.length - 1 ? have : Math.min(have, l.bars);
      left.set(len, have - take);
      out.push({ id: l.id, orderedBars: take, note: `${len} mm revised ${revised[String(len)]} bars` });
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Revised lengths without any indent line of that length (listed, never booked). */
export function revisionWithoutLine(lines: RevLine[], revised: Record<string, number>): number[] {
  const have = new Set(lines.map((l) => l.lengthMm));
  return Object.keys(revised).map(Number).filter((len) => (Number(revised[String(len)]) || 0) > 0 && !have.has(len));
}

/**
 * Received bars spread over the PO lines in the given order (each up to its open bars); bars beyond every open balance
 * go on the last line as over-supply (Puja decides, never rejected).
 */
export function spreadBars(bars: number, lines: { id: number; open: number }[]): { id: number; nos: number; over: number }[] {
  if (!lines.length || bars <= 0) return [];
  let left = bars;
  const out = lines.map((l) => {
    const n = Math.min(left, Math.max(0, l.open));
    left -= n;
    return { id: l.id, nos: n, over: 0 };
  });
  if (left > 0) {
    out[out.length - 1].nos += left;
    out[out.length - 1].over = left;
  }
  return out.filter((x) => x.nos > 0);
}

/** PO balance after a delivery (kg decides – the delivery came in another length): due kg / bars-equivalent. */
export function poBalance(o: { revised: { lengthMm: number; bars: number }[]; kgPerM: number; receivedBefore: { lengthMm: number; bars: number }[]; delivery: { lengthMm: number; bars: number } | null; deliveryKg: number | null }) {
  const kg = (len: number, n: number) => Math.round((len / 1000) * n * o.kgPerM * 1000) / 1000;
  const orderedKg = o.revised.reduce((a, r) => a + kg(r.lengthMm, r.bars), 0);
  const orderedBars = o.revised.reduce((a, r) => a + r.bars, 0);
  const beforeKg = o.receivedBefore.reduce((a, r) => a + kg(r.lengthMm, r.bars), 0);
  const delKg = o.delivery ? kg(o.delivery.lengthMm, o.delivery.bars) : (o.deliveryKg ?? 0);
  const dueKg = Math.round((orderedKg - beforeKg - delKg) * 1000) / 1000;
  const avgBarKg = orderedBars ? orderedKg / orderedBars : 0;
  return {
    orderedKg: Math.round(orderedKg * 1000) / 1000,
    orderedBars,
    receivedBeforeKg: Math.round(beforeKg * 1000) / 1000,
    deliveryKg: Math.round(delKg * 1000) / 1000,
    dueKg,
    /** Bars-equivalent of the balance at the PO's average bar weight (negative = delivered more than ordered). */
    dueBarsEq: avgBarKg ? Math.round((dueKg / avgBarKg) * 10) / 10 : null,
    verdict: dueKg > 0.5 ? 'STILL DUE' : dueKg < -0.5 ? 'EXCEEDS PO' : 'COVERED',
  };
}

/** Bars of a cutting plan per order: a bar goes to the order with most cut length on it; idle bars = free stock. */
export function barsByOrder(patterns: { bars: number; tags?: { orderId: number; lengthMm: number }[] | null }[], idleBars: number): { orderId: number | null; bars: number }[] {
  const m = new Map<number | null, number>();
  for (const p of patterns) {
    const len = new Map<number, number>();
    for (const t of p.tags ?? []) len.set(t.orderId, (len.get(t.orderId) ?? 0) + t.lengthMm);
    const best = [...len].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    const k = best ? best[0] : null;
    m.set(k, (m.get(k) ?? 0) + p.bars);
  }
  if (idleBars > 0) m.set(null, (m.get(null) ?? 0) + idleBars);
  return [...m].map(([orderId, bars]) => ({ orderId, bars }));
}

/** Allocation shares per lot: the order shares (in order) laid over the lots in order; total of each lot = its bars. */
export function sharesOverLots(lots: { lotId: number; nos: number }[], shares: { orderId: number | null; bars: number }[]): Map<number, { orderId: number | null; bars: number }[]> {
  const out = new Map<number, { orderId: number | null; bars: number }[]>();
  const q = shares.filter((s) => s.bars > 0).map((s) => ({ ...s }));
  for (const l of lots) {
    let need = l.nos;
    const list: { orderId: number | null; bars: number }[] = [];
    while (need > 0 && q.length) {
      const s = q[0];
      const n = Math.min(need, s.bars);
      const prev = list.find((x) => x.orderId === s.orderId);
      if (prev) prev.bars += n;
      else list.push({ orderId: s.orderId, bars: n });
      s.bars -= n;
      need -= n;
      if (s.bars === 0) q.shift();
    }
    if (need > 0) list.push({ orderId: null, bars: need });
    out.set(l.lotId, list);
  }
  return out;
}

/**
 * The supplier's revision (bars per length) split over the orders by their open need (kg) – largest remainder per
 * length, so every length keeps its total; no need anywhere = all on the first order. Lengths with 0 bars are left out.
 */
export function splitRevisionByNeed(revised: Record<string, number>, needs: { orderId: number; kg: number }[]): { orderId: number; lengthMm: number; bars: number }[] {
  const out: { orderId: number; lengthMm: number; bars: number }[] = [];
  if (!needs.length) return out;
  const total = needs.reduce((a, n) => a + Math.max(0, n.kg), 0);
  const share = needs.map((n) => (total > 0 ? Math.max(0, n.kg) / total : n === needs[0] ? 1 : 0));
  for (const [k, v] of Object.entries(revised)) {
    const bars = Math.max(0, Math.round(Number(v) || 0));
    if (!bars) continue;
    const raw = share.map((s) => s * bars);
    const got = raw.map(Math.floor);
    let left = bars - got.reduce((a, b) => a + b, 0);
    const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
    for (const o of order) { if (left <= 0) break; got[o.i]++; left--; }
    needs.forEach((n, i) => { if (got[i] > 0) out.push({ orderId: n.orderId, lengthMm: Number(k), bars: got[i] }); });
  }
  return out;
}

/**
 * Typed (weighbridge) weight carried into a lot length correction (run #58): within the receipt limit of the standard
 * at the new length = kept; × 1000 within the limit = typed in MT (1.25 for 1,250 kg) → kg; else dropped (standard kg).
 */
export function typedWeightFix(typedKg: number | null, lengthMm: number, nos: number, kgPerM: number | null, limitPct: number): { kg: number | null; typed: number | null; how: 'NONE' | 'OK' | 'MT' | 'DROPPED' } {
  if (typedKg === null || !(typedKg > 0)) return { kg: null, typed: null, how: 'NONE' };
  const v = receiptWtCheck({ actualKg: typedKg, lengthMm, nos, kgPerM, limitPct });
  if (v.ok) return { kg: typedKg, typed: typedKg, how: 'OK' };
  if (v.likelyMt) return { kg: Math.round(typedKg * 1000 * 1000) / 1000, typed: typedKg, how: 'MT' };
  return { kg: null, typed: typedKg, how: 'DROPPED' };
}

/** Status kept on lots / GRN booked before the count (Puja 09-12-2026). */
export const PROVISIONAL_STATUS = 'COUNT TO CONFIRM – provisional on invoice weight (Puja 09-12-2026)';

/** Bars booked provisionally on the invoice weight: invoice kg ÷ standard kg of one bar, rounded. */
export function provisionalBars(invoiceKg: number, barMm: number, kgPerM: number): number {
  const perBar = (barMm / 1000) * kgPerM;
  return perBar > 0 ? Math.round(invoiceKg / perBar) : 0;
}

/**
 * Re-spread of lots already booked (same lots, never a duplicate): target bars per indent line vs the lots on file –
 * the first lot of a line gets the line's new nos, other lots of that line go, a line that gets no bars loses its lots,
 * a line without a lot gets a new one.
 */
export function relotPlan(existing: { lotId: number; lineId: number; nos: number }[], target: { id: number; nos: number }[]): { updates: { lotId: number; from: number; nos: number }[]; deletes: number[]; creates: { lineId: number; nos: number }[] } {
  const want = new Map(target.filter((t) => t.nos > 0).map((t) => [t.id, t.nos]));
  const updates: { lotId: number; from: number; nos: number }[] = [];
  const deletes: number[] = [];
  const seen = new Set<number>();
  for (const l of [...existing].sort((a, b) => a.lotId - b.lotId)) {
    const n = want.get(l.lineId);
    if (n === undefined || seen.has(l.lineId)) {
      deletes.push(l.lotId);
      continue;
    }
    seen.add(l.lineId);
    if (n !== l.nos) updates.push({ lotId: l.lotId, from: l.nos, nos: n });
  }
  const creates = [...want].filter(([id]) => !seen.has(id)).map(([lineId, nos]) => ({ lineId, nos }));
  return { updates, deletes, creates };
}

/**
 * ISMC 75x40 5910 × 227 vs the 545 received at 5920 (Puja 09-12-2026): the 227 are already inside when one of the
 * receipts behind the 545 carries this invoice, or the vehicle of this invoice on the invoice date.
 */
export function ismcInside(receipts: { receiptNo: string; invoiceNo: string | null; vehicleNo: string | null; date: string }[], inv: { no: string; vehicle: string; date: string }): { inside: boolean; by: string | null } {
  const k = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const a = receipts.find((r) => k(r.invoiceNo) === k(inv.no));
  if (a) return { inside: true, by: `${a.receiptNo} carries invoice ${a.invoiceNo}` };
  const b = receipts.find((r) => k(r.vehicleNo) === k(inv.vehicle) && r.date === inv.date);
  if (b) return { inside: true, by: `${b.receiptNo}: vehicle ${b.vehicleNo} on ${inv.date}` };
  return { inside: false, by: null };
}
