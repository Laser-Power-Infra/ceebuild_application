import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { applyOverrides, cleanEditedRecord, diffOverrides, fillQap, type QapRecord, type QapTemplateBody } from '@/lib/qap/fill';
import { renderQapPdf } from '@/lib/qap/render';
import {
  DISPATCH_CHECKPOINT,
  EDITABLE_STATUSES,
  QAP_STATUS_LABEL,
  dccCovers,
  deemedLapsed,
  dmy,
  qapNumber,
  shortCodeOf,
  type QapStatus,
} from '@/lib/qap/rules';
import { audit, lockOrder, type Tx } from '@/modules/rm/server/common';
import { deriveRecord } from './derive';
import { logSent, setStatusBySource } from '@/modules/approvals/server/register';
import { latestTemplate } from './template';
import { copyParamSetToOrder } from './params';
import { ceebuildLogoPng } from '@/lib/ceebuildLogo';
import { getObject, putObject, s3Configured } from '@/lib/s3';

/**
 * QAP PDFs on Google Drive (Puja 23-12-2026: documents in Drive, only links in the database – no file bytes in Neon).
 * The PDF is saved under a fixed key per QAP no. + revision (its Drive link lands in file_links) and the database column
 * keeps 0 bytes. Only when no file store at all is reachable the bytes stay in the row, so an issue never fails.
 */
export const qapPdfKey = (qapNo: string, rev: number) => `qap/${qapNo.replace(/[^A-Za-z0-9._-]+/g, '_')}/rev${rev}.pdf`;
async function storeQapPdf<T extends Uint8Array>(qapNo: string, rev: number, pdf: T): Promise<T> {
  if (!s3Configured) return pdf;
  try {
    await putObject(qapPdfKey(qapNo, rev), Buffer.from(pdf), 'application/pdf');
    return new Uint8Array(0) as T;
  } catch (e) {
    console.error('[qap] PDF not stored on Drive / MinIO, kept in the row:', qapNo, rev, (e as Error).message);
    return pdf;
  }
}

const TABLE = 'order_qaps';
const json = (v: unknown) => v as Prisma.InputJsonValue;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const today = () => new Date().toISOString().slice(0, 10);

function reqDate(v: unknown, label: string) {
  const x = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x) || Number.isNaN(Date.parse(x))) throw new UserError(`${label} is required (yyyy-mm-dd).`);
  return new Date(`${x}T00:00:00Z`);
}
const optDate = (v: unknown, label: string) => (v === null || v === undefined || String(v).trim() === '' ? null : reqDate(v, label));
const optStr = (v: unknown, max = 2000) => {
  const x = String(v ?? '').trim();
  return x ? x.slice(0, max) : null;
};

async function qapOf(tx: Tx, orderId: number) {
  const q = await tx.orderQap.findUnique({
    where: { orderId },
    include: {
      template: { select: { id: true, templateId: true, version: true, body: true } },
      revisions: { orderBy: { rev: 'asc' }, select: { id: true, rev: true, changeNote: true, createdAt: true, record: true, status: true } },
    },
  });
  if (!q) throw new UserError('This order has no QAP yet. Generate it first.');
  return q;
}

type QapRow = Awaited<ReturnType<typeof qapOf>>;

function revisionHistory(revs: { rev: number; changeNote: string; createdAt: Date }[]): QapRecord['revision_history'] {
  return revs.map((r) => [String(r.rev), dmy(r.createdAt), r.changeNote, 'Ceebuild']);
}

/** Effective record (derived + overrides) for the QAP's current revision. */
async function effectiveRecord(tx: Tx, orderId: number, q: { qapNo: string; rev: number; clientFormat: boolean; clientFormatNote: string | null; overrides: Prisma.JsonValue }) {
  const derived = await deriveRecord(tx, orderId, q);
  return { derived, record: applyOverrides(derived, q.overrides as Partial<QapRecord> | null) };
}

