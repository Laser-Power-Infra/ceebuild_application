import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { afterBomRead } from '@/lib/bom/scopeDb';
import { getMailThread, mailDbConfigured, searchMailThreads } from '@/lib/mailDb';
import { basisEml } from '../eml';
import {
  ORDER_TYPE_REWORK,
  REWORK_COST_KINDS,
  REWORK_STATUSES,
  WHERE_DONE,
  parseReworkItems,
  reworkNumber,
  reworkRouting,
  reworkStagesOf,
  totalKg,
  type ReworkCostKind,
  type ReworkItem,
  type ReworkStatus,
  type ReworkView,
  type WhereDone,
} from '../types';

// Rework orders (Puja 30-11-2026). The rework is an `orders` row (type REWORK) on the parent's docket,
// with a BOM of the returned items (marks) and a routing for the rework operation, so the normal
// production entry, inspection call and dispatch screens take it. Billing Rs 0; its cost is booked
// against the parent order (src/modules/poIntake/server/poProgress.ts).

type Tx = Prisma.TransactionClient;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const str = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
function optDate(v: unknown, label: string): Date | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new UserError(`${label}: give a valid date.`);
  return new Date(`${s}T00:00:00Z`);
}
function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError((e as Error).message);
  }
}

export interface ReworkInput {
  parentOrderId: number;
  reason: string;
  items: unknown;
  operation?: string | null;
  whereDone?: string | null;
  whereNote?: string | null;
  jobWorker?: string | null;
  targetDate?: string | null;
  status?: string | null;
  statusNote?: string | null;
  /** yyyy-mm-dd of the order (default: the basis mail date, else today). */
  orderDate?: string | null;
}

export interface BasisFile {
  name: string;
  type: string;
  buffer: Buffer;
}

/** Basis mail from the archive: thread id (+ the message to keep, default the newest). */
export interface BasisMail {
  threadId: string;
  subject: string;
  from: string;
  to?: string | null;
  cc?: string | null;
  date: Date;
  body: string;
}

/** Parent picker: normal (PO) orders by PO no, client or project. */
export async function searchParentOrders(q: string) {
  const t = q.trim().slice(0, 100);
  const rows = await prisma.order.findMany({
    where: {
      orderType: { not: ORDER_TYPE_REWORK },
      ...(t ? { OR: [{ poNumber: { contains: t, mode: 'insensitive' } }, { client: { contains: t, mode: 'insensitive' } }, { project: { contains: t, mode: 'insensitive' } }, { docketNo: { contains: t, mode: 'insensitive' } }] } : {}),
    },
    orderBy: { poDate: 'desc' },
    take: 20,
    select: { id: true, poNumber: true, poDate: true, client: true, state: true, project: true, endClient: true, scheme: true, docketNo: true, cancelStatus: true, docket: { select: { partyName: true } } },
  });
  return rows.map((r) => ({ id: r.id, poNumber: r.poNumber, poDate: ymd(r.poDate), client: orderClientLabel(r), state: r.state, project: r.project, docketNo: r.docketNo, cancelled: !!r.cancelStatus }));
}

/** Search the mail archive for the client's return / rejection mail. */
export async function searchBasisMails(q: string) {
  if (!mailDbConfigured()) throw new UserError('The mail archive is not set up on this server (MAIL_API_URL). Upload the .eml / .pdf instead.');
  const rows = await searchMailThreads(q, 20);
  return rows.map((r) => ({ threadId: r.threadId, date: r.date, sender: r.sender, subject: r.subject, msgCount: r.msgCount }));
}

/** The archive thread as a basis mail (newest message text). */
export async function basisFromArchive(threadId: string): Promise<BasisMail> {
  if (!mailDbConfigured()) throw new UserError('The mail archive is not set up on this server (MAIL_API_URL). Upload the .eml / .pdf instead.');
  const t = await getMailThread(threadId);
  if (!t) throw new UserError('Mail thread not found in the archive.');
  return { threadId: t.threadId, subject: t.subject ?? '(no subject)', from: t.sender ?? '', date: t.date ? new Date(t.date) : new Date(), body: t.text };
}

