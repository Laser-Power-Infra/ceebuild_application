import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, cleanFileName } from '@/lib/s3';
import { createHash } from 'node:crypto';
import { accountsAiJson } from '@/lib/accounts/ai';
import { qtyToKg } from '@/lib/finance/reconcile';
import { fyOf } from '@/lib/accounts/dates';
import {
  contractorGate,
  CREDIT_LABEL,
  creditVsBooks,
  expectedTds,
  IMPORT_KIND_LABEL,
  itc04Status,
  normGstin,
  parse2bJson,
  parseImportRows,
  periodError,
  toYmd,
  pdfRowsToLines,
  pdfLooksEncrypted,
  purchasesVs2B,
  SALES_DISPATCH_LABEL,
  salesVsDispatch,
  sameParty,
  TWO_B_LABEL,
  GSTR1_LABEL,
  TDS_RETURN_LABEL,
  zincFifo,
  parse3bJson,
  threeBCheck,
  type ImportKind,
  type ImportLine,
  type TdsRule,
} from '@/lib/accounts/gstChecks';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { accSettings, asDate, dec, Form, logCreate, logEdit, sNum, today, ymd, type Settings } from './common';

// Statutory checks (WP6, Puja 01-12-2026 mail E "Statutory"). Tally tl_* tables are the books; GSTR-2B,
// Form 26AS and the GST-TDS credit statement are uploaded files (import screens – the app never logs in to
// the GST / TRACES portals). Contractor bills are approved only with the wage month's PF / ESI challans.

const r2 = (n: number) => Math.round(n * 100) / 100;
const KINDS: ImportKind[] = ['GSTR2B', 'AS26', 'GST_TDS', 'GSTR1', 'GSTR3B', 'TDS_RETURN'];

// ---------------------------------------------------------------- file import
/** Split CSV / TSV text into rows (quotes respected). */
export function csvRows(text: string): string[][] {
  const out: string[][] = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.includes('\t')) {
      out.push(line.split('\t'));
      continue;
    }
    const cells: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (q && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = !q;
      } else if (ch === ',' && !q) {
        cells.push(cur);
        cur = '';
      } else cur += ch;
    }
    cells.push(cur);
    out.push(cells);
  }
  return out;
}

export function parseUpload(kind: ImportKind, name: string, buf: Buffer): { lines: ImportLine[]; errors: string[] } {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) {
    if (kind !== 'GSTR2B' && kind !== 'GSTR3B') throw new UserError('JSON is read for GSTR-2B and GSTR-3B only – upload Excel / CSV for this statement.');
    try {
      const j = JSON.parse(buf.toString('utf8'));
      if (kind === 'GSTR3B') {
        const lines = parse3bJson(j);
        return { lines, errors: lines.length ? [] : ['No sup_details / itc_elg in the GSTR-3B JSON.'] };
      }
      return { lines: parse2bJson(j), errors: [] };
    } catch {
      throw new UserError('The JSON file could not be read.');
    }
  }
  if (kind === 'GSTR3B') throw new UserError('GSTR-3B: upload the PDF or JSON downloaded from the GST portal.');
  if (/\.(xlsx|xls)$/.test(lower)) {
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
    const lines: ImportLine[] = [];
    const errors: string[] = [];
    for (const sn of wb.SheetNames) {
      // GSTR-2B Excel: B2B / B2B-CDNR sheets carry the invoices; other sheets (summary, read me) are skipped.
      if (kind === 'GSTR2B' && !/^b2b/i.test(sn) && wb.SheetNames.some((x) => /^b2b/i.test(x))) continue;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
      const r = parseImportRows(kind, rows);
      if (r.lines.length) {
        const credit = /cdn/i.test(sn);
        lines.push(...r.lines.map((l) => (credit ? { ...l, section: `CDN ${l.section ?? ''}`.trim(), taxable: l.taxable === null ? null : -Math.abs(l.taxable), tax: l.tax === null ? null : -Math.abs(l.tax) } : l)));
        errors.push(...r.errors.map((e) => `${sn}: ${e}`));
      }
    }
    return lines.length ? { lines, errors } : { lines, errors: ['No rows found with a GSTIN / TAN header in any sheet.'] };
  }
  return parseImportRows(kind, csvRows(buf.toString('utf8')));
}