async function render(template: QapTemplateBody, record: QapRecord) {
  return Buffer.from(await renderQapPdf({ template, record, logoPng: ceebuildLogoPng() }));
}

/** Keep one checkpoint per H / W row of the filled template; existing tracking data is kept. */
async function syncCheckpoints(tx: Tx, qapId: number, template: QapTemplateBody, record: QapRecord, user: AuthUser) {
  const defs = fillQap(template, record).checkpoints;
  const existing = await tx.orderQapCheckpoint.findMany({ where: { qapId } });
  const have = new Map(existing.map((c) => [c.sl, c]));
  for (const d of defs) {
    const cur = have.get(d.sl);
    if (cur) {
      if (cur.title !== d.title || cur.kind !== d.kind || cur.holdName !== d.holdName || cur.code !== d.code) {
        await tx.orderQapCheckpoint.update({ where: { id: cur.id }, data: { title: d.title, kind: d.kind, holdName: d.holdName, code: d.code } });
      }
    } else {
      await tx.orderQapCheckpoint.create({ data: { qapId, sl: d.sl, kind: d.kind, title: d.title, holdName: d.holdName, code: d.code, updatedByName: user.name } });
    }
  }
  const wanted = new Set(defs.map((d) => d.sl));
  // A row that left the QAP is dropped only when nothing was recorded against it.
  const stale = existing.filter((c) => !wanted.has(c.sl) && !c.plannedDate && !c.callDate && !c.response && !c.releasedDate && !c.recordsNote);
  if (stale.length) await tx.orderQapCheckpoint.deleteMany({ where: { id: { in: stale.map((c) => c.id) } } });
}

/** Status after (re)generation: DRAFT while anything is missing. */
function statusAfterGenerate(rev: number, missing: string[]): QapStatus {
  if (missing.length) return 'DRAFT';
  return rev === 0 ? 'INTERNAL_REVIEW' : 'REVISED';
}

/** Admin: create the QAP (rev 0) or regenerate the current revision while it is not yet sent. */
export async function generateQap(orderId: number, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const existing = await tx.orderQap.findUnique({ where: { orderId }, select: { id: true } });
      if (!existing) {
        const tpl = await latestTemplate(tx);
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { docketNo: true, docket: { select: { docketNoQtnNo: true } } } });
        const shortCode = shortCodeOf(order.docket.docketNoQtnNo ?? order.docketNo, orderId);
        // Serial is global and never reused (a deleted order's QAP keeps its number used).
        const last = await tx.$queryRaw<{ m: number | null }[]>(Prisma.sql`SELECT max(serial) AS m FROM order_qaps`);
        const serial = (last[0]?.m ?? 0) + 1;
        const qapNo = qapNumber(shortCode, serial);
        const ident = { qapNo, rev: 0, clientFormat: false, clientFormatNote: null, overrides: null };
        const { record } = await effectiveRecord(tx, orderId, ident);
        const rec: QapRecord = { ...record, revision_history: [['0', dmy(new Date()), 'First issue', 'Ceebuild']] };
        const { missing } = fillQap(tpl.body, rec);
        const status = statusAfterGenerate(0, missing);
        rec.status = QAP_STATUS_LABEL[status];
        const pdf = await storeQapPdf(qapNo, 0, await render(tpl.body, rec));
        const q = await tx.orderQap.create({
          data: {
            orderId,
            templateRowId: tpl.id,
            qapNo,
            serial,
            shortCode,
            rev: 0,
            status,
            missing: json(missing),
            createdByName: user.name,
            revisions: { create: { rev: 0, status, changeNote: 'First issue', record: json(rec), pdf, createdByName: user.name } },
          },
        });
        await syncCheckpoints(tx, q.id, tpl.body, rec, user);
        // Parameter engine (Puja 01-12-2026): the new QAP gets the nearest master template's lines and
        // parameters (copied, so later template edits do not change this order).
        const params = await copyParamSetToOrder(tx, orderId, user);
        await audit(tx, user, TABLE, q.id, 'GENERATE', null, { qapNo, rev: 0, status, template: `${tpl.body.template_id} v${tpl.version}`, missing, paramSet: params.setId });
        return { qapNo, rev: 0, status, missing };
      }

      const q = await qapOf(tx, orderId);
      if (!EDITABLE_STATUSES.includes(q.status as QapStatus)) {
        throw new UserError(`Rev. ${q.rev} is ${q.status.toLowerCase().replace('_', ' ')}. Create a new revision to change it.`);
      }
      const tpl = q.template.body as unknown as QapTemplateBody;
      const { record } = await effectiveRecord(tx, orderId, q);
      const cur = q.revisions.find((r) => r.rev === q.rev)!;
      const rec: QapRecord = { ...record, revision_history: revisionHistory(q.revisions) };
      const { missing } = fillQap(tpl, rec);
      const status = statusAfterGenerate(q.rev, missing);
      rec.status = QAP_STATUS_LABEL[status];
      const pdf = await storeQapPdf(q.qapNo, q.rev, await render(tpl, rec));
      await tx.orderQapRevision.update({ where: { id: cur.id }, data: { record: json(rec), pdf, pdfAt: new Date(), status } });
      await tx.orderQap.update({ where: { id: q.id }, data: { status, missing: json(missing) } });
      await syncCheckpoints(tx, q.id, tpl, rec, user);
      await audit(tx, user, TABLE, q.id, 'REGENERATE', q.status, { rev: q.rev, status, missing });
      return { qapNo: q.qapNo, rev: q.rev, status, missing };
    },
    { timeout: 30000 },
  );
}