async function storeBasis(tx: Tx, orderId: number, reworkId: number, basis: { file?: BasisFile | null; mail?: BasisMail | null }, user: AuthUser) {
  const { archiveFile } = await import('@/lib/s3');
  if (basis.file?.buffer.length) {
    const f = basis.file;
    if (!/\.(eml|pdf|msg|txt)$/i.test(f.name)) throw new UserError('The basis document must be the mail (.eml / .msg) or a PDF of it.');
    const key = await archiveFile('rework-basis', f.name, f.buffer, f.type || 'application/octet-stream');
    const doc = await tx.orderDocument.create({ data: { orderId, kind: 'REWORK_BASIS', fileName: f.name.slice(0, 255), s3Key: key, mimeType: f.type || null, sizeBytes: f.buffer.length, source: 'UPLOAD', uploadedByName: user.name } });
    await tx.reworkOrder.update({ where: { id: reworkId }, data: { basisKind: 'UPLOAD', basisDocumentId: doc.id, basisSubject: f.name.slice(0, 300) } });
    return doc.id;
  }
  if (basis.mail) {
    const m = basis.mail;
    const eml = Buffer.from(basisEml({ ...m, source: `mail archive thread ${m.threadId}` }), 'utf8');
    const name = `${m.subject.replace(/^(re|fwd?):\s*/gi, '').slice(0, 80)} ${ymd(m.date)}.eml`;
    const key = await archiveFile('rework-basis', name, eml, 'message/rfc822');
    const doc = await tx.orderDocument.create({ data: { orderId, kind: 'REWORK_BASIS', fileName: name.slice(0, 255), s3Key: key, mimeType: 'message/rfc822', sizeBytes: eml.length, source: 'MAILBOX', gmailMessageId: `thread:${m.threadId}`, uploadedByName: user.name } });
    await tx.reworkOrder.update({ where: { id: reworkId }, data: { basisKind: 'MAIL_ARCHIVE', basisDocumentId: doc.id, basisThreadId: m.threadId, basisSubject: m.subject.slice(0, 300), basisFrom: m.from.slice(0, 300), basisMailDate: m.date } });
    return doc.id;
  }
  return null;
}

/**
 * New rework order against an existing parent order. The parent must be a normal (PO) order. Audited:
 * the order, the rework record, its BOM of returned items and their routing.
 */
