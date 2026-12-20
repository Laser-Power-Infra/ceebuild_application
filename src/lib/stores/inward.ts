// RM inward (Puja 01-12-2026, spec 7B "RM inward" + section 2 "Vendor master"). Pure rules, unit-tested in
// tests/stores.test.ts. No I/O.
//
//  - Entry: vendor -> open PO (issued indent lines "Ordered to" that vendor with a balance) -> section / length rows.
//  - No rejection at the factory: the factory only records what came; a lot the auto-mapping would reject is
//    "Proposed reject – Puja decides" until Puja (Admin) confirms reject or accepts (rm_lot_reviews).
//  - Two vendor messages, never mixed up (reconciles "WhatsApp on every receipt" with the vendor master rule
//    "mail + WhatsApp only when lengths are outside the agreed tolerance"):
//      RECEIPT NOTE   every receipt: indented vs received per section / length (WhatsApp, queued; auto-send
//                     flag stores_settings.receipt_note_auto_send, default OFF).
//      COMPLAINT      only when a received length is outside the agreed tolerance (or another check fails):
//                     the existing vendor discrepancy notice (mail + WhatsApp, src/modules/vendor/server/notices.ts).
//  - Messages to vendors never carry client / party names (stripped + asserted).

import { steppedLength } from '@/lib/rm/supplyLength';

export interface OpenPoLine {
  lineId: number;
  indentId: number;
  indentNo: string;
  orderId: number;
  orderRef: string | null;
  sectionKey: string;
  sectionLabel: string;
  barLengthMm: number;
  orderedBars: number;
  receivedBars: number;
  kgPerM: number | null;
  /** Why the line is pending receipt: PO no. / marked ordered in the office / order mail / routed by rule / local purchase. */
  basis?: string;
}

/** Party key for vendor names: upper case, letters / digits only, "M/s" and company words dropped. */
const vendorKey = (n: string | null | undefined) =>
  String(n ?? '')
    .toUpperCase()
    .replace(/^\s*M\s*\/\s*S\.?\s+/, '')
    .replace(/\b(PVT|PRIVATE|LTD|LIMITED|CO|COMPANY|INDIA|AND)\b/g, ' ')
    .replace(/[^A-Z0-9]/g, '');

/**
 * A supplier name on an indent line belongs to a vendor when one key is the start of the other ("Aanchal" =
 * "Aanchal Ispat Limited", "AANCHAL ISPAT LTD" = "Aanchal Ispat Limited"); at least 4 letters, never a guess.
 */
export function vendorNameMatches(vendorName: string, lineName: string | null | undefined): boolean {
  const a = vendorKey(vendorName);
  const b = vendorKey(lineName);
  if (a.length < 4 || b.length < 4) return a.length > 0 && a === b;
  return a.startsWith(b) || b.startsWith(a);
}

/** Balance bars of a PO line (never negative). */
export const poBalance = (l: Pick<OpenPoLine, 'orderedBars' | 'receivedBars'>) => Math.max(0, l.orderedBars - l.receivedBars);

/** Open PO lines of a vendor = lines with a balance, grouped by PO ref (order ref, else indent no.). */
export function openPoGroups(lines: OpenPoLine[]): { poRef: string; lines: (OpenPoLine & { balanceBars: number })[] }[] {
  const by = new Map<string, (OpenPoLine & { balanceBars: number })[]>();
  for (const l of lines) {
    const balanceBars = poBalance(l);
    if (balanceBars <= 0) continue;
    const ref = (l.orderRef || l.indentNo).trim();
    if (!by.has(ref)) by.set(ref, []);
    by.get(ref)!.push({ ...l, balanceBars });
  }
  return [...by.entries()]
    .map(([poRef, ls]) => ({ poRef, lines: ls.sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || a.barLengthMm - b.barLengthMm) }))
    .sort((a, b) => a.poRef.localeCompare(b.poRef));
}

export interface InwardRow {
  lineId: number;
  measuredLengthMm: number;
  nos: number;
  wtKg?: number | null;
  heatNo?: string | null;
  /** Yard / rack (Puja 21-12-2026). */
  location?: string | null;
}