/** Re-render the current revision with a new status (content unchanged). */
async function setRevisionStatus(tx: Tx, q: QapRow, status: QapStatus, data: Prisma.OrderQapRevisionUpdateInput) {
  const cur = q.revisions.find((r) => r.rev === q.rev)!;
  const rec = { ...(cur.record as unknown as QapRecord), status: QAP_STATUS_LABEL[status] };
  const pdf = await storeQapPdf(q.qapNo, q.rev, await render(q.template.body as unknown as QapTemplateBody, rec));
  await tx.orderQapRevision.update({ where: { id: cur.id }, data: { ...data, status, record: json(rec), pdf, pdfAt: new Date() } });
  await tx.orderQap.update({ where: { id: q.id }, data: { status } });
}

function needStatus(q: QapRow, allowed: QapStatus[], what: string) {
  if (!allowed.includes(q.status as QapStatus)) {
    throw new UserError(`Cannot ${what}: the QAP is ${q.status.toLowerCase().replace('_', ' ')} (needs ${allowed.map((s) => s.toLowerCase().replace('_', ' ')).join(' or ')}).`);
  }
}

/** Admin: sent to the purchaser (date + recipients). Not while data is missing. */
export async function markQapSent(orderId: number, input: { date: unknown; to: unknown }, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      if (Array.isArray(q.missing) && q.missing.length) throw new UserError(`Fill the missing fields first: ${(q.missing as string[]).join(', ')}.`);
      needStatus(q, ['INTERNAL_REVIEW', 'REVISED'], 'mark as sent');
      const sentDate = reqDate(input.date, 'Sent date');
      const sentTo = optStr(input.to, 500);
      if (!sentTo) throw new UserError('Recipients are required.');
      await setRevisionStatus(tx, q, 'SENT', { sentDate, sentTo });
      await audit(tx, user, TABLE, q.id, 'SENT', q.status, { rev: q.rev, sentDate: ymd(sentDate), sentTo });
      // Approval register (Puja 01-12-2026): QAP sent from the app is logged automatically.
      await logSent({ orderId, docType: 'QAP', docNo: q.qapNo, rev: String(q.rev), title: 'Quality Assurance Plan', dateSent: sentDate, sentTo, fileLink: `/api/orders/${orderId}/qap/pdf?rev=${q.rev}`, source: 'APP', sourceRef: `qap:${q.id}:${q.rev}` }, user, tx);
      return { status: 'SENT' };
    },
    { timeout: 30000 },
  );
}

