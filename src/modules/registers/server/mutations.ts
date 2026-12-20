import 'server-only';
import { HOLD_NOTE, checkDispatchPieces } from '@/lib/assembly/partNo';
import { supplyHoldFor } from '@/modules/assembly/server/partNos';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { toNum } from '@/lib/bom/parse';
import { getPlanSettings } from '@/modules/settings/server';
import { assertDispatchCleared, assertGalvReleased } from '@/modules/qap/server/guard';
import { assertPoInFor } from '@/modules/orders/server/poAwaited';
import { assertLcDispatchOk } from '@/modules/accounts/server/lcbgGate';
import { requireVendor } from '@/modules/vendor/server/master';
import { assertGalvaniserAllowed } from '@/modules/vendor/server/galvOptions';
import { COLLECTION_MODES, SECURITY_KINDS, SECURITY_STATUSES, type RegisterKey } from '../columns';
import { dupMessage, normNo, normSql } from '@/lib/dedupe';
import { nextChallanNo, saveDispatchLines } from '@/modules/dispatch/server/dispatchLines';

type Input = Record<string, unknown>;
type Tx = Prisma.TransactionClient;
const sql = Prisma.sql;

const str = (v: unknown, max = 200) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
const reqStr = (v: unknown, label: string, max = 100) => {
  const s = str(v, max);
  if (!s) throw new UserError(`${label} is required.`);
  return s;
};
const reqDate = (v: unknown, label: string) => {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new UserError(`${label} is required.`);
  return new Date(`${s}T00:00:00Z`);
};
const optNum = (v: unknown, label: string) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = toNum(v);
  if (n === null || n < 0) throw new UserError(`${label} must be a positive number.`);
  return n;
};
const optInt = (v: unknown, label: string) => {
  const n = optNum(v, label);
  if (n !== null && !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
};

/**
 * Lock the order row for the rest of the transaction. Galvanising saves and deletes for one order
 * take this lock first, so the "IN can't exceed OUT" check and the write that follows it can never
 * interleave with another save. Throws when the order does not exist.
 */
async function lockOrder(tx: Tx, orderId: number) {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
  if (rows.length === 0) throw new UserError('Order not found.');
}

const created = (user: AuthUser) => ({ createdById: user.id, createdByName: user.name });

/** OUT / IN piece totals per (upper-cased) mark for the given marks of one order. */
async function galvTotals(tx: Tx, orderId: number, marks: string[]) {
  if (marks.length === 0) return new Map<string, { out: number; inn: number }>();
  const totals = await tx.$queryRaw<{ mark: string; out: number; inn: number }[]>(sql`SELECT upper(l.mark_no) AS mark,
      coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'OUT'), 0)::int AS out,
      coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'IN'), 0)::int AS inn
    FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
    WHERE c.order_id = ${orderId} AND upper(l.mark_no) IN (${Prisma.join(marks)}) GROUP BY 1`);
  return new Map(totals.map((t) => [t.mark, { out: t.out, inn: t.inn }]));
}

/** Galvanising challan. Pieces coming back IN for a mark can never exceed what went OUT for it. */
/** No duplicate data entry (user 05-12-2026): refuse when the normalised business number is already there. */
async function refuseDup(tx: Tx, q: Prisma.Sql, what: string) {
  const r = await tx.$queryRaw<{ id: number }[]>(q);
  if (r.length) throw new UserError(dupMessage(what, r[0].id));
}
const N = (col: string) => Prisma.raw(normSql(col));

async function addGalv(tx: Tx, orderId: number, i: Input, user: AuthUser, batch = false) {
  const direction = i.direction === 'IN' ? 'IN' : i.direction === 'OUT' ? 'OUT' : null;
  if (!direction) throw new UserError('Choose Out or In.');
  const lines = (Array.isArray(i.lines) ? i.lines : [])
    .map((l: Input) => ({ markNo: str(l?.markNo, 100), pieces: optInt(l?.pieces, 'Pieces') }))
    .filter((l) => l.markNo || l.pieces);
  if (lines.some((l) => !l.markNo || !l.pieces)) throw new UserError('Each line needs a mark no and pieces.');
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.markNo!.toUpperCase(), (merged.get(l.markNo!.toUpperCase()) ?? 0) + l.pieces!);

  // QAP hold point 4.1: nothing goes to the galvaniser before the release for galvanizing (per fab lot).
  if (direction === 'OUT') await assertGalvReleased(tx, orderId, [...merged].map(([markNo, pieces]) => ({ markNo, pieces })));

  // The order row is already locked by addRegisterEntry, so this check and the insert are atomic.
  if (direction === 'IN' && merged.size) {
    const byMark = await galvTotals(tx, orderId, [...merged.keys()]);
    const over = [...merged].filter(([m, p]) => (byMark.get(m)?.inn ?? 0) + p > (byMark.get(m)?.out ?? 0));
    if (over.length) {
      throw new UserError(
        'More pieces back in than sent out for: ' +
          over.map(([m, p]) => `${m} (out ${byMark.get(m)?.out ?? 0}, in ${byMark.get(m)?.inn ?? 0} + ${p})`).join(', '),
      );
    }
  }
  // Vendor master (Puja 01-12-2026): the galvaniser / job worker is picked from the master, never typed.
  const vendor = await requireVendor(tx, i.vendorId, ['GALVANISER', 'JOB_WORKER'], 'Galvaniser');
  // Fix 20 (06-12-2026): material goes OUT only to a galvaniser with a GI master rate contract (Admin: any);
  // the lot takes the contract zinc % when the contract has one.
  const challanDate = reqDate(i.date, 'Date');
  const contract = direction === 'OUT' ? await assertGalvaniserAllowed(vendor.id, user.role, challanDate.toISOString().slice(0, 10), tx) : null;
  // One challan over several orders is saved as one row per order: the later orders of that same save (batch) are
  // checked against their own order only, else the first order's row would refuse them as a duplicate.
  await refuseDup(tx, batch ? sql`SELECT id FROM galv_challans WHERE ${N('challan_no')} = ${normNo(String(i.challanNo ?? ''))} AND direction = ${direction} AND order_id = ${orderId}` : sql`SELECT id FROM galv_challans WHERE ${N('challan_no')} = ${normNo(String(i.challanNo ?? ''))} AND direction = ${direction} AND (order_id = ${orderId} OR vendor_id = ${vendor.id})`, `Galvanising ${direction} challan ${String(i.challanNo ?? '')}`);
  return tx.galvChallan.create({
    data: {
      orderId,
      challanNo: reqStr(i.challanNo, 'Challan no'),
      direction,
      challanDate,
      jobWorker: vendor.name,
      vendorId: vendor.id,
      ...(contract?.zincPct != null ? { contractZincPct: contract.zincPct } : {}),
      blackWtKg: optNum(i.blackWtKg, 'Black wt'),
      galvWtKg: optNum(i.galvWtKg, 'Galv wt'),
      remarks: str(i.remarks, 1000),
      ...created(user),
      lines: { create: [...merged].map(([markNo, pieces]) => ({ markNo, pieces })) },
    },
  });
}

