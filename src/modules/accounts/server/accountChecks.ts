import 'server-only';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, cleanFileName } from '@/lib/s3';
import { sameParty } from '@/lib/accounts/gstChecks';
import { extraNum } from '@/lib/purchase/extras';
import { extraSettings } from '@/modules/purchaseExtras/server/extras';
import { cashTriggers, isCashLine, parsePartyStatement, partyReco, theirsSigned, wrongHeads, type RecoEntry } from '@/lib/finance/accountChecks';
import { isCashPayment } from '@/lib/finance/tallySyncMap';
import { csvRows } from './statChecks';
import { accSettings, asDate, dec, Form, logCreate, sNum, today, ymd } from './common';

// Accounts checks on Tally entries (Puja 06-12-2026) – see src/lib/finance/accountChecks.ts. Read only except the
// party statement upload (stored for audit).

const PARTY_MIGRATION = 'Party statement tables missing – apply migration 20261207190000_party_statements on the server (after a DB backup).';
const missing = (e: unknown, t: string) => new RegExp(t).test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');

/** Purchase / job-work lines posted to a head that does not fit the item (last 12 months). */
export async function wrongHeadEntries() {
  const s = await accSettings();
  const capitalMin = sNum(s, 'CAPITAL_MIN_RS', 10000) ?? 10000;
  const since = new Date(Date.now() - 365 * 86_400_000);
  const [purch, jw, ledgers] = await Promise.all([
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: since } }, select: { id: true, voucherDate: true, voucherNo: true, partyName: true, ledgerName: true, itemName: true, narration: true, amount: true } }).catch(() => []),
    prisma.tlJobwork.findMany({ where: { voucherDate: { gte: since } }, select: { id: true, voucherDate: true, voucherNo: true, partyName: true, itemName: true, amount: true } }).catch(() => []),
    prisma.tlLedgerMaster.findMany({ select: { ledgerName: true, groupName: true, primaryGroup: true } }).catch(() => []),
  ]);
  const groupOf = new Map(ledgers.map((l) => [l.ledgerName.toUpperCase(), [l.groupName, l.primaryGroup].filter(Boolean).join(' / ') || null]));
  const rows = wrongHeads(
    [
      ...purch.map((p) => ({ key: `P${p.id}`, date: ymd(p.voucherDate)!, voucherNo: p.voucherNo, party: p.partyName, ledger: p.ledgerName, group: groupOf.get(String(p.ledgerName ?? '').toUpperCase()) ?? null, item: p.itemName, narration: p.narration, amount: dec(p.amount) ?? 0 })),
      // Job-work vouchers carrying a steel / capital item are a purchase on the wrong voucher type.
      ...jw.map((j) => ({ key: `J${j.id}`, date: ymd(j.voucherDate)!, voucherNo: j.voucherNo, party: j.partyName, ledger: 'Job work', group: 'Job work', item: j.itemName, narration: null, amount: dec(j.amount) ?? 0 })),
    ],
    capitalMin,
  );
  return { rows, capitalMin, loaded: purch.length > 0, ledgersLoaded: ledgers.length > 0 };
}