/** Admin: purchaser / client comments on the sent revision. */
export async function recordQapComments(orderId: number, input: { date: unknown; comments: unknown }, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      needStatus(q, ['SENT', 'COMMENTS_RECEIVED'], 'record comments');
      const comments = optStr(input.comments, 5000);
      if (!comments) throw new UserError('Comments are required.');
      const commentsDate = reqDate(input.date, 'Comments date');
      await setRevisionStatus(tx, q, 'COMMENTS_RECEIVED', { comments, commentsDate });
      await setStatusBySource(`qap:${q.id}:${q.rev}`, 'Sent', { clientComments: comments }, user, tx);
      await audit(tx, user, TABLE, q.id, 'COMMENTS', q.status, { rev: q.rev, commentsDate: ymd(commentsDate), comments });
      return { status: 'COMMENTS_RECEIVED' };
    },
    { timeout: 30000 },
  );
}

/** Admin: new revision (rev + 1) with a one-line change note; regenerated from current data. */
export async function createQapRevision(orderId: number, note: unknown, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      needStatus(q, ['SENT', 'COMMENTS_RECEIVED', 'APPROVED'], 'create a new revision');
      const changeNote = optStr(note, 300);
      if (!changeNote) throw new UserError('A one-line change note is required.');
      const rev = q.rev + 1;
      // A new revision picks up the latest wording of its template (older revisions keep theirs).
      const latest = await latestTemplate(tx, q.template.templateId);
      const tpl = latest.body;
      const { record } = await effectiveRecord(tx, orderId, { ...q, rev });
      const rec: QapRecord = {
        ...record,
        revision_history: revisionHistory([...q.revisions, { rev, changeNote, createdAt: new Date() }]),
      };
      const { missing } = fillQap(tpl, rec);
      const status = statusAfterGenerate(rev, missing);
      rec.status = QAP_STATUS_LABEL[status];
      const pdf = await storeQapPdf(q.qapNo, rev, await render(tpl, rec));
      await tx.orderQapRevision.create({ data: { qapId: q.id, rev, status, changeNote, record: json(rec), pdf, createdByName: user.name } });
      await tx.orderQap.update({ where: { id: q.id }, data: { rev, status, missing: json(missing), templateRowId: latest.id } });
      await syncCheckpoints(tx, q.id, tpl, rec, user);
      await audit(tx, user, TABLE, q.id, 'REVISION', q.rev, { rev, changeNote, status, missing, template: `${q.template.templateId} v${latest.version}` });
      return { rev, status, missing };
    },
    { timeout: 30000 },
  );
}

/**
 * Admin / backfill: record a revision that was issued to the purchaser outside the app (e.g. LCC
 * CB/QAP/MSDSS/001 Rev 3, 01-12-2026). It is stored as SENT with its own rev no. (may skip numbers),
 * date, recipients and the issued document ref; rendered from current data + the latest template.
 */