async function addInspection(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  await refuseDup(tx, sql`SELECT id FROM inspections WHERE order_id = ${orderId} AND ${N('inspection_no')} = ${normNo(String(i.inspectionNo ?? ''))}`, `Inspection ${String(i.inspectionNo ?? '')}`);
  return tx.inspection.create({
    data: {
      orderId,
      inspectionNo: reqStr(i.inspectionNo, 'Inspection no'),
      mcNo: str(i.mcNo, 100),
      inspectionDate: reqDate(i.date, 'Date'),
      piecesCleared: optInt(i.piecesCleared, 'Pieces cleared'),
      wtClearedKg: optNum(i.wtClearedKg, 'Wt cleared'),
      remarks: str(i.remarks, 1000),
      ...created(user),
    },
  });
}

/** DI lines typed in the form: blank rows skipped; a row needs a description and a qty above 0. */
function diLinesOf(raw: unknown) {
  const rows = (Array.isArray(raw) ? raw : []) as { description?: unknown; uom?: unknown; qty?: unknown }[];
  const out: { lineNo: number; description: string; uom: string | null; qty: number }[] = [];
  for (const r of rows) {
    const description = str(r?.description, 300);
    const q = String(r?.qty ?? '').trim();
    if (!description && !q) continue;
    if (!description) throw new UserError(`DI line ${out.length + 1}: item description is required.`);
    const qty = toNum(q);
    if (qty === null || qty <= 0) throw new UserError(`DI line "${description}": qty must be above 0.`);
    out.push({ lineNo: out.length + 1, description, uom: str(r?.uom, 20)?.toUpperCase() ?? null, qty });
  }
  return out;
}