/** Cash given / spent with no bill, no Tally entry, advances not adjusted, cash above the limit. */
export async function cashTriggerList() {
  const [s, ex] = await Promise.all([accSettings(), extraSettings()]);
  const waitDays = sNum(s, 'CASH_BILL_WAIT_DAYS', 7) ?? 7;
  const cashLimitRs = extraNum(ex, 'SMALL_CASH_MAX_RS');
  const since = new Date(Date.now() - 365 * 86_400_000);
  const [buys, adv, tally, pays] = await Promise.all([
    prisma.purchaseCashBuy.findMany({ where: { deletedAt: null, buyDate: { gte: since } }, select: { id: true, buyNo: true, buyDate: true, vendorName: true, items: true, amount: true, billFileKey: true, status: true } }).catch(() => []),
    prisma.accVendorAdvance.findMany({ where: { deletedAt: null } }).catch(() => []),
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: since } }, select: { id: true, voucherDate: true, voucherNo: true, partyName: true, ledgerName: true, itemName: true, amount: true } }).catch(() => []),
    prisma.tlPayment.findMany({ where: { voucherDate: { gte: since } }, select: { guid: true, voucherDate: true, voucherNo: true, voucherType: true, partyName: true, narration: true, amount: true, mode: true } }).catch(() => []),
  ]);
  // A cash voucher = party or ledger "Cash"; one figure per voucher.
  const byVch = new Map<string, { key: string; date: string; party: string | null; ledger: string | null; voucherNo: string | null; item: string | null; amount: number }>();
  for (const t of tally) {
    if (!isCashLine(t.partyName, t.ledgerName)) continue;
    const k = `${t.voucherNo ?? t.id}|${ymd(t.voucherDate)}`;
    const v = byVch.get(k) ?? { key: k, date: ymd(t.voucherDate)!, party: t.partyName, ledger: t.ledgerName, voucherNo: t.voucherNo, item: t.itemName, amount: 0 };
    v.amount += dec(t.amount) ?? 0;
    byVch.set(k, v);
  }
  // T19 cash payment vouchers (Puja 06-12-2026: cash paid in Tally, matched to the app's cash buys; above the limit flagged).
  for (const p of pays) {
    if (!isCashPayment(p.mode, p.voucherType)) continue;
    const k = `PAY:${p.guid}`;
    const v = byVch.get(k) ?? { key: k, date: ymd(p.voucherDate)!, party: p.partyName, ledger: 'Cash payment', voucherNo: p.voucherNo, item: p.narration, amount: 0 };
    v.amount += Math.abs(dec(p.amount) ?? 0);
    byVch.set(k, v);
  }
  const rows = cashTriggers(
    buys.map((b) => ({ id: b.id, no: b.buyNo, date: ymd(b.buyDate)!, vendor: b.vendorName, items: b.items, amount: Number(b.amount), hasBill: !!b.billFileKey, status: b.status })),
    adv.map((a) => ({ id: a.id, party: a.partyName, date: ymd(a.paidOn)!, amount: Number(a.amount), adjusted: Number(a.adjustedAmount), purpose: a.purpose })),
    [...byVch.values()],
    { today: today(), waitDays, cashLimitRs },
  );
  return { rows, waitDays, cashLimitRs, tallyPaymentsLoaded: pays.length > 0 };
}

// ---------------------------------------------------------------- party statement reco

function readRows(name: string, buf: Buffer): unknown[][] {
  if (/\.(xlsx|xls)$/i.test(name)) {
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
    return wb.SheetNames.flatMap((sn) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, raw: false, defval: '' }));
  }
  return csvRows(buf.toString('utf8'));
}

/** Upload the party's statement of account (Excel / CSV / pasted rows); stored for audit. */
export async function uploadPartyStatement(f: Form, user: AuthUser): Promise<number> {
  const party = f.req('party', 'Party (as in Tally)', 200);
  const file = f.file('file');
  const pasted = f.str('text', 2_000_000);
  if (!file && !pasted) throw new UserError("Choose the party's statement (Excel / CSV) or paste the rows.");
  if (file && file.size > 15 * 1024 * 1024) throw new UserError('File over 15 MB.');
  const buf = file ? Buffer.from(await file.arrayBuffer()) : Buffer.from(pasted!, 'utf8');
  const name = file?.name ?? 'pasted.csv';
  const { lines, errors, closing } = parsePartyStatement(readRows(name, buf));
  if (!lines.length) throw new UserError(`Nothing read. ${errors.slice(0, 3).join(' · ')}`);
  const dates = lines.map((l) => l.date!).sort();
  const fileKey = file ? await archiveFile('accounts/party-statements', cleanFileName(name), buf, file.type || 'application/octet-stream').catch(() => null) : null;
  const st = await prisma
    .$transaction(async (tx) => {
      const s = await tx.accPartyStmt.create({ data: { partyName: party, periodFrom: asDate(dates[0]), periodTo: asDate(dates[dates.length - 1]), theirClosing: f.num('closing', 'Their closing balance') ?? closing, fileName: name, fileKey, rowCount: lines.length, remarks: f.str('remarks', 300), createdByName: user.name } });
      await tx.accPartyStmtLine.createMany({ data: lines.map((l) => ({ stmtId: s.id, docDate: asDate(l.date), docNo: l.docNo?.slice(0, 80) ?? null, narration: l.narration?.slice(0, 300) ?? null, debit: l.debit, credit: l.credit })) });
      return s;
    })
    .catch((e) => {
      if (missing(e, 'acc_party_stmt')) throw new UserError(PARTY_MIGRATION);
      throw e;
    });
  await logCreate('acc_party_stmts', st.id, { party, file: name, rows: lines.length, warnings: errors.slice(0, 5) }, user);
  return lines.length;
}