export async function recordIssuedRevision(
  orderId: number,
  input: { rev: unknown; date: unknown; sentTo: unknown; changeNote: unknown; issuedRef: unknown },
  user: AuthUser,
) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      const rev = Number(input.rev);
      if (!Number.isInteger(rev) || rev <= q.rev) throw new UserError(`Revision must be a whole number above the current Rev. ${q.rev}.`);
      const sentDate = reqDate(input.date, 'Issue date');
      const sentTo = optStr(input.sentTo, 500);
      if (!sentTo) throw new UserError('Recipients are required.');
      const changeNote = optStr(input.changeNote, 300);
      if (!changeNote) throw new UserError('A one-line change note is required.');
      const issuedRef = optStr(input.issuedRef, 200);
      const latest = await latestTemplate(tx, q.template.templateId);
      const { record } = await effectiveRecord(tx, orderId, { ...q, rev });
      const rec: QapRecord = {
        ...record,
        date: dmy(sentDate),
        revision_history: revisionHistory([...q.revisions, { rev, changeNote, createdAt: sentDate }]),
      };
      if (issuedRef) rec.document_control = rec.document_control.map(([l, v]) => (l === 'QAP No. / Rev.' ? [l, `${v} (issued as ${issuedRef})`] : [l, v]));
      const { missing } = fillQap(latest.body, rec);
      rec.status = QAP_STATUS_LABEL.SENT;
      const pdf = await storeQapPdf(q.qapNo, rev, await render(latest.body, rec));
      await tx.orderQapRevision.create({
        data: { qapId: q.id, rev, status: 'SENT', changeNote, record: json(rec), pdf, sentDate, sentTo, issuedRef, createdByName: user.name, createdAt: sentDate },
      });
      await tx.orderQap.update({ where: { id: q.id }, data: { rev, status: 'SENT', missing: json(missing), templateRowId: latest.id } });
      await syncCheckpoints(tx, q.id, latest.body, rec, user);
      await audit(tx, user, TABLE, q.id, 'ISSUED_REVISION', q.rev, { rev, issuedRef, sentDate: ymd(sentDate), sentTo, changeNote, template: `${q.template.templateId} v${latest.version}`, missing });
      return { rev, status: 'SENT' as const, missing };
    },
    { timeout: 30000 },
  );
}

/** Admin: purchaser approved the sent revision. */
export async function approveQap(orderId: number, date: unknown, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      needStatus(q, ['SENT', 'COMMENTS_RECEIVED'], 'approve');
      const approvedDate = reqDate(date, 'Approval date');
      await setRevisionStatus(tx, q, 'APPROVED', { approvedDate, approvedByName: user.name });
      await setStatusBySource(`qap:${q.id}:${q.rev}`, 'Approved', { approvalDate: approvedDate, approvalRef: 'QAP tab' }, user, tx);
      await audit(tx, user, TABLE, q.id, 'APPROVED', q.status, { rev: q.rev, approvedDate: ymd(approvedDate) });
      return { status: 'APPROVED' };
    },
    { timeout: 30000 },
  );
}

/** Admin: save fill / narrative overrides (only fields that differ from the derived values are kept). */
export async function saveQapOverrides(orderId: number, edited: unknown, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const q = await qapOf(tx, orderId);
    if (!EDITABLE_STATUSES.includes(q.status as QapStatus)) throw new UserError('This revision is with the purchaser. Create a new revision to change it.');
    const { derived } = await effectiveRecord(tx, orderId, q);
    const overrides = diffOverrides(derived, cleanEditedRecord(edited));
    await tx.orderQap.update({ where: { id: q.id }, data: { overrides: Object.keys(overrides).length ? json(overrides) : Prisma.DbNull } });
    await audit(tx, user, TABLE, q.id, 'overrides', q.overrides, overrides);
    return { overrides };
  });
}

export async function setQapClientFormat(orderId: number, flag: unknown, note: unknown, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const q = await qapOf(tx, orderId);
    const clientFormat = flag === true || flag === 'true';
    const clientFormatNote = optStr(note, 500);
    await tx.orderQap.update({ where: { id: q.id }, data: { clientFormat, clientFormatNote } });
    await audit(tx, user, TABLE, q.id, 'client_format', { clientFormat: q.clientFormat, note: q.clientFormatNote }, { clientFormat, note: clientFormatNote });
    return { clientFormat };
  });
}