/** What each statement's PDF holds, for the reader prompt. */
const PDF_WHAT: Record<ImportKind, string> = {
  GSTR2B: 'GSTR-2B (purchases ITC): one row per supplier invoice / credit note in the B2B and B2B-CDNR parts. partyId = supplier GSTIN, docNo = invoice / note no., docDate = its date, section = "B2B" or "CDN" (credit / debit note), amount = invoice value, taxable = taxable value, tax = IGST + CGST + SGST + cess. Credit notes: taxable and tax negative.',
  GSTR1: 'GSTR-1 (sales filed, B2B): one row per invoice / note to a registered buyer. partyId = receiver GSTIN, docNo = invoice no., docDate = invoice date, section = invoice type, amount = invoice value, taxable = taxable value, tax = IGST + CGST + SGST + cess.',
  AS26: 'Form 26AS Part I (TDS deducted by clients): one row per transaction line under each deductor. partyId = deductor TAN, partyName = deductor name, docDate = transaction date, section = TDS section (194C, 194Q ...), amount = amount paid / credited, tax = tax deducted.',
  GST_TDS: 'GST-TDS credit (GSTR-7 by clients, TDS / TCS credit received): one row per deductor entry. partyId = deductor GSTIN, partyName = deductor name, docDate = period / month (first day of the month), taxable = taxable value, tax = IGST + CGST + SGST deducted.',
  GSTR3B: 'GSTR-3B (monthly summary return): one row per table line. partyId = the code of the row: T31A = 3.1(a) outward taxable supplies, T31B = 3.1(b) zero rated, T31C = 3.1(c) nil rated / exempted, T31D = 3.1(d) inward supplies liable to reverse charge, T31E = 3.1(e) non-GST outward, T4A = table 4(A) ITC available (total of rows 1-5), T4B = 4(B) ITC reversed (total), T4C = 4(C) net ITC available. taxable = total taxable value (table 3.1 only), tax = integrated + central + state/UT tax + cess of that row. Skip any other table.',
  TDS_RETURN: 'TDS return filed (24Q / 26Q deductee details): one row per deductee entry. partyId = deductee PAN, partyName = deductee name, docDate = date of payment / credit, section = TDS section, amount = amount paid / credited, tax = TDS deducted.',
};
const PDF_SCHEMA = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          partyId: { type: 'string' }, partyName: { type: 'string', nullable: true }, docNo: { type: 'string', nullable: true }, docDate: { type: 'string', nullable: true, description: 'yyyy-mm-dd' },
          section: { type: 'string', nullable: true }, amount: { type: 'number', nullable: true }, taxable: { type: 'number', nullable: true }, tax: { type: 'number', nullable: true },
        },
        required: ['partyId'],
      },
    },
    summary: {
      type: 'object',
      nullable: true,
      description: 'Only for a SUMMARY return without invoice rows (portal GSTR-1 / GSTR-2B PDF): totals of the B2B section and the credit / debit notes.',
      properties: { b2bRecords: { type: 'integer', nullable: true }, b2bValue: { type: 'number', nullable: true }, b2bTax: { type: 'number', nullable: true }, notesValue: { type: 'number', nullable: true }, notesTax: { type: 'number', nullable: true } },
    },
  },
  required: ['rows'],
};
type PdfSummary = { b2bRecords?: number | null; b2bValue?: number | null; b2bTax?: number | null; notesValue?: number | null; notesTax?: number | null };

/**
 * PDF statement (portal download): read once by the AI (cached per file hash in acc_ai_cache, never read twice)
 * into the same lines an Excel upload gives; the AI only copies the table, every check stays rule-based.
 */
export async function readStatementPdf(kind: ImportKind, name: string, buf: Buffer): Promise<{ lines: ImportLine[]; errors: string[] }> {
  const hash = createHash('sha256').update(kind).update(buf).digest('hex');
  const r = await accountsAiJson<{ rows: Partial<ImportLine>[]; summary?: PdfSummary | null }>({
    // v2: v1 also cached empty reads, so a failed PDF was never read again.
    purpose: 'stat_pdf_read_v3',
    guardPurpose: 'stat_pdf_read',
    hash,
    files: [{ mimeType: 'application/pdf', data: buf, name }],
    prompt: `This PDF is an Indian ${IMPORT_KIND_LABEL[kind]} statement downloaded from the portal. ${PDF_WHAT[kind]} Read every page and every table. partyId is the GSTIN / TAN / PAN printed for the party; when it is printed once as a heading above several lines (e.g. the deductor in 26AS), repeat it on each of those lines. Copy the values exactly as printed; skip totals, sub-totals and summary rows; do not invent values – leave a field null when it is not printed. Amounts as plain numbers (no commas / Rs). Dates as yyyy-mm-dd. If the PDF is a SUMMARY return (section totals only, no invoice-wise rows), give rows = [] and fill summary: b2bRecords / b2bValue (taxable value) / b2bTax (IGST + CGST + SGST + cess) of the B2B section (4A for GSTR-1, B2B ITC for GSTR-2B), notesValue / notesTax of the registered credit / debit notes (net, negative for credit).`,
    schema: PDF_SCHEMA,
    maxOutputTokens: 65536,
    keep: (d) => (d?.rows?.length ?? 0) > 0 || !!d?.summary?.b2bValue,
  });
  const sm = r.data.summary;
  // Summary return (portal GSTR-1 / GSTR-2B PDF): saved as total lines (party SUMMARY), compared on totals only.
  if (!(r.data.rows ?? []).length && (kind === 'GSTR1' || kind === 'GSTR2B') && sm?.b2bValue) {
    const lines: ImportLine[] = [{ partyId: 'SUMMARY', partyName: 'Summary return – B2B total', docNo: `${sm.b2bRecords ?? '?'} invoice(s)`, docDate: null, section: 'SUMMARY_B2B', amount: null, taxable: sm.b2bValue, tax: sm.b2bTax ?? null }];
    if (sm.notesValue) lines.push({ partyId: 'SUMMARY', partyName: 'Summary return – credit / debit notes (net)', docNo: 'notes', docDate: null, section: 'SUMMARY_NOTES', amount: null, taxable: sm.notesValue, tax: sm.notesTax ?? null });
    return { lines, errors: ['Summary return (no invoice-wise rows): totals saved and compared with Tally on totals only. For the invoice-wise check upload the Excel / JSON download.'] };
  }
  return pdfRowsToLines(kind, r.data.rows ?? [], pdfLooksEncrypted(buf));
}


