import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { clientLabel } from '@/lib/orders/clientRef';
import { DOC_TYPES, REGISTER_STATUSES, compareRev, isApproved, isRegisterStatus, pendingInfo, qapGate, todayYmd, type DocType, type RegisterStatus } from '@/lib/approvals/register';

// Approval register (Puja Agarwal, mail 01-12-2026, message 8): every QAP, drawing, assembly drawing
// and other document sent to the client for approval, per order (Order -> Documents for approval) and
// company-wide (pending list). Documents sent from the app are logged automatically (QAP "sent", GA
// drawing "submitted", AD "sent"); documents sent outside the app are entered here or posted by the
// n8n mail reader (/api/n8n/approval-register). A newer revision of the same document supersedes the
// older ones. Pending > 3 working days is flagged.

type Tx = Prisma.TransactionClient | typeof prisma;
const TABLE = 'approval_register';
const t = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max) || null;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function dateOf(v: unknown, label: string, required = false): Date | null {
  const s = String(v ?? '').trim();
  if (!s) {
    if (required) throw new UserError(`${label} is required.`);
    return null;
  }
  // dd-mm-yyyy or yyyy-mm-dd
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : s.slice(0, 10);
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new UserError(`${label}: give a valid date.`);
  return d;
}

async function log(tx: Tx, user: AuthUser | null, id: number, field: string, oldValue: unknown, newValue: unknown) {
  await tx.editLog.create({
    data: {
      tableName: TABLE,
      recordId: id,
      fieldName: field,
      oldValue: oldValue === null || oldValue === undefined ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue),
      newValue: newValue === null || newValue === undefined ? null : typeof newValue === 'string' ? newValue : JSON.stringify(newValue),
      ...(user ? auditUser(user) : { userName: 'system' }),
    },
  });
}

export interface RegisterInput {
  orderId: number;
  docType: DocType;
  docNo: string;
  rev: string;
  title?: string | null;
  sheets?: number | null;
  dateSent?: Date | null;
  sentTo?: string | null;
  sentCc?: string | null;
  mailThreadLink?: string | null;
  fileLink?: string | null;
  fileS3Key?: string | null;
  fileName?: string | null;
  status?: RegisterStatus;
  disclaimer?: string | null;
  source: 'APP' | 'MANUAL' | 'N8N' | 'SEED';
  sourceRef?: string | null;
  remarks?: string | null;
}

/**
 * Log a document as sent (insert, or update the same doc no. + rev). Older revisions of the same
 * document of the order that are not yet decided become Superseded.
 */
export async function logSent(input: RegisterInput, user: AuthUser | null, tx: Tx = prisma) {
  const docNo = input.docNo.trim();
  const rev = input.rev.trim() || '0';
  const status = input.status ?? 'Sent';
  const data = {
    title: input.title ?? null,
    sheets: input.sheets ?? null,
    dateSent: input.dateSent ?? null,
    sentTo: input.sentTo ?? null,
    sentCc: input.sentCc ?? null,
    mailThreadLink: input.mailThreadLink ?? null,
    fileLink: input.fileLink ?? null,
    fileS3Key: input.fileS3Key ?? null,
    fileName: input.fileName ?? null,
    disclaimer: input.disclaimer ?? null,
    sourceRef: input.sourceRef ?? null,
    remarks: input.remarks ?? null,
  };
  const existing = await tx.approvalRegister.findUnique({ where: { orderId_docType_docNo_rev: { orderId: input.orderId, docType: input.docType, docNo, rev } } });
  let id: number;
  if (existing) {
    const patch = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined));
    await tx.approvalRegister.update({ where: { id: existing.id }, data: { ...patch, ...(existing.status === 'Superseded' ? {} : { status: existing.status === 'Sent' ? status : existing.status }), updatedByName: user?.name ?? 'system' } });
    await log(tx, user, existing.id, 'sent', { status: existing.status, dateSent: ymd(existing.dateSent) }, { ...patch, source: input.source });
    id = existing.id;
  } else {
    const row = await tx.approvalRegister.create({ data: { orderId: input.orderId, docType: input.docType, docNo, rev, status, source: input.source, ...data, createdByName: user?.name ?? 'system' } });
    await log(tx, user, row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId: input.orderId, docType: input.docType, docNo, rev, status, dateSent: ymd(input.dateSent ?? null), sentTo: input.sentTo, source: input.source, sourceRef: input.sourceRef });
    id = row.id;
  }
  // Supersede older revisions of the same document.
  const others = await tx.approvalRegister.findMany({ where: { orderId: input.orderId, docType: input.docType, docNo, id: { not: id }, status: { not: 'Superseded' } } });
  for (const o of others) {
    if (compareRev(o.rev, rev) >= 0) continue;
    await tx.approvalRegister.update({ where: { id: o.id }, data: { status: 'Superseded', supersededById: id, updatedByName: user?.name ?? 'system' } });
    await log(tx, user, o.id, 'status', o.status, `Superseded by Rev ${rev} (#${id})`);
  }
  return { id };
}