/** Validate typed rows against the open lines; group them by order (one GRN per order in the receipt module). */
export function groupInwardRows(rows: InwardRow[], lines: OpenPoLine[]): { byOrder: Map<number, { line: OpenPoLine; row: InwardRow }[]>; errors: string[] } {
  const byId = new Map(lines.map((l) => [l.lineId, l]));
  const byOrder = new Map<number, { line: OpenPoLine; row: InwardRow }[]>();
  const errors: string[] = [];
  rows.forEach((r, i) => {
    if (!r.nos && !r.measuredLengthMm) return;
    const l = byId.get(r.lineId);
    if (!l) return void errors.push(`Row ${i + 1}: PO line not open for this vendor.`);
    if (!Number.isInteger(r.nos) || r.nos <= 0) return void errors.push(`Row ${i + 1}: nos must be a whole number above 0.`);
    if (!Number.isInteger(r.measuredLengthMm) || r.measuredLengthMm < 1 || r.measuredLengthMm > 20000) return void errors.push(`Row ${i + 1}: measured length must be 1–20000 mm.`);
    if (!byOrder.has(l.orderId)) byOrder.set(l.orderId, []);
    byOrder.get(l.orderId)!.push({ line: l, row: r });
  });
  return { byOrder, errors };
}

export type LengthVsTol = 'OK' | 'SHORT' | 'OVER_TOL';
/** Received length vs ordered: below = SHORT (no negative tolerance), above ordered + agreed plus tol = OVER_TOL. */
export function lengthVsTolerance(orderedMm: number, measuredMm: number, tolPlusMaxMm: number): LengthVsTol {
  if (measuredMm < orderedMm) return 'SHORT';
  if (measuredMm > orderedMm + tolPlusMaxMm) return 'OVER_TOL';
  return 'OK';
}

/** Which vendor messages a receipt raises. The note goes on every receipt; the complaint only when out of tolerance. */
export function vendorMessagesFor(lots: { orderedLengthMm: number; measuredLengthMm: number }[], tolPlusMaxMm: number): { receiptNote: true; complaint: boolean; outOfTol: number } {
  const outOfTol = lots.filter((l) => lengthVsTolerance(l.orderedLengthMm, l.measuredLengthMm, tolPlusMaxMm) !== 'OK').length;
  return { receiptNote: true, complaint: outOfTol > 0, outOfTol };
}

export interface NoteLine {
  sectionLabel: string;
  orderedLengthMm: number;
  indentedNos: number | null;
  receivedNos: number;
  measuredLengthMm: number;
  receivedKg?: number | null;
}

// ---------------------------------------------------------------- receipt weight (Fix 16, Puja 06-12-2026)
// "318 nos ISMC 75x40 × 5940 mm shown 13.6 kg, should be ≈12.8 MT": the weighed weight was typed in MT into the kg
// field and the receipt note / vendor checks took it as kg (Aanchal at 100 % discrepancy). The standard weight is
// length (m) × nos × kg/m of the section master; a typed weight further from it than the gross limit (Costing Master
// BOM_CHECK RECEIPT_WT_PCT) is refused at entry and never used for the note or the checks.

/** Fallback only when the Costing Master has no BOM_CHECK RECEIPT_WT_PCT row yet (migration not applied). */
export const RECEIPT_WT_FALLBACK_PCT = 25;

/** Standard weight of a lot: measured length (m) × nos × kg/m (section master); null without kg/m. */
export function standardLotKg(lengthMm: number, nos: number, kgPerM: number | null | undefined): number | null {
  if (!kgPerM || kgPerM <= 0 || !(lengthMm > 0) || !(nos > 0)) return null;
  return Math.round((lengthMm / 1000) * nos * kgPerM * 1000) / 1000;
}

/**
 * Lot kg rule (Puja 06-12-2026, "Weights are standard, never typed"): the lot kg is the standard kg; a typed
 * weighbridge figure is kept apart (weighedKg) with its difference. No section master kg/m = the typed kg stays the
 * lot kg (nothing better known) and is flagged by the caller.
 */
export function lotWeights(o: { typedKg: number | null | undefined; lengthMm: number; nos: number; kgPerM: number | null | undefined }): { wtKg: number | null; weighedKg: number | null; diffKg: number | null; diffPct: number | null; standard: boolean } {
  const std = standardLotKg(o.lengthMm, o.nos, o.kgPerM);
  const typed = o.typedKg !== null && o.typedKg !== undefined && o.typedKg > 0 ? Math.round(o.typedKg * 1000) / 1000 : null;
  if (std === null) return { wtKg: typed, weighedKg: typed, diffKg: null, diffPct: null, standard: false };
  const diffKg = typed === null ? null : Math.round((typed - std) * 1000) / 1000;
  return { wtKg: std, weighedKg: typed, diffKg, diffPct: diffKg === null ? null : Math.round((diffKg / std) * 1000) / 10, standard: true };
}