async function addDi(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  await refuseDup(tx, sql`SELECT id FROM dispatch_instructions WHERE order_id = ${orderId} AND ${N('di_no')} = ${normNo(String(i.diNo ?? ''))}`, `DI ${String(i.diNo ?? '')}`);
  // DI item lines (Puja 18-12-2026): description + unit + qty as printed; mixed units, so pieces / wt stay optional.
  const lines = diLinesOf(i.diLines);
  return tx.dispatchInstruction.create({
    data: {
      orderId,
      diNo: reqStr(i.diNo, 'DI no'),
      diDate: reqDate(i.date, 'Date'),
      pieces: optInt(i.pieces, 'Pieces'),
      wtKg: optNum(i.wtKg, 'Wt'),
      remarks: str(i.remarks, 1000),
      clientDiNo: str(i.clientDiNo, 100),
      mcNo: str(i.mcNo, 100),
      icNo: str(i.icNo, 200),
      consignee: str(i.consignee, 500),
      deliveryTo: str(i.deliveryTo, 1000),
      ...created(user),
      ...(lines.length ? { lines: { create: lines } } : {}),
    },
  });
}

async function addDispatch(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  // Backlog 3.10 (Puja 08-12-2026): a PO-awaited order's lines are provisional – no dispatch before the fresh PO.
  await assertPoInFor(tx, orderId, 'DISPATCH');
  // QAP hold point 7.1: no dispatch before the dispatch clearance is released (orders with a QAP).
  await assertDispatchCleared(tx, orderId);
  // ACC-02: LC order – no dispatch on an expired LC, past the last shipment date or short of balance.
  await assertLcDispatchOk(tx, orderId);
  let diId: number | null = null;
  if (i.diId !== null && i.diId !== undefined && i.diId !== '') {
    const wanted = Number(i.diId);
    if (!Number.isSafeInteger(wanted) || wanted <= 0) throw new UserError('That DI is not on this order.');
    const di = await tx.dispatchInstruction.findUnique({ where: { id: wanted }, select: { id: true, orderId: true } });
    if (!di || di.orderId !== orderId) throw new UserError('That DI is not on this order.');
    diId = di.id;
  }
  // Supply hold: BOM lines on DISCLAIMER are not dispatched until the client confirms in writing.
  const held = await supplyHoldFor(orderId, tx);
  if (held.lines) {
    const before = await tx.dispatch.aggregate({ where: { orderId }, _sum: { pieces: true } });
    const linePcs = (Array.isArray(i.lines) ? i.lines : []).reduce((t: number, l: { pieces?: unknown }) => t + (Number(l?.pieces) > 0 ? Math.floor(Number(l.pieces)) : 0), 0);
    const err = checkDispatchPieces({ held, dispatchedBefore: before._sum.pieces ?? 0, pieces: optInt(i.pieces, 'Pieces') ?? (linePcs || null) });
    if (err) throw new UserError(err);
  }
  // One dispatch per invoice no. / e-way bill no. (across orders).
  if (str(i.invoiceNo, 100)) await refuseDup(tx, sql`SELECT id FROM dispatches WHERE ${N('invoice_no')} = ${normNo(String(i.invoiceNo))}`, `Dispatch with invoice ${String(i.invoiceNo)}`);
  if (str(i.ewayBillNo, 50)) await refuseDup(tx, sql`SELECT id FROM dispatches WHERE ${N('eway_bill_no')} = ${normNo(String(i.ewayBillNo))}`, `Dispatch with e-way bill ${String(i.ewayBillNo)}`);
  // Mark-wise lines + delivery challan no. (Puja 18-12-2026): blank pieces / wt = the lines' totals.
  const dispatchDate = reqDate(i.date, 'Date');
  const d = await tx.dispatch.create({
    data: {
      orderId,
      diId,
      invoiceNo: str(i.invoiceNo, 100),
      ewayBillNo: str(i.ewayBillNo, 50),
      lrNo: str(i.lrNo, 100),
      vehicleNo: str(i.vehicleNo, 50),
      challanNo: await nextChallanNo(tx, dispatchDate),
      dispatchDate,
      pieces: optInt(i.pieces, 'Pieces'),
      wtKg: optNum(i.wtKg, 'Wt'),
      remarks: str(i.remarks, 1000),
      ...created(user),
    },
  });
  const ln = await saveDispatchLines(tx, orderId, d.id, i.lines);
  if (ln.count && (d.pieces === null || d.wtKg === null)) {
    await tx.dispatch.update({ where: { id: d.id }, data: { ...(d.pieces === null ? { pieces: ln.pieces } : {}), ...(d.wtKg === null && ln.kg > 0 ? { wtKg: ln.kg } : {}) } });
  }
  return Object.assign(d, { lineWarnings: ln.warnings });
}

