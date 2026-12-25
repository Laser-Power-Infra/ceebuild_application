import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile } from '@/lib/s3';
import { piTransition, reminderDue, reminderText, type PiAction } from '@/lib/controls/pendingInputs';
import { waQueue } from '@/lib/wa/outbox';
import { loadControlSettings } from './settings';
import { applyLinkedSetting } from './linkedSetting';
import { parseSettingKey, settingKeyLabel } from '@/lib/controls/linkedSetting';

const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function listPendingInputs(opts: { status?: string } = {}) {
  const rows = await prisma.pendingInput
    .findMany({
      where: { deletedAt: null, ...(opts.status && opts.status !== 'ALL' ? { status: opts.status } : {}) },
      include: { comments: { orderBy: { createdAt: 'asc' } } },
      orderBy: { lineNo: 'asc' },
    })
    .catch(() => []);
  return rows.map((r) => ({
    ...r,
    dueDate: ymd(r.dueDate),
    lastReminderAt: r.lastReminderAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    appliedAt: r.appliedAt?.toISOString() ?? null,
    settingLabel: settingKeyLabel(r.settingKey),
    lastAnswer: [...r.comments].reverse().find((c) => c.kind === 'ANSWER')?.body ?? null,
    comments: r.comments.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
  }));
}
export type PendingInputView = Awaited<ReturnType<typeof listPendingInputs>>[number];

/** Admin (Puja): set owner / contact / due date / title of a line, or add a new line. */
export async function savePendingInput(id: number | null, input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) sets owners and lines.');
  const data: Record<string, unknown> = {};
  for (const k of ['title', 'detail', 'ownerName', 'ownerContact', 'category', 'specRef'] as const) if (k in input) data[k] = String(input[k] ?? '').trim().slice(0, 1000) || null;
  if ('settingKey' in input) {
    const k = String(input.settingKey ?? '').trim();
    const p = parseSettingKey(k);
    if (p && 'error' in p) throw new UserError(p.error);
    data.settingKey = k || null;
  }
  if ('dueDate' in input) {
    const s = String(input.dueDate ?? '').trim();
    if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError('Due date as yyyy-mm-dd.');
    data.dueDate = s ? new Date(`${s}T00:00:00Z`) : null;
  }
  if (id === null) {
    if (!data.title) throw new UserError('Give the title.');
    const max = await prisma.pendingInput.aggregate({ _max: { lineNo: true } });
    const r = await prisma.pendingInput.create({ data: { ...(data as { title: string }), lineNo: (max._max.lineNo ?? 0) + 1 } });
    await prisma.editLog.create({ data: { tableName: 'pending_inputs', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(data), ...auditUser(user) } });
    return { id: r.id };
  }
  const before = await prisma.pendingInput.findUnique({ where: { id } });
  if (!before || before.deletedAt) throw new UserError('Line not found.');
  if ('title' in data && !data.title) throw new UserError('The title cannot be empty.');
  await prisma.pendingInput.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
  const b = before as unknown as Record<string, unknown>;
  const logs = Object.entries(data)
    .map(([k, v]) => [k, b[k] instanceof Date ? ymd(b[k] as Date) : b[k] === null || b[k] === undefined ? null : String(b[k]), v instanceof Date ? ymd(v) : v === null ? null : String(v)] as const)
    .filter(([, o, n]) => o !== n);
  if (logs.length) await prisma.editLog.createMany({ data: logs.map(([k, o, n]) => ({ tableName: 'pending_inputs', recordId: id, fieldName: k, oldValue: o, newValue: n, ...auditUser(user) })) });
  if (logs.some(([k]) => k === 'ownerName')) await prisma.pendingInputComment.create({ data: { inputId: id, kind: 'OWNER', body: `Owner set to ${String(data.ownerName ?? '–')}`, byUserId: user.id, byName: user.name } });
  return { id };
}

/** Soft delete (Admin). */
export async function removePendingInput(id: number, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can remove a line.');
  await prisma.pendingInput.update({ where: { id }, data: { deletedAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'pending_inputs', recordId: id, fieldName: 'deleted_at', oldValue: null, newValue: 'soft-deleted', ...auditUser(user) } });
}

/**
 * Comment / answer (anyone signed in, with an optional attachment to S3) or Accept / Return (Admin).
 * Every entry is one thread line; status changes in edit_logs.
 */