/** Upload: replaces the earlier upload of the same kind + period (soft delete, lines kept). */
export async function importStatement(f: Form, user: AuthUser) {
  const kind = f.oneOf('kind', KINDS);
  const period = f.req('period', 'Period', 10);
  const perr = periodError(kind, period);
  if (perr) throw new UserError(perr);
  const file = f.file('file');
  const pasted = f.str('text', 2_000_000);
  if (!file && !pasted) throw new UserError('Choose the downloaded file (PDF / Excel / CSV / JSON) or paste the rows.');
  if (file && file.size > 15 * 1024 * 1024) throw new UserError('File over 15 MB.');
  const buf = file ? Buffer.from(await file.arrayBuffer()) : Buffer.from(pasted!, 'utf8');
  const name = file?.name ?? 'pasted.csv';
  const { lines, errors } = /\.pdf$/i.test(name) ? await readStatementPdf(kind, name, buf) : parseUpload(kind, name, buf);
  // The file is kept even when nothing could be read, so a failed upload can be checked (and is logged).
  const fileKey = file ? await archiveFile(`accounts/statutory/${kind.toLowerCase()}`, cleanFileName(name), buf, file.type || 'application/octet-stream').catch(() => null) : null;
  if (!lines.length) {
    await logCreate('acc_stat_import_failed', 0, { kind, period, file: name, fileKey, errors: errors.slice(0, 5) }, user).catch(() => undefined);
    throw new UserError(`Nothing read from ${name}. ${errors.slice(0, 3).join(' · ')}`);
  }
  const now = new Date();
  const imp = await prisma.$transaction(async (tx) => {
    await tx.accStatImport.updateMany({ where: { kind, period, deletedAt: null }, data: { deletedAt: now } });
    const i = await tx.accStatImport.create({ data: { kind, period, fileName: name, fileKey, rowCount: lines.length, createdByName: user.name } });
    await tx.accStatImportLine.createMany({ data: lines.map((l) => ({ importId: i.id, partyId: l.partyId, partyName: l.partyName?.slice(0, 200) ?? null, docNo: l.docNo?.slice(0, 80) ?? null, docDate: asDate(l.docDate), section: l.section?.slice(0, 40) ?? null, amount: l.amount, taxable: l.taxable, tax: l.tax })) });
    return i;
  });
  await logCreate('acc_stat_imports', imp.id, { kind, period, file: name, rows: lines.length, warnings: errors.slice(0, 5) }, user);
  return lines.length;
}

async function importLines(kind: ImportKind, periods?: string[]) {
  const imps = await prisma.accStatImport.findMany({ where: { kind, deletedAt: null, ...(periods ? { period: { in: periods } } : {}) }, include: { lines: true }, orderBy: { period: 'desc' } });
  return imps;
}

// ---------------------------------------------------------------- view
function tdsRules(s: Settings): Record<string, TdsRule> {
  return {
    '194C': { section: '194C', ratePct: sNum(s, 'TDS_194C_RATE_PCT', 2) ?? 2, singleLimit: sNum(s, 'TDS_194C_SINGLE', 30000), aggLimit: sNum(s, 'TDS_194C_AGG', 100000), excessOnly: false },
    '194J': { section: '194J', ratePct: sNum(s, 'TDS_194J_RATE_PCT', 10) ?? 10, singleLimit: null, aggLimit: sNum(s, 'TDS_194J_SINGLE', 30000), excessOnly: false },
    '194Q': { section: '194Q', ratePct: sNum(s, 'TDS_194Q_RATE_PCT', 0.1) ?? 0.1, singleLimit: null, aggLimit: sNum(s, 'TDS_194Q_AGG', 5000000), excessOnly: true },
  };
}
const fyRange = (fy: string) => ({ from: asDate(`${fy.slice(0, 4)}-04-01`)!, to: asDate(`${Number(fy.slice(0, 4)) + 1}-03-31`)! });