export async function createRework(input: ReworkInput, user: AuthUser, basis: { file?: BasisFile | null; mail?: BasisMail | null } = {}) {
  const reason = String(input.reason ?? '').trim().slice(0, 2000);
  if (reason.length < 3) throw new UserError('Give the reason for rework (from the client mail).');
  const items = wrap(() => parseReworkItems(input.items));
  const whereDone = (WHERE_DONE as readonly string[]).includes(String(input.whereDone)) ? (input.whereDone as WhereDone) : 'TO_CONFIRM';
  const status = (REWORK_STATUSES as readonly string[]).includes(String(input.status)) ? (input.status as ReworkStatus) : 'AWAITING_RETURN';
  const targetDate = optDate(input.targetDate, 'Target date');
  const orderDate = optDate(input.orderDate, 'Order date') ?? (basis.mail ? new Date(`${ymd(basis.mail.date)}T00:00:00Z`) : new Date(`${ymd(new Date())}T00:00:00Z`));
  const operation = str(input.operation, 300);
  // Stages required (user 05-12-2026): a new rework names what is to be done.
  if (!reworkStagesOf(operation).stages.length) throw new UserError('Tick the stages the rework needs (cutting, holing, galvanising …).');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.parentOrderId} FOR UPDATE`;
      const parent = await tx.order.findUnique({ where: { id: input.parentOrderId } });
      if (!parent) throw new UserError('Parent order not found.');
      if (parent.orderType === ORDER_TYPE_REWORK) throw new UserError('Choose the original PO as the parent, not another rework order.');
      const n = (await tx.reworkOrder.count({ where: { parentOrderId: parent.id } })) + 1;
      const reworkNo = reworkNumber(parent.poNumber, n);
      if (await tx.order.findUnique({ where: { poNumber: reworkNo } })) throw new UserError(`${reworkNo} already exists.`);
      const kg = totalKg(items);
      const order = await tx.order.create({
        data: {
          docketId: parent.docketId,
          docketNo: parent.docketNo,
          poNumber: reworkNo,
          poDate: orderDate,
          client: parent.client,
          remarks: `Rework of PO ${parent.poNumber}: ${reason}`.slice(0, 1000),
          contractValue: 0,
          deliveryDue: targetDate,
          poSource: 'REWORK',
          orderType: ORDER_TYPE_REWORK,
          parentOrderId: parent.id,
          state: parent.state,
          project: parent.project,
          endClient: parent.endClient,
          scheme: parent.scheme,
          customerGstin: parent.customerGstin,
          billingAddress: parent.billingAddress,
          deliveryAddress: parent.deliveryAddress,
          contactPerson: parent.contactPerson,
          contactEmail: parent.contactEmail,
          contactPhone: parent.contactPhone,
          inspection: parent.inspection,
          galvSpec: parent.galvSpec,
          inspectionLeadDays: parent.inspectionLeadDays,
          inspectionAddressee: parent.inspectionAddressee,
          inspectionAddress: parent.inspectionAddress,
          inspectionAgency: parent.inspectionAgency,
          inspectionTo: parent.inspectionTo,
          inspectionCc: parent.inspectionCc,
          createdById: user.id,
          createdByName: user.name,
        },
      });
      const rw = await tx.reworkOrder.create({
        data: {
          orderId: order.id,
          parentOrderId: parent.id,
          reworkNo,
          reason,
          items: items as unknown as Prisma.InputJsonValue,
          totalWtKg: kg,
          operation,
          whereDone,
          whereNote: str(input.whereNote, 500),
          jobWorker: str(input.jobWorker, 200),
          targetDate,
          status,
          statusNote: str(input.statusNote, 1000),
          createdByName: user.name,
        },
      });
      // Returned items as the order's BOM (marks), so production / inspection call / dispatch take them.
      const upload = await tx.bomUpload.create({
        data: {
          orderId: order.id,
          fileName: `Rework items – ${reworkNo}`,
          columnMap: { source: 'rework order' },
          rowCount: items.length,
          status: 'CORRECT',
          source: 'REWORK',
          uploadedById: user.id,
          uploadedByName: user.name,
          confirmedById: user.id,
          confirmedByName: user.name,
          confirmedAt: new Date(),
          pieces: {
            create: items.map((it, i) => ({
              orderId: order.id,
              rowNo: i + 1,
              markNo: it.markNo,
              description: `${it.item}${it.note ? ` (${it.note})` : ''} – returned for rework`.slice(0, 500),
              section: it.item.slice(0, 100),
              qtyPerSet: 1,
              sets: it.nos,
              totalQty: it.nos,
              unitWtKg: it.kgEach,
              totalWtKg: it.kg,
            })),
          },
        },
      });
      // Rule 225: scope check of the returned items (no PO BOQ on a rework order = skipped, nothing flagged).
      await afterBomRead(tx, upload.id, user);
      const routing = reworkRouting(operation);
      for (const it of items) await tx.pieceRouting.create({ data: { orderId: order.id, markNo: it.markNo, ...routing, updatedByName: user.name } });
      const docId = await storeBasis(tx, order.id, rw.id, basis, user);
      await tx.editLog.createMany({
        data: [
          { tableName: 'orders', recordId: order.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderType: 'REWORK', poNumber: reworkNo, parentOrderId: parent.id, parentPo: parent.poNumber, client: parent.client, contractValue: 0 }), ...auditUser(user) },
          { tableName: 'rework_orders', recordId: rw.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ reworkNo, reason, items, totalWtKg: kg, operation, whereDone, targetDate: targetDate ? ymd(targetDate) : null, status, basisDocumentId: docId }).slice(0, 5000), ...auditUser(user) },
          { tableName: 'bom_uploads', recordId: upload.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `Rework items of ${reworkNo}: ${items.map((i) => `${i.markNo} ${i.nos} nos`).join(', ')}; routing ${JSON.stringify(routing)}`, ...auditUser(user) },
        ],
      });
      return { orderId: order.id, reworkId: rw.id, reworkNo, bomUploadId: upload.id, basisDocumentId: docId };
    },
    { timeout: 60_000 },
  );
}

/** Attach / replace the basis mail later (upload or archive thread). */
export async function attachBasis(reworkId: number, basis: { file?: BasisFile | null; mail?: BasisMail | null }, user: AuthUser) {
  if (!basis.file?.buffer.length && !basis.mail) throw new UserError('Upload the mail (.eml / .pdf) or pick it from the archive.');
  return prisma.$transaction(async (tx) => {
    const rw = await tx.reworkOrder.findUnique({ where: { id: reworkId } });
    if (!rw) throw new UserError('Rework order not found.');
    const docId = await storeBasis(tx, rw.orderId, rw.id, basis, user);
    await tx.editLog.create({ data: { tableName: 'rework_orders', recordId: rw.id, fieldName: 'basis', oldValue: rw.basisDocumentId ? `document #${rw.basisDocumentId}` : rw.basisKind, newValue: `document #${docId}`, ...auditUser(user) } });
    return { reworkId, basisDocumentId: docId };
  });
}