/** Status change of the entries logged from one app source (e.g. QAP approved, drawing superseded). */
export async function setStatusBySource(sourceRef: string, status: RegisterStatus, extra: { approvalRef?: string | null; approvalDate?: Date | null; clientComments?: string | null }, user: AuthUser | null, tx: Tx = prisma) {
  const rows = await tx.approvalRegister.findMany({ where: { sourceRef } });
  for (const r of rows) {
    if (r.status === status && !extra.clientComments) continue;
    await tx.approvalRegister.update({
      where: { id: r.id },
      data: {
        status,
        ...(extra.approvalRef ? { approvalRef: extra.approvalRef } : {}),
        ...(extra.approvalDate ? { approvalDate: extra.approvalDate } : {}),
        ...(extra.clientComments ? { clientComments: extra.clientComments } : {}),
        updatedByName: user?.name ?? 'system',
      },
    });
    await log(tx, user, r.id, 'status', r.status, { status, ...extra, approvalDate: ymd(extra.approvalDate ?? null) });
  }
  return rows.length;
}

/** Never let a register hook break the business action it follows: log and carry on. */
export async function safely(what: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    console.error(`[approval register] ${what}`, e);
  }
}

// ------------------------------------------------------------------ list

export interface RegisterRow {
  id: number;
  orderId: number;
  poNumber: string | null;
  client: string | null;
  docType: string;
  docNo: string;
  rev: string;
  title: string | null;
  sheets: number | null;
  dateSent: string | null;
  sentTo: string | null;
  sentCc: string | null;
  mailThreadLink: string | null;
  fileLink: string | null;
  fileHref: string | null;
  status: string;
  approvalRef: string | null;
  approvalDate: string | null;
  approvedCopyHref: string | null;
  approvedCopyName: string | null;
  clientComments: string | null;
  disclaimer: string | null;
  source: string;
  remarks: string | null;
  daysPending: number | null;
  workingDaysPending: number | null;
  overdue: boolean;
  updatedAt: string;
}

const attach = (k: string | null) => (k ? `/api/attachments/${encodeURIComponent(k)}` : null);