const optDate = (v: unknown, label: string) => (v === null || v === undefined || String(v).trim() === '' ? null : reqDate(v, label));
const reqInt = (v: unknown, label: string) => {
  const n = optInt(v, label);
  if (n === null) throw new UserError(`${label} is required.`);
  return n;
};
const reqMoney = (v: unknown, label: string) => {
  const n = optNum(v, label);
  if (n === null) throw new UserError(`${label} is required.`);
  return Math.round(n * 100) / 100;
};
const optMoney = (v: unknown, label: string) => {
  const n = optNum(v, label);
  return n === null ? null : Math.round(n * 100) / 100;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], label: string, fallback?: T): T => {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s && fallback) return fallback;
  if (!(allowed as readonly string[]).includes(s)) throw new UserError(`${label} must be one of ${allowed.join(', ')}.`);
  return s as T;
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** In-house stage inspection; accepted + rejected can never exceed offered. */
async function addStage(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  const offered = reqInt(i.piecesOffered, 'Pieces offered');
  const accepted = reqInt(i.piecesAccepted, 'Pieces accepted');
  const rejected = optInt(i.piecesRejected, 'Pieces rejected') ?? 0;
  if (offered <= 0) throw new UserError('Pieces offered must be more than 0.');
  if (accepted + rejected > offered) throw new UserError(`Accepted (${accepted}) + rejected (${rejected}) is more than offered (${offered}).`);
  const sd = reqDate(i.date, 'Date');
  const sm = str(i.markNo, 100)?.toUpperCase() ?? null;
  await refuseDup(
    tx,
    sql`SELECT id FROM stage_inspections WHERE order_id = ${orderId} AND inspection_date = ${sd} AND upper(stage) = ${reqStr(i.stage, 'Stage', 100).toUpperCase()} AND coalesce(mark_no, '') = ${sm ?? ''} AND pieces_offered = ${offered} AND pieces_accepted = ${accepted}`,
    'The same stage inspection (date, stage, mark, pieces)',
  );
  return tx.stageInspection.create({
    data: {
      orderId,
      inspectionDate: reqDate(i.date, 'Date'),
      stage: reqStr(i.stage, 'Stage', 100),
      markNo: str(i.markNo, 100)?.toUpperCase() ?? null,
      piecesOffered: offered,
      piecesAccepted: accepted,
      piecesRejected: rejected,
      inspector: str(i.inspector, 100),
      remarks: str(i.remarks, 1000),
      ...created(user),
    },
  });
}

