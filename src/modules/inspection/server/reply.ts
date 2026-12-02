import 'server-only';
import { createHash } from 'crypto';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { N8N_USER } from '@/lib/n8n';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile } from '@/lib/s3';
import { isoDate, planReply } from '@/lib/inspection/reply';
import { moveCall, recordMicc } from './calls';

const USER = N8N_USER as unknown as AuthUser;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const s = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};

/** Call by its number (CCPL/0034/2026-27), or order + lot (call id, call no, planning no, or the 1-based call of the order). */
async function findCall(b: Record<string, unknown>) {
  const callNo = s(b.callNo, 60);
  if (callNo) {
    const c = await prisma.inspectionCall.findFirst({ where: { callNo: { equals: callNo, mode: 'insensitive' } } });
    if (!c) throw new UserError(`Inspection call ${callNo} not found.`);
    return c;
  }
  const orderId = Number(b.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Give callNo, or orderId + lot.');
  const calls = await prisma.inspectionCall.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, orderBy: { id: 'asc' } });
  if (!calls.length) throw new UserError(`No inspection call on order ${orderId}.`);
  const lot = s(b.lot, 60);
  if (!lot) {
    if (calls.length === 1) return calls[0];
    throw new UserError(`Order ${orderId} has ${calls.length} calls: give the lot.`);
  }
  const L = lot.toUpperCase();
  const hit =
    calls.find((c) => String(c.id) === lot) ??
    calls.find((c) => (c.callNo ?? '').toUpperCase() === L) ??
    calls.find((c) => (c.planningNo ?? '').toUpperCase() === L) ??
    (/^\d+$/.test(lot) && Number(lot) >= 1 && Number(lot) <= calls.length ? calls[Number(lot) - 1] : undefined);
  if (!hit) throw new UserError(`Lot ${lot} not found on order ${orderId}.`);
  return hit;
}

/** MICC copy: { name, contentType?, base64 } or { name?, url } (https, max 15 MB). Returns the S3 key. */
async function storeFile(callId: number, f: Record<string, unknown>): Promise<{ key: string | null; name: string } | null> {
  const name = s(f.name, 200) ?? `MICC-${callId}.pdf`;
  let buf: Buffer | null = null;
  let type = s(f.contentType, 100) ?? 'application/pdf';
  if (typeof f.base64 === 'string' && f.base64) buf = Buffer.from(f.base64, 'base64');
  else if (typeof f.url === 'string' && /^https:\/\//i.test(f.url)) {
    const res = await fetch(f.url);
    if (!res.ok) throw new UserError(`MICC file could not be downloaded (${res.status}).`);
    type = res.headers.get('content-type') ?? type;
    buf = Buffer.from(await res.arrayBuffer());
  }
  if (!buf || !buf.length) return null;
  if (buf.length > 15 * 1024 * 1024) throw new UserError('MICC file is larger than 15 MB.');
  return { key: await archiveFile(`inspection/micc/${callId}`, name, buf, type), name };
}

/**
 * n8n: client / TPIA reply on an inspection call thread. Confirmed date + inspector -> SCHEDULED (same
 * rule as the Schedule button); MICC no / date (+ copy) -> MICC_RECEIVED (same as Record MICC). Every post
 * is logged in inspection_reply_log; a repeat of an applied post returns DUPLICATE and changes nothing.
 */