async function toRows(rows: Awaited<ReturnType<typeof prisma.approvalRegister.findMany>>): Promise<RegisterRow[]> {
  const orders = await prisma.order.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.orderId))] } }, select: { id: true, poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  const byId = new Map(orders.map((o) => [o.id, o]));
  const today = todayYmd();
  return rows.map((r) => {
    const o = byId.get(r.orderId);
    const p = pendingInfo({ status: r.status, dateSent: ymd(r.dateSent) }, today);
    return {
      id: r.id,
      orderId: r.orderId,
      poNumber: o?.poNumber ?? null,
      client: o ? clientLabel(o) : null,
      docType: r.docType,
      docNo: r.docNo,
      rev: r.rev,
      title: r.title,
      sheets: r.sheets,
      dateSent: ymd(r.dateSent),
      sentTo: r.sentTo,
      sentCc: r.sentCc,
      mailThreadLink: r.mailThreadLink,
      fileLink: r.fileLink,
      fileHref: r.fileLink ?? attach(r.fileS3Key),
      status: r.status,
      approvalRef: r.approvalRef,
      approvalDate: ymd(r.approvalDate),
      approvedCopyHref: attach(r.approvedCopyS3Key),
      approvedCopyName: r.approvedCopyName,
      clientComments: r.clientComments,
      disclaimer: r.disclaimer,
      source: r.source,
      remarks: r.remarks,
      daysPending: p.daysPending,
      workingDaysPending: p.workingDays,
      overdue: p.overdue,
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

export interface OrderRegister {
  rows: RegisterRow[];
  qap: { approved: boolean; detail: string };
  overdue: number;
}

export async function orderRegister(orderId: number): Promise<OrderRegister> {
  const rows = await prisma.approvalRegister.findMany({ where: { orderId }, orderBy: [{ docType: 'asc' }, { docNo: 'asc' }, { id: 'asc' }] });
  const out = await toRows(rows);
  out.sort((a, b) => DOC_TYPES.indexOf(a.docType as DocType) - DOC_TYPES.indexOf(b.docType as DocType) || a.docNo.localeCompare(b.docNo, undefined, { numeric: true }) || compareRev(a.rev, b.rev));
  return { rows: out, qap: await qapStatusForOrder(orderId), overdue: out.filter((r) => r.overdue).length };
}

/** Company-wide: every entry still Sent (awaiting the client), oldest first; `all` adds decided ones. */
export async function pendingRegister(opts: { all?: boolean } = {}): Promise<RegisterRow[]> {
  const rows = await prisma.approvalRegister.findMany({ where: opts.all ? {} : { status: 'Sent' }, orderBy: [{ dateSent: 'asc' }, { id: 'asc' }], take: 2000 });
  return toRows(rows);
}

export async function overdueCount(): Promise<number> {
  const rows = await prisma.approvalRegister.findMany({ where: { status: 'Sent', dateSent: { not: null } }, select: { status: true, dateSent: true } });
  const today = todayYmd();
  return rows.filter((r) => pendingInfo({ status: r.status, dateSent: ymd(r.dateSent) }, today).overdue).length;
}

/** QAP gate of the inspection offer (in-app QAP status or the register's QAP entries). */
export async function qapStatusForOrder(orderId: number, db: Tx = prisma): Promise<{ approved: boolean; detail: string }> {
  // Bihar / KESCo / Assam (exec_settings QAP_NOT_REQUIRED_FOR): no QAP, the standard MQP is annexed – no gate.
  const notReq = await (await import('@/modules/qa/server/qapScope')).qapNotRequiredReason(orderId, db).catch(() => null);
  if (notReq) return { approved: true, detail: notReq };
  const [q, entries] = await Promise.all([
    db.orderQap.findUnique({ where: { orderId }, select: { status: true } }),
    db.approvalRegister.findMany({ where: { orderId, docType: 'QAP' }, select: { docNo: true, rev: true, status: true, dateSent: true } }),
  ]);
  return qapGate(q?.status ?? null, entries.map((e) => ({ ...e, dateSent: ymd(e.dateSent) })));
}

/** Prefix -> AD approved by the client (latest non-superseded register entry of AD-<prefix> approved). */
export async function approvedAdDocNos(orderId: number): Promise<Set<string>> {
  const rows = await prisma.approvalRegister.findMany({ where: { orderId, docType: 'AD', status: { not: 'Superseded' } }, select: { docNo: true, rev: true, status: true } });
  const latest = new Map<string, { rev: string; status: string }>();
  for (const r of rows) {
    const cur = latest.get(r.docNo);
    if (!cur || compareRev(r.rev, cur.rev) > 0) latest.set(r.docNo, r);
  }
  return new Set([...latest].filter(([, v]) => isApproved(v.status)).map(([k]) => k));
}

// ------------------------------------------------------------------ manual entry / update

/** Add an entry by hand (document sent outside the app). */
export async function addEntry(input: Record<string, unknown>, user: AuthUser) {
  const orderId = Number(input.orderId);
  if (!orderId || !(await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } }))) throw new UserError('Order not found.');
  const docType = String(input.docType ?? '').toUpperCase() as DocType;
  if (!DOC_TYPES.includes(docType)) throw new UserError('Choose the document type (QAP, drawing, AD, other).');
  const docNo = t(input.docNo, 200);
  if (!docNo) throw new UserError('Give the document no.');
  const status = isRegisterStatus(input.status) ? input.status : 'Sent';
  return prisma.$transaction((tx) =>
    logSent(
      {
        orderId,
        docType,
        docNo,
        rev: t(input.rev, 20) ?? '0',
        title: t(input.title, 300),
        sheets: Number(input.sheets) || null,
        dateSent: dateOf(input.dateSent, 'Date sent', true),
        sentTo: t(input.sentTo, 500),
        sentCc: t(input.sentCc, 1000),
        mailThreadLink: t(input.mailThreadLink, 1000),
        fileLink: t(input.fileLink, 1000),
        status,
        disclaimer: t(input.disclaimer, 2000),
        source: 'MANUAL',
        remarks: t(input.remarks, 1000),
      },
      user,
      tx,
    ),
  );
}

/**
 * Update an entry: status, approval ref / date, client comments, links, sent to / cc; optional
 * approved copy (FormData "file", stored in S3).
 */
export async function updateEntry(form: FormData, user: AuthUser) {
  const id = Number(form.get('id'));
  const row = id ? await prisma.approvalRegister.findUnique({ where: { id } }) : null;
  if (!row) throw new UserError('Register entry not found.');
  const data: Prisma.ApprovalRegisterUpdateInput = {};
  const changes: Record<string, unknown> = {};
  const set = (key: keyof Prisma.ApprovalRegisterUpdateInput & string, value: unknown) => {
    (data as Record<string, unknown>)[key] = value;
    changes[key] = value instanceof Date ? ymd(value) : value;
  };
  const has = (k: string) => form.has(k);
  if (has('status')) {
    const s = String(form.get('status'));
    if (!isRegisterStatus(s)) throw new UserError(`Status must be one of: ${REGISTER_STATUSES.join(', ')}.`);
    set('status', s);
  }
  for (const [k, max] of [['approvalRef', 200], ['clientComments', 5000], ['sentTo', 500], ['sentCc', 1000], ['mailThreadLink', 1000], ['fileLink', 1000], ['title', 300], ['remarks', 1000], ['disclaimer', 2000]] as const) {
    if (has(k)) set(k, t(form.get(k), max));
  }
  if (has('approvalDate')) set('approvalDate', dateOf(form.get('approvalDate'), 'Approval date'));
  if (has('dateSent')) set('dateSent', dateOf(form.get('dateSent'), 'Date sent'));
  const status = (data.status as string | undefined) ?? row.status;
  if (isApproved(status) && !(changes.approvalRef ?? row.approvalRef)) throw new UserError('Give the client\'s approval ref. (letter / mail no.).');
  if (isApproved(status) && !(data.approvalDate ?? row.approvalDate)) set('approvalDate', dateOf(todayYmd(), 'Approval date'));
  const file = form.get('file');
  if (file instanceof File && file.size > 0) {
    if (file.size > 20 * 1024 * 1024) throw new UserError('The file is larger than 20 MB.');
    if (!s3Configured) throw new UserError('File storage is not configured on the server.');
    const key = await archiveFile(`approval-register/order-${row.orderId}`, file.name, Buffer.from(await file.arrayBuffer()), file.type || 'application/octet-stream');
    if (!key) throw new UserError('File storage is not configured on the server.');
    set('approvedCopyS3Key', key);
    set('approvedCopyName', file.name);
  }
  if (!Object.keys(changes).length) return { id, changed: 0 };
  await prisma.$transaction(async (tx) => {
    await tx.approvalRegister.update({ where: { id }, data: { ...data, updatedByName: user.name } });
    for (const [k, v] of Object.entries(changes)) await log(tx, user, id, k, (row as Record<string, unknown>)[k] instanceof Date ? ymd((row as Record<string, unknown>)[k] as Date) : ((row as Record<string, unknown>)[k] ?? null), v);
    // A newer revision Sent / approved supersedes older ones of the same document.
    if (status !== 'Superseded') {
      const older = await tx.approvalRegister.findMany({ where: { orderId: row.orderId, docType: row.docType, docNo: row.docNo, id: { not: id }, status: { not: 'Superseded' } } });
      for (const o of older.filter((o) => compareRev(o.rev, row.rev) < 0)) {
        await tx.approvalRegister.update({ where: { id: o.id }, data: { status: 'Superseded', supersededById: id, updatedByName: user.name } });
        await log(tx, user, o.id, 'status', o.status, `Superseded by Rev ${row.rev} (#${id})`);
      }
    }
  });
  return { id, changed: Object.keys(changes).length };
}

// ------------------------------------------------------------------ n8n mail reader

/**
 * Documents sent outside the app, picked up by the n8n mail reader from the order thread. Body:
 * { poNumber | orderId, docType, docNo, rev, title?, dateSent, sentTo?, sentCc?, mailThreadLink?,
 *   fileLink?, status? (client reply: Approved / Approved with comments / Rejected), approvalRef?,
 *   approvalDate?, clientComments? }.
 */
export async function fromMailReader(body: Record<string, unknown>) {
  const orderId = Number(body.orderId) || (body.poNumber ? (await prisma.order.findFirst({ where: { poNumber: String(body.poNumber).trim() }, select: { id: true } }))?.id : null);
  if (!orderId) throw new UserError('Order not found (give orderId or poNumber).');
  const docType = String(body.docType ?? 'OTHER').toUpperCase() as DocType;
  if (!DOC_TYPES.includes(docType)) throw new UserError('docType must be QAP, DRAWING, AD or OTHER.');
  const docNo = t(body.docNo, 200);
  if (!docNo) throw new UserError('docNo is required.');
  const rev = t(body.rev, 20) ?? '0';
  const status = isRegisterStatus(body.status) ? body.status : 'Sent';
  const res = await logSent(
    {
      orderId,
      docType,
      docNo,
      rev,
      title: t(body.title, 300),
      dateSent: dateOf(body.dateSent, 'dateSent'),
      sentTo: t(body.sentTo, 500),
      sentCc: t(body.sentCc, 1000),
      mailThreadLink: t(body.mailThreadLink, 1000),
      fileLink: t(body.fileLink, 1000),
      source: 'N8N',
      remarks: t(body.remarks, 1000),
    },
    null,
  );
  if (status !== 'Sent') {
    const row = await prisma.approvalRegister.findUniqueOrThrow({ where: { id: res.id } });
    await prisma.approvalRegister.update({ where: { id: res.id }, data: { status, approvalRef: t(body.approvalRef, 200) ?? row.approvalRef, approvalDate: dateOf(body.approvalDate, 'approvalDate') ?? row.approvalDate, clientComments: t(body.clientComments, 5000) ?? row.clientComments, updatedByName: 'n8n mail reader' } });
    await log(prisma, null, res.id, 'status', row.status, { status, approvalRef: body.approvalRef ?? null, via: 'n8n mail reader' });
  }
  return { id: res.id, orderId, status };
}