/** Invoice; optional link to a dispatch of the same order. Due date defaults to date + payment terms. */
async function addInvoice(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  let dispatchId: number | null = null;
  let wtKg = optNum(i.wtKg, 'Wt');
  if (i.dispatchId !== null && i.dispatchId !== undefined && i.dispatchId !== '') {
    const wanted = Number(i.dispatchId);
    const d = Number.isSafeInteger(wanted) && wanted > 0 ? await tx.dispatch.findUnique({ where: { id: wanted }, select: { id: true, orderId: true, wtKg: true } }) : null;
    if (!d || d.orderId !== orderId) throw new UserError('That dispatch is not on this order.');
    dispatchId = d.id;
    if (wtKg === null && d.wtKg) wtKg = d.wtKg.toNumber();
  }
  // Backlog 3.10: no invoice on provisional lines (PO awaited) – the reason and what clears it are in the message.
  await assertPoInFor(tx, orderId, 'INVOICE');
  // QAP hold point 7.1: no invoice before the dispatch clearance is released with the DCC (F-08) on file.
  await assertDispatchCleared(tx, orderId, { what: 'Invoice', dispatchId });
  const invoiceDate = reqDate(i.date, 'Invoice date');
  const total = reqMoney(i.totalAmount, 'Invoice total');
  const taxable = optMoney(i.taxableAmount, 'Taxable amount');
  if (taxable !== null && taxable > total) throw new UserError('Taxable amount cannot be more than the invoice total.');
  const due = optDate(i.dueDate, 'Due date') ?? addDays(invoiceDate, (await getPlanSettings()).paymentTermsDays);
  if (due < invoiceDate) throw new UserError('Due date cannot be before the invoice date.');
  const invoiceNo = reqStr(i.invoiceNo, 'Invoice no').toUpperCase();
  if (await tx.invoice.findUnique({ where: { invoiceNo }, select: { id: true } })) throw new UserError(`Invoice ${invoiceNo} is already entered.`);
  // Invoice is made after the dispatch (Puja 18-12-2026): its no. and the e-way bill go onto the dispatch it is against
  // (only where the dispatch has none yet), so the dispatch / challan show them and stop showing "To bill" / "Missing".
  const ewayBillNo = str(i.ewayBillNo, 50);
  if (dispatchId) {
    const d = await tx.dispatch.findUniqueOrThrow({ where: { id: dispatchId }, select: { invoiceNo: true, ewayBillNo: true } });
    if (ewayBillNo && !d.ewayBillNo) await refuseDup(tx, sql`SELECT id FROM dispatches WHERE id <> ${dispatchId} AND ${N('eway_bill_no')} = ${normNo(ewayBillNo)}`, `Dispatch with e-way bill ${ewayBillNo}`);
    const upd = { ...(!d.invoiceNo ? { invoiceNo } : {}), ...(ewayBillNo && !d.ewayBillNo ? { ewayBillNo } : {}) };
    if (Object.keys(upd).length) {
      await tx.dispatch.update({ where: { id: dispatchId }, data: upd });
      await tx.editLog.create({ data: { tableName: TABLE.dispatch, recordId: dispatchId, fieldName: 'INVOICE_LINK', oldValue: JSON.stringify(d), newValue: JSON.stringify(upd), ...auditUser(user) } });
    }
  } else if (ewayBillNo) {
    throw new UserError('Choose the dispatch this invoice is against – the e-way bill no. is kept on the dispatch.');
  }
  return tx.invoice.create({
    data: { orderId, dispatchId, invoiceNo, invoiceDate, wtKg, taxableAmount: taxable, totalAmount: total, dueDate: due, remarks: str(i.remarks, 1000), ...created(user) },
  });
}

/**
 * Payment received. Against an invoice of this order it can never take the invoice past fully paid
 * (amount + retention <= outstanding). The order row is locked, so two receipts can't both pass.
 */
async function addCollection(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  const amount = reqMoney(i.amount, 'Amount');
  if (amount <= 0) throw new UserError('Amount must be more than 0.');
  // Retention: positive = withheld by the client on this receipt; negative = earlier retention now released.
  const retRaw = i.retention === null || i.retention === undefined || String(i.retention).trim() === '' ? null : toNum(i.retention);
  if (retRaw === null && String(i.retention ?? '').trim() !== '') throw new UserError('Retention must be a number.');
  const retention = retRaw === null ? null : Math.round(retRaw * 100) / 100;
  if (retention !== null && retention < 0 && !(i.invoiceId !== null && i.invoiceId !== undefined && i.invoiceId !== '')) {
    throw new UserError('A retention release must be entered against the invoice that withheld it.');
  }
  let invoiceId: number | null = null;
  if (i.invoiceId !== null && i.invoiceId !== undefined && i.invoiceId !== '') {
    const wanted = Number(i.invoiceId);
    const inv = Number.isSafeInteger(wanted) && wanted > 0 ? await tx.invoice.findUnique({ where: { id: wanted }, select: { id: true, orderId: true, invoiceNo: true, totalAmount: true } }) : null;
    if (!inv || inv.orderId !== orderId) throw new UserError('That invoice is not on this order.');
    const [done] = await tx.$queryRaw<{ amt: number; ret: number }[]>(sql`SELECT coalesce(sum(amount), 0)::float AS amt, coalesce(sum(retention), 0)::float AS ret
      FROM collections WHERE invoice_id = ${inv.id}`);
    const outstanding = Math.round((inv.totalAmount.toNumber() - done.amt - done.ret) * 100) / 100;
    if (retention !== null && retention < 0 && -retention > done.ret + 0.005) {
      throw new UserError(`Invoice ${inv.invoiceNo} has only Rs ${done.ret.toLocaleString('en-IN')} retention held; cannot release more.`);
    }
    if (amount + (retention ?? 0) > outstanding + 0.005) {
      throw new UserError(
        `Invoice ${inv.invoiceNo} has only Rs ${outstanding.toLocaleString('en-IN')} outstanding; this receipt (Rs ${(amount + (retention ?? 0)).toLocaleString('en-IN')} incl. retention) is more.`,
      );
    }
    invoiceId = inv.id;
  }
  // Same UTR / cheque / LC ref on this order, or (no ref) the same amount on the same date = already entered.
  const ref = str(i.reference, 100);
  const rDate = reqDate(i.date, 'Receipt date');
  if (ref) await refuseDup(tx, sql`SELECT id FROM collections WHERE order_id = ${orderId} AND ${N('reference')} = ${normNo(ref)}`, `Receipt with reference ${ref}`);
  else await refuseDup(tx, sql`SELECT id FROM collections WHERE order_id = ${orderId} AND receipt_date = ${rDate} AND amount = ${amount} AND reference IS NULL`, `A receipt of Rs ${amount.toLocaleString('en-IN')} on this date without reference`);
  return tx.collection.create({
    data: {
      orderId,
      invoiceId,
      receiptDate: reqDate(i.date, 'Receipt date'),
      amount,
      mode: oneOf(i.mode, COLLECTION_MODES, 'Mode', 'RTGS'),
      reference: str(i.reference, 100),
      retention,
      remarks: str(i.remarks, 1000),
      ...created(user),
    },
  });
}

