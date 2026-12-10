// Statutory checks (Puja 01-12-2026, mail E "Statutory"). Pure; tolerances / rates / thresholds from acc_settings.
//   GST:  sales (Tally T01) vs dispatches (app) · purchases (Tally T05 / T06) vs GSTR-2B upload · GST-TDS credit
//         (portal upload) vs GST-TDS booked on receipts (short-payment split).
//   TDS:  TDS deducted by clients (26AS upload) vs TDS booked on receipts; expected TDS we must deduct under
//         194C / 194J / 194Q per party (section master + thresholds).
//   Contractor PF / ESI challans for the wage month before a contractor bill is approved (block).
//   ITC-04: inputs / capital goods sent on job-work challans must come back within 1 year (alerts before).
import { daysBetween, addDays } from './dates';

const r2 = (n: number) => Math.round(n * 100) / 100;
export const normGstin = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Invoice no. for matching: upper-case alphanumerics, leading zeros of the numeric tail dropped. */
export const normInv = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]*)0+(\d)/, '$1$2');
const normName = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/\b(M\/S|PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|AND|THE)\b/g, '')
    .replace(/[^A-Z]/g, '');
export const sameParty = (a: string | null | undefined, b: string | null | undefined) => {
  const x = normName(a);
  const y = normName(b);
  return x.length >= 4 && y.length >= 4 && (x === y || x.includes(y) || y.includes(x));
};

