// Purchase section (Puja Agarwal, GM, 05-12-2026). Pure rules, no DB (tests/purchaseSection.test.ts).
// Indent lines in three groups; plates / flats shown as thickness + width + length; received kg per line; close /
// short-close within Puja's rules; comparative statement with the target price; numbering; pending + follow-up.

export const PURCHASE_GROUPS = ['STANDARD', 'DIFFERENTIAL', 'BOUGHT_OUT'] as const;
export type PurchaseGroup = (typeof PURCHASE_GROUPS)[number];
export const PURCHASE_GROUP_LABELS: Record<PurchaseGroup, string> = {
  STANDARD: 'Standard sections (standard bar length)',
  DIFFERENTIAL: 'Differential lengths',
  BOUGHT_OUT: 'Non-RM / bought-out',
};

export type LineSrc = 'RM' | 'BO';
export const AUTO_BASIS = 'Auto - within Puja rules';
export const ADMIN_BASIS = 'Admin approved';
export const CLOSE_KINDS = ['CLOSED', 'SHORT_CLOSED'] as const;
export type CloseKind = (typeof CLOSE_KINDS)[number];
export const CLOSE_LABELS: Record<string, string> = { CLOSED: 'Closed', SHORT_CLOSED: 'Short-closed', CANCELLED: 'Cancelled' };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Group of an indent line: bought-out BOM lines = BOUGHT_OUT; RM bars of the standard bar length on a nested
 * (STANDARD) line = STANDARD; every other RM line (custom multiple, over-length, odd bar length) = DIFFERENTIAL.
 */
export function groupOf(l: { src: LineSrc; lineType?: string | null; barLengthMm?: number | null }, stdBarMm: number): PurchaseGroup {
  if (l.src === 'BO') return 'BOUGHT_OUT';
  return l.lineType === 'STANDARD' && l.barLengthMm === stdBarMm ? 'STANDARD' : 'DIFFERENTIAL';
}