export interface ReceiptWtVerdict {
  /** true = the typed weight can be used (or nothing to compare with). */
  ok: boolean;
  stdKg: number | null;
  /** Typed vs standard, %. */
  devPct: number | null;
  /** The typed figure × 1000 is within the limit: it was typed in MT. */
  likelyMt: boolean;
  message: string | null;
}

const fmtKg = (n: number) => Math.round(n).toLocaleString('en-IN');

/** Typed (weighed) weight of a lot against its standard weight; outside ±limitPct = not usable. */
export function receiptWtCheck(o: { actualKg: number | null | undefined; lengthMm: number; nos: number; kgPerM: number | null | undefined; limitPct: number; label?: string }): ReceiptWtVerdict {
  const std = standardLotKg(o.lengthMm, o.nos, o.kgPerM);
  const a = o.actualKg ?? null;
  if (a === null || !(a > 0) || std === null || std <= 0) return { ok: true, stdKg: std, devPct: null, likelyMt: false, message: null };
  const dev = Math.round(((a - std) / std) * 1000) / 10;
  if (Math.abs(dev) <= o.limitPct) return { ok: true, stdKg: std, devPct: dev, likelyMt: false, message: null };
  const likelyMt = Math.abs(((a * 1000 - std) / std) * 100) <= o.limitPct;
  const what = `${o.label ? `${o.label}: ` : ''}weight ${a.toLocaleString('en-IN')} kg is ${dev > 0 ? '+' : ''}${dev} % from the standard ${fmtKg(std)} kg (${o.nos} nos × ${o.lengthMm} mm × ${o.kgPerM} kg/m, limit ±${o.limitPct} %).`;
  return { ok: false, stdKg: std, devPct: dev, likelyMt, message: `${what} ${likelyMt ? `Looks like MT – enter ${fmtKg(a * 1000)} kg.` : 'Check the weighbridge slip and enter the weight in kg.'}` };
}

/** Kg shown for a lot (receipt note, checks): the weighed kg when plausible, else the standard kg. */
export function lotKgShown(o: { wtKg: number | null | undefined; lengthMm: number; nos: number; kgPerM: number | null | undefined; limitPct: number }): number | null {
  const v = receiptWtCheck({ actualKg: o.wtKg, lengthMm: o.lengthMm, nos: o.nos, kgPerM: o.kgPerM, limitPct: o.limitPct });
  if (o.wtKg && o.wtKg > 0 && v.ok) return o.wtKg;
  return v.stdKg;
}

/** Remove every forbidden (client / party) name from a text, case-insensitive, whole phrase. */
export function stripNames(text: string, forbidden: string[]): string {
  let t = text;
  for (const n of forbidden.map((x) => x.trim()).filter((x) => x.length >= 3).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '—');
  }
  return t;
}
/** Throws when a forbidden name is still in the text (last guard before queueing a vendor message). */
export function assertNoClientNames(text: string, forbidden: string[]): void {
  const low = text.toLowerCase();
  const hit = forbidden.map((x) => x.trim()).filter((x) => x.length >= 3).find((n) => low.includes(n.toLowerCase()));
  if (hit) throw new Error(`Vendor message would show a client name (${hit}) – not queued.`);
}

/** WhatsApp receipt note to the vendor: indented vs received per section / length. Plain text, no client names. */
export function receiptNoteText(o: { company: string; vendorName: string; receiptNo: string; date: string; poRef: string | null; vehicleNo: string | null; lines: NoteLine[] }, forbidden: string[] = []): string {
  const rows = o.lines.map((l) => {
    const ind = l.indentedNos === null ? '–' : String(l.indentedNos);
    const len = l.measuredLengthMm === l.orderedLengthMm ? `${l.orderedLengthMm} mm` : `${l.orderedLengthMm} mm (recd ${l.measuredLengthMm} mm)`;
    const kg = l.receivedKg ? `, ${Math.round(l.receivedKg).toLocaleString('en-IN')} kg` : '';
    return `• ${l.sectionLabel} × ${len}: indented ${ind} nos, received ${l.receivedNos} nos${kg}`;
  });
  const text = [
    `${o.company} – material receipt note`,
    `To: ${o.vendorName}`,
    `Receipt ${o.receiptNo} dt ${o.date}${o.poRef ? ` · PO ${o.poRef}` : ''}${o.vehicleNo ? ` · vehicle ${o.vehicleNo}` : ''}`,
    ...rows,
    'Indented vs received as above. Any discrepancy notice follows separately.',
  ].join('\n');
  const clean = stripNames(text, forbidden);
  assertNoClientNames(clean, forbidden);
  return clean;
}

