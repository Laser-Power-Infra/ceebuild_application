import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { geminiJson, geminiMimeOf, getGeminiLiteModel } from '@/lib/gemini';
import { getObject } from '@/lib/s3';
import { cleanNominationRead, findInspector, nominationProblems, registerByAgency, type NominationRead } from '@/lib/inspection/nomination';
import { d10, isoDate, logEdit, obj, str } from '@/modules/registers/server/parse';

// Inspection nomination + inspector register (mail 7B §9, GAPS WP9). Agency / inspector details come
// from the nomination letter (uploaded, or the mail of the order thread) or are entered by QC – the
// source is always marked. Each inspector is kept once per agency in the register; nominations link
// to the inspection call and fill its free-text inspector when empty.

export const NOMINATION_PREFIX = 'inspection-nominations/';
const dt = (v: unknown) => {
  const d = isoDate(v);
  return d ? new Date(`${d}T00:00:00Z`) : null;
};

export async function orderNominations(orderId: number) {
  const [rows, calls, threads, inspectors] = await Promise.all([
    prisma.inspectionNomination.findMany({ where: { orderId, deletedAt: null }, orderBy: { id: 'desc' } }),
    prisma.inspectionCall.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, select: { id: true, callNo: true, status: true, inspector: true, agency: true }, orderBy: { id: 'desc' } }),
    prisma.orderMailThread.findMany({ where: { orderId, removed: false }, select: { threadId: true, subject: true, category: true, lastDate: true }, orderBy: { lastDate: 'desc' }, take: 50 }),
    prisma.inspectionInspector.findMany({ where: { deletedAt: null, active: true }, orderBy: [{ agency: 'asc' }, { name: 'asc' }] }),
  ]);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      callId: r.callId,
      callNo: calls.find((c) => c.id === r.callId)?.callNo ?? null,
      agency: r.agency,
      inspectorId: r.inspectorId,
      inspectorName: r.inspectorName,
      letterNo: r.letterNo,
      letterDate: d10(r.letterDate),
      inspectionFrom: d10(r.inspectionFrom),
      inspectionTo: d10(r.inspectionTo),
      place: r.place,
      source: r.source,
      threadRef: r.threadRef,
      hasFile: !!r.fileKey,
      fileName: r.fileName,
      aiRead: r.aiRead,
      remarks: r.remarks,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    })),
    calls: calls.map((c) => ({ id: c.id, callNo: c.callNo, status: c.status, inspector: c.inspector, agency: c.agency })),
    threads: threads.map((t) => ({ threadId: t.threadId, subject: t.subject, category: t.category, lastDate: t.lastDate?.toISOString().slice(0, 10) ?? null })),
    inspectors: inspectors.map((i) => ({ id: i.id, agency: i.agency, name: i.name, designation: i.designation, mobile: i.mobile })),
  };
}

/** Save a nomination; the inspector is added to the register of the agency when new. */
export async function saveNomination(orderId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const n = {
    agency: str(o.agency, 160) ?? '',
    inspectorName: str(o.inspectorName, 160) ?? '',
    source: String(o.source ?? ''),
    fileKey: str(o.fileKey, 400),
    threadRef: str(o.threadRef, 200),
    letterDate: isoDate(o.letterDate),
    inspectionFrom: isoDate(o.inspectionFrom),
    inspectionTo: isoDate(o.inspectionTo),
    mobile: str(o.mobile, 20),
  };
  const problems = nominationProblems(n);
  if (problems.length) throw new UserError(problems.join('; '));
  if (n.fileKey && !n.fileKey.startsWith(NOMINATION_PREFIX)) throw new UserError('Upload the letter again.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UserError('Order not found.');
  const callId = Number(o.callId) || null;
  const call = callId ? await prisma.inspectionCall.findFirst({ where: { id: callId, orderId } }) : null;
  if (callId && !call) throw new UserError('Inspection call not found on this order.');
  if (n.threadRef && n.source === 'THREAD' && !(await prisma.orderMailThread.findFirst({ where: { orderId, threadId: n.threadRef } }))) throw new UserError('Pick a mail thread of this order.');
  return prisma.$transaction(async (tx) => {
    const list = await tx.inspectionInspector.findMany({ where: { deletedAt: null } });
    let insp = findInspector(list, n.agency, n.inspectorName);
    if (!insp) {
      insp = await tx.inspectionInspector.create({ data: { agency: n.agency, name: n.inspectorName, designation: str(o.designation, 120), mobile: n.mobile, email: str(o.email, 160), idNo: str(o.idNo, 60), createdByName: user.name } });
      await logEdit(tx, user, 'inspection_inspectors', insp.id, 'created', null, `${n.agency}: ${n.inspectorName}`);
    }
    const rec = await tx.inspectionNomination.create({
      data: {
        orderId,
        callId,
        agency: n.agency,
        inspectorId: insp.id,
        inspectorName: n.inspectorName,
        letterNo: str(o.letterNo, 80),
        letterDate: dt(n.letterDate),
        inspectionFrom: dt(n.inspectionFrom),
        inspectionTo: dt(n.inspectionTo),
        place: str(o.place, 200),
        source: n.source,
        threadRef: n.source === 'THREAD' ? n.threadRef : null,
        fileKey: n.fileKey,
        fileName: str(o.fileName, 200),
        aiRead: o.aiRead === true,
        remarks: str(o.remarks, 500),
        createdByName: user.name,
      },
    });
    await logEdit(tx, user, 'inspection_nominations', rec.id, 'created', null, { orderId, callId, agency: n.agency, inspector: n.inspectorName, source: n.source });
    if (call && !call.inspector) {
      await tx.inspectionCall.update({ where: { id: call.id }, data: { inspector: n.inspectorName } });
      await logEdit(tx, user, 'inspection_calls', call.id, 'inspector', null, `${n.inspectorName} (nomination #${rec.id})`);
    }
    return rec.id;
  });
}

export async function deleteNomination(id: number, user: AuthUser) {
  const r = await prisma.inspectionNomination.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Not found.');
  await prisma.inspectionNomination.update({ where: { id }, data: { deletedAt: new Date() } });
  await prisma.$transaction((tx) => logEdit(tx, user, 'inspection_nominations', id, 'deleted_at', null, 'soft deleted'));
}

export type NominationAi = (file: { name: string; mimeType: string; data: Buffer }) => Promise<unknown>;

const NOMINATION_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(['agency', 'inspectorName', 'designation', 'mobile', 'email', 'letterNo', 'letterDate', 'inspectionFrom', 'inspectionTo', 'place'].map((k) => [k, { type: 'string' }])),
};
const defaultNominationAi: NominationAi = async (file) =>
  (
    await geminiJson<unknown>({
      files: [file],
      prompt: 'This is an inspection nomination letter (client / TPI / department nominating an inspector). Read: inspecting agency, inspector name, designation, mobile, email, letter no., letter date, inspection from / to dates, place. Dates as yyyy-mm-dd. Leave a field empty when the letter does not show it.',
      schema: NOMINATION_SCHEMA,
      model: getGeminiLiteModel(),
      purpose: 'nomination_read',
      maxOutputTokens: 1500,
      refTable: 'inspection_nominations',
    })
  ).data;