export async function applyInspectionReply(body: Record<string, unknown>) {
  const call = await findCall(body);
  const m = body.micc && typeof body.micc === 'object' ? (body.micc as Record<string, unknown>) : {};
  const req = {
    scheduledDate: isoDate(body.scheduledDate),
    inspector: s(body.inspector, 200),
    miccNo: s(m.no ?? m.miccNo, 100),
    miccDate: isoDate(m.date ?? m.miccDate),
  };
  if (body.scheduledDate && !req.scheduledDate) throw new UserError('scheduledDate: give dd-mm-yyyy or yyyy-mm-dd.');
  const file = m.file && typeof m.file === 'object' ? (m.file as Record<string, unknown>) : null;
  const threadId = s(body.threadId, 200);
  if (!req.scheduledDate && !req.miccNo && !threadId) throw new UserError('Nothing to apply: give scheduledDate / inspector or micc.');
  const key = createHash('sha256')
    .update(JSON.stringify({ c: call.id, ...req, f: file ? (s(file.name) ?? s(file.url) ?? 'file') : null }))
    .digest('hex');
  const logged = { callNo: call.callNo, ...req, threadId, file: file ? { name: s(file.name), url: s(file.url, 1000), base64: file.base64 ? '(base64)' : null } : null };

  const prev = await prisma.inspectionReplyLog.findFirst({ where: { requestKey: key, outcome: { in: ['APPLIED', 'UNCHANGED'] } }, orderBy: { id: 'desc' } });
  if (prev) {
    await prisma.inspectionReplyLog.create({ data: { requestKey: key, callId: call.id, payload: logged, outcome: 'DUPLICATE', result: { previousLogId: prev.id } } });
    return { status: 'DUPLICATE', callId: call.id, callNo: call.callNo, callStatus: call.status, done: [] as string[], notes: [`same reply already applied (log #${prev.id})`] };
  }

  const plan = planReply({ status: call.status, scheduledDate: ymd(call.scheduledDate), inspector: call.inspector, miccNo: call.miccNo, miccDate: ymd(call.miccDate) }, req);
  const done: string[] = [];
  const notes: string[] = [];
  try {
    if (plan.schedule?.kind === 'SCHEDULE') {
      await moveCall(call.id, 'SCHEDULED', { scheduledDate: req.scheduledDate, inspector: req.inspector ?? call.inspector }, USER);
      done.push(`scheduled ${req.scheduledDate}${req.inspector ? ` (${req.inspector})` : ''}`);
    } else if (plan.schedule?.kind === 'SKIP') notes.push(`schedule skipped: ${plan.schedule.why}`);
    if (plan.micc?.kind === 'RECORD') {
      await recordMicc(call.id, { miccNo: req.miccNo, miccDate: req.miccDate }, USER);
      done.push(`MICC ${req.miccNo} ${req.miccDate}`);
    } else if (plan.micc && (plan.micc.kind === 'HOLD' || plan.micc.kind === 'CONFLICT')) notes.push(`MICC not recorded: ${plan.micc.why}`);
    const upd: { miccFileKey?: string | null; miccFileName?: string; mailThreadId?: string } = {};
    if (file && req.miccNo && plan.micc && plan.micc.kind !== 'CONFLICT' && !call.miccFileKey) {
      const f = await storeFile(call.id, file);
      if (f) {
        upd.miccFileKey = f.key;
        upd.miccFileName = f.name;
        done.push(`MICC copy ${f.name}${f.key ? '' : ' (file storage not configured: name only)'}`);
      }
    }
    if (threadId && threadId !== call.mailThreadId) upd.mailThreadId = threadId;
    if (Object.keys(upd).length) {
      await prisma.inspectionCall.update({ where: { id: call.id }, data: upd });
      await prisma.editLog.create({ data: { tableName: 'inspection_calls', recordId: call.id, fieldName: 'n8n_reply', oldValue: null, newValue: JSON.stringify(upd), ...auditUser(USER) } });
    }
  } catch (e) {
    await prisma.inspectionReplyLog.create({ data: { requestKey: key, callId: call.id, payload: logged, outcome: 'ERROR', result: { error: (e as Error).message, done } } });
    throw e;
  }
  const outcome = done.length ? 'APPLIED' : notes.length ? 'HELD' : 'UNCHANGED';
  const after = await prisma.inspectionCall.findUnique({ where: { id: call.id }, select: { status: true } });
  const result = { status: outcome, callId: call.id, callNo: call.callNo, callStatus: after?.status ?? call.status, done, notes };
  await prisma.inspectionReplyLog.create({ data: { requestKey: key, callId: call.id, payload: logged, outcome, result } });
  return result;
}
