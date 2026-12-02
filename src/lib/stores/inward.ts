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
    if (!Number.isInteger(r.measuredLengthMm) || r.measuredLengthMm < 100 || r.measuredLengthMm > 20000) return void errors.push(`Row ${i + 1}: measured length must be 100–20000 mm.`);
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
    const kg = l.receivedKg ? `, ${Math.round(l.receivedKg * 10) / 10} kg` : '';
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