/** Admin: inspection call / response / release of one checkpoint. */
export async function updateQapCheckpoint(checkpointId: number, input: Record<string, unknown>, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const cp = await tx.orderQapCheckpoint.findUnique({ where: { id: checkpointId }, include: { qap: { select: { orderId: true } } } });
    if (!cp) throw new UserError('Checkpoint not found.');
    const data = {
      plannedDate: optDate(input.plannedDate, 'Planned date'),
      callDate: optDate(input.callDate, 'Call raised date'),
      response: optStr(input.response, 2000),
      responseDate: optDate(input.responseDate, 'Response date'),
      releasedDate: optDate(input.releasedDate, 'Released date'),
      recordsNote: optStr(input.recordsNote, 2000),
      updatedByName: user.name,
    };
    // 7.1 is released only with the purchaser's DCC on file (F-08 record with the certificate).
    if (cp.sl === DISPATCH_CHECKPOINT && data.releasedDate && !cp.releasedDate) {
      const recs = await tx.qaRecord.findMany({ where: { orderId: cp.qap.orderId, form: 'DISPATCH_CLEARANCE', voidedAt: null }, select: { lotType: true, lotId: true, fileKey: true } });
      if (!dccCovers(recs.map((r) => ({ lotType: r.lotType, lotId: r.lotId, hasFile: !!r.fileKey })), null)) {
        throw new UserError('7.1 cannot be released without the Dispatch Clearance Certificate: add the DCC (F-08) record with the certificate on the "QA records & compliance" tab first.');
      }
    }
    await tx.orderQapCheckpoint.update({ where: { id: cp.id }, data });
    const before = { plannedDate: ymd(cp.plannedDate), callDate: ymd(cp.callDate), response: cp.response, responseDate: ymd(cp.responseDate), releasedDate: ymd(cp.releasedDate), recordsNote: cp.recordsNote };
    const after = { plannedDate: ymd(data.plannedDate), callDate: ymd(data.callDate), response: data.response, responseDate: ymd(data.responseDate), releasedDate: ymd(data.releasedDate), recordsNote: data.recordsNote };
    await audit(tx, user, 'order_qap_checkpoints', cp.id, `checkpoint ${cp.sl}`, before, after);
    return { id: cp.id };
  });
}

/** QAP tab data: the QAP (or a preview of what would be generated), revisions, checkpoints. */
export async function getOrderQap(orderId: number) {
  return prisma.$transaction(async (tx) => {
    const q = await tx.orderQap.findUnique({
      where: { orderId },
      include: {
        template: { select: { templateId: true, version: true, body: true } },
        revisions: {
          orderBy: { rev: 'desc' },
          select: {
            rev: true, status: true, changeNote: true, pdfAt: true, sentDate: true, sentTo: true, commentsDate: true, comments: true,
            approvedDate: true, approvedByName: true, createdByName: true, createdAt: true, issuedRef: true,
            signedCopyKey: true, signedCopyName: true, signedCopyAt: true, signedCopyBy: true,
            clientCopyKey: true, clientCopyName: true, clientCopyAt: true, clientCopyBy: true,
          },
        },
        checkpoints: { orderBy: { id: 'asc' } },
      },
    });
    if (!q) {
      const tpl = await latestTemplate(tx);
      const { record } = await effectiveRecord(tx, orderId, { qapNo: '(given on Generate)', rev: 0, clientFormat: false, clientFormatNote: null, overrides: null });
      const { missing } = fillQap(tpl.body, record);
      return { qap: null, template: `${tpl.body.template_id} v${tpl.version}`, record, missing, revisions: [], checkpoints: [] };
    }
    const { record } = await effectiveRecord(tx, orderId, q);
    const tpl = q.template.body as unknown as QapTemplateBody;
    const { missing } = fillQap(tpl, record);
    const noticeDays = Number(record.fill.notice_days) || 3;
    const t = today();
    return {
      qap: {
        id: q.id,
        qapNo: q.qapNo,
        rev: q.rev,
        status: q.status as QapStatus,
        clientFormat: q.clientFormat,
        clientFormatNote: q.clientFormatNote,
        hasOverrides: !!q.overrides,
        missingAtGenerate: (q.missing as string[] | null) ?? [],
      },
      template: `${q.template.templateId} v${q.template.version}`,
      record,
      missing,
      revisions: q.revisions.map((r) => ({
        ...r,
        sentDate: ymd(r.sentDate),
        commentsDate: ymd(r.commentsDate),
        approvedDate: ymd(r.approvedDate),
        pdfAt: r.pdfAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
        signedCopyAt: r.signedCopyAt?.toISOString() ?? null,
        clientCopyAt: r.clientCopyAt?.toISOString() ?? null,
      })),
      checkpoints: q.checkpoints.map((c) => {
        const d = { plannedDate: ymd(c.plannedDate), callDate: ymd(c.callDate), responseDate: ymd(c.responseDate), releasedDate: ymd(c.releasedDate) };
        return {
          id: c.id,
          sl: c.sl,
          kind: c.kind,
          title: c.title,
          holdName: c.holdName,
          code: c.code,
          ...d,
          response: c.response,
          recordsNote: c.recordsNote,
          files: filesOf(c.files),
          callStatus: c.callStatus,
          noticeLapsed: deemedLapsed(d, noticeDays, t),
          updatedByName: c.updatedByName,
        };
      }),
    };
  });
}