const EDIT_FIELDS = ['reason', 'operation', 'whereDone', 'whereNote', 'jobWorker', 'targetDate', 'status', 'statusNote'] as const;

/** Edit the rework fields; each change audited. Status / where-done from their lists. */
export async function updateRework(reworkId: number, input: Record<string, unknown>, user: AuthUser) {
  const data: Prisma.ReworkOrderUpdateInput = {};
  if ('reason' in input) {
    const r = String(input.reason ?? '').trim();
    if (r.length < 3) throw new UserError('Reason is required.');
    data.reason = r.slice(0, 2000);
  }
  if ('operation' in input) data.operation = str(input.operation, 300);
  if ('whereDone' in input) {
    if (!(WHERE_DONE as readonly string[]).includes(String(input.whereDone))) throw new UserError('Where: in-house, job work or to confirm.');
    data.whereDone = String(input.whereDone);
  }
  if ('whereNote' in input) data.whereNote = str(input.whereNote, 500);
  if ('jobWorker' in input) data.jobWorker = str(input.jobWorker, 200);
  if ('targetDate' in input) data.targetDate = optDate(input.targetDate, 'Target date');
  if ('status' in input) {
    if (!(REWORK_STATUSES as readonly string[]).includes(String(input.status))) throw new UserError('Unknown status.');
    data.status = String(input.status);
  }
  if ('statusNote' in input) data.statusNote = str(input.statusNote, 1000);
  return prisma.$transaction(async (tx) => {
    const before = await tx.reworkOrder.findUnique({ where: { id: reworkId } });
    if (!before) throw new UserError('Rework order not found.');
    await tx.reworkOrder.update({ where: { id: reworkId }, data });
    if ('targetDate' in data) await tx.order.update({ where: { id: before.orderId }, data: { deliveryDue: data.targetDate as Date | null } });
    if ('operation' in data) {
      const routing = reworkRouting(data.operation as string | null);
      await tx.pieceRouting.updateMany({ where: { orderId: before.orderId }, data: { ...routing, updatedByName: user.name } });
    }
    const fmt = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? ymd(v) : String(v));
    const logs = EDIT_FIELDS.filter((k) => k in data && fmt(before[k]) !== fmt((data as Record<string, unknown>)[k])).map((k) => ({
      tableName: 'rework_orders',
      recordId: reworkId,
      fieldName: k,
      oldValue: fmt(before[k]),
      newValue: fmt((data as Record<string, unknown>)[k]),
      ...auditUser(user),
    }));
    if (logs.length) await tx.editLog.createMany({ data: logs });
    return { id: reworkId, changed: logs.length };
  });
}