/** PBG / ABG / LC / retention / security deposit held against the order. */
async function addSecurity(tx: Tx, orderId: number, i: Input, user: AuthUser) {
  const issueDate = optDate(i.issueDate, 'Issue date');
  const expiryDate = optDate(i.expiryDate, 'Expiry date');
  if (issueDate && expiryDate && expiryDate < issueDate) throw new UserError('Expiry date cannot be before the issue date.');
  const status = oneOf(i.status, SECURITY_STATUSES, 'Status', 'ACTIVE');
  const kind = oneOf(i.kind, SECURITY_KINDS, 'Type');
  if (str(i.refNo, 100)) await refuseDup(tx, sql`SELECT id FROM order_securities WHERE kind = ${kind} AND ${N('ref_no')} = ${normNo(String(i.refNo))}`, `${kind} ${String(i.refNo)}`);
  return tx.orderSecurity.create({
    data: {
      orderId,
      kind: oneOf(i.kind, SECURITY_KINDS, 'Type'),
      refNo: str(i.refNo, 100),
      bank: str(i.bank, 100),
      amount: reqMoney(i.amount, 'Amount'),
      issueDate,
      expiryDate,
      status,
      releasedDate: status === 'ACTIVE' ? null : optDate(i.releasedDate, 'Released date'),
      remarks: str(i.remarks, 1000),
      ...created(user),
    },
  });
}

/** Change a security's status (inline edit). RELEASED/CLAIMED stamps today as the released date if blank. */
export async function updateSecurityStatus(id: number, value: unknown, user: AuthUser) {
  const status = oneOf(value, SECURITY_STATUSES, 'Status');
  return prisma.$transaction(async (tx) => {
    const before = await tx.orderSecurity.findUnique({ where: { id } });
    if (!before) throw new UserError('Entry not found.');
    if (before.status === status) return { id };
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    await tx.orderSecurity.update({
      where: { id },
      data: { status, releasedDate: status === 'ACTIVE' ? null : (before.releasedDate ?? today) },
    });
    await tx.editLog.create({
      data: { tableName: 'order_securities', recordId: id, fieldName: 'status', oldValue: before.status, newValue: status, ...auditUser(user) },
    });
    return { id };
  });
}

const TABLE: Record<RegisterKey, string> = {
  stage: 'stage_inspections',
  galv: 'galv_challans',
  inspection: 'inspections',
  di: 'dispatch_instructions',
  dispatch: 'dispatches',
  invoice: 'invoices',
  collection: 'collections',
  security: 'order_securities',
};

