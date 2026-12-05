// All incoming steel from Tally vs TC status (Puja 05-12-2026: "for pending tc's why did the list of incoming materials
// as against tally data not reflect under the production view … the item mentioned is only angle, how if we have
// backward mapping of indent done for section identification").
// Pure helpers: section of a Tally line (from its item name, else backward-mapped through our PO no. to the indent lines
// of that PO, split by kg) and its TC status against the receipts entered in the app. Tested in tests/tallyIncoming.test.ts.
import { sectionKey } from '@/lib/bom/parse';
import { sectionSig } from '@/lib/finance/reconcile';
import { refKey } from '@/lib/finance/backwardProfit';
import { normNo } from '@/lib/dedupe';

/** Steel words in a Tally item name; anything else (bolts, paint, zinc, consumables) is not RM steel. */
const STEEL = /\b(ANGLE|ANG|ISA|CHANNEL|ISMC|MC|JOIST|ISMB|BEAM|FLAT|PLATE|CHEQUERED|CHQ|ROUND|RB|ROD|SQUARE|SQ|PIPE|TUBE|HR\s?SHEET|HR\s?COIL|STEEL|MS)\b/;
const NOT_STEEL = /\b(BOLT|NUT|WASHER|SCREW|PAINT|PRIMER|ZINC|ELECTRODE|WELDING|GAS|OXYGEN|DIESEL|WHEEL|DISC|BLADE|GRINDING|CUTTING|THINNER|HARDWARE|LUBRIC|OIL|GREASE)\b/;

export function isSteelItem(itemName: string | null | undefined): boolean {
  const t = String(itemName ?? '').toUpperCase();
  return STEEL.test(t) && !NOT_STEEL.test(t);
}

/** Section family of a name or section key (ANGLE, CHANNEL, FLAT, PLATE, ROUND, PIPE, BEAM, SQUARE) or null. */
export function familyOf(s: string | null | undefined): string | null {
  return sectionSig(s).family;
}

/** Section key from the item name when it carries the size ("MS ANGLE 50X50X6" -> ISA50X50X6), else null. */
/** Grade / standard / unit words dropped before reading the size ("IS 2062 E250 BR", "MS", "6 MTR"). */
export function cleanItem(s: string): string {
  return s
    .toUpperCase()
    .replace(/\bIS\s*[:-]?\s*\d{3,5}(\s*[:-]\s*\d{4})?\b/g, ' ')
    .replace(/\b(E|FE)\s?\d{3}[A-Z0-9]*\b|\bGR(ADE)?\.?\s*[A-Z0-9]+\b|\bBR\b|\bM\.?S\.?(?=\s|$)/g, ' ')
    .replace(/\b\d+(\.\d+)?\s*(MTR|MTRS|METER|METRE)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sectionFromItem(itemName: string | null | undefined): string | null {
  const clean = cleanItem(String(itemName ?? ''));
  const sig = sectionSig(clean);
  if (!sig.family || !sig.dims.length) return null;
  const k = sectionKey(clean);
  return k && /\d/.test(k) ? k : null;
}

export interface IndentRef {
  /** Our PO no. as written on the indent line (app rm_indent_lines.order_ref / legacy lg_indent_line.po_no). */
  poNo: string;
  sectionKey: string;
  kg: number;
  /** Order (PO no. of the client order) the indent line is for. */
  orderNo: string | null;
}

/** Indent lines of a Tally order ref: exact PO key, else the longest PO key (4+ chars) the ref starts with / contains
 * ("P.O. No: CB/PO/124 dated 01-12-2026"). */
export function lookupPo(orderRef: string | null | undefined, byPo: Map<string, IndentRef[]>): IndentRef[] {
  const k = refKey(orderRef);
  if (!k) return [];
  const exact = byPo.get(k);
  if (exact) return exact;
  let best: string | null = null;
  for (const key of byPo.keys()) if (key.length >= 4 && k.includes(key) && (!best || key.length > best.length)) best = key;
  return best ? byPo.get(best)! : [];
}

export type SectionBasis = 'ITEM' | 'INDENT' | 'INDENT_SPLIT' | 'NONE';
export interface SectionGuess {
  basis: SectionBasis;
  /** Sections with their share (1 = all) – several when the PO had several sizes of the family. */
  sections: { sectionKey: string; share: number }[];
  orders: string[];
  note: string;
}

/**
 * Section of one Tally line: from the item name when it has the size; else the indent lines of the same PO no. of the
 * same family (ANGLE -> only angles on that PO); one size = that size, several = split by their indent kg.
 */
export function guessSection(itemName: string | null | undefined, orderRef: string | null | undefined, byPo: Map<string, IndentRef[]>): SectionGuess {
  const lines = lookupPo(orderRef, byPo);
  const orders = [...new Set(lines.map((l) => l.orderNo).filter((x): x is string => !!x))];
  const own = sectionFromItem(itemName);
  if (own) return { basis: 'ITEM', sections: [{ sectionKey: own, share: 1 }], orders, note: 'Size in the Tally item name' };
  if (!refKey(orderRef)) return { basis: 'NONE', sections: [], orders, note: 'No size in the item name and no PO no. on the Tally entry' };
  if (!lines.length) return { basis: 'NONE', sections: [], orders, note: `PO ${orderRef} not found on any indent` };
  const fam = familyOf(itemName);
  const same = fam ? lines.filter((l) => familyOf(l.sectionKey) === fam) : lines;
  if (!same.length) return { basis: 'NONE', sections: [], orders, note: `PO ${orderRef} has no ${fam?.toLowerCase()} on its indent lines` };
  const kg = new Map<string, number>();
  for (const l of same) kg.set(l.sectionKey, (kg.get(l.sectionKey) ?? 0) + Math.max(0, l.kg));
  const total = [...kg.values()].reduce((a, b) => a + b, 0);
  const sections = [...kg.entries()]
    .map(([sectionKey, k]) => ({ sectionKey, share: total > 0 ? Math.round((k / total) * 1000) / 1000 : Math.round(1000 / kg.size) / 1000 }))
    .sort((a, b) => b.share - a.share);
  const ordersOfFam = [...new Set(same.map((l) => l.orderNo).filter((x): x is string => !!x))];
  return sections.length === 1
    ? { basis: 'INDENT', sections, orders: ordersOfFam, note: `From the indent of PO ${orderRef}` }
    : { basis: 'INDENT_SPLIT', sections, orders: ordersOfFam, note: `PO ${orderRef} has ${sections.length} sizes – split by indent kg, confirm with the GRN` };
}

export interface AppReceiptRef {
  id: number;
  receiptNo: string;
  supplier: string | null;
  invoiceNo: string | null;
  date: string;
  /** TC uploaded on the receipt, or NABL attached / not needed. */
  tcOk: boolean;
  sectionKeys: string[];
}

export type TcState = 'TC_RECEIVED' | 'TC_PENDING' | 'NOT_IN_APP';

const partyKey = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/\b(M\/S|MS|PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|AND|THE|INDUSTRIES|ENTERPRISES?|TRADERS?|STEELS?)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]/g, '');

