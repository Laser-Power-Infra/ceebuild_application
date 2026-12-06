/**
 * Old indents of closed contracts (Puja 06-12-2026: "old jitne closed contracts h unka bhi indent auto create krk uska
 * bhi mapping k sath link krdo" – "only if sale affected against them"). For every order with a sale (Tally sales
 * linked, app invoice / dispatch, legacy dispatch) and its register marks, one app indent per old indent no. (CIND…)
 * and one "from old stock" indent; one indent line per register mark, linked both ways (register_lines.
 * app_indent_line_id, indent line for_mark). Status LEGACY: a record only – never issued, never in the RM / cockpit /
 * cash-flow pending lists, no receipt or stock is created (the steel was bought, cut and sold long ago).
 * Purchase in = the Power BI PO lines of the indent (legacy reference) confirmed by the Tally purchase of that PO no.
 * Pure rules; the loader is scripts/legacy_indents_closed.ts (dry run first).
 */
import { purchaseFor, type ErpPoRow } from './supplyBackfill';

export const LEGACY_INDENT_STATUS = 'LEGACY';
export const LEGACY_INDENT_LABEL = 'Legacy – old indent of a closed contract (sale effected), auto-created from the register 06-12-2026';

export interface LegacyRegLine {
  id: number;
  orderId: number;
  markNo: string | null;
  section: string | null;
  sectionKey: string | null;
  indentKind: string;
  indentNo: string | null;
  rmOrderLengthMm: number | null;
  rmKgPerM: number | null;
  rmOrderQty: number | null;
  rmIndentWtKg: number | null;
  reqKg: number | null;
  reqNos: number | null;
  lengthMm: number | null;
}

export interface LegacyIndentLinePlan {
  registerLineId: number;
  sectionKey: string;
  sectionLabel: string | null;
  barLengthMm: number;
  lineType: 'CUSTOM' | 'STANDARD';
  forMark: string | null;
  bars: number;
  kgPerM: number | null;
  wtKg: number | null;
  orderedToKind: 'SUPPLIER' | 'STOCK' | 'NOT_ORDERED';
  orderedToName: string | null;
  orderRef: string | null;
  orderRate: number | null;
  orderDate: string | null;
  note: string;
}

export interface LegacyIndentPlan {
  orderId: number;
  /** App indent no.: LG-<order id>-<old indent no.> / LG-<order id>-STOCK. */
  indentNo: string;
  oldIndentNo: string | null;
  fromStock: boolean;
  lines: LegacyIndentLinePlan[];
}

const STD_BAR_MM = 6000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Bars of a legacy indent line (Fix 17, Puja 06-12-2026 – "LG-17: 50,928 bars for 46 MT"): the register gives no bar
 * count, so bars = weight / (bar length × kg/m) rounded up, never the required pieces. The register's RM order length
 * is the bar only when it is longer than the mark's piece, or a full-length member (>= the standard bar); a length
 * equal to / shorter than the piece is the piece length, so the standard bar (plan settings) is used. No weight or
 * no kg/m = 0 bars, shown as "–".
 */
export function legacyBars(o: { kg: number | null; kgPerM: number | null; registerLenMm: number | null; pieceLenMm: number | null; stdBarMm: number }): { bars: number; barLengthMm: number; basis: string } {
  const reg = o.registerLenMm && o.registerLenMm > 0 ? Math.round(o.registerLenMm) : null;
  const pieceSized = reg !== null && o.pieceLenMm !== null && o.pieceLenMm > 0 && reg <= o.pieceLenMm && reg < o.stdBarMm;
  const barLengthMm = reg !== null && !pieceSized ? reg : o.stdBarMm;
  const basis = reg === null ? 'standard bar (no RM order length on the register)' : pieceSized ? `standard bar (register length ${reg} mm = piece length)` : 'register RM order length';
  if (!o.kg || o.kg <= 0 || !o.kgPerM || o.kgPerM <= 0) return { bars: 0, barLengthMm, basis: 'bars not known – no weight or kg/m' };
  return { bars: Math.ceil(o.kg / ((barLengthMm / 1000) * o.kgPerM) - 1e-9), barLengthMm, basis };
}