/** Entry and its audit row are saved in one transaction: a failed log write saves nothing (no duplicate on retry). */
/** `galvBatch`: a later order of one galvanising challan saved for several orders (server callers only). */
export async function addRegisterEntry(key: RegisterKey, orderId: number, input: Input, user: AuthUser, galvBatch = false) {
  const row = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const r =
      key === 'galv' ? await addGalv(tx, orderId, input, user, galvBatch)
      : key === 'inspection' ? await addInspection(tx, orderId, input, user)
      : key === 'di' ? await addDi(tx, orderId, input, user)
      : key === 'stage' ? await addStage(tx, orderId, input, user)
      : key === 'invoice' ? await addInvoice(tx, orderId, input, user)
      : key === 'collection' ? await addCollection(tx, orderId, input, user)
      : key === 'security' ? await addSecurity(tx, orderId, input, user)
      : await addDispatch(tx, orderId, input, user);
    await tx.editLog.create({
      data: {
        tableName: TABLE[key],
        recordId: r.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ orderId, ...input }),
        ...auditUser(user),
      },
    });
    return r;
  });
  // Zinc issued -> lots (Puja 09-12-2026): a new OUT lot takes the galvaniser's advance zinc (re-map, never fails the save).
  if (key === 'galv') await import('./galvLots').then((m) => m.remapZincForChallan(row.id, user.name)).catch(() => undefined);
  // New DI -> Accounts WhatsApp group with the draft tax invoice (Puja 20-12-2026); never fails the save.
  if (key === 'di') {
    const note = await import('@/modules/accounts/server/diBilling').then((m) => m.queueDiBilling(row.id, user.name)).catch((e) => `Accounts message not queued: ${(e as Error).message}`);
    return { id: row.id, warning: /not queued|set the accountant/.test(note) ? note : null };
  }
  if (key === 'dispatch') {
    const lw = (row as { lineWarnings?: string[] }).lineWarnings ?? [];
    const w = [await dispatchWarning(orderId), lw.length ? `Check: ${lw.join('; ')}.` : null].filter(Boolean).join(' ');
    return { id: row.id, warning: w || null, challanNo: (row as { challanNo?: string | null }).challanNo ?? null };
  }
  return { id: row.id, warning: null };
}

/** Dispatched weight above the inspected weight is allowed but worth a warning. */
async function dispatchWarning(orderId: number): Promise<string | null> {
  const [d, i] = await Promise.all([
    prisma.dispatch.aggregate({ where: { orderId }, _sum: { wtKg: true } }),
    prisma.inspection.aggregate({ where: { orderId }, _sum: { wtClearedKg: true } }),
  ]);
  const dispatched = d._sum.wtKg?.toNumber() ?? 0;
  const inspected = i._sum.wtClearedKg?.toNumber() ?? 0;
  const held = await supplyHoldFor(orderId);
  const notes = [
    dispatched > inspected ? `Dispatched weight (${dispatched.toLocaleString('en-IN')} kg) is more than the inspected/cleared weight (${inspected.toLocaleString('en-IN')} kg).` : null,
    held.lines ? `${HOLD_NOTE}: ${held.lines} BOM line(s) (${held.qty} pcs, ${held.kg.toLocaleString('en-IN')} kg black) are excluded from supply – not to be loaded: ${held.items.slice(0, 5).join('; ')}${held.items.length > 5 ? ' …' : ''}.` : null,
  ].filter(Boolean);
  return notes.length ? notes.join(' ') : null;
}

const notFound = (err: unknown): never => {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError('Entry not found.');
  throw err;
};

/** Delete a galvanising challan. Deleting an OUT is refused if it would leave more pieces IN than OUT for a mark. */
async function deleteGalv(tx: Tx, id: number) {
  const ref = await tx.galvChallan.findUnique({ where: { id }, select: { orderId: true } });
  if (!ref) throw new UserError('Entry not found.');
  await lockOrder(tx, ref.orderId);
  const row = await tx.galvChallan.findUnique({ where: { id }, include: { lines: true } });
  if (!row) throw new UserError('Entry not found.');
  await tx.galvChallan.delete({ where: { id } });
  if (row.direction === 'OUT' && row.lines.length) {
    const marks = [...new Set(row.lines.map((l) => l.markNo.toUpperCase()))];
    const byMark = await galvTotals(tx, row.orderId, marks);
    const short = marks.filter((m) => (byMark.get(m)?.inn ?? 0) > (byMark.get(m)?.out ?? 0));
    if (short.length) {
      throw new UserError(
        'Cannot delete this OUT challan: more pieces have come back in than would remain sent out for: ' +
          short.map((m) => `${m} (out ${byMark.get(m)?.out ?? 0}, in ${byMark.get(m)?.inn ?? 0})`).join(', ') +
          '. Delete the matching IN challan first.',
      );
    }
  }
  return row;
}