export async function statChecksView(opts: { month?: string | null; fy?: string | null } = {}) {
  const t = today();
  const s = await accSettings();
  const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : prevMonth(t);
  const fy = opts.fy && /^\d{4}-\d{2}$/.test(opts.fy) ? opts.fy : fyOf(t);
  const gstTol = sNum(s, 'GST_MATCH_TOL_RS', 10) ?? 10;
  const tdsTol = sNum(s, 'TDS_MATCH_TOL_RS', 10) ?? 10;
  const mFrom = asDate(`${month}-01`)!;
  const mTo = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  const fyR = fyRange(fy);

  // Speed 24-12-2026: GSTR-1 / TDS return / GSTR-3B uploads and the FY purchases read with the rest (were 2 more round trips after).
  const [dispatches, sales, purchases, jobwork, ledgers, twoB, gstTdsImp, as26Imp, receipts, splits, sections, imports, gstr1Imp, tdsRetImp, gstr3bImp, fyPurch] = await Promise.all([
    prisma.dispatch.findMany({ where: { dispatchDate: { gte: mFrom, lte: mTo } }, select: { id: true, orderId: true, dispatchDate: true, wtKg: true, invoiceNo: true, invoices: { select: { invoiceNo: true } } } }),
    prisma.tlSales.findMany({ where: { voucherDate: { gte: mFrom, lte: mTo } }, select: { voucherNo: true, voucherDate: true, partyName: true, partyGstin: true, qty: true, uom: true, taxableValue: true, voucherType: true } }),
    prisma.tlPurchase.findMany({ where: { OR: [{ supplierInvoiceDate: { gte: mFrom, lte: mTo } }, { supplierInvoiceDate: null, voucherDate: { gte: mFrom, lte: mTo } }] }, select: { id: true, partyName: true, partyGstin: true, supplierInvoiceNo: true, voucherNo: true, supplierInvoiceDate: true, voucherDate: true, amount: true } }),
    prisma.tlJobwork.findMany({ where: { voucherDate: { gte: fyR.from, lte: fyR.to } }, select: { id: true, partyName: true, partyGstin: true, supplierInvoiceNo: true, voucherNo: true, voucherDate: true, amount: true } }),
    prisma.tlLedgerMaster.findMany({ where: { gstin: { not: null } }, select: { ledgerName: true, gstin: true } }),
    importLines('GSTR2B', [month]),
    importLines('GST_TDS'),
    importLines('AS26', [fy]),
    prisma.tlReceipt.findMany({ where: { voucherDate: { gte: fyR.from, lte: fyR.to } }, select: { partyName: true, tdsAmount: true } }),
    prisma.accReceiptSplit.findMany({ where: { deletedAt: null }, select: { partyName: true, tds: true, gstTds: true } }),
    prisma.accTdsPartySection.findMany({ where: { deletedAt: null }, orderBy: { partyName: 'asc' } }),
    prisma.accStatImport.findMany({ where: { deletedAt: null }, orderBy: [{ kind: 'asc' }, { period: 'desc' }], take: 60 }),
    importLines('GSTR1', [month]),
    importLines('TDS_RETURN', [fy]),
    importLines('GSTR3B', [month]),
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: fyR.from, lte: fyR.to } }, select: { partyName: true, voucherNo: true, amount: true } }),
  ]);
  const gstinOf = new Map(ledgers.map((l) => [l.ledgerName.toUpperCase(), normGstin(l.gstin)]));

  // GST: sales vs dispatches (only sales vouchers, not credit notes).
  const sd = salesVsDispatch(
    dispatches.map((d) => ({ id: d.id, orderId: d.orderId, date: ymd(d.dispatchDate)!, kg: dec(d.wtKg), invoiceNos: [...new Set([d.invoiceNo, ...d.invoices.map((i) => i.invoiceNo)].filter((x): x is string => !!x))] })),
    sales.filter((x) => !/credit|debit/i.test(String(x.voucherType ?? ''))).map((x) => ({ voucherNo: x.voucherNo, date: ymd(x.voucherDate)!, party: x.partyName, kg: qtyToKg(dec(x.qty), x.uom), taxable: dec(x.taxableValue) ?? 0 })),
    // One billing limit (Puja 06-12-2026: billing difference above 5 % is flagged).
    sNum(s, 'BILLING_DIFF_FLAG_PCT', null) ?? sNum(s, 'GST_SALES_QTY_TOL_PCT', 1) ?? 1,
  );

  // GST: purchases (T05 + T06 of the month) vs GSTR-2B of the month.
  const books = new Map<string, { key: string; gstin: string | null; party: string | null; invoiceNo: string | null; date: string; taxable: number }>();
  const addBook = (p: { id: bigint; partyName: string | null; partyGstin: string | null; supplierInvoiceNo: string | null; voucherNo: string | null; date: Date; amount: unknown }, tag: string) => {
    const inv = p.supplierInvoiceNo ?? p.voucherNo;
    const gstin = normGstin(p.partyGstin) || gstinOf.get(String(p.partyName ?? '').toUpperCase()) || null;
    const k = `${gstin ?? p.partyName}|${inv}`;
    const b = books.get(k) ?? { key: `${tag}:${String(p.id)}`, gstin, party: p.partyName, invoiceNo: inv, date: ymd(p.date)!, taxable: 0 };
    b.taxable += Number(p.amount ?? 0);
    books.set(k, b);
  };
  for (const p of purchases) addBook({ ...p, date: p.supplierInvoiceDate ?? p.voucherDate }, 'tl_purchase');
  for (const j of jobwork) if (ymd(j.voucherDate)!.slice(0, 7) === month) addBook({ ...j, date: j.voucherDate }, 'tl_jobwork');
  const twoBLines: ImportLine[] = twoB.flatMap((i) => i.lines.map((l) => ({ partyId: l.partyId, partyName: l.partyName, docNo: l.docNo, docDate: ymd(l.docDate), section: l.section, amount: dec(l.amount), taxable: dec(l.taxable), tax: dec(l.tax) })));
  const p2b = twoB.length ? purchasesVs2B([...books.values()], twoBLines, gstTol) : [];

  // GST-TDS: portal credit (all uploads of the FY months) vs GST-TDS in the short-payment splits.
  const gstTdsPortal = gstTdsImp.filter((i) => fyOf(`${i.period}-01`) === fy).flatMap((i) => i.lines.map((l) => ({ partyId: l.partyId, party: l.partyName, amount: dec(l.tax) ?? 0 })));
  const gstTdsBooks = splits.filter((x) => dec(x.gstTds)).map((x) => ({ party: x.partyName, amount: dec(x.gstTds)! }));
  const gstTds = gstTdsPortal.length || gstTdsBooks.length ? creditVsBooks(gstTdsBooks, gstTdsPortal, tdsTol) : [];

  // TDS by clients: 26AS (FY) vs TDS on Tally receipts (FY), else the split's TDS.
  const tdsBooksMap = new Map<string, number>();
  for (const r of receipts) if (r.partyName && dec(r.tdsAmount)) tdsBooksMap.set(r.partyName, (tdsBooksMap.get(r.partyName) ?? 0) + dec(r.tdsAmount)!);
  for (const x of splits) if (dec(x.tds) && !tdsBooksMap.has(x.partyName)) tdsBooksMap.set(x.partyName, dec(x.tds)!);
  const as26Lines = as26Imp.flatMap((i) => i.lines.map((l) => ({ partyId: l.partyId, party: l.partyName, amount: dec(l.tax) ?? 0 })));
  const tds26 = as26Imp.length ? creditVsBooks([...tdsBooksMap].map(([party, amount]) => ({ party, amount })), as26Lines, tdsTol) : [];

  // TDS we deduct: 194C (job work / contractors T06), 194J / 194Q (purchases T05) per party with a section.
  const rules = tdsRules(s);
  const billsOf = (party: string, rows: { partyName: string | null; voucherNo: string | null; amount: unknown }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) if (sameParty(r.partyName, party)) m.set(String(r.voucherNo), (m.get(String(r.voucherNo)) ?? 0) + Number(r.amount ?? 0));
    return [...m.values()];
  };
  const tdsDue = sections
    .filter((x) => x.section !== 'NONE' && rules[x.section])
    .map((x) => {
      const rule = { ...rules[x.section], ratePct: dec(x.ratePct) ?? rules[x.section].ratePct };
      const bills = billsOf(x.partyName, x.section === '194C' ? jobwork : fyPurch);
      return { id: x.id, party: x.partyName, section: x.section, ratePct: rule.ratePct, remarks: x.remarks, bills: bills.length, ...expectedTds(bills, rule) };
    });

  // GSTR-1 (sales filed, month) vs Tally sales invoices of the month (credit / debit notes left out).
  const salesBooks = new Map<string, { key: string; gstin: string | null; party: string | null; invoiceNo: string | null; date: string; taxable: number }>();
  for (const x of sales) {
    if (/credit|debit/i.test(String(x.voucherType ?? ''))) continue;
    const gstin = normGstin(x.partyGstin) || gstinOf.get(String(x.partyName ?? '').toUpperCase()) || null;
    const k = `${gstin ?? x.partyName}|${x.voucherNo}`;
    const b = salesBooks.get(k) ?? { key: `tl_sales:${x.voucherNo}`, gstin, party: x.partyName, invoiceNo: x.voucherNo, date: ymd(x.voucherDate)!, taxable: 0 };
    b.taxable += dec(x.taxableValue) ?? 0;
    salesBooks.set(k, b);
  }
  const gstr1All: ImportLine[] = gstr1Imp.flatMap((i) => i.lines.map((l) => ({ partyId: l.partyId, partyName: l.partyName, docNo: l.docNo, docDate: ymd(l.docDate), section: l.section, amount: dec(l.amount), taxable: dec(l.taxable), tax: dec(l.tax) })));
  const gstr1Lines = gstr1All.filter((l) => l.partyId !== 'SUMMARY');
  const g1Sum = gstr1All.filter((l) => l.partyId === 'SUMMARY');
  const s1 = gstr1Lines.length ? purchasesVs2B([...salesBooks.values()], gstr1Lines, gstTol) : [];
  // Summary GSTR-1 (portal PDF): filed B2B total vs Tally B2B sales total of the month.
  const gstr1Summary = g1Sum.length
    ? (() => {
        const b2b = g1Sum.find((l) => l.section === 'SUMMARY_B2B');
        const books = [...salesBooks.values()].filter((b) => b.gstin);
        const filed = b2b?.taxable ?? 0;
        const booksTaxable = Math.round(books.reduce((t, b) => t + b.taxable, 0) * 100) / 100;
        return { filedInvoices: b2b?.docNo ?? null, filedTaxable: filed, filedTax: b2b?.tax ?? null, booksInvoices: books.length, booksTaxable, diff: Math.round((filed - booksTaxable) * 100) / 100, notes: g1Sum.find((l) => l.section === 'SUMMARY_NOTES')?.taxable ?? null };
      })()
    : null;

  // GSTR-3B (month, summary): 3.1(a) vs GSTR-1 and Tally sales; 4(A) ITC vs GSTR-2B tax.
  const g3 = new Map(gstr3bImp.flatMap((i) => i.lines).map((l) => [l.partyId ?? '', { taxable: dec(l.taxable), tax: dec(l.tax) }]));
  const sumOf = (ls: ImportLine[], k: 'taxable' | 'tax') => (ls.length ? r2(ls.reduce((t, l) => t + (l[k] ?? 0), 0)) : null);
  const t31a = g3.get('T31A');
  const salesTaxable = sales.length ? r2(sales.filter((x) => !/credit|debit/i.test(String(x.voucherType ?? ''))).reduce((t, x) => t + (dec(x.taxableValue) ?? 0), 0)) : null;
  const gstr3b = gstr3bImp.length
    ? {
        rows: [...g3].map(([code, v]) => ({ code, label: gstr3bImp[0].lines.find((l) => l.partyId === code)?.partyName ?? code, taxable: v.taxable, tax: v.tax })),
        checks: [
          threeBCheck('t31a_g1_taxable', '3.1(a) taxable value', t31a?.taxable ?? null, 'GSTR-1 filed (taxable)', sumOf(gstr1All, 'taxable'), gstTol),
          threeBCheck('t31a_g1_tax', '3.1(a) tax', t31a?.tax ?? null, 'GSTR-1 filed (tax)', sumOf(gstr1All, 'tax'), gstTol),
          threeBCheck('t31a_tally', '3.1(a) taxable value', t31a?.taxable ?? null, 'Tally T01 sales (invoices, notes left out)', salesTaxable, gstTol),
          threeBCheck('t4a_2b', '4(A) ITC available', g3.get('T4A')?.tax ?? null, 'GSTR-2B ITC (tax)', sumOf(twoBLines, 'tax'), gstTol),
        ],
      }
    : null;

  // TDS return filed (FY) vs TDS due on the Tally bills (parties with a section).
  const retLines = tdsRetImp.flatMap((i) => i.lines.map((l) => ({ partyId: l.partyId, party: l.partyName, amount: dec(l.tax) ?? 0 })));
  const tdsRet = tdsRetImp.length ? creditVsBooks(tdsDue.filter((x) => x.applies).map((x) => ({ party: x.party, amount: x.tds })), retLines, tdsTol) : [];

  return {
    month,
    fy,
    gstTol,
    gstr1Loaded: gstr1Imp.length > 0,
    salesGstr1: s1.map((r) => ({ ...r, label: GSTR1_LABEL[r.status] })),
    gstr1Summary,
    gstr3bLoaded: gstr3bImp.length > 0,
    gstr3b,
    tdsReturnLoaded: tdsRetImp.length > 0,
    tdsReturn: tdsRet.map((r) => ({ ...r, label: TDS_RETURN_LABEL[r.status] })),
    tdsTol,
    imports: imports.map((i) => ({ id: i.id, kind: i.kind, label: IMPORT_KIND_LABEL[i.kind as ImportKind] ?? i.kind, period: i.period, rows: i.rowCount, file: i.fileName, fileKey: i.fileKey, by: i.createdByName, at: i.createdAt.toISOString().slice(0, 10) })),
    tallyLoaded: { sales: sales.length > 0, purchase: purchases.length > 0, receipts: receipts.length > 0 },
    salesDispatch: sd.map((r) => ({ ...r, label: SALES_DISPATCH_LABEL[r.status] })),
    twoBLoaded: twoB.length > 0,
    purchases2B: p2b.map((r) => ({ ...r, label: TWO_B_LABEL[r.status] })),
    gstTds: gstTds.map((r) => ({ ...r, label: CREDIT_LABEL[r.status] })),
    gstTdsLoaded: gstTdsPortal.length > 0,
    as26Loaded: as26Imp.length > 0,
    tds26: tds26.map((r) => ({ ...r, label: CREDIT_LABEL[r.status] })),
    tdsDue,
    sections: sections.map((x) => ({ id: x.id, party: x.partyName, section: x.section, ratePct: dec(x.ratePct), remarks: x.remarks })),
  };
}
function prevMonth(t: string) {
  const d = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1));
  return d.toISOString().slice(0, 7);
}