// ---------------------------------------------------------------- upload parsing (CSV / TSV / XLSX rows / 2B JSON)
export type ImportKind = 'GSTR2B' | 'AS26' | 'GST_TDS' | 'GSTR1' | 'GSTR3B' | 'TDS_RETURN';
export const IMPORT_KIND_LABEL: Record<ImportKind, string> = { GSTR2B: 'GSTR-2B (purchases ITC)', AS26: 'Form 26AS (TDS by clients)', GST_TDS: 'GST-TDS credit (GSTR-7 by clients)', GSTR1: 'GSTR-1 (sales filed, B2B)', GSTR3B: 'GSTR-3B (monthly summary return filed)', TDS_RETURN: 'TDS return filed (24Q / 26Q, TDS we deducted)' };
/** Statements filed per financial year (period "2026-27"); the others are monthly (period "2026-11"). */
export const FY_IMPORT_KINDS: readonly ImportKind[] = ['AS26', 'TDS_RETURN'];
export const isFyKind = (k: string) => (FY_IMPORT_KINDS as readonly string[]).includes(k);
/** Period check per statement: month yyyy-mm, or FY yyyy-yy with yy = next year. Returns an error text or null. */
export function periodError(kind: ImportKind, period: string): string | null {
  if (isFyKind(kind)) {
    const m = period.match(/^(\d{4})-(\d{2})$/);
    if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) return 'Period = financial year, e.g. 2026-27.';
    return null;
  }
  const m = period.match(/^(\d{4})-(\d{2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return 'Period = month, e.g. 2026-11.';
  return null;
}
/** FY choices for the period picker: the given FY and the `back` years before it, newest first. */
export function fyChoices(fy: string, back = 6): string[] {
  const y = Number(fy.slice(0, 4)) || new Date().getFullYear();
  return Array.from({ length: back + 1 }, (_, i) => `${y - i}-${String((y - i + 1) % 100).padStart(2, '0')}`);
}

export interface ImportLine {
  partyId: string | null; // GSTIN / TAN
  partyName: string | null;
  docNo: string | null;
  docDate: string | null;
  section: string | null;
  amount: number | null; // invoice value / amount paid
  taxable: number | null;
  tax: number | null; // total GST / TDS
}

const HEADS: Record<ImportKind, Record<keyof ImportLine, RegExp>> = {
  GSTR2B: {
    partyId: /gstin/i,
    partyName: /trade|legal|supplier name|name/i,
    docNo: /invoice\s*(no|number)|note\s*(no|number)|document\s*(no|number)/i,
    docDate: /invoice\s*date|note\s*date|document\s*date|date/i,
    section: /invoice\s*type|type/i,
    amount: /invoice\s*value|note\s*value|document\s*value/i,
    taxable: /taxable/i,
    tax: /^$/, // summed from IGST / CGST / SGST / cess
  },
  GSTR1: {
    partyId: /gstin|uin/i,
    partyName: /receiver|recipient|trade|legal|name/i,
    docNo: /invoice\s*(no|number)|note\s*(no|number)|document\s*(no|number)/i,
    docDate: /invoice\s*date|note\s*date|document\s*date|date/i,
    section: /invoice\s*type|type/i,
    amount: /invoice\s*value|note\s*value|document\s*value/i,
    taxable: /taxable/i,
    tax: /^$/,
  },
  // GSTR-3B is a summary return: read from the portal JSON or PDF (rows = table codes, see GSTR3B_ROWS).
  GSTR3B: { partyId: /^table$|table\s*(no|code)/i, partyName: /nature|details|description/i, docNo: /^$/, docDate: /^$/, section: /^$/, amount: /^$/, taxable: /taxable/i, tax: /^$/ },
  TDS_RETURN: {
    partyId: /pan|pan of|deductee pan/i,
    partyName: /deductee|party|name/i,
    docNo: /^$/,
    docDate: /date of (payment|credit)|payment date|credit date|date/i,
    section: /section/i,
    amount: /amount\s*(paid|credited)|amount/i,
    taxable: /^$/,
    tax: /tds|tax\s*deducted|total\s*tax/i,
  },
  AS26: {
    partyId: /tan/i,
    partyName: /deductor|name/i,
    docNo: /^$/,
    docDate: /transaction\s*date|date of (payment|credit)|date/i,
    section: /section/i,
    amount: /amount\s*(paid|credited)/i,
    taxable: /^$/,
    tax: /tax\s*deducted|tds\s*deducted|^tds/i,
  },
  GST_TDS: {
    partyId: /gstin/i,
    partyName: /deductor|name/i,
    docNo: /^$/,
    docDate: /period|month/i,
    section: /^$/,
    amount: /^$/,
    taxable: /taxable|value/i,
    tax: /^$/,
  },
};
const toNum = (s: unknown) => {
  const t = String(s ?? '').replace(/[,\s₹]/g, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
/** dd-mm-yyyy / dd/mm/yyyy / yyyy-mm-dd / dd-Mon-yyyy / mm-yyyy (period) -> yyyy-mm-dd. */
export function toYmd(s: unknown): string | null {
  const t = String(s ?? '').trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const mon = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC';
  m = t.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{2,4})$/);
  if (m) {
    const k = mon.indexOf(m[2].toUpperCase());
    if (k >= 0) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(k / 3 + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = t.match(/^(\d{1,2})[-/](\d{4})$/) ?? t.match(/^(\d{2})(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}-01`;
  return null;
}

/** Rows (first non-empty row with a known header = header row) -> import lines. */
export function parseImportRows(kind: ImportKind, rows: unknown[][]): { lines: ImportLine[]; errors: string[] } {
  const errors: string[] = [];
  const map = HEADS[kind];
  const hi = rows.findIndex((r) => r.some((c) => map.partyId.test(String(c ?? ''))));
  if (hi < 0) return { lines: [], errors: [`No header row found (need a ${kind === 'AS26' ? 'TAN' : 'GSTIN'} column).`] };
  // Portal Excel (GSTR-2B / GSTR-1): two header rows – "Invoice details" over "Invoice number / Invoice date …",
  // "Tax Amount" over "Integrated / Central / State …". The sub-header row is joined to the header row.
  const top = rows[hi].map((c) => String(c ?? '').trim());
  const next = (rows[hi + 1] ?? []).map((c) => String(c ?? '').trim());
  const pidCol = top.findIndex((c) => map.partyId.test(c));
  const isSub = next.length > 0 && !normGstin(next[pidCol] ?? '').match(/^[0-9A-Z]{10,15}$/) && next.filter((c) => c && !/^[\d.,\-₹\s]+$/.test(c)).length >= 2;
  const head = isSub ? top.map((h, i) => `${h} ${next[i] ?? ''}`.trim()).concat(next.slice(top.length)) : top;
  const start = isSub ? hi + 2 : hi + 1;
  const col = (re: RegExp, not?: RegExp) => (re.source === '^$' ? -1 : head.findIndex((h) => re.test(h) && !(not && not.test(h))));
  const c = {
    partyId: col(map.partyId),
    partyName: col(map.partyName, /gstin|tan/i),
    docNo: col(map.docNo),
    docDate: col(map.docDate, /filing|return/i),
    section: col(map.section),
    amount: col(map.amount),
    taxable: col(map.taxable),
    tax: col(map.tax),
  };
  const taxCols = kind === 'AS26' ? [] : head.map((h, i) => (/integrated|central|state|ut tax|cess|igst|cgst|sgst/i.test(h) && !/\brate\b/i.test(h) ? i : -1)).filter((i) => i >= 0);
  const lines: ImportLine[] = [];
  rows.slice(start).forEach((r, k) => {
    const g = (i: number) => (i >= 0 ? r[i] : null);
    const pid = normGstin(String(g(c.partyId) ?? ''));
    if (!pid) return;
    if (/TOTAL/.test(pid)) return;
    const tax = c.tax >= 0 ? toNum(g(c.tax)) : taxCols.length ? r2(taxCols.reduce((a, i) => a + (toNum(r[i]) ?? 0), 0)) : null;
    const line: ImportLine = {
      partyId: pid,
      partyName: String(g(c.partyName) ?? '').trim() || null,
      docNo: c.docNo >= 0 ? String(g(c.docNo) ?? '').trim() || null : null,
      docDate: toYmd(g(c.docDate)),
      section: c.section >= 0 ? String(g(c.section) ?? '').trim() || null : null,
      amount: toNum(g(c.amount)),
      taxable: toNum(g(c.taxable)),
      tax,
    };
    if ((kind === 'GSTR2B' || kind === 'GSTR1') && !line.docNo) errors.push(`Row ${start + k + 1}: invoice no. missing`);
    else lines.push(line);
  });
  return { lines, errors: errors.slice(0, 20) };
}

/** GSTR-2B JSON from the GST portal (data.docdata.b2b[].inv[] / cdnr[].nt[]). */
export function parse2bJson(j: unknown): ImportLine[] {
  const root = (j as { data?: { docdata?: Record<string, unknown> } })?.data?.docdata ?? (j as { docdata?: Record<string, unknown> })?.docdata ?? {};
  const out: ImportLine[] = [];
  const take = (arr: unknown, docKey: 'inv' | 'nt', sign: number) => {
    for (const s of (Array.isArray(arr) ? arr : []) as Record<string, unknown>[]) {
      for (const d of (Array.isArray(s[docKey]) ? s[docKey] : []) as Record<string, unknown>[]) {
        const n = (k: string) => toNum(d[k]);
        out.push({
          partyId: normGstin(String(s.ctin ?? '')),
          partyName: String(s.trdnm ?? '') || null,
          docNo: String(d.inum ?? d.ntnum ?? '') || null,
          docDate: toYmd(d.dt),
          section: docKey === 'nt' ? `CDN ${String(d.typ ?? '')}` : 'B2B',
          amount: n('val') === null ? null : sign * n('val')!,
          taxable: n('txval') === null ? null : sign * n('txval')!,
          tax: sign * r2((n('igst') ?? 0) + (n('cgst') ?? 0) + (n('sgst') ?? 0) + (n('cess') ?? 0)),
        });
      }
    }
  };
  take(root.b2b, 'inv', 1);
  take(root.b2ba, 'inv', 1);
  take(root.cdnr, 'nt', -1);
  return out;
}

// ---------------------------------------------------------------- GSTR-3B (summary return)
/** GSTR-3B rows kept (partyId = code): table 3.1 outward supplies, table 4 ITC. */
export const GSTR3B_ROWS: Record<string, string> = {
  T31A: '3.1(a) Outward taxable supplies (other than zero / nil / exempt)',
  T31B: '3.1(b) Outward zero-rated supplies',
  T31C: '3.1(c) Other outward supplies (nil rated, exempted)',
  T31D: '3.1(d) Inward supplies liable to reverse charge',
  T31E: '3.1(e) Non-GST outward supplies',
  T4A: '4(A) ITC available (total)',
  T4B: '4(B) ITC reversed',
  T4C: '4(C) Net ITC available',
};
/** Portal GSTR-3B JSON (sup_details / itc_elg) -> one line per table row (tax = IGST + CGST + SGST + cess). */
export function parse3bJson(j: unknown): ImportLine[] {
  const root = ((j as { data?: Record<string, unknown> })?.data ?? j ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const tax = (o: Record<string, unknown> | undefined) => r2((toNum(o?.iamt) ?? 0) + (toNum(o?.camt) ?? 0) + (toNum(o?.samt) ?? 0) + (toNum(o?.csamt) ?? 0));
  const line = (code: string, o: Record<string, unknown> | undefined): ImportLine => ({ partyId: code, partyName: GSTR3B_ROWS[code], docNo: null, docDate: null, section: code.startsWith('T31') ? 'OUTWARD' : 'ITC', amount: null, taxable: toNum(o?.txval), tax: tax(o) });
  const out: ImportLine[] = [];
  const sup = (root.sup_details ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const map: [string, string][] = [['T31A', 'osup_det'], ['T31B', 'osup_zero'], ['T31C', 'osup_nil_exmp'], ['T31D', 'isup_rev'], ['T31E', 'osup_nongst']];
  for (const [code, k] of map) if (sup[k]) out.push(line(code, sup[k]));
  const itc = (root.itc_elg ?? {}) as { itc_avl?: Record<string, unknown>[]; itc_rev?: Record<string, unknown>[]; itc_net?: Record<string, unknown> };
  const sum = (arr: Record<string, unknown>[] | undefined) => (arr ?? []).reduce<Record<string, number>>((a, x) => ({ iamt: a.iamt + (toNum(x.iamt) ?? 0), camt: a.camt + (toNum(x.camt) ?? 0), samt: a.samt + (toNum(x.samt) ?? 0), csamt: a.csamt + (toNum(x.csamt) ?? 0) }), { iamt: 0, camt: 0, samt: 0, csamt: 0 });
  if (itc.itc_avl) out.push(line('T4A', sum(itc.itc_avl)));
  if (itc.itc_rev) out.push(line('T4B', sum(itc.itc_rev)));
  if (itc.itc_net) out.push(line('T4C', itc.itc_net));
  return out;
}

export type ThreeBStatus = 'MATCHED' | 'DIFF' | 'NOT_LOADED';
export interface ThreeBCheck { key: string; label: string; filed: number | null; against: string; other: number | null; diff: number | null; status: ThreeBStatus }
/** One 3B figure vs the other source (GSTR-1 / GSTR-2B / Tally): matched within `tol` rupees. */
export function threeBCheck(key: string, label: string, filed: number | null, against: string, other: number | null, tol: number): ThreeBCheck {
  if (filed === null || other === null) return { key, label, filed, against, other, diff: null, status: 'NOT_LOADED' };
  const diff = r2(filed - other);
  return { key, label, filed, against, other, diff, status: Math.abs(diff) <= tol ? 'MATCHED' : 'DIFF' };
}

// ---------------------------------------------------------------- purchases vs GSTR-2B
export type TwoBStatus = 'MATCHED' | 'VALUE_DIFF' | 'NOT_IN_2B' | 'NOT_IN_BOOKS' | 'NO_GSTIN';
export const TWO_B_LABEL: Record<TwoBStatus, string> = {
  MATCHED: 'Matched',
  VALUE_DIFF: 'Taxable value differs',
  NOT_IN_2B: 'In books, not in 2B – ITC at risk, follow up supplier',
  NOT_IN_BOOKS: 'In 2B, not booked in Tally',
  NO_GSTIN: 'Book entry without supplier GSTIN',
};
export interface BookBill {
  key: string;
  gstin: string | null;
  party: string | null;
  invoiceNo: string | null;
  date: string;
  taxable: number;
}
export function purchasesVs2B(books: BookBill[], twoB: ImportLine[], tolRs: number) {
  const idx = new Map<string, ImportLine[]>();
  for (const l of twoB) {
    const k = `${normGstin(l.partyId)}|${normInv(l.docNo)}`;
    idx.set(k, [...(idx.get(k) ?? []), l]);
  }
  const used = new Set<string>();
  const rows: { status: TwoBStatus; gstin: string | null; party: string | null; invoiceNo: string | null; date: string | null; books: number | null; portal: number | null; diff: number | null; bookKey: string | null }[] = [];
  for (const b of books) {
    if (!b.gstin) {
      rows.push({ status: 'NO_GSTIN', gstin: null, party: b.party, invoiceNo: b.invoiceNo, date: b.date, books: r2(b.taxable), portal: null, diff: null, bookKey: b.key });
      continue;
    }
    const k = `${normGstin(b.gstin)}|${normInv(b.invoiceNo)}`;
    const hit = idx.get(k);
    if (!hit) {
      rows.push({ status: 'NOT_IN_2B', gstin: b.gstin, party: b.party, invoiceNo: b.invoiceNo, date: b.date, books: r2(b.taxable), portal: null, diff: null, bookKey: b.key });
      continue;
    }
    used.add(k);
    const portal = r2(hit.reduce((a, l) => a + (l.taxable ?? 0), 0));
    const diff = r2(b.taxable - portal);
    rows.push({ status: Math.abs(diff) <= tolRs ? 'MATCHED' : 'VALUE_DIFF', gstin: b.gstin, party: b.party, invoiceNo: b.invoiceNo, date: b.date, books: r2(b.taxable), portal, diff, bookKey: b.key });
  }
  for (const [k, ls] of idx) {
    if (used.has(k)) continue;
    const l = ls[0];
    rows.push({ status: 'NOT_IN_BOOKS', gstin: l.partyId, party: l.partyName, invoiceNo: l.docNo, date: l.docDate, books: null, portal: r2(ls.reduce((a, x) => a + (x.taxable ?? 0), 0)), diff: null, bookKey: null });
  }
  return rows;
}

/** GSTR-1 (sales filed) vs Tally sales: same matching as 2B, books = Tally sales invoices (Puja 06-12-2026). */
export const GSTR1_LABEL: Record<TwoBStatus, string> = {
  MATCHED: 'Matched',
  VALUE_DIFF: 'Taxable value differs',
  NOT_IN_2B: 'In Tally sales, not in GSTR-1 – amend / file',
  NOT_IN_BOOKS: 'In GSTR-1, not in Tally sales',
  NO_GSTIN: 'Tally sale without buyer GSTIN (B2C / check ledger)',
};
/** TDS return filed (24Q / 26Q) vs TDS due on the Tally bills of the FY (Puja 06-12-2026). */
export const TDS_RETURN_LABEL: Record<CreditStatus, string> = {
  MATCHED: 'Matched',
  SHORT_IN_PORTAL: 'Return shows less TDS than due on Tally bills',
  EXCESS_IN_PORTAL: 'Return shows more TDS than the Tally bills need',
  NOT_IN_PORTAL: 'TDS due on Tally bills, not in the return',
  NOT_IN_BOOKS: 'In the return, no Tally bills for the party',
};

// ---------------------------------------------------------------- sales vs dispatches
export type SalesDispatchStatus = 'MATCHED' | 'DISPATCH_NO_INVOICE' | 'INVOICE_NOT_IN_TALLY' | 'TALLY_INVOICE_NO_DISPATCH' | 'QTY_DIFF';
export const SALES_DISPATCH_LABEL: Record<SalesDispatchStatus, string> = {
  MATCHED: 'Matched',
  DISPATCH_NO_INVOICE: 'Dispatch without invoice no.',
  INVOICE_NOT_IN_TALLY: 'Invoice on dispatch not in Tally sales',
  TALLY_INVOICE_NO_DISPATCH: 'Tally sales invoice with no dispatch in the app',
  QTY_DIFF: 'Invoiced kg ≠ dispatched kg',
};
export interface AppDispatch {
  id: number;
  orderId: number;
  date: string;
  invoiceNos: string[];
  kg: number | null;
}
export interface TallySale {
  voucherNo: string | null;
  date: string;
  party: string | null;
  kg: number | null;
  taxable: number;
}
export function salesVsDispatch(dispatches: AppDispatch[], sales: TallySale[], qtyTolPct: number) {
  const byInv = new Map<string, TallySale[]>();
  for (const s of sales) if (s.voucherNo) byInv.set(normInv(s.voucherNo), [...(byInv.get(normInv(s.voucherNo)) ?? []), s]);
  const used = new Set<string>();
  const rows: { status: SalesDispatchStatus; dispatchId: number | null; orderId: number | null; date: string; invoiceNo: string | null; party: string | null; appKg: number | null; tallyKg: number | null; taxable: number | null }[] = [];
  for (const d of dispatches) {
    if (!d.invoiceNos.length) {
      rows.push({ status: 'DISPATCH_NO_INVOICE', dispatchId: d.id, orderId: d.orderId, date: d.date, invoiceNo: null, party: null, appKg: d.kg, tallyKg: null, taxable: null });
      continue;
    }
    for (const inv of d.invoiceNos) {
      const hit = byInv.get(normInv(inv));
      if (!hit) {
        rows.push({ status: 'INVOICE_NOT_IN_TALLY', dispatchId: d.id, orderId: d.orderId, date: d.date, invoiceNo: inv, party: null, appKg: d.kg, tallyKg: null, taxable: null });
        continue;
      }
      used.add(normInv(inv));
      const kgs = hit.map((h) => h.kg).filter((x): x is number => x !== null);
      const tallyKg = kgs.length ? r2(kgs.reduce((a, x) => a + x, 0)) : null;
      const taxable = r2(hit.reduce((a, h) => a + h.taxable, 0));
      const qtyOk = d.invoiceNos.length > 1 || tallyKg === null || d.kg === null || d.kg === 0 || Math.abs(tallyKg - d.kg) / d.kg <= qtyTolPct / 100 + 1e-9;
      rows.push({ status: qtyOk ? 'MATCHED' : 'QTY_DIFF', dispatchId: d.id, orderId: d.orderId, date: d.date, invoiceNo: inv, party: hit[0].party, appKg: d.kg, tallyKg, taxable });
    }
  }
  for (const [k, hs] of byInv) {
    if (used.has(k)) continue;
    const h = hs[0];
    rows.push({ status: 'TALLY_INVOICE_NO_DISPATCH', dispatchId: null, orderId: null, date: h.date, invoiceNo: h.voucherNo, party: h.party, appKg: null, tallyKg: hs.some((x) => x.kg !== null) ? r2(hs.reduce((a, x) => a + (x.kg ?? 0), 0)) : null, taxable: r2(hs.reduce((a, x) => a + x.taxable, 0)) });
  }
  return rows;
}

// ---------------------------------------------------------------- TDS / GST-TDS: portal credit vs books, per party
export type CreditStatus = 'MATCHED' | 'SHORT_IN_PORTAL' | 'EXCESS_IN_PORTAL' | 'NOT_IN_PORTAL' | 'NOT_IN_BOOKS';
export const CREDIT_LABEL: Record<CreditStatus, string> = {
  MATCHED: 'Matched',
  SHORT_IN_PORTAL: 'Less credit in portal than booked – follow up the deductor',
  EXCESS_IN_PORTAL: 'More credit in portal than booked – book it',
  NOT_IN_PORTAL: 'Booked, no credit in portal',
  NOT_IN_BOOKS: 'Credit in portal, not booked',
};
export function creditVsBooks(book: { party: string; amount: number }[], portal: { partyId: string | null; party: string | null; amount: number }[], tolRs: number) {
  const rows: { status: CreditStatus; party: string; partyId: string | null; books: number | null; portal: number | null; diff: number | null }[] = [];
  const pAgg = new Map<string, { partyId: string | null; party: string | null; amount: number }>();
  for (const p of portal) {
    const k = p.partyId || normName(p.party);
    const x = pAgg.get(k) ?? { partyId: p.partyId, party: p.party, amount: 0 };
    x.amount += p.amount;
    pAgg.set(k, x);
  }
  const bAgg = new Map<string, number>();
  for (const b of book) bAgg.set(b.party, (bAgg.get(b.party) ?? 0) + b.amount);
  const used = new Set<string>();
  for (const [party, amt] of bAgg) {
    const hit = [...pAgg].find(([k, p]) => !used.has(k) && sameParty(p.party, party));
    if (!hit) {
      if (Math.abs(amt) > tolRs) rows.push({ status: 'NOT_IN_PORTAL', party, partyId: null, books: r2(amt), portal: null, diff: r2(amt) });
      continue;
    }
    used.add(hit[0]);
    const diff = r2(amt - hit[1].amount);
    rows.push({ status: Math.abs(diff) <= tolRs ? 'MATCHED' : diff > 0 ? 'SHORT_IN_PORTAL' : 'EXCESS_IN_PORTAL', party, partyId: hit[1].partyId, books: r2(amt), portal: r2(hit[1].amount), diff });
  }
  for (const [k, p] of pAgg) if (!used.has(k)) rows.push({ status: 'NOT_IN_BOOKS', party: p.party ?? p.partyId ?? '–', partyId: p.partyId, books: null, portal: r2(p.amount), diff: null });
  return rows;
}

// ---------------------------------------------------------------- TDS we deduct: 194C / 194J / 194Q
export interface TdsRule {
  section: string;
  ratePct: number;
  /** Single payment above which TDS applies (194C 30,000; 194J 30,000). */
  singleLimit: number | null;
  /** FY aggregate above which TDS applies (194C 1,00,000; 194Q 50 lakh – only the excess is taxed). */
  aggLimit: number | null;
  /** 194Q: TDS only on the amount above the aggregate limit. */
  excessOnly: boolean;
}
/** Expected TDS for a party in a FY from its bills (each bill amount, excl. GST). */
export function expectedTds(bills: number[], rule: TdsRule): { total: number; applies: boolean; base: number; tds: number; why: string } {
  const total = r2(bills.reduce((a, b) => a + b, 0));
  if (rule.excessOnly) {
    const base = rule.aggLimit !== null ? Math.max(0, total - rule.aggLimit) : total;
    return { total, applies: base > 0, base: r2(base), tds: r2((base * rule.ratePct) / 100), why: base > 0 ? `FY purchases ${total} above ${rule.aggLimit}` : `FY purchases under ${rule.aggLimit}` };
  }
  const overAgg = rule.aggLimit !== null && total > rule.aggLimit;
  const overSingle = rule.singleLimit !== null && bills.some((b) => b > rule.singleLimit!);
  if (overAgg) return { total, applies: true, base: total, tds: r2((total * rule.ratePct) / 100), why: `FY total above ${rule.aggLimit}` };
  if (overSingle) {
    const base = bills.filter((b) => b > rule.singleLimit!).reduce((a, b) => a + b, 0);
    return { total, applies: true, base: r2(base), tds: r2((base * rule.ratePct) / 100), why: `bill(s) above ${rule.singleLimit}` };
  }
  return { total, applies: false, base: 0, tds: 0, why: 'under the limits' };
}

// ---------------------------------------------------------------- contractor PF / ESI before bill approval
export interface ContractorGateInput {
  wageMonth: string; // yyyy-mm-01
  billDate: string;
  pfChallanNo: string | null;
  pfPaidOn: string | null;
  esiChallanNo: string | null;
  esiPaidOn: string | null;
  esiApplicable: boolean;
  docs: { docType: string; validTo: string | null }[];
}
/** Problems that block approval (empty = may be approved). */
export function contractorGate(x: ContractorGateInput): string[] {
  const p: string[] = [];
  const valid = (t: string) => x.docs.some((d) => d.docType.toUpperCase() === t && (!d.validTo || d.validTo >= x.billDate));
  if (!valid('PF')) p.push('PF registration of the contractor not on file / expired (Vendor master › compliance documents)');
  if (x.esiApplicable && !valid('ESI')) p.push('ESI registration of the contractor not on file / expired');
  if (!valid('LABOUR_LICENCE')) p.push('Contract labour licence not on file / expired');
  const wm = x.wageMonth.slice(0, 7);
  if (!x.pfChallanNo || !x.pfPaidOn) p.push(`PF challan for wage month ${wm} not recorded`);
  else if (x.pfPaidOn.slice(0, 7) < wm) p.push(`PF challan paid ${x.pfPaidOn} is before the wage month ${wm}`);
  if (x.esiApplicable) {
    if (!x.esiChallanNo || !x.esiPaidOn) p.push(`ESI challan for wage month ${wm} not recorded`);
    else if (x.esiPaidOn.slice(0, 7) < wm) p.push(`ESI challan paid ${x.esiPaidOn} is before the wage month ${wm}`);
  }
  return p;
}

// ---------------------------------------------------------------- ITC-04: 1-year return
export type Itc04Level = 'RETURNED' | 'OK' | 'ALERT' | 'OVERDUE';
/** Inputs sent to a job worker must be back within `returnDays` (365; capital goods 3 years – not used here). */
export function itc04Status(sentOn: string, today: string, balance: number, returnDays: number, alertDays: number): { deadline: string; daysLeft: number; level: Itc04Level } {
  const deadline = addDays(sentOn, returnDays);
  const daysLeft = daysBetween(today, deadline);
  const level: Itc04Level = balance <= 0.0005 ? 'RETURNED' : daysLeft < 0 ? 'OVERDUE' : daysLeft <= alertDays ? 'ALERT' : 'OK';
  return { deadline, daysLeft, level };
}

/** FIFO: zinc issued to a galvaniser is consumed oldest first; remaining issues are still "at the job worker". */
export function zincFifo(issues: { id: number; date: string; kg: number }[], consumedKg: number): { id: number; date: string; kg: number; balance: number }[] {
  let left = Math.max(0, consumedKg);
  return [...issues]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((i) => {
      const use = Math.min(i.kg, left);
      left -= use;
      return { ...i, balance: Math.round((i.kg - use) * 1000) / 1000 };
    });
}

/** A PDF saved with a password (26AS from TRACES, many portal downloads) has an /Encrypt entry in its trailer. */
export const pdfLooksEncrypted = (buf: Uint8Array) => Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).includes('/Encrypt');

/** AI rows → import lines (pure, tested). */
export function pdfRowsToLines(kind: ImportKind, rows: Partial<ImportLine>[], encrypted = false): { lines: ImportLine[]; errors: string[] } {
  const errors: string[] = [];
  const lines: ImportLine[] = [];
  for (const [i, x] of rows.entries()) {
    const pid = normGstin(String(x.partyId ?? ''));
    if (!pid || /TOTAL/.test(pid)) continue;
    const line: ImportLine = { partyId: pid, partyName: x.partyName?.trim() || null, docNo: x.docNo?.trim() || null, docDate: toYmd(x.docDate), section: x.section?.trim() || null, amount: pdfNum(x.amount), taxable: pdfNum(x.taxable), tax: pdfNum(x.tax) };
    if (kind === 'GSTR3B' && !GSTR3B_ROWS[pid]) continue;
    if (kind === 'GSTR3B') line.partyName = GSTR3B_ROWS[pid];
    if ((kind === 'GSTR2B' || kind === 'GSTR1') && !line.docNo) errors.push(`PDF row ${i + 1}: invoice no. missing`);
    else lines.push(line);
  }
  if (lines.length) return { lines, errors: errors.slice(0, 20) };
  if (encrypted) return { lines, errors: ['The PDF is password-protected, so it could not be read. Open it with the password, save / print it as a new PDF without a password and upload that – or upload the Excel / JSON / text download instead.'] };
  if (errors.length) return { lines, errors: [`Rows were found but none had an invoice no. – check the statement type (${IMPORT_KIND_LABEL[kind]}).`, ...errors.slice(0, 19)] };
  return { lines, errors: [`No ${IMPORT_KIND_LABEL[kind]} rows were found in the PDF – check that the statement type and file match (a scanned / image-only or summary-only PDF has no rows), or upload the Excel / JSON download instead.`] };
}
const pdfNum = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