/** Returned material received at the factory (per mark). The first receipt moves the status on. */
export async function addReworkReceipt(reworkId: number, input: Record<string, unknown>, user: AuthUser) {
  const date = optDate(input.date, 'Receipt date');
  if (!date) throw new UserError('Receipt date is required.');
  if (ymd(date) > ymd(new Date(Date.now() + 36 * 3600_000))) throw new UserError('Receipt date cannot be in the future.');
  const lines = (Array.isArray(input.items) ? input.items : [])
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const nos = Number(String(o.nos ?? '').replace(/,/g, '').trim() || 0);
      const kgS = String(o.kg ?? '').replace(/,/g, '').trim();
      return { markNo: String(o.markNo ?? '').trim().toUpperCase(), nos, kg: kgS === '' ? null : Number(kgS) };
    })
    .filter((l) => l.markNo && l.nos > 0);
  if (!lines.length) throw new UserError('Enter the nos received for at least one item.');
  if (lines.some((l) => !Number.isInteger(l.nos) || (l.kg !== null && (!Number.isFinite(l.kg) || l.kg < 0)))) throw new UserError('Nos must be whole numbers and kg positive.');
  return prisma.$transaction(async (tx) => {
    const rw = await tx.reworkOrder.findUnique({ where: { id: reworkId }, include: { receipts: true } });
    if (!rw) throw new UserError('Rework order not found.');
    const items = rw.items as unknown as ReworkItem[];
    const byMark = new Map(items.map((i) => [i.markNo, i]));
    const got = new Map<string, number>();
    for (const r of rw.receipts) for (const l of r.items as unknown as { markNo: string; nos: number }[]) got.set(l.markNo, (got.get(l.markNo) ?? 0) + l.nos);
    for (const l of lines) {
      const it = byMark.get(l.markNo);
      if (!it) throw new UserError(`${l.markNo} is not an item of this rework order.`);
      if ((got.get(l.markNo) ?? 0) + l.nos > it.nos) throw new UserError(`${l.markNo}: ${got.get(l.markNo) ?? 0} of ${it.nos} nos already received; ${l.nos} more is too many.`);
      if (l.kg === null) l.kg = it.kgEach !== null ? Math.round(it.kgEach * l.nos * 1000) / 1000 : null;
    }
    const wt = lines.reduce((a, l) => a + (l.kg ?? 0), 0);
    const rec = await tx.reworkReceipt.create({
      data: { reworkId, receiptDate: date, challanNo: str(input.challanNo, 100), items: lines as unknown as Prisma.InputJsonValue, wtKg: Math.round(wt * 1000) / 1000, remarks: str(input.remarks, 1000), createdByName: user.name },
    });
    await tx.editLog.create({ data: { tableName: 'rework_receipts', recordId: rec.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ reworkNo: rw.reworkNo, date: ymd(date), challanNo: rec.challanNo, lines }), ...auditUser(user) } });
    if (rw.status === 'AWAITING_RETURN') {
      await tx.reworkOrder.update({ where: { id: reworkId }, data: { status: 'MATERIAL_RECEIVED' } });
      await tx.editLog.create({ data: { tableName: 'rework_orders', recordId: reworkId, fieldName: 'status', oldValue: 'AWAITING_RETURN', newValue: `MATERIAL_RECEIVED (receipt #${rec.id})`, ...auditUser(user) } });
    }
    return { id: rec.id };
  });
}

/** Cost of the rework (Rs, booked against the parent PO). Money: not for Production. */
export async function addReworkCost(reworkId: number, input: Record<string, unknown>, user: AuthUser) {
  if (!can(user.role, 'money.view')) throw new UserError('Your account cannot enter costs.');
  const kind = String(input.kind ?? '') as ReworkCostKind;
  if (!(REWORK_COST_KINDS as readonly string[]).includes(kind)) throw new UserError('Choose the cost: job work, transport in / out or other.');
  const date = optDate(input.date, 'Cost date');
  if (!date) throw new UserError('Cost date is required.');
  const amount = Number(String(input.amount ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) throw new UserError('Amount (Rs) must be more than 0.');
  return prisma.$transaction(async (tx) => {
    const rw = await tx.reworkOrder.findUnique({ where: { id: reworkId }, select: { reworkNo: true, parentOrderId: true } });
    if (!rw) throw new UserError('Rework order not found.');
    const c = await tx.reworkCost.create({ data: { reworkId, kind, costDate: date, amount: Math.round(amount * 100) / 100, ref: str(input.ref, 200), note: str(input.note, 1000), createdByName: user.name } });
    await tx.editLog.create({ data: { tableName: 'rework_costs', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ reworkNo: rw.reworkNo, parentOrderId: rw.parentOrderId, kind, date: ymd(date), amount: c.amount.toString(), ref: c.ref }), ...auditUser(user) } });
    return { id: c.id };
  });
}