export async function saveTdsSection(f: Form, user: AuthUser) {
  const data = { partyName: f.req('party', 'Party (as in Tally)', 200), section: f.oneOf('section', ['194C', '194J', '194Q', 'NONE'] as const), ratePct: f.num('ratePct', 'Rate %'), remarks: f.str('remarks', 300) };
  const old = await prisma.accTdsPartySection.findUnique({ where: { partyName: data.partyName } });
  const r = await prisma.accTdsPartySection.upsert({ where: { partyName: data.partyName }, create: { ...data, createdByName: user.name }, update: { ...data, deletedAt: null } });
  await logEdit('acc_tds_party_sections', r.id, 'ALL_FIELDS', old ?? 'NONE (New Record)', data, user);
}

// ---------------------------------------------------------------- ITC-04: 1-year return alerts
export async function itc04View() {
  const t = today();
  const s = await accSettings();
  const days = sNum(s, 'ITC04_RETURN_DAYS', 365) ?? 365;
  const alert = sNum(s, 'ITC04_ALERT_DAYS', 30) ?? 30;
  const [galv, oc] = await Promise.all([galvOverview(true), prisma.outsideChallan.findMany({ where: { kind: 'JOB_WORK' }, select: { challanNo: true, direction: true, partyName: true, challanDate: true, lines: { select: { cardId: true, qty: true, weightKg: true } } } })]);
  const rows: { kind: 'GALV_LOT' | 'JOB_WORK' | 'ZINC'; party: string; ref: string; po: string | null; sentOn: string; sent: number; balance: number; unit: string; deadline: string; daysLeft: number; level: string }[] = [];
  for (const l of galv.lots) {
    const st = itc04Status(l.date, t, l.figures.balanceBlackKg, days, alert);
    if (st.level !== 'RETURNED') rows.push({ kind: 'GALV_LOT', party: l.party, ref: l.challanNo, po: l.poNumber, sentOn: l.date, sent: l.figures.blackSentKg, balance: l.figures.balanceBlackKg, unit: 'kg black', ...st });
  }
  const byCard = new Map<number, { party: string; ref: string; date: string; sent: number; back: number }>();
  for (const c of oc)
    for (const l of c.lines) {
      if (!l.cardId) continue;
      const d = ymd(c.challanDate)!;
      const x = byCard.get(l.cardId) ?? { party: c.partyName, ref: c.challanNo, date: d, sent: 0, back: 0 };
      if (c.direction === 'OUT') {
        x.sent += l.qty;
        if (d < x.date) [x.date, x.ref] = [d, c.challanNo];
      } else x.back += l.qty;
      byCard.set(l.cardId, x);
    }
  for (const x of byCard.values()) {
    const st = itc04Status(x.date, t, x.sent - x.back, days, alert);
    if (st.level !== 'RETURNED') rows.push({ kind: 'JOB_WORK', party: x.party, ref: x.ref, po: null, sentOn: x.date, sent: x.sent, balance: x.sent - x.back, unit: 'pcs', ...st });
  }
  // Zinc issued to a galvaniser (input sent): consumed = galv received − black returned (actual pick-up), FIFO.
  for (const b of galv.balances) {
    if (b.partyId === null) continue;
    const issues = galv.zincIssues.filter((z) => z.partyId === b.partyId).map((z) => ({ id: z.id, date: z.date, kg: z.kg }));
    if (!issues.length) continue;
    const consumed = Math.max(0, b.galvReceivedKg - b.blackReturnedKg);
    for (const z of zincFifo(issues, consumed)) {
      const st = itc04Status(z.date, t, z.balance, days, alert);
      if (st.level !== 'RETURNED') rows.push({ kind: 'ZINC', party: b.party, ref: `Zinc issue #${z.id}`, po: null, sentOn: z.date, sent: z.kg, balance: z.balance, unit: 'kg zinc', ...st });
    }
  }
  const rank: Record<string, number> = { OVERDUE: 0, ALERT: 1, OK: 2 };
  rows.sort((a, b) => rank[a.level] - rank[b.level] || a.deadline.localeCompare(b.deadline));
  return { days, alert, rows, counts: { overdue: rows.filter((r) => r.level === 'OVERDUE').length, alert: rows.filter((r) => r.level === 'ALERT').length, open: rows.length } };
}