/** Read an uploaded letter (one guarded AI call, cached by the guard per file); QC confirms / edits before saving. */
export async function readNominationLetter(fileKey: unknown, fileName: unknown, ai: NominationAi = defaultNominationAi): Promise<NominationRead> {
  const key = String(fileKey ?? '');
  if (!key.startsWith(NOMINATION_PREFIX) || key.includes('..')) throw new UserError('Upload the letter first.');
  const name = String(fileName ?? key.split('/').pop());
  const mimeType = geminiMimeOf(name);
  if (!mimeType) throw new UserError('Only PDF or photo letters can be read – enter the details by hand.');
  const obj = await getObject(key);
  if (!obj) throw new UserError('Letter file not found.');
  return cleanNominationRead(await ai({ name, mimeType, data: Buffer.from(obj.body) }));
}

// ---------- inspector register
export async function inspectorRegister() {
  const [ins, noms] = await Promise.all([
    prisma.inspectionInspector.findMany({ where: { deletedAt: null } }),
    prisma.inspectionNomination.findMany({ where: { deletedAt: null }, select: { inspectorId: true, letterDate: true, createdAt: true } }),
  ]);
  return registerByAgency(
    ins.map((i) => ({ id: i.id, agency: i.agency, name: i.name, designation: i.designation, mobile: i.mobile, email: i.email, idNo: i.idNo, remarks: i.remarks, active: i.active })),
    noms.map((n) => ({ inspectorId: n.inspectorId, letterDate: d10(n.letterDate), createdAt: n.createdAt.toISOString() })),
  );
}

export async function saveInspector(id: number | null, input: unknown, user: AuthUser) {
  const o = obj(input);
  const agency = str(o.agency, 160);
  const name = str(o.name, 160);
  if (!agency || !name) throw new UserError('Give the agency and the inspector name.');
  const data = { agency, name, designation: str(o.designation, 120), mobile: str(o.mobile, 20), email: str(o.email, 160), idNo: str(o.idNo, 60), remarks: str(o.remarks, 500), active: o.active === undefined ? true : o.active === true };
  return prisma.$transaction(async (tx) => {
    const list = await tx.inspectionInspector.findMany({ where: { deletedAt: null } });
    const dup = findInspector(list, agency, name);
    if (dup && dup.id !== id) throw new UserError(`${name} is already in the register of ${dup.agency}.`);
    if (id) {
      const before = list.find((x) => x.id === id);
      if (!before) throw new UserError('Not found.');
      await tx.inspectionInspector.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
      for (const k of Object.keys(data) as (keyof typeof data)[]) if (String(before[k] ?? '') !== String(data[k] ?? '')) await logEdit(tx, user, 'inspection_inspectors', id, k, before[k], data[k]);
      return id;
    }
    const r = await tx.inspectionInspector.create({ data: { ...data, createdByName: user.name } });
    await logEdit(tx, user, 'inspection_inspectors', r.id, 'created', null, `${agency}: ${name}`);
    return r.id;
  });
}

/** Data of one nomination for the print. */
export async function nominationForPrint(id: number) {
  const r = await prisma.inspectionNomination.findUnique({ where: { id } });
  if (!r || r.deletedAt) return null;
  const [order, call, insp] = await Promise.all([
    prisma.order.findUnique({ where: { id: r.orderId }, select: { poNumber: true, client: true, project: true } }),
    r.callId ? prisma.inspectionCall.findUnique({ where: { id: r.callId }, select: { callNo: true, callDate: true, proposedDate: true, place: true } }) : null,
    r.inspectorId ? prisma.inspectionInspector.findUnique({ where: { id: r.inspectorId } }) : null,
  ]);
  return { r, order, call, insp };
}