/** App indent no. of an old indent (unique per order). */
export const legacyIndentNo = (orderId: number, oldIndentNo: string | null) => `LG-${orderId}-${oldIndentNo ? oldIndentNo.trim().toUpperCase().replace(/\s+/g, '') : 'STOCK'}`;

/**
 * Group the register marks of the orders into old indents. Lines without an indent ("NONE"), without a section or
 * already linked are returned in `skipped` with the reason. Weight = RM order qty (kg) of the register, else the RM
 * indent weight, else the required kg; bars = legacyBars (weight / (bar length × kg/m) rounded up; never the pieces).
 */
export function planLegacyIndents(lines: LegacyRegLine[], poRows: ErpPoRow[], kgPerMOf: (sectionKey: string) => number | null, stdBarMm: number = STD_BAR_MM): { indents: LegacyIndentPlan[]; skipped: { registerLineId: number; orderId: number; mark: string | null; reason: string }[] } {
  const by = new Map<string, LegacyIndentPlan>();
  const skipped: { registerLineId: number; orderId: number; mark: string | null; reason: string }[] = [];
  for (const l of lines) {
    const kind = l.indentKind === 'FROM_STOCK' ? 'STOCK' : l.indentKind === 'INDENT' && l.indentNo ? 'INDENT' : null;
    if (!kind) {
      skipped.push({ registerLineId: l.id, orderId: l.orderId, mark: l.markNo, reason: l.indentKind === 'INDENT' ? 'Indent no. blank on the register line' : 'No indent on the register line' });
      continue;
    }
    const sk = (l.sectionKey ?? '').trim();
    if (!sk) {
      skipped.push({ registerLineId: l.id, orderId: l.orderId, mark: l.markNo, reason: 'Section missing on the register line' });
      continue;
    }
    const indentNo = legacyIndentNo(l.orderId, kind === 'INDENT' ? l.indentNo : null);
    const plan = by.get(indentNo) ?? { orderId: l.orderId, indentNo, oldIndentNo: kind === 'INDENT' ? l.indentNo : null, fromStock: kind === 'STOCK', lines: [] };
    const kgPerM = l.rmKgPerM && l.rmKgPerM > 0 ? l.rmKgPerM : kgPerMOf(sk);
    const wt = [l.rmOrderQty, l.rmIndentWtKg, l.reqKg].find((x) => x !== null && x > 0) ?? null;
    const { bars, barLengthMm } = legacyBars({ kg: wt, kgPerM, registerLenMm: l.rmOrderLengthMm, pieceLenMm: l.lengthMm, stdBarMm });
    let ordered: Pick<LegacyIndentLinePlan, 'orderedToKind' | 'orderedToName' | 'orderRef' | 'orderRate' | 'orderDate' | 'note'>;
    if (kind === 'STOCK') ordered = { orderedToKind: 'STOCK', orderedToName: 'Old stock', orderRef: null, orderRate: null, orderDate: null, note: 'From old stock (register)' };
    else {
      const p = purchaseFor(l.indentNo, sk, poRows);
      const first = p.lines[0];
      ordered = first
        ? { orderedToKind: 'SUPPLIER', orderedToName: first.supplier, orderRef: first.poNo, orderRate: first.rate, orderDate: first.date, note: `Purchase from the Power BI PO lines (${first.basis})${p.lines.length > 1 ? ` – ${p.lines.length} PO lines, first taken` : ''}` }
        : { orderedToKind: 'NOT_ORDERED', orderedToName: null, orderRef: null, orderRate: null, orderDate: null, note: p.note ?? 'Purchase not traced' };
    }
    plan.lines.push({ registerLineId: l.id, sectionKey: sk, sectionLabel: l.section, barLengthMm, lineType: barLengthMm === stdBarMm ?'STANDARD' : 'CUSTOM', forMark: l.markNo ? l.markNo.trim().toUpperCase() : null, bars, kgPerM, wtKg: wt !== null ? r3(wt) : null, ...ordered });
    by.set(indentNo, plan);
  }
  return { indents: [...by.values()], skipped };
}