// ---------------------------------------------------------------- contractor bills: PF / ESI before approval
export async function contractorBillsView() {
  const s = await accSettings();
  const esi = (sNum(s, 'CONTRACTOR_ESI_APPLICABLE', 1) ?? 1) === 1;
  const [bills, contractors] = await Promise.all([
    prisma.accContractorBill.findMany({ where: { deletedAt: null }, orderBy: [{ status: 'asc' }, { billDate: 'desc' }], take: 200 }),
    prisma.partyMaster.findMany({ where: { vendorTypes: { hasSome: ['FAB_CONTRACTOR', 'JOB_WORKER'] } }, select: { id: true, name: true, complianceDocs: { select: { docType: true, validTo: true } } }, orderBy: { name: 'asc' } }),
  ]);
  const docs = new Map(contractors.map((c) => [c.id, c.complianceDocs.map((d) => ({ docType: d.docType, validTo: ymd(d.validTo) }))]));
  const extra = bills.filter((b) => !docs.has(b.partyId)).map((b) => b.partyId);
  if (extra.length) {
    const more = await prisma.vendorComplianceDoc.findMany({ where: { partyId: { in: extra } }, select: { partyId: true, docType: true, validTo: true } });
    for (const d of more) docs.set(d.partyId, [...(docs.get(d.partyId) ?? []), { docType: d.docType, validTo: ymd(d.validTo) }]);
  }
  return {
    esi,
    contractors: contractors.map((c) => ({ id: c.id, name: c.name })),
    bills: bills.map((b) => {
      const problems = contractorGate({ wageMonth: ymd(b.wageMonth)!, billDate: ymd(b.billDate)!, pfChallanNo: b.pfChallanNo, pfPaidOn: ymd(b.pfPaidOn), esiChallanNo: b.esiChallanNo, esiPaidOn: ymd(b.esiPaidOn), esiApplicable: esi, docs: docs.get(b.partyId) ?? [] });
      return { id: b.id, partyId: b.partyId, party: b.partyName, billNo: b.billNo, billDate: ymd(b.billDate)!, wageMonth: ymd(b.wageMonth)!.slice(0, 7), amount: b.amount.toNumber(), pf: { no: b.pfChallanNo, amount: dec(b.pfAmount), paidOn: ymd(b.pfPaidOn) }, esi: { no: b.esiChallanNo, amount: dec(b.esiAmount), paidOn: ymd(b.esiPaidOn) }, fileKey: b.fileKey, fileName: b.fileName, status: b.status, decidedBy: b.decidedByName, decidedAt: b.decidedAt?.toISOString().slice(0, 10) ?? null, overrideReason: b.overrideReason, remarks: b.remarks, problems, blocked: problems.length > 0 };
    }),
  };
}