export type OutboxStatus = 'QUEUED' | 'HELD_AUTO_SEND_OFF' | 'NO_NUMBER' | 'SENT' | 'FAILED' | 'CANCELLED';
/** Status a new outbox message gets: no number = NO_NUMBER, flag off = HELD (logged "would send"), else QUEUED. */
export function outboxStatusFor(autoSend: boolean, to: string | null | undefined): OutboxStatus {
  if (!String(to ?? '').replace(/\D/g, '')) return 'NO_NUMBER';
  return autoSend ? 'QUEUED' : 'HELD_AUTO_SEND_OFF';
}

/** Lots the factory may not reject: a REJECTED (auto) decision becomes "Proposed reject – Puja decides". */
export function factoryLotState(decision: string, review: { pujaDecision: string | null } | null): { label: string; pendingPuja: boolean } {
  if (review?.pujaDecision === 'REJECT') return { label: 'Rejected – Puja', pendingPuja: false };
  if (review?.pujaDecision === 'ACCEPT') return { label: 'Accepted – Puja', pendingPuja: false };
  if (decision === 'REJECTED') return { label: 'Proposed reject – Puja decides', pendingPuja: true };
  if (decision === 'PENDING') return { label: 'Received – pending mapping', pendingPuja: false };
  if (decision === 'ACCEPTED_REPLANNED') return { label: 'Accepted re-planned', pendingPuja: false };
  return { label: decision === 'ACCEPTED' ? 'Accepted' : decision, pendingPuja: false };
}

// ---------------------------------------------------------------- incoming checklist (per IS)

export type CheckResult = 'OK' | 'NOT_OK' | 'NA';
export interface ChecklistItem {
  code: string;
  label: string;
  /** IS reference shown on the item (IS 2062 / IS 808 / IS 1239 / IS 1852). */
  isRef: string;
  /** Section types the item applies to (empty = all). */
  appliesTo: string[];
  mandatory: boolean;
}

/** Items that apply to a receipt's section types. */
export const checklistFor = (items: ChecklistItem[], sectionTypes: string[]) => {
  const types = new Set(sectionTypes.map((t) => t.toUpperCase()));
  return items.filter((i) => !i.appliesTo.length || i.appliesTo.some((t) => types.has(t.toUpperCase())));
};

/** Checklist state: COMPLETE (all mandatory answered, none NOT_OK), FINDINGS (a NOT_OK), INCOMPLETE. */
export function checklistState(items: ChecklistItem[], results: Record<string, CheckResult | undefined>): { state: 'COMPLETE' | 'FINDINGS' | 'INCOMPLETE'; missing: string[]; notOk: string[] } {
  const missing = items.filter((i) => i.mandatory && !results[i.code]).map((i) => i.code);
  const notOk = items.filter((i) => results[i.code] === 'NOT_OK').map((i) => i.code);
  return { state: notOk.length ? 'FINDINGS' : missing.length ? 'INCOMPLETE' : 'COMPLETE', missing, notOk };
}

/**
 * Factory purchase entry (Puja 04-12-2026, FAC-PUR / MAP-AUTO): the factory enters only party, section and rows of
 * received length + pieces; the app maps each row to the party's open PO (issued indent) line of that section whose
 * INDENTED length it matches within +0 / +tolPlusMaxMm, oldest indent first while a line has balance. A row matching
 * no line (short / over) goes to the nearest-length line (oldest on a tie) so the receipt module marks it out of
 * tolerance and it becomes "Proposed reject – Puja decides" (the factory never rejects). Weight = length x pcs x kg/m.
 */
