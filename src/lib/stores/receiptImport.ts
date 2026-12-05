// Stores addition by Excel (Puja 05-12-2026: "add provision for direct excel import in the system against stores
// addition entry"). One row = one receipt into stores (purchase / fasteners inward / opening), same fields as the
// Receive form. Dry run first (check report), then import – all rows or none. Pure rules (tests/storesImport.test.ts).

import { itemKey } from './storesMaster';

export const RECEIPT_KINDS = ['PURCHASE', 'FASTENER_INWARD', 'OPENING'] as const;
export type ReceiptKind = (typeof RECEIPT_KINDS)[number];

export interface ImportRow {
  row: number;
  itemName: string;
  qty: number | null;
  uom: string | null;
  date: string | null;
  kind: ReceiptKind | null;
  vendorName: string | null;
  invoiceNo: string | null;
  rate: number | null;
  fastenerSize: string | null;
  fastenerGrade: string | null;
  lotNo: string | null;
  poNo: string | null;
  remarks: string | null;
}

type Col = Exclude<keyof ImportRow, 'row'>;
const HEAD: [Col, RegExp][] = [
  ['itemName', /^(item|item\s*name|item\s*description|description|material|particulars?)$/i],
  ['qty', /^(qty|quantity|qty\s*received|received\s*qty|nos|quantity\s*received)$/i],
  ['uom', /^(uom|unit|units)$/i],
  ['date', /^(date|receipt\s*date|received\s*date|grn\s*date|inward\s*date)$/i],
  ['kind', /^(type|kind|receipt\s*type|entry\s*type)$/i],
  ['vendorName', /^(vendor|supplier|party|vendor\s*name|supplier\s*name)$/i],
  ['invoiceNo', /^(invoice|invoice\s*no\.?|bill\s*no\.?|challan\s*no\.?|invoice\s*number)$/i],
  ['rate', /^(rate|rate\s*\/?\s*unit|unit\s*rate|price)$/i],
  ['fastenerSize', /^(size|fastener\s*size|bolt\s*size)$/i],
  ['fastenerGrade', /^(grade|fastener\s*grade|class)$/i],
  ['lotNo', /^(lot|lot\s*no\.?|heat|heat\s*no\.?|lot\s*\/\s*heat)$/i],
  ['poNo', /^(po|po\s*no\.?|order|for\s*order|order\s*po|client\s*po)$/i],
  ['remarks', /^(remarks?|note|notes)$/i],
];

const txt = (v: unknown) => {
  const t = v instanceof Date ? '' : String(v ?? '').replace(/\s+/g, ' ').trim();
  return t || null;
};
const numOf = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const pad = (n: number) => String(n).padStart(2, '0');

/** Date of a cell: a Date, an Excel serial, dd-mm-yyyy / dd/mm/yy / dd.mm.yyyy or yyyy-mm-dd (Indian day-first). */
export function cellDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // cellDates gives local midnight; read the calendar day as written.
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const t = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const mo = +m[2];
    const d = +m[1];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  return null;
}

/** Receipt type from a cell: purchase / fastener / opening (blank = the form's default). */
export function kindOf(v: unknown): ReceiptKind | null {
  const t = String(v ?? '').toUpperCase();
  if (!t.trim()) return null;
  if (/FASTEN|BOLT|NUT/.test(t)) return 'FASTENER_INWARD';
  if (/OPEN/.test(t)) return 'OPENING';
  if (/PURCH|RECEI|GRN|INWARD/.test(t)) return 'PURCHASE';
  return null;
}

/** Sheet rows -> import rows. Header = first row (within 15) naming an item and a qty column. */
export function parseReceiptSheet(rows: unknown[][]): { rows: ImportRow[]; badKind: number[] } {
  let hi = -1;
  let map: Partial<Record<Col, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m: Partial<Record<Col, number>> = {};
    (rows[i] ?? []).forEach((c, j) => {
      const t = String(c ?? '').replace(/\s+/g, ' ').replace(/[*:]+$/, '').trim();
      for (const [k, re] of HEAD) if (m[k] === undefined && re.test(t)) m[k] = j;
    });
    if (m.itemName !== undefined && m.qty !== undefined) {
      hi = i;
      map = m;
      break;
    }
  }
  if (hi < 0) throw new Error('Header row not found – the sheet needs at least the columns "Item" and "Qty" (also: Date, Type, Vendor, Invoice no, Rate, Size, Grade, Lot / heat, PO, Remarks).');
  const out: ImportRow[] = [];
  const badKind: number[] = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const get = (k: Col) => (map[k] === undefined ? null : r[map[k]!]);
    const itemName = txt(get('itemName')) ?? '';
    const qty = numOf(get('qty'));
    if (!itemName && qty === null) continue;
    if (/^(total|grand total|sub ?total)\b/i.test(itemName)) continue;
    const kRaw = get('kind');
    const kind = kindOf(kRaw);
    if (txt(kRaw) && !kind) badKind.push(i + 1);
    out.push({
      row: i + 1,
      itemName,
      qty,
      uom: txt(get('uom'))?.toUpperCase() ?? null,
      date: cellDate(get('date')),
      kind,
      vendorName: txt(get('vendorName')),
      invoiceNo: txt(get('invoiceNo')),
      rate: numOf(get('rate')),
      fastenerSize: txt(get('fastenerSize')),
      fastenerGrade: txt(get('fastenerGrade')),
      lotNo: txt(get('lotNo')),
      poNo: txt(get('poNo')),
      remarks: txt(get('remarks')),
    });
  }
  return { rows: out, badKind };
}