/** Plates / flats (Puja 05-12): the thickness is the section; width (and length) are dimensions. Null = not a plate / flat. */
export function plateDims(label: string | null | undefined): { kind: 'Plate' | 'Flat'; thicknessMm: number; widthMm: number } | null {
  const t = String(label ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  const kind = /^(PL|PLATE|CHQ|CHEQUERED)\b/.test(t) ? 'Plate' : /^(FL|FLAT|MS FLAT|GI FLAT)\b/.test(t) ? 'Flat' : null;
  if (!kind) return null;
  const m = t.match(/(\d+(?:\.\d+)?)\s*[X×*]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!(a > 0 && b > 0)) return null;
  return { kind, thicknessMm: Math.min(a, b), widthMm: Math.max(a, b) };
}

/** Item text for a vendor (enquiry / annexure): plates and flats as thickness x width x length; never client names. */
export function itemText(sectionLabel: string, lengthMm: number | null | undefined): string {
  const p = plateDims(sectionLabel);
  const len = lengthMm && lengthMm > 0 ? `${lengthMm.toLocaleString('en-IN')} mm` : null;
  if (p) return `${p.kind} ${p.thicknessMm} mm thick x ${p.widthMm} mm wide${len ? ` x ${len} long` : ''}`;
  return `${sectionLabel}${len ? ` x ${len}` : ''}`;
}

/** Section of an item for grouping / target price: plates and flats by thickness ("PLATE 10", "FLAT 6"). */
export function purchaseSection(sectionLabel: string): string {
  const p = plateDims(sectionLabel);
  return p ? `${p.kind.toUpperCase()} ${p.thicknessMm}` : sectionLabel.toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * Received kg per RM indent line: GRN lots are booked per order + section, so each order + section's received kg is
 * spread over its lines oldest first (line id order), each line taking at most its own kg; any excess stays on the
 * last line (over-supply is shown, not hidden).
 */
export function allocateReceived(
  lines: { id: number; orderId: number; sectionKey: string; wtKg: number }[],
  received: Map<string, number>,
): Map<number, number> {
  const out = new Map<number, number>();
  const by = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = recKey(l.orderId, l.sectionKey);
    by.set(k, [...(by.get(k) ?? []), l]);
  }
  for (const [k, ls] of by) {
    let left = received.get(k) ?? 0;
    const sorted = [...ls].sort((a, b) => a.id - b.id);
    sorted.forEach((l, i) => {
      const take = i === sorted.length - 1 ? Math.max(0, left) : Math.max(0, Math.min(left, l.wtKg));
      out.set(l.id, r3(take));
      left -= take;
    });
  }
  return out;
}
export const recKey = (orderId: number, sectionKey: string) => `${orderId}|${sectionKey.toUpperCase().trim()}`;

export interface CloseFacts {
  orderedQty: number;
  receivedQty: number;
  tolPct: number;
  indentCancelled?: boolean;
  orderCancelled?: boolean;
  altApproved?: boolean;
}

/**
 * Close / short-close within Puja's rules (05-12): the line closes on its own ("Auto - within Puja rules") when the
 * balance is within the tolerance % of the ordered qty, the indent / client order is cancelled, or the line was
 * replaced by an approved alternate size. Anything else needs Admin approval. Returns the reason, or null.
 */
export function autoCloseReason(f: CloseFacts): string | null {
  if (f.indentCancelled) return 'Indent cancelled';
  if (f.orderCancelled) return 'Client order cancelled / short-closed';
  if (f.altApproved) return 'Replaced by an approved alternate size';
  if (!(f.orderedQty > 0)) return null;
  const bal = f.orderedQty - f.receivedQty;
  if (bal <= 0) return 'Fully received';
  const pct = (bal / f.orderedQty) * 100;
  return pct <= f.tolPct ? `Balance ${r2(pct)} % of ordered – within ${f.tolPct} %` : null;
}

/** Target price of a section: latest approved PO rate, else the Costing Master rate of the day; with its source. */
export function targetPrice(lastPo: { rate: number; date: string; ref: string | null } | null, costing: { rate: number; from: string } | null): { rate: number; source: string } | null {
  if (lastPo && lastPo.rate > 0) return { rate: lastPo.rate, source: `Last PO ${lastPo.ref ?? ''} ${lastPo.date}`.replace(/\s+/g, ' ').trim() };
  if (costing && costing.rate > 0) return { rate: costing.rate, source: `Costing Master from ${costing.from}` };
  return null;
}

export interface QuoteIn {
  enquiryLineId: number;
  vendorId: number;
  vendorName: string;
  rate: number;
  rateUnit: string;
  deliveryDays: number | null;
  remarks: string | null;
}
export interface CompareRow {
  enquiryLineId: number;
  item: string;
  qtyKg: number | null;
  qtyNos: number | null;
  target: { rate: number; source: string } | null;
  quotes: (QuoteIn & { rank: number; vsTargetPct: number | null; value: number | null })[];
  l1: (QuoteIn & { value: number | null }) | null;
}

/** Comparative statement: quotes per enquiry line, lowest first (L1, L2 …), value at the line qty, % over / under target. */
export function comparative(
  lines: { id: number; item: string; qtyKg: number | null; qtyNos: number | null }[],
  quotes: QuoteIn[],
  targets: Map<number, { rate: number; source: string } | null>,
): CompareRow[] {
  return lines.map((l) => {
    const target = targets.get(l.id) ?? null;
    const qs = quotes
      .filter((q) => q.enquiryLineId === l.id)
      .sort((a, b) => a.rate - b.rate || (a.deliveryDays ?? 999) - (b.deliveryDays ?? 999))
      .map((q, i) => {
        const qty = q.rateUnit === 'KG' ? l.qtyKg : l.qtyNos;
        return { ...q, rank: i + 1, value: qty != null ? r2(q.rate * qty) : null, vsTargetPct: target && q.rateUnit === 'KG' ? r2(((q.rate - target.rate) / target.rate) * 100) : null };
      });
    return { enquiryLineId: l.id, item: l.item, qtyKg: l.qtyKg, qtyNos: l.qtyNos, target, quotes: qs, l1: qs[0] ?? null };
  });
}

/** Financial year of a yyyy-mm-dd date: "26-27" for 01-04-2026 … 31-03-2027. */
export function fyOf(ymd: string): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
/** PO annexure no. (CB/PA/26-27/0001) and purchase enquiry no. (CB/PE/26-27/0001), numbered per financial year. */
export const annexureNo = (seq: number, ymd: string) => `CB/PA/${fyOf(ymd)}/${String(seq).padStart(4, '0')}`;
export const enquiryNo = (seq: number, ymd: string) => `CB/PE/${fyOf(ymd)}/${String(seq).padStart(4, '0')}`;

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

export type PendingState = 'OVERDUE' | 'DUE_SOON' | 'ON_TIME' | 'NO_DATE';
/** Delivery state of an ordered, open line on a date: overdue / due within the follow-up days / later / no date. */
export function pendingState(deliveryDate: string | null, asOf: string, followupDays: number): PendingState {
  if (!deliveryDate) return 'NO_DATE';
  const d = days(asOf, deliveryDate);
  return d < 0 ? 'OVERDUE' : d <= followupDays ? 'DUE_SOON' : 'ON_TIME';
}

/**
 * Follow-up due on a Tally PO: the next follow-up date set has come; else nothing logged for the follow-up days since
 * the last note (or the PO date) while delivery is due soon / overdue / not dated.
 */
export function followUpDue(o: { poDate: string | null; deliveryDate: string | null; lastNoteOn: string | null; nextDate: string | null }, today: string, followupDays: number): boolean {
  if (o.nextDate) return o.nextDate <= today;
  const since = o.lastNoteOn ?? o.poDate;
  const quiet = since ? days(since, today) >= followupDays : true;
  return quiet && pendingState(o.deliveryDate, today, followupDays) !== 'ON_TIME';
}

/** Row of Purchase orders › "By indent" (rule 240): one per indent no.; bought-out lines without an indent = one row. */
export interface IndentMapRow {
  /** IND-… as stored on the line's indent; null = bought-out lines from the BOM (no indent). */
  indentNo: string | null;
  lines: number;
  kg: number;
  orderedKg: number;
  receivedKg: number;
  value: number;
  toOrder: number;
}

/**
 * Purchase lines rolled up per indent no. (Puja 11-12-2026, rule 240: "tracking only through indent no against
 * clients" – replaces the indent ↔ client order mapping): lines, indent kg, RM ordered / received kg, purchase value at
 * the Tally PO rate and lines still to order (To order / Quote awaited). No order / client field.
 */
export function indentMapping(lines: { src: LineSrc; indentNo: string | null; kg: number | null; orderedQty: number; receivedQty: number; value: number | null; status: string }[]): IndentMapRow[] {
  const by = new Map<string, IndentMapRow>();
  for (const l of lines) {
    const k = l.indentNo ?? '';
    const c = by.get(k) ?? { indentNo: l.indentNo, lines: 0, kg: 0, orderedKg: 0, receivedKg: 0, value: 0, toOrder: 0 };
    c.lines++;
    c.kg += l.kg ?? 0;
    if (l.src === 'RM') {
      c.orderedKg += l.orderedQty;
      c.receivedKg += l.receivedQty;
    }
    c.value += l.value ?? 0;
    if (l.status === 'TO_ORDER' || l.status === 'QUOTE_AWAITED') c.toOrder++;
    by.set(k, c);
  }
  return [...by.values()].map((c) => ({ ...c, kg: r3(c.kg), orderedKg: r3(c.orderedKg), receivedKg: r3(c.receivedKg), value: r2(c.value) })).sort((a, b) => b.kg - a.kg || (a.indentNo ?? '~').localeCompare(b.indentNo ?? '~', 'en', { numeric: true }));
}

/** Weight of an RM line after an alternate size: same bars and length, new kg/m. */
export const altWeight = (bars: number, barLengthMm: number, kgPerM: number) => r3((bars * barLengthMm * kgPerM) / 1000);

/**
 * Common indent enquiry rule (Puja 25-12-2026): every enquiry line to a supplier carries its full size (a line whose
 * text has no figure at all cannot go) and the part drawing no. of its mark when one exists; never site / client /
 * party names (leaksIn guard). Returns the lines without any dimension.
 */
export function linesWithoutSize(items: string[]): string[] {
  return items.filter((t) => !/\d/.test(String(t ?? '')));
}
export function enquiryLine(item: string, drawingNo: string | null | undefined): string {
  return drawingNo ? `${item} (part drawing ${drawingNo})` : item;
}