export function mapReceivedRows(
  sectionKey: string,
  rows: { lengthMm: number; pcs: number; actualKg?: number | null }[],
  lines: OpenPoLine[],
  tolPlusMaxMm: number,
  /** Order sequence (user 04-12-2026): MC received date per order (ms); earlier MC is served first, whichever order raised the indent. */
  mcRank?: Map<number, number>,
  /** Supplier length step (exec_settings RM_SUPPLY_STEP_MM): the ordered length rounds up to it before the + tolerance. */
  stepMm = 0,
): { rows: InwardRow[]; outOfTol: number; errors: string[] } {
  const rank = (l: OpenPoLine) => mcRank?.get(l.orderId) ?? Number.MAX_SAFE_INTEGER;
  const own = lines.filter((l) => l.sectionKey === sectionKey).sort((a, b) => rank(a) - rank(b) || a.indentId - b.indentId || a.lineId - b.lineId);
  const errors: string[] = [];
  if (!own.length) return { rows: [], outOfTol: 0, errors: ['This party has no open PO line for that section.'] };
  const balance = new Map(own.map((l) => [l.lineId, Math.max(0, l.orderedBars - l.receivedBars)]));
  const out: InwardRow[] = [];
  let outOfTol = 0;
  const std = (l: OpenPoLine, len: number, pcs: number) => (l.kgPerM ? Math.round((len / 1000) * pcs * l.kgPerM * 1000) / 1000 : null);
  rows.forEach((r, i) => {
    // Actual weight of the row (user 05-12-2026: recorded at incoming) split over its lots by pieces; else standard.
    const kg = (l: OpenPoLine, len: number, pcs: number) => (r.actualKg && r.actualKg > 0 && r.pcs > 0 ? Math.round(((r.actualKg * pcs) / r.pcs) * 1000) / 1000 : std(l, len, pcs));
    if (!r.pcs && !r.lengthMm) return;
    if (!Number.isInteger(r.pcs) || r.pcs <= 0) return void errors.push(`Row ${i + 1}: pieces must be a whole number above 0.`);
    if (!Number.isInteger(r.lengthMm) || r.lengthMm < 1 || r.lengthMm > 20000) return void errors.push(`Row ${i + 1}: length must be 1–20000 mm.`);
    const match = own.filter((l) => r.lengthMm >= l.barLengthMm && r.lengthMm <= steppedLength(l.barLengthMm, stepMm) + tolPlusMaxMm);
    if (!match.length) {
      outOfTol++;
      const near = [...own].sort((a, b) => Math.abs(a.barLengthMm - r.lengthMm) - Math.abs(b.barLengthMm - r.lengthMm) || a.indentId - b.indentId)[0];
      out.push({ lineId: near.lineId, measuredLengthMm: r.lengthMm, nos: r.pcs, wtKg: kg(near, r.lengthMm, r.pcs) });
      return;
    }
    let left = r.pcs;
    for (const l of match) {
      if (left <= 0) break;
      const b = balance.get(l.lineId) ?? 0;
      if (b <= 0) continue;
      const take = Math.min(b, left);
      balance.set(l.lineId, b - take);
      out.push({ lineId: l.lineId, measuredLengthMm: r.lengthMm, nos: take, wtKg: kg(l, r.lengthMm, take) });
      left -= take;
    }
    // More pieces than the open balance: the extra stays on the newest matching line (shown as over-supply).
    if (left > 0) {
      const l = match[match.length - 1];
      out.push({ lineId: l.lineId, measuredLengthMm: r.lengthMm, nos: left, wtKg: kg(l, r.lengthMm, left) });
    }
  });
  return { rows: out, outOfTol, errors };
}

/**
 * Incoming weight check (user 05-12-2026): the actual weight of the received bars averaged to kg/m and compared with
 * the section's standard kg/m; tolerance from the Costing Master (BOM_CHECK KGM_TOL_PCT). Part of the internal TC.
 */
export function weighCheck(rows: { lengthMm: number; pcs: number; actualKg?: number | null }[], stdKgPerM: number | null, tolPct: number | null): { actualKg: number; metres: number; avgKgPerM: number | null; devPct: number | null; ok: boolean | null; text: string } {
  const weighed = rows.filter((r) => r.pcs > 0 && r.lengthMm > 0 && r.actualKg && r.actualKg > 0);
  const actualKg = Math.round(weighed.reduce((t, r) => t + (r.actualKg ?? 0), 0) * 1000) / 1000;
  const metres = Math.round(weighed.reduce((t, r) => t + (r.pcs * r.lengthMm) / 1000, 0) * 1000) / 1000;
  const avg = metres > 0 ? Math.round((actualKg / metres) * 1000) / 1000 : null;
  const devPct = avg !== null && stdKgPerM ? Math.round(((avg - stdKgPerM) / stdKgPerM) * 10000) / 100 : null;
  const ok = devPct === null || tolPct === null ? null : Math.abs(devPct) <= tolPct;
  const text = avg === null ? 'Weight not recorded' : `Actual ${actualKg} kg / ${metres} m = ${avg} kg/m${stdKgPerM ? ` vs standard ${stdKgPerM} kg/m (${devPct! > 0 ? '+' : ''}${devPct} %${tolPct !== null ? `, tol ±${tolPct} %` : ''})` : ''}${ok === false ? ' – OUTSIDE tolerance' : ok ? ' – within tolerance' : ''}`;
  return { actualKg, metres, avgKgPerM: avg, devPct, ok, text };
}