export async function postPendingInput(id: number, action: PiAction, bodyRaw: unknown, file: File | null, user: AuthUser, valueRaw?: unknown) {
  const p = await prisma.pendingInput.findUnique({ where: { id } });
  if (!p || p.deletedAt) throw new UserError('Line not found.');
  const body = String(bodyRaw ?? '').trim().slice(0, 4000) || null;
  if ((action === 'COMMENT' || action === 'ANSWER') && !body && !(file && file.size)) throw new UserError('Write a comment or attach a file.');
  if (action === 'RETURN' && !body) throw new UserError('Say why the answer is returned.');
  const next = piTransition(p.status, action, isAdminRole(user.role));
  if ('error' in next) throw new UserError(next.error);
  let fileKey: string | null = null;
  let fileName: string | null = null;
  if (file && file.size) {
    if (file.size > 20 * 1024 * 1024) throw new UserError('Attachment over 20 MB.');
    fileName = file.name.slice(0, 200);
    fileKey = await archiveFile(`pending-inputs/${id}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
    if (!fileKey) throw new UserError('File storage (S3) is not configured – the attachment was not saved.');
  }
  if (action === 'ACCEPT' && p.settingKey) {
    // Accept = the value updates the linked setting (logged), in one transaction with the status.
    let value = String(valueRaw ?? '').trim();
    if (!value) {
      const last = await prisma.pendingInputComment.findFirst({ where: { inputId: id, kind: 'ANSWER' }, orderBy: { createdAt: 'desc' } });
      value = (last?.body ?? '').trim();
    }
    if (!value) throw new UserError('Give the value to apply to the linked setting (or accept after an answer).');
    await prisma.$transaction(async (tx) => {
      const r = await applyLinkedSetting(tx, p.settingKey!, value, user);
      await tx.pendingInputComment.create({ data: { inputId: id, kind: action, body: [body, `Setting updated: ${r.summary}`].filter(Boolean).join(' – '), fileKey, fileName, byUserId: user.id, byName: user.name } });
      await tx.pendingInput.update({ where: { id }, data: { status: next.status, updatedAt: new Date(), decidedByName: user.name, decidedAt: new Date(), appliedValue: value.slice(0, 2000), appliedAt: new Date(), appliedByName: user.name } });
      await tx.editLog.create({ data: { tableName: 'pending_inputs', recordId: id, fieldName: 'status', oldValue: p.status, newValue: `${next.status} – ${p.settingKey} ← ${r.summary}`.slice(0, 2000), ...auditUser(user) } });
    });
    return;
  }
  await prisma.pendingInputComment.create({ data: { inputId: id, kind: action, body, fileKey, fileName, byUserId: user.id, byName: user.name } });
  if (next.status !== p.status) {
    await prisma.pendingInput.update({
      where: { id },
      data: { status: next.status, updatedAt: new Date(), ...(action === 'ANSWER' ? { answeredAt: new Date() } : {}), ...(action === 'ACCEPT' || action === 'RETURN' ? { decidedByName: user.name, decidedAt: new Date() } : {}) },
    });
    await prisma.editLog.create({ data: { tableName: 'pending_inputs', recordId: id, fieldName: 'status', oldValue: p.status, newValue: `${next.status}${body ? ` – ${body.slice(0, 200)}` : ''}`, ...auditUser(user) } });
  } else {
    await prisma.editLog.create({ data: { tableName: 'pending_inputs', recordId: id, fieldName: action.toLowerCase(), oldValue: null, newValue: `${body ?? ''}${fileName ? ` [${fileName}]` : ''}`.slice(0, 2000), ...auditUser(user) } });
  }
}

/**
 * Reminders (n8n daily, or the page button): open / returned lines with an owner whose due date passed (or
 * no due date) and no reminder for N days. WhatsApp only when pending_input_whatsapp_on (default OFF) and the
 * owner contact is a mobile; otherwise "WOULD_SEND". Each reminder is a thread line.
 */
export async function sendPendingInputReminders(by = 'n8n (automatic)') {
  const s = await loadControlSettings();
  const t = todayIst();
  const rows = await prisma.pendingInput.findMany({ where: { deletedAt: null, status: { in: ['OPEN', 'RETURNED'] } } });
  const base = (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in').replace(/\/+$/, '');
  const out: { id: number; lineNo: number; owner: string | null; status: string }[] = [];
  for (const p of rows) {
    if (!reminderDue({ status: p.status, ownerName: p.ownerName, dueDate: ymd(p.dueDate), lastReminderAt: p.lastReminderAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString() }, t, s.pendingInputReminderDays)) continue;
    const text = reminderText({ lineNo: p.lineNo, title: p.title, ownerName: p.ownerName, dueDate: ymd(p.dueDate) }, `${base}/home/pending-inputs#pi-${p.id}`);
    let status = 'WOULD_SEND (pending_input_whatsapp_on is OFF)';
    const phone = (p.ownerContact ?? '').replace(/[^\d+]/g, '');
    if (s.pendingInputWhatsappOn) {
      if (phone.length < 10) status = 'NO MOBILE for the owner';
      else {
        const res = await waQueue([phone], text, { kind: 'PENDING_INPUT', refTable: 'pending_inputs', refId: p.id }).catch((e: Error) => [{ ok: false, error: e.message }]);
        status = res.every((x) => x.ok) ? 'SENT' : 'FAILED';
      }
    }
    await prisma.pendingInput.update({ where: { id: p.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: new Date() } });
    await prisma.pendingInputComment.create({ data: { inputId: p.id, kind: 'REMINDER', body: `Reminder to ${p.ownerName}: ${status}`, byName: by } });
    out.push({ id: p.id, lineNo: p.lineNo, owner: p.ownerName, status });
  }
  return { checked: rows.length, reminded: out.length, items: out };
}