export interface MasterItem {
  id: number;
  name: string;
  uom: string;
}
export interface CheckedRow extends ImportRow {
  status: 'OK' | 'NEW_ITEM' | 'DUPLICATE' | 'ERROR';
  itemId: number | null;
  orderId: number | null;
  finalKind: ReceiptKind;
  finalDate: string;
  problems: string[];
}

export interface CheckCtx {
  items: MasterItem[];
  /** PO number (upper) -> order id. */
  orders: Map<string, number>;
  defaultKind: ReceiptKind;
  defaultDate: string;
  today: string;
  addMissing: boolean;
  /** Existing receipts as dupKey(...) keys. */
  existing: Set<string>;
}

/** Same item + date + qty + invoice = the same receipt (already in stores or twice in the file). */
export const dupKey = (itemId: number | string, date: string, qty: number, invoiceNo: string | null) => `${itemId}|${date}|${Math.round(qty * 1000)}|${String(invoiceNo ?? '').toUpperCase().replace(/\s+/g, '')}`;

/** Check every row against the stores master, orders and earlier receipts. Nothing is written. */
export function checkReceiptRows(rows: ImportRow[], badKind: number[], ctx: CheckCtx): CheckedRow[] {
  const byKey = new Map(ctx.items.map((i) => [itemKey(i.name), i]));
  const seen = new Set<string>();
  return rows.map((r) => {
    const problems: string[] = [];
    const it = r.itemName ? byKey.get(itemKey(r.itemName)) : undefined;
    if (!r.itemName) problems.push('Item name missing');
    else if (!it && !ctx.addMissing) problems.push('Item not in the stores master (add it on Items & min stock, or tick "add missing items")');
    if (r.qty === null || !(r.qty > 0)) problems.push('Qty must be above 0');
    if (r.rate !== null && r.rate < 0) problems.push('Rate below 0');
    const finalDate = r.date ?? ctx.defaultDate;
    if (finalDate > ctx.today) problems.push('Date in the future');
    if (badKind.includes(r.row)) problems.push('Type not understood (use Purchase / Fasteners / Opening)');
    const finalKind = r.kind ?? ctx.defaultKind;
    if (finalKind === 'FASTENER_INWARD' && !r.fastenerSize) problems.push('Fastener size needed (e.g. M16 x 60)');
    if (it && r.uom && it.uom && r.uom.replace(/S$/, '') !== it.uom.toUpperCase().replace(/S$/, '')) problems.push(`UOM ${r.uom} differs from the master (${it.uom})`);
    let orderId: number | null = null;
    if (r.poNo) {
      orderId = ctx.orders.get(r.poNo.toUpperCase().trim()) ?? null;
      if (!orderId) problems.push(`PO ${r.poNo} not found in orders`);
    }
    let status: CheckedRow['status'] = problems.length ? 'ERROR' : it ? 'OK' : 'NEW_ITEM';
    if (status !== 'ERROR' && r.qty) {
      const k = dupKey(it?.id ?? `NEW:${itemKey(r.itemName)}`, finalDate, r.qty, r.invoiceNo);
      if (ctx.existing.has(k)) {
        status = 'DUPLICATE';
        problems.push('Already received in stores (same item, date, qty, invoice) – skipped');
      } else if (seen.has(k)) {
        status = 'DUPLICATE';
        problems.push('Repeated in the file – skipped');
      }
      seen.add(k);
    }
    return { ...r, status, itemId: it?.id ?? null, orderId, finalKind, finalDate, problems };
  });
}

export function checkSummary(rows: CheckedRow[]) {
  const c = (s: CheckedRow['status']) => rows.filter((r) => r.status === s).length;
  return { total: rows.length, ok: c('OK'), newItem: c('NEW_ITEM'), duplicate: c('DUPLICATE'), error: c('ERROR') };
}