export type OrderQapView = Awaited<ReturnType<typeof getOrderQap>>;

/** Stored PDF of a revision (latest when rev is omitted). */
export async function getQapPdf(orderId: number, rev?: number) {
  const q = await prisma.orderQap.findUnique({ where: { orderId }, select: { id: true, qapNo: true, rev: true } });
  if (!q) return null;
  const r = await prisma.orderQapRevision.findUnique({ where: { qapId_rev: { qapId: q.id, rev: rev ?? q.rev } }, select: { rev: true, pdf: true } });
  if (!r) return null;
  // On Drive (0 bytes in the row, 23-12-2026) – older revisions still have their bytes in the row until moved.
  const pdf = r.pdf.length ? r.pdf : ((await getObject(qapPdfKey(q.qapNo, r.rev)).catch(() => null))?.body ?? null);
  if (!pdf) return null;
  return { fileName: `${q.qapNo.replace(/\//g, '_')}_Rev${r.rev}.pdf`, pdf };
}

// ------------------------------------------------------------------ files on checkpoints and revisions

const QA_KEY = /^qa-records\//;
type FileRef = { key: string; name: string; at: string; by: string | null };
const filesOf = (v: Prisma.JsonValue): FileRef[] => (Array.isArray(v) ? (v as unknown as FileRef[]).filter((f) => f && typeof f.key === 'string') : []);

/** Records attached to a checkpoint = uploaded files (S3 qa-records/), audited. Admin. */
export async function addCheckpointFile(checkpointId: number, input: { key: unknown; name: unknown }, user: AuthUser) {
  const key = String(input.key ?? '');
  if (!QA_KEY.test(key) || key.includes('..')) throw new UserError('Upload the file first.');
  const name = optStr(input.name, 200) ?? key.split('/').pop()!;
  return prisma.$transaction(async (tx) => {
    const cp = await tx.orderQapCheckpoint.findUnique({ where: { id: checkpointId } });
    if (!cp) throw new UserError('Checkpoint not found.');
    const files = filesOf(cp.files);
    if (files.length >= 30) throw new UserError('At most 30 files per checkpoint.');
    const next = [...files, { key, name, at: new Date().toISOString(), by: user.name ?? null }];
    await tx.orderQapCheckpoint.update({ where: { id: cp.id }, data: { files: json(next), updatedByName: user.name } });
    await audit(tx, user, 'order_qap_checkpoints', cp.id, `checkpoint ${cp.sl} file`, null, { added: name, key });
    return { files: next.length };
  });
}