export async function partyStatements() {
  return prisma.accPartyStmt
    .findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 100, select: { id: true, partyName: true, periodFrom: true, periodTo: true, rowCount: true, fileName: true, createdByName: true, createdAt: true } })
    .then((r) => ({ ready: true, rows: r.map((x) => ({ ...x, periodFrom: ymd(x.periodFrom), periodTo: ymd(x.periodTo), at: x.createdAt.toISOString().slice(0, 10) })) }))
    .catch((e) => {
      if (missing(e, 'acc_party_stmt')) return { ready: false, rows: [] };
      throw e;
    });
}

/** Our Tally entries for the party in the statement period (signed: + party owes us) vs their statement. */
export async function partyRecoView(stmtId: number) {
  const st = await prisma.accPartyStmt.findUnique({ where: { id: stmtId }, include: { lines: true } });
  if (!st || st.deletedAt) throw new UserError('Statement not found.');
  const s = await accSettings();
  const tolRs = sNum(s, 'PARTY_RECO_TOL_RS', 10) ?? 10;
  const dayWindow = sNum(s, 'BANK_RECON_DATE_TOL_DAYS', 3) ?? 3;
  const from = st.periodFrom ?? new Date('2025-04-01');
  const to = st.periodTo ?? new Date();
  const p = st.partyName;
  const words = p.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !/^(PVT|LTD|LIMITED|PRIVATE|THE|AND|CO|COMPANY)$/.test(w));
  const like = words[0] ? { contains: words[0], mode: 'insensitive' as const } : { equals: p };
  const range = { gte: from, lte: to };
  const [sales, rcpts, purch, jw, notes, paid, tPaid] = await Promise.all([
    prisma.tlSales.findMany({ where: { voucherDate: range, partyName: like }, select: { voucherNo: true, voucherDate: true, partyName: true, voucherTotal: true, voucherType: true } }).catch(() => []),
    prisma.tlReceipt.findMany({ where: { voucherDate: range, partyName: like }, select: { id: true, voucherNo: true, voucherDate: true, partyName: true, amount: true, tdsAmount: true, billRef: true } }).catch(() => []),
    prisma.tlPurchase.findMany({ where: { voucherDate: range, partyName: like }, select: { voucherNo: true, supplierInvoiceNo: true, voucherDate: true, partyName: true, amount: true } }).catch(() => []),
    prisma.tlJobwork.findMany({ where: { voucherDate: range, partyName: like }, select: { voucherNo: true, supplierInvoiceNo: true, voucherDate: true, partyName: true, amount: true } }).catch(() => []),
    prisma.tlDrCrNotes.findMany({ where: { voucherDate: range, partyName: like }, select: { voucherNo: true, voucherDate: true, partyName: true, noteType: true, amount: true } }).catch(() => []),
    prisma.accPaymentPlanLine.findMany({ where: { deletedAt: null, paidDate: range, paidAmount: { not: null }, party: like }, select: { id: true, paidDate: true, paidAmount: true, billRef: true, party: true } }).catch(() => []),
    prisma.tlPayment.findMany({ where: { voucherDate: range, partyName: like }, select: { guid: true, voucherNo: true, voucherDate: true, partyName: true, billRef: true, amount: true, tdsAmount: true } }).catch(() => []),
  ]);
  // T19 loaded for the party = Tally payments are our side; the payment plan only while T19 has none (no double count).
  const tPaidOwn = tPaid.filter((x) => sameParty(x.partyName, p));
  const same = (n: string | null) => sameParty(n, p);
  const agg = new Map<string, RecoEntry>();
  const add = (key: string, date: string, docNo: string | null, text: string, amt: number) => {
    const e = agg.get(key) ?? { key, date, docNo, text, amount: 0 };
    e.amount += amt;
    agg.set(key, e);
  };
  for (const x of sales) if (same(x.partyName)) add(`S:${x.voucherNo}`, ymd(x.voucherDate)!, x.voucherNo, /credit/i.test(x.voucherType ?? '') ? 'Credit note (sales)' : 'Sales invoice', (/credit/i.test(x.voucherType ?? '') ? -1 : 1) * (dec(x.voucherTotal) ?? 0));
  for (const r of rcpts) if (same(r.partyName)) add(`R:${r.id}`, ymd(r.voucherDate)!, r.billRef ?? r.voucherNo, 'Receipt (incl. TDS)', -((dec(r.amount) ?? 0) + (dec(r.tdsAmount) ?? 0)));
  for (const x of purch) if (same(x.partyName)) add(`P:${x.voucherNo}`, ymd(x.voucherDate)!, x.supplierInvoiceNo ?? x.voucherNo, 'Purchase bill', -(dec(x.amount) ?? 0));
  for (const x of jw) if (same(x.partyName)) add(`J:${x.voucherNo}`, ymd(x.voucherDate)!, x.supplierInvoiceNo ?? x.voucherNo, 'Job-work bill', -(dec(x.amount) ?? 0));
  for (const n of notes) if (same(n.partyName)) add(`N:${n.voucherNo}`, ymd(n.voucherDate)!, n.voucherNo, /debit/i.test(n.noteType ?? '') ? 'Debit note' : 'Credit note', (/debit/i.test(n.noteType ?? '') ? 1 : -1) * Math.abs(dec(n.amount) ?? 0));
  for (const x of tPaidOwn) add(`TP:${x.guid}`, ymd(x.voucherDate)!, x.billRef ?? x.voucherNo, 'Payment (Tally, incl. TDS)', Math.abs(dec(x.amount) ?? 0) + Math.abs(dec(x.tdsAmount) ?? 0));
  if (!tPaidOwn.length) for (const x of paid) if (same(x.party)) add(`PAY:${x.id}`, ymd(x.paidDate)!, x.billRef, 'Payment (payment plan)', dec(x.paidAmount) ?? 0);
  const ours = [...agg.values()].map((e) => ({ ...e, amount: Math.round(e.amount * 100) / 100 }));
  const theirs: RecoEntry[] = st.lines.map((l) => ({ key: `T:${l.id}`, date: ymd(l.docDate) ?? '', docNo: l.docNo, text: l.narration ?? '', amount: theirsSigned({ date: null, docNo: null, narration: null, debit: dec(l.debit), credit: dec(l.credit) }) }));
  const r = partyReco(ours, theirs, { tolRs, dayWindow });
  return { stmt: { id: st.id, party: p, from: ymd(st.periodFrom), to: ymd(st.periodTo), theirClosing: dec(st.theirClosing), file: st.fileName, fileKey: st.fileKey }, tolRs, ...r, sources: { sales: sales.length, receipts: rcpts.length, purchases: purch.length, jobwork: jw.length, notes: notes.length, payments: tPaidOwn.length || paid.length, paymentsFrom: tPaidOwn.length ? 'Tally (T19)' : 'payment plan' } };
}