export async function deleteReworkCost(costId: number, user: AuthUser) {
  if (!can(user.role, 'money.view')) throw new UserError('Your account cannot change costs.');
  return prisma.$transaction(async (tx) => {
    const c = await tx.reworkCost.findUnique({ where: { id: costId } });
    if (!c) throw new UserError('Cost entry not found.');
    await tx.reworkCost.delete({ where: { id: costId } });
    await tx.editLog.create({ data: { tableName: 'rework_costs', recordId: costId, fieldName: 'DELETED', oldValue: JSON.stringify({ ...c, amount: c.amount.toString() }), newValue: null, ...auditUser(user) } });
    return { id: costId };
  });
}

/** Rework details of an order (null when the order is not a rework order). */
export async function getReworkByOrder(orderId: number): Promise<ReworkView | null> {
  const rw = await prisma.reworkOrder.findUnique({
    where: { orderId },
    include: {
      parentOrder: { select: { id: true, poNumber: true, poDate: true, client: true, project: true, state: true } },
      receipts: { orderBy: { id: 'asc' } },
      costs: { orderBy: { costDate: 'asc' } },
    },
  });
  if (!rw) return null;
  const doc = rw.basisDocumentId ? await prisma.orderDocument.findUnique({ where: { id: rw.basisDocumentId }, select: { fileName: true, s3Key: true } }) : null;
  const costs = rw.costs.map((c) => ({ id: c.id, kind: c.kind as ReworkCostKind, date: ymd(c.costDate), amount: c.amount.toNumber(), ref: c.ref, note: c.note, by: c.createdByName }));
  const receipts = rw.receipts.map((r) => ({ id: r.id, date: ymd(r.receiptDate), challanNo: r.challanNo, wtKg: dec(r.wtKg), items: r.items as unknown as { markNo: string; nos: number; kg: number | null }[], remarks: r.remarks, by: r.createdByName }));
  return {
    id: rw.id,
    orderId: rw.orderId,
    reworkNo: rw.reworkNo,
    parent: { id: rw.parentOrder.id, poNumber: rw.parentOrder.poNumber, poDate: ymd(rw.parentOrder.poDate), client: rw.parentOrder.client, project: rw.parentOrder.project, state: rw.parentOrder.state },
    reason: rw.reason,
    items: rw.items as unknown as ReworkItem[],
    totalWtKg: dec(rw.totalWtKg),
    operation: rw.operation,
    whereDone: rw.whereDone as WhereDone,
    whereNote: rw.whereNote,
    jobWorker: rw.jobWorker,
    targetDate: rw.targetDate ? ymd(rw.targetDate) : null,
    status: rw.status as ReworkStatus,
    statusNote: rw.statusNote,
    billable: rw.billable,
    basis: { kind: rw.basisKind, threadId: rw.basisThreadId, subject: rw.basisSubject, from: rw.basisFrom, mailDate: rw.basisMailDate?.toISOString() ?? null, documentId: rw.basisDocumentId, fileName: doc?.fileName ?? null, url: doc?.s3Key ? `/api/attachments/${encodeURIComponent(doc.s3Key)}?download=1` : null },
    receipts,
    costs,
    costTotal: Math.round(costs.reduce((a, c) => a + c.amount, 0) * 100) / 100,
    receivedKg: Math.round(receipts.reduce((a, r) => a + (r.wtKg ?? 0), 0) * 1000) / 1000,
    createdByName: rw.createdByName,
    createdAt: rw.createdAt.toISOString(),
  };
}

/** Rework orders made against a parent order (shown on the parent). */
export async function reworksOfParent(parentOrderId: number) {
  const rows = await prisma.reworkOrder.findMany({ where: { parentOrderId }, orderBy: { id: 'asc' }, include: { costs: { select: { amount: true } } } });
  return rows.map((r) => ({ orderId: r.orderId, reworkNo: r.reworkNo, status: r.status as ReworkStatus, reason: r.reason, totalWtKg: dec(r.totalWtKg), cost: Math.round(r.costs.reduce((a, c) => a + c.amount.toNumber(), 0) * 100) / 100 }));
}