export async function removeCheckpointFile(checkpointId: number, key: unknown, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const cp = await tx.orderQapCheckpoint.findUnique({ where: { id: checkpointId } });
    if (!cp) throw new UserError('Checkpoint not found.');
    const files = filesOf(cp.files);
    const gone = files.find((f) => f.key === key);
    if (!gone) throw new UserError('File not found on this checkpoint.');
    await tx.orderQapCheckpoint.update({ where: { id: cp.id }, data: { files: json(files.filter((f) => f.key !== key)), updatedByName: user.name } });
    await audit(tx, user, 'order_qap_checkpoints', cp.id, `checkpoint ${cp.sl} file`, { removed: gone.name, key: gone.key }, null);
    return { files: files.length - 1 };
  });
}

/**
 * Per revision: the signed + stamped copy (Ceebuild, "Prepared by" column) and the client-approved
 * copy (Puja 01-12-2026, LCC Rev 3). The client-approved copy sets the revision APPROVED (when it is
 * with the purchaser) and updates the approval register entry (status, date, ref, approved copy).
 */
export async function uploadQapRevisionCopy(
  orderId: number,
  input: { rev: unknown; kind: unknown; key: unknown; name: unknown; date?: unknown; approvalRef?: unknown },
  user: AuthUser,
) {
  const kind = String(input.kind ?? '').toUpperCase();
  if (kind !== 'SIGNED' && kind !== 'CLIENT') throw new UserError('Pick the copy: signed / stamped or client-approved.');
  const key = String(input.key ?? '');
  if (!QA_KEY.test(key) || key.includes('..')) throw new UserError('Upload the file first.');
  const name = optStr(input.name, 200) ?? key.split('/').pop()!;
  return prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const q = await qapOf(tx, orderId);
      const rev = input.rev === undefined || input.rev === null || input.rev === '' ? q.rev : Number(input.rev);
      const r = await tx.orderQapRevision.findUnique({ where: { qapId_rev: { qapId: q.id, rev } } });
      if (!r) throw new UserError(`Rev. ${rev} not found.`);
      const now = new Date();
      if (kind === 'SIGNED') {
        await tx.orderQapRevision.update({ where: { id: r.id }, data: { signedCopyKey: key, signedCopyName: name, signedCopyAt: now, signedCopyBy: user.name } });
        await audit(tx, user, TABLE, q.id, `rev ${rev} signed copy`, r.signedCopyName, name);
        return { rev, kind, status: r.status };
      }
      await tx.orderQapRevision.update({ where: { id: r.id }, data: { clientCopyKey: key, clientCopyName: name, clientCopyAt: now, clientCopyBy: user.name } });
      await audit(tx, user, TABLE, q.id, `rev ${rev} client-approved copy`, r.clientCopyName, name);
      const approvedDate = input.date ? reqDate(input.date, 'Approval date') : new Date(`${today()}T00:00:00Z`);
      const approvalRef = optStr(input.approvalRef, 200) ?? `Client-approved copy (${name})`;
      let status = r.status;
      if (rev === q.rev && ['SENT', 'COMMENTS_RECEIVED'].includes(q.status)) {
        await setRevisionStatus(tx, q, 'APPROVED', { approvedDate, approvedByName: user.name });
        await audit(tx, user, TABLE, q.id, 'APPROVED', q.status, { rev, approvedDate: ymd(approvedDate), by: 'client-approved copy upload' });
        status = 'APPROVED';
      }
      const sourceRef = `qap:${q.id}:${rev}`;
      await setStatusBySource(sourceRef, 'Approved', { approvalDate: approvedDate, approvalRef }, user, tx);
      const regs = await tx.approvalRegister.findMany({ where: { sourceRef }, select: { id: true, approvedCopyName: true } });
      for (const g of regs) {
        await tx.approvalRegister.update({ where: { id: g.id }, data: { approvedCopyS3Key: key, approvedCopyName: name, updatedByName: user.name } });
        await audit(tx, user, 'approval_register', g.id, 'approvedCopyName', g.approvedCopyName, name);
      }
      return { rev, kind, status, registerRows: regs.length };
    },
    { timeout: 30000 },
  );
}