/** Admin only (checked by the action). Delete and audit row (with a snapshot) in one transaction. */
export async function deleteRegisterEntry(key: RegisterKey, id: number, user: AuthUser) {
  const galvVendor = key === 'galv' ? ((await prisma.galvChallan.findUnique({ where: { id }, select: { vendorId: true } }).catch(() => null))?.vendorId ?? null) : null;
  const out = await prisma.$transaction(async (tx) => {
    const row =
      key === 'galv' ? await deleteGalv(tx, id)
      : key === 'inspection' ? await tx.inspection.delete({ where: { id } }).catch(notFound)
      : key === 'di' ? await tx.dispatchInstruction.delete({ where: { id } }).catch(notFound)
      : key === 'stage' ? await tx.stageInspection.delete({ where: { id } }).catch(notFound)
      : key === 'invoice' ? await tx.invoice.delete({ where: { id } }).catch(notFound)
      : key === 'collection' ? await tx.collection.delete({ where: { id } }).catch(notFound)
      : key === 'security' ? await tx.orderSecurity.delete({ where: { id } }).catch(notFound)
      : await tx.dispatch.delete({ where: { id } }).catch(notFound);
    await tx.editLog.create({
      data: { tableName: TABLE[key], recordId: id, fieldName: 'DELETED', oldValue: JSON.stringify(row), newValue: null, ...auditUser(user) },
    });
    return { id };
  });
  // A deleted OUT lot gives its zinc back to the galvaniser's other lots (re-map).
  if (galvVendor !== null) await import('./zincMap').then((m) => m.remapZincQuiet(galvVendor, user.name)).catch(() => undefined);
  return out;
}

/** One DI with its lines, for the edit form (Puja 18-12-2026). */
export async function getDi(id: number) {
  const d = await prisma.dispatchInstruction.findUnique({ where: { id }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
  if (!d) throw new UserError('DI not found.');
  return {
    id: d.id,
    orderId: d.orderId,
    diNo: d.diNo,
    date: d.diDate.toISOString().slice(0, 10),
    clientDiNo: d.clientDiNo ?? '',
    mcNo: d.mcNo ?? '',
    icNo: d.icNo ?? '',
    consignee: d.consignee ?? '',
    deliveryTo: d.deliveryTo ?? '',
    pieces: d.pieces === null ? '' : String(d.pieces),
    wtKg: d.wtKg === null ? '' : String(d.wtKg),
    remarks: d.remarks ?? '',
    lines: d.lines.map((l) => ({ description: l.description, uom: l.uom ?? '', qty: String(l.qty) })),
  };
}

/** Edit a DI (Puja 18-12-2026): all fields + its item lines (replaced as a whole); old and new values in edit-logs. */
export async function updateDi(id: number, i: Input, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const cur = await tx.dispatchInstruction.findUnique({ where: { id }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    if (!cur) throw new UserError('DI not found.');
    await lockOrder(tx, cur.orderId);
    const diNo = reqStr(i.diNo, 'DI no');
    await refuseDup(tx, sql`SELECT id FROM dispatch_instructions WHERE order_id = ${cur.orderId} AND id <> ${id} AND ${N('di_no')} = ${normNo(diNo)}`, `DI ${diNo}`);
    const lines = diLinesOf(i.diLines);
    const data = {
      diNo,
      diDate: reqDate(i.date, 'Date'),
      pieces: optInt(i.pieces, 'Pieces'),
      wtKg: optNum(i.wtKg, 'Wt'),
      remarks: str(i.remarks, 1000),
      clientDiNo: str(i.clientDiNo, 100),
      mcNo: str(i.mcNo, 100),
      icNo: str(i.icNo, 200),
      consignee: str(i.consignee, 500),
      deliveryTo: str(i.deliveryTo, 1000),
    };
    await tx.dispatchInstructionLine.deleteMany({ where: { diId: id } });
    const row = await tx.dispatchInstruction.update({ where: { id }, data: { ...data, ...(lines.length ? { lines: { create: lines } } : {}) } });
    const old = { diNo: cur.diNo, diDate: cur.diDate, pieces: cur.pieces, wtKg: cur.wtKg, remarks: cur.remarks, clientDiNo: cur.clientDiNo, mcNo: cur.mcNo, icNo: cur.icNo, consignee: cur.consignee, deliveryTo: cur.deliveryTo, lines: cur.lines.map((l) => [l.description, l.uom, String(l.qty)]) };
    await tx.editLog.create({
      data: { tableName: TABLE.di, recordId: id, fieldName: 'EDIT', oldValue: JSON.stringify(old), newValue: JSON.stringify({ ...data, lines: lines.map((l) => [l.description, l.uom, l.qty]) }), ...auditUser(user) },
    });
    return { id: row.id, orderId: row.orderId };
  });
}