export async function saveContractorBill(f: Form, user: AuthUser) {
  const id = f.int('id');
  const partyId = f.id('partyId', 'Contractor');
  const party = await prisma.partyMaster.findUnique({ where: { id: partyId }, select: { name: true } });
  if (!party) throw new UserError('Contractor not found.');
  const wm = f.req('wageMonth', 'Wage month', 7);
  if (!/^\d{4}-\d{2}$/.test(wm)) throw new UserError('Wage month like 2026-11.');
  const file = f.file('file');
  let up: { fileKey: string; fileName: string } | null = null;
  if (file) {
    if (file.size > 15 * 1024 * 1024) throw new UserError('File over 15 MB.');
    const key = await archiveFile('accounts/contractor-bills', cleanFileName(file.name), Buffer.from(await file.arrayBuffer()), file.type || 'application/octet-stream');
    if (!key) throw new UserError('File storage (S3) is not set up – save without the copy and upload later.');
    up = { fileKey: key, fileName: file.name };
  }
  const data = {
    partyId,
    partyName: party.name,
    billNo: f.req('billNo', 'Bill no.', 60),
    billDate: f.reqDate('billDate', 'Bill date'),
    wageMonth: asDate(`${wm}-01`)!,
    amount: f.reqNum('amount', 'Amount'),
    pfChallanNo: f.str('pfChallanNo', 60),
    pfAmount: f.num('pfAmount', 'PF amount'),
    pfPaidOn: f.date('pfPaidOn', 'PF paid on'),
    esiChallanNo: f.str('esiChallanNo', 60),
    esiAmount: f.num('esiAmount', 'ESI amount'),
    esiPaidOn: f.date('esiPaidOn', 'ESI paid on'),
    remarks: f.str('remarks', 500),
    ...(up ?? {}),
  };
  if (id) {
    const old = await prisma.accContractorBill.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Bill not found.');
    if (old.status === 'APPROVED') throw new UserError('Approved bills are not changed – reject / re-enter through Puja.');
    await prisma.accContractorBill.update({ where: { id }, data });
    await logEdit('acc_contractor_bills', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accContractorBill.create({ data: { ...data, createdByName: user.name } });
    await logCreate('acc_contractor_bills', r.id, data, user);
  }
}

/** Approve (blocked while PF / ESI problems are open – Admin may override with a reason) or reject. */
export async function decideContractorBill(f: Form, user: AuthUser) {
  const id = f.id('id');
  const decision = f.oneOf('decision', ['APPROVE', 'REJECT'] as const);
  const reason = f.str('reason', 500);
  const view = await contractorBillsView();
  const b = view.bills.find((x) => x.id === id);
  if (!b) throw new UserError('Bill not found.');
  if (b.status !== 'PENDING') throw new UserError(`The bill is already ${b.status.toLowerCase()}.`);
  if (decision === 'REJECT' && !reason) throw new UserError('A reason is required to reject.');
  if (decision === 'APPROVE' && b.blocked) {
    if (!isAdminRole(user.role)) throw new UserError(`Blocked: ${b.problems.join('; ')}.`);
    if (!reason) throw new UserError(`Blocked: ${b.problems.join('; ')}. Admin override needs a reason.`);
  }
  const data = { status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), overrideReason: decision === 'APPROVE' && b.blocked ? reason : null, remarks: decision === 'REJECT' ? reason : undefined };
  await prisma.accContractorBill.update({ where: { id }, data });
  await logEdit('acc_contractor_bills', id, 'status', 'PENDING', { ...data, problems: b.problems }, user);
}