export function sameParty(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = partyKey(a);
  const y = partyKey(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x)));
}

/**
 * The app receipt of a Tally line: same supplier and same invoice / challan no.; else same supplier, a receipt within
 * 7 days with a section of the line. TC status from that receipt; none = "not entered in the app" (a gap, TC pending).
 */
export function matchReceipt(
  t: { party: string | null; docNos: (string | null)[]; date: string; sectionKeys: string[] },
  receipts: AppReceiptRef[],
): { state: TcState; receipt: AppReceiptRef | null; how: string } {
  const docs = t.docNos.map((d) => normNo(d)).filter((d) => d.length >= 2);
  const mine = receipts.filter((r) => sameParty(r.supplier, t.party));
  let r = mine.find((x) => x.invoiceNo && docs.includes(normNo(x.invoiceNo))) ?? null;
  let how = 'same supplier + invoice / challan';
  if (!r && t.sectionKeys.length) {
    const day = Date.parse(t.date);
    r =
      mine.find((x) => Math.abs(Date.parse(x.date) - day) <= 7 * 86_400_000 && x.sectionKeys.some((k) => t.sectionKeys.includes(k))) ?? null;
    how = 'same supplier + section within 7 days';
  }
  if (!r) return { state: 'NOT_IN_APP', receipt: null, how: 'no matching receipt in the app' };
  return { state: r.tcOk ? 'TC_RECEIVED' : 'TC_PENDING', receipt: r, how };
}

/** kg of a Tally line: weight column, else qty in MT / quintal / kg. */
export function lineKg(weightKg: number | null, qty: number | null, uom: string | null | undefined): number | null {
  if (weightKg && weightKg > 0) return weightKg;
  if (qty === null || !Number.isFinite(qty)) return null;
  const u = String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (/^(MT|MTS|TON|TONS|TONNE|TONNES|T)$/.test(u)) return qty * 1000;
  if (/^(QTL|QUINTAL|QUINTALS)$/.test(u)) return qty * 100;
  if (/^(KG|KGS|KILOGRAM|KILOGRAMS)$/.test(u)) return qty;
  return null;
}

/** Indent lines keyed by our PO no. (same key as the Tally order ref: refKey). */
export function indexByPo(lines: IndentRef[]): Map<string, IndentRef[]> {
  const m = new Map<string, IndentRef[]>();
  for (const l of lines) {
    const k = refKey(l.poNo);
    if (k) m.set(k, [...(m.get(k) ?? []), l]);
  }
  return m;
}
