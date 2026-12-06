import 'server-only';
import { Prisma, type AccLc } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { geminiConfigured, geminiMimeOf } from '@/lib/gemini';
import { accountsAiJson } from '@/lib/accounts/ai';
import { sha256 } from '@/lib/accounts/aiCache';
import { addDays } from '@/lib/accounts/dates';
import { looksLikeAccountNo, parseDaysList } from '@/lib/accounts/registers';
import {
  AMENDMENT_KINDS,
  AMENDMENT_OPEN,
  BG_LIVE,
  BG_TYPES,
  BILL_DRAWS,
  BILL_OPEN,
  LC_BILL_LABEL,
  amendmentNext,
  assertBgMove,
  assertBillMove,
  bankResponseOverdue,
  bgAlert,
  billAlerts,
  blocking,
  boeDueDate,
  buildChecklist,
  ceebuildName,
  docsAskedByLc,
  lcBalance,
  lcDispatchProblems,
  looksLikeLc,
  normName,
  normaliseLcRead,
  ordersNamedIn,
  presentationDeadline,
  ruleDiscrepancies,
  shouldBeDue,
  type Discrepancy,
  type LcTerms,
  type PackDocCode,
  type PackDocState,
} from '@/lib/accounts/lcbg';
import { queueItemDecision, submitForApproval } from '@/modules/controls/server/approvalQueue';
import { accSettings, dec, Form, logCreate, logEdit, orderIdFromPo, orderLabels, sNum, sText, today, ymd, type Settings } from './common';

// ACC-02 LC / BG documentation for the banker (Puja 02-12-2026). LC terms (AI read of the LC copy, cached by
// file hash; manual entry always possible), dispatch gate, LC bill pack + rule / AI discrepancy check, Puja's
// approval in the approval queue, banker mail (draft only), acknowledgement, bill tracking to realisation;
// BG request -> banker pack -> issue -> client -> 60/30/15 alerts -> release / cancellation; banker contacts,
// submissions log, escalation after N working days without bank response.

export const QUEUE_SOURCE = 'lcbg';
const asD = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00Z`) : null);
const n0 = (d: Prisma.Decimal | null | undefined) => dec(d) ?? 0;
const SYSTEM = { id: 0, username: 'system', name: 'LC / BG job (automatic)', role: 'User' as const };

/** Tables not migrated yet (P2021) = feature off, never a crash in dispatch / home. */
const notMigrated = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2021' || e.code === 'P2022');

export async function lcbgSettings(s?: Settings) {
  const x = s ?? (await accSettings());
  return {
    presentationDefault: sNum(x, 'LC_PRESENTATION_DAYS_DEFAULT', 21) ?? 21,
    presentationWarnDays: sNum(x, 'LC_PRESENTATION_WARN_DAYS', 5) ?? 5,
    acceptanceDays: sNum(x, 'LC_BOE_ACCEPT_DAYS', 7) ?? 7,
    maturityWarnDays: sNum(x, 'LC_MATURITY_WARN_DAYS', 7) ?? 7,
    bgAlertDays: parseDaysList(sText(x, 'BG_ALERT_DAYS', '60,30,15'), [60, 30, 15]),
    escalateWd: sNum(x, 'BANK_RESPONSE_ESCALATE_WD', 2) ?? 2,
    autoSend: (sNum(x, 'LCBG_MAIL_AUTO_SEND', 0) ?? 0) === 1,
    escalateTo: sText(x, 'LCBG_ESCALATE_TO', 'Puja Agarwal') ?? 'Puja Agarwal',
  };
}

export async function company() {
  const p = await prisma.companyProfile.findUnique({ where: { id: 1 } }).catch(() => null);
  return { name: ceebuildName(p?.legalName), address: p?.regAddress ?? p?.factoryAddress ?? null, gstin: p?.gstin ?? null, phone: p?.phone ?? null, email: p?.email ?? null };
}

async function store(prefix: string, file: File): Promise<{ key: string; name: string; bytes: Buffer }> {
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on this server.');
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > 20 * 1024 * 1024) throw new UserError('File is over 20 MB.');
  const key = await archiveFile(prefix, file.name, bytes, file.type || 'application/octet-stream');
  if (!key) throw new UserError('File could not be stored.');
  return { key, name: file.name, bytes };
}
const noAcct = (...xs: (string | null | undefined)[]) => {
  for (const x of xs) if (looksLikeAccountNo(x)) throw new UserError('Do not store bank account numbers – names / references only.');
};

// ================================================================== banker contacts
export async function listContacts() {
  const rows = await prisma.accBankerContact.findMany({ where: { deletedAt: null }, orderBy: [{ active: 'desc' }, { bank: 'asc' }] });
  return rows.map((r) => ({ id: r.id, bank: r.bank, branch: r.branch, rmName: r.rmName, email: r.email, phone: r.phone, remarks: r.remarks, active: r.active }));
}
export async function saveContact(f: Form, user: AuthUser) {
  const id = f.int('id');
  const data = { bank: f.req('bank', 'Bank', 80), branch: f.str('branch', 120), rmName: f.str('rmName', 120), email: f.str('email', 200), phone: f.str('phone', 40), remarks: f.str('remarks'), active: id ? f.bool('active') : true };
  noAcct(data.bank, data.branch, data.rmName, data.remarks);
  if (data.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) throw new UserError('Email is not valid.');
  if (id) {
    const old = await prisma.accBankerContact.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Contact not found.');
    await prisma.accBankerContact.update({ where: { id }, data });
    await logEdit('acc_banker_contacts', id, 'ALL_FIELDS', old, data, user);
    return id;
  }
  const r = await prisma.accBankerContact.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_banker_contacts', r.id, data, user);
  return r.id;
}
export async function deleteContact(f: Form, user: AuthUser) {
  const id = f.id('id');
  await prisma.accBankerContact.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit('acc_banker_contacts', id, 'deleted_at', null, new Date().toISOString(), user);
}

// ================================================================== LC terms
type LcRow = AccLc;
export const lcTerms = (r: LcRow): LcTerms => ({
  lcNo: r.lcNo,
  amount: dec(r.amount),
  tolerancePct: dec(r.tolerancePct),
  expiryDate: ymd(r.expiryDate),
  lastShipmentDate: ymd(r.lastShipmentDate),
  presentationDays: r.presentationDays,
  usanceDays: r.usanceDays,
  partialShipment: r.partialShipment,
  beneficiary: r.beneficiaryText,
  applicant: r.applicantText,
  documentsRequired: Array.isArray(r.documentsRequired) ? (r.documentsRequired as unknown[]).map(String) : [],
  specialClauses: r.specialClauses,
});

async function drawnOn(db: Pick<Prisma.TransactionClient, 'accLcBill'>, lcId: number, exceptBillId?: number) {
  const bills = await db.accLcBill.findMany({ where: { lcId, deletedAt: null, ...(exceptBillId ? { id: { not: exceptBillId } } : {}) }, select: { amount: true, state: true } });
  const drawing = bills.filter((b) => BILL_DRAWS(b.state));
  return { drawn: drawing.reduce((s, b) => s + n0(b.amount), 0), count: drawing.length };
}

export async function listLcs() {
  const t = today();
  const rows = await prisma.accLc.findMany({ where: { deletedAt: null }, orderBy: [{ status: 'asc' }, { expiryDate: 'asc' }] });
  const labels = await orderLabels(rows.map((r) => r.orderId));
  const amds = await prisma.accInstrumentAmendment.findMany({ where: { subjectType: 'LC', subjectId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'desc' } });
  const out = [];
  for (const r of rows) {
    const terms = lcTerms(r);
    const { drawn, count } = await drawnOn(prisma, r.id);
    const bal = lcBalance(terms, drawn);
    const problems = r.status === 'ACTIVE' ? lcDispatchProblems(terms, t, drawn) : [];
    out.push({
      id: r.id, instrumentId: r.instrumentId, orderId: r.orderId, po: r.orderId ? (labels.get(r.orderId)?.po ?? null) : null, client: r.orderId ? (labels.get(r.orderId)?.client ?? null) : null,
      ...terms, issuingBank: r.issuingBank, advisingBank: r.advisingBank, bankerContactId: r.bankerContactId, issueDate: ymd(r.issueDate),
      fileKey: r.fileKey, fileName: r.fileName, aiStatus: r.aiStatus, aiNote: r.aiNote, confirmedBy: r.confirmedByName, confirmedAt: r.confirmedAt?.toISOString() ?? null,
      status: r.status, remarks: r.remarks, drawn, bills: count, max: bal.max, balance: bal.balance, problems,
      asked: [...docsAskedByLc(terms.documentsRequired)],
      amendments: amds.filter((a) => a.subjectId === r.id).map((a) => ({ id: a.id, kind: a.kind, state: a.state, reason: a.reason, newExpiryDate: ymd(a.newExpiryDate), newLastShipment: ymd(a.newLastShipment), newAmount: dec(a.newAmount), receivedDate: ymd(a.receivedDate), open: AMENDMENT_OPEN(a.state), next: amendmentNext(a.state) })),
    });
  }
  return out;
}

/** The register row (acc_bank_instruments LC_RECEIVED) carries the LC for the banking register and the cash flow. */
async function syncLcInstrument(lcId: number, user: AuthUser) {
  const r = await prisma.accLc.findUniqueOrThrow({ where: { id: lcId } });
  const data = { kind: 'LC_RECEIVED', orderId: r.orderId, refNo: r.lcNo, bank: r.issuingBank, amount: r.amount ?? new Prisma.Decimal(0), issueDate: r.issueDate, expiryDate: r.expiryDate, status: r.status === 'ACTIVE' ? 'ACTIVE' : 'CLOSED', remarks: `LC checklist #${r.id} (Accounts › LC / BG)` };
  if (r.instrumentId) {
    await prisma.accBankInstrument.update({ where: { id: r.instrumentId }, data: { ...data, updatedAt: new Date() } });
    return r.instrumentId;
  }
  // An LC already in the register (Banking page, same ref) is linked, not copied twice.
  const existing = r.lcNo ? await prisma.accBankInstrument.findFirst({ where: { kind: 'LC_RECEIVED', refNo: r.lcNo, deletedAt: null } }) : null;
  const inst = existing ? await prisma.accBankInstrument.update({ where: { id: existing.id }, data: { ...data, updatedAt: new Date() } }) : await prisma.accBankInstrument.create({ data: { ...data, createdByName: user.name } });
  if (!existing) await logCreate('acc_bank_instruments', inst.id, { ...data, amount: dec(data.amount as Prisma.Decimal), from: `acc_lcs #${r.id}` }, user);
  await prisma.accLc.update({ where: { id: lcId }, data: { instrumentId: inst.id } });
  return inst.id;
}

function lcFormData(f: Form) {
  const docs = (f.str('documentsRequired', 8000) ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 40);
  const ps = f.str('partialShipment');
  return {
    lcNo: f.str('lcNo', 120),
    issuingBank: f.str('issuingBank', 120),
    advisingBank: f.str('advisingBank', 120),
    bankerContactId: f.int('bankerContactId'),
    amount: f.num('amount', 'Amount'),
    tolerancePct: f.num('tolerancePct', 'Tolerance %'),
    issueDate: f.date('issueDate'),
    expiryDate: f.date('expiryDate', 'Expiry'),
    lastShipmentDate: f.date('lastShipmentDate', 'Last shipment date'),
    presentationDays: f.int('presentationDays', 'Presentation period'),
    usanceDays: f.int('usanceDays', 'Usance'),
    partialShipment: ps === 'YES' ? true : ps === 'NO' ? false : null,
    beneficiaryText: f.str('beneficiaryText', 2000),
    applicantText: f.str('applicantText', 2000),
    documentsRequired: docs,
    specialClauses: f.str('specialClauses', 8000),
    remarks: f.str('remarks', 1000),
  };
}

/** Manual entry / correction of the LC checklist (always possible, AI or not). */
export async function saveLc(f: Form, user: AuthUser) {
  const id = f.int('id');
  const po = f.str('po', 120);
  const data = { ...lcFormData(f), orderId: po ? await orderIdFromPo(po) : null, status: f.oneOf('status', ['ACTIVE', 'CLOSED'] as const, 'ACTIVE') };
  noAcct(data.lcNo, data.issuingBank, data.advisingBank, data.remarks);
  if (data.tolerancePct !== null && (data.tolerancePct < 0 || data.tolerancePct > 50)) throw new UserError('Tolerance % looks wrong.');
  let lcId: number;
  if (id) {
    const old = await prisma.accLc.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('LC not found.');
    await prisma.accLc.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    await logEdit('acc_lcs', id, 'ALL_FIELDS', old, data, user);
    lcId = id;
  } else {
    const r = await prisma.accLc.create({ data: { ...data, aiStatus: 'MANUAL', createdByName: user.name } });
    await logCreate('acc_lcs', r.id, data, user);
    lcId = r.id;
  }
  if (f.bool('confirm')) await prisma.accLc.update({ where: { id: lcId }, data: { confirmedByName: user.name, confirmedAt: new Date() } });
  await syncLcInstrument(lcId, user);
  return lcId;
}

const LC_SCHEMA = {
  type: 'object',
  properties: {
    lcNo: { type: 'string' }, issuingBank: { type: 'string' }, advisingBank: { type: 'string' },
    amount: { type: 'number' }, tolerancePct: { type: 'number' },
    expiryDate: { type: 'string', description: 'YYYY-MM-DD' }, lastShipmentDate: { type: 'string', description: 'YYYY-MM-DD' },
    presentationDays: { type: 'number' }, usanceDays: { type: 'number' }, partialShipment: { type: 'string', description: 'ALLOWED or NOT ALLOWED' },
    beneficiary: { type: 'string', description: 'beneficiary name and address exactly as written' },
    applicant: { type: 'string', description: 'applicant name and address exactly as written' },
    documentsRequired: { type: 'array', items: { type: 'string' } },
    specialClauses: { type: 'string', description: 'additional conditions (47A / 46A remarks), verbatim' },
  },
};
const LC_PROMPT =
  'This is a Letter of Credit (inland or SWIFT MT700 / MT710). Read its terms exactly as written: LC number, issuing bank, advising bank, LC amount (number, INR), tolerance % (+/-), expiry date, last shipment date, presentation period in days, usance (tenor) days (0 for sight), partial shipment allowed or not, beneficiary and applicant names with addresses EXACTLY as written (keep spelling and punctuation), every document required (one line each, verbatim) and the additional / special conditions verbatim. Dates as YYYY-MM-DD. Leave a field empty when it is not in the document; never guess.';

/**
 * Upload the LC copy: stored in S3; the AI reads it once per file (cache by SHA-256 of the bytes – the same
 * copy is never read twice). Read values fill the empty checklist fields only; Accounts checks and confirms.
 */
export async function uploadLc(f: Form, user: AuthUser) {
  const file = f.file('file');
  if (!file) throw new UserError('Attach the LC copy (PDF / image).');
  const id = f.int('id');
  const st = await store('accounts/lc', file);
  const hash = sha256(st.bytes);
  const mime = geminiMimeOf(file.name);
  let read: ReturnType<typeof normaliseLcRead> | null = null;
  let aiStatus = 'MANUAL';
  let aiNote: string | null = null;
  if (!mime) aiNote = 'File type not readable by the AI – enter the terms by hand.';
  else if (!geminiConfigured()) aiNote = 'AI is not set up on this server – enter the terms by hand.';
  else {
    try {
      const r = await accountsAiJson<Record<string, unknown>>({ purpose: 'LC_READ', hash, files: [{ mimeType: mime, data: st.bytes, name: file.name }], prompt: LC_PROMPT, schema: LC_SCHEMA });
      read = normaliseLcRead(r.data);
      aiStatus = r.cached ? 'CACHED' : 'READ';
      aiNote = r.cached ? 'Same file read before – cached answer used (no AI call).' : `Read by ${r.model ?? 'AI'} – check every value against the LC copy and confirm.`;
    } catch (e) {
      aiStatus = 'FAILED';
      aiNote = `AI could not read the copy (${(e as Error).message.slice(0, 200)}) – enter the terms by hand.`;
    }
  }
  const fill = {
    lcNo: read?.lcNo ?? null, issuingBank: read?.issuingBank ?? null, advisingBank: read?.advisingBank ?? null,
    amount: read?.amount ?? null, tolerancePct: read?.tolerancePct ?? null, expiryDate: asD(read?.expiryDate), lastShipmentDate: asD(read?.lastShipmentDate),
    presentationDays: read?.presentationDays ?? null, usanceDays: read?.usanceDays ?? null, partialShipment: read?.partialShipment ?? null,
    beneficiaryText: read?.beneficiary ?? null, applicantText: read?.applicant ?? null, specialClauses: read?.specialClauses ?? null,
  };
  const fileData = { fileKey: st.key, fileName: file.name, fileHash: hash, aiStatus, aiRead: read ? (read as unknown as Prisma.InputJsonValue) : Prisma.JsonNull, aiNote, updatedAt: new Date() };
  let lcId: number;
  if (id) {
    const old = await prisma.accLc.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('LC not found.');
    // Only empty fields are filled; what Accounts typed stays.
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fill)) if (v !== null && (old as unknown as Record<string, unknown>)[k] === null) patch[k] = v;
    if (read?.documentsRequired?.length && !(old.documentsRequired as unknown[]).length) patch.documentsRequired = read.documentsRequired;
    await prisma.accLc.update({ where: { id }, data: { ...fileData, ...patch } });
    await logEdit('acc_lcs', id, 'LC_COPY', { fileKey: old.fileKey }, { fileKey: st.key, aiStatus, filled: Object.keys(patch) }, user);
    lcId = id;
  } else {
    const po = f.str('po', 120);
    const r = await prisma.accLc.create({ data: { ...fill, documentsRequired: read?.documentsRequired ?? [], orderId: po ? await orderIdFromPo(po) : null, ...fileData, createdByName: user.name } });
    await logCreate('acc_lcs', r.id, { from: 'LC copy upload', file: file.name, aiStatus }, user);
    lcId = r.id;
  }
  await syncLcInstrument(lcId, user);
  return lcId;
}

// ================================================================== LC copy from mail (Puja 06-12-2026)
/**
 * "LC copy AI auto read krega mail se and build in krega": n8n posts each attachment of an LC mail. First step is
 * always the AI read (once per file – cached by hash; the same file again is skipped). Not an LC = skipped, nothing
 * stored. Same LC no. already in the list = the copy is attached there (only empty fields filled); else a new LC.
 * The order is taken from the PO no. / saved order ref named in the mail subject or the LC text (one order only).
 * The LC stays unconfirmed until Accounts checks it against the copy – the manual upload on the LC screen stays as
 * the alternate way.
 */
export async function ingestLcMail(o: { name: string; bytes: Buffer; mimeType: string | null; subject: string | null; from: string | null; mailDate: string | null; mailId: string | null }, user: AuthUser) {
  if (!o.bytes.length) throw new UserError('Empty file.');
  if (o.bytes.length > 20 * 1024 * 1024) throw new UserError('File is over 20 MB.');
  const hash = sha256(o.bytes);
  const dup = await prisma.accLc.findFirst({ where: { fileHash: hash, deletedAt: null }, select: { id: true } });
  if (dup) return { status: 'DUPLICATE_FILE' as const, lcId: dup.id, note: 'Same LC copy already in the list – skipped.' };
  const mime = geminiMimeOf(o.name);
  if (!mime) return { status: 'SKIPPED' as const, lcId: null, note: `${o.name}: not a PDF / image – not read.` };
  const mailRef = `mail "${(o.subject ?? '').slice(0, 150)}"${o.from ? ` from ${o.from.slice(0, 120)}` : ''}${o.mailDate ? ` (${o.mailDate.slice(0, 10)})` : ''}`;
  let read: ReturnType<typeof normaliseLcRead> | null = null;
  let aiStatus = 'MANUAL';
  let aiNote: string;
  if (!geminiConfigured()) aiNote = `From ${mailRef}: AI is not set up – enter the terms by hand.`;
  else {
    try {
      const r = await accountsAiJson<Record<string, unknown>>({ purpose: 'LC_READ', hash, files: [{ mimeType: mime, data: o.bytes, name: o.name }], prompt: LC_PROMPT, schema: LC_SCHEMA });
      read = normaliseLcRead(r.data);
      aiStatus = r.cached ? 'CACHED' : 'READ';
      aiNote = `From ${mailRef}: read automatically by ${r.cached ? 'the cached AI answer' : (r.model ?? 'AI')} – check every value against the LC copy and confirm.`;
    } catch (e) {
      aiStatus = 'FAILED';
      aiNote = `From ${mailRef}: AI could not read the copy (${(e as Error).message.slice(0, 200)}) – enter the terms by hand.`;
    }
  }
  if (aiStatus !== 'FAILED' && read && !looksLikeLc(read)) return { status: 'NOT_LC' as const, lcId: null, note: `${o.name}: AI found no LC no. / amount + expiry – not an LC copy, nothing stored.` };

  // Order: PO no. / saved order ref named in the subject or the LC text (one order only).
  const [orders, aliases] = await Promise.all([
    prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } }),
    prisma.$queryRaw<{ order_id: number; alias: string }[]>(Prisma.sql`SELECT order_id, alias FROM order_ref_aliases`).catch(() => [] as { order_id: number; alias: string }[]),
  ]);
  const refs = new Map<number, (string | null)[]>(orders.map((x) => [x.id, [x.poNumber]]));
  for (const a of aliases) refs.get(a.order_id)?.push(a.alias);
  const text = [o.subject, read?.applicant, read?.beneficiary, read?.specialClauses, ...(read?.documentsRequired ?? [])].filter(Boolean).join(' \n ');
  const named = ordersNamedIn(text, [...refs].map(([id, r]) => ({ id, refs: r })));
  const orderId = named.length === 1 ? named[0] : null;
  const orderNote = named.length === 1 ? '' : named.length ? ` Several orders named (${named.length}) – pick the PO.` : ' No PO no. found in the mail / LC – pick the PO.';

  const file = new File([new Uint8Array(o.bytes)], o.name, { type: o.mimeType ?? mime });
  const st = await store('accounts/lc', file);
  const fill = {
    lcNo: read?.lcNo ?? null, issuingBank: read?.issuingBank ?? null, advisingBank: read?.advisingBank ?? null,
    amount: read?.amount ?? null, tolerancePct: read?.tolerancePct ?? null, expiryDate: asD(read?.expiryDate), lastShipmentDate: asD(read?.lastShipmentDate),
    presentationDays: read?.presentationDays ?? null, usanceDays: read?.usanceDays ?? null, partialShipment: read?.partialShipment ?? null,
    beneficiaryText: read?.beneficiary ?? null, applicantText: read?.applicant ?? null, specialClauses: read?.specialClauses ?? null,
  };
  const fileData = { fileKey: st.key, fileName: o.name, fileHash: hash, aiStatus, aiRead: read ? (read as unknown as Prisma.InputJsonValue) : Prisma.JsonNull, aiNote: `${aiNote}${orderNote}`.slice(0, 2000), updatedAt: new Date() };
  const same = fill.lcNo ? (await prisma.accLc.findMany({ where: { deletedAt: null, lcNo: { not: null } } })).find((x) => normName(x.lcNo) === normName(fill.lcNo)) : undefined;
  let lcId: number;
  let status: 'CREATED' | 'UPDATED';
  if (same) {
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fill)) if (v !== null && (same as unknown as Record<string, unknown>)[k] === null) patch[k] = v;
    if (read?.documentsRequired?.length && !(same.documentsRequired as unknown[]).length) patch.documentsRequired = read.documentsRequired;
    if (!same.orderId && orderId) patch.orderId = orderId;
    await prisma.accLc.update({ where: { id: same.id }, data: { ...fileData, ...patch } });
    await logEdit('acc_lcs', same.id, 'LC_COPY (mail)', { fileKey: same.fileKey }, { fileKey: st.key, aiStatus, filled: Object.keys(patch), mail: mailRef, mailId: o.mailId }, user);
    lcId = same.id;
    status = 'UPDATED';
  } else {
    const r = await prisma.accLc.create({ data: { ...fill, documentsRequired: read?.documentsRequired ?? [], orderId, ...fileData, createdByName: user.name } });
    await logCreate('acc_lcs', r.id, { from: 'LC mail (auto read)', file: o.name, aiStatus, mail: mailRef, mailId: o.mailId, orderId }, user);
    lcId = r.id;
    status = 'CREATED';
  }
  await syncLcInstrument(lcId, user);
  return { status, lcId, note: fileData.aiNote };
}

// ================================================================== dispatch gate (hooked into dispatch + vehicle assignment)
// The gate itself lives in ./lcbgGate (no heavy imports – called inside the dispatch transaction).

// ================================================================== amendments / extensions (LC and BG)
export async function requestAmendment(f: Form, user: AuthUser) {
  const subjectType = f.oneOf('subjectType', ['LC', 'BG'] as const);
  const subjectId = f.id('subjectId');
  const data = { subjectType, subjectId, kind: f.oneOf('kind', AMENDMENT_KINDS, 'EXTENSION'), reason: f.req('reason', 'Reason', 1000), newExpiryDate: f.date('newExpiryDate'), newLastShipment: f.date('newLastShipment'), newAmount: f.num('newAmount', 'New amount'), remarks: f.str('remarks') };
  const file = f.file('file');
  const letterKey = file ? (await store('accounts/amendments', file)).key : null;
  const r = await prisma.accInstrumentAmendment.create({ data: { ...data, letterKey, createdByName: user.name } });
  await logCreate('acc_instrument_amendments', r.id, data, user);
  return r.id;
}

export async function moveAmendment(f: Form, user: AuthUser) {
  const id = f.id('id');
  const to = f.req('to', 'Step', 40).toUpperCase();
  const a = await prisma.accInstrumentAmendment.findUnique({ where: { id } });
  if (!a) throw new UserError('Request not found.');
  if (!amendmentNext(a.state).includes(to)) throw new UserError(`Cannot move from ${a.state} to ${to}.`);
  const file = f.file('file');
  const key = file ? (await store('accounts/amendments', file)).key : null;
  const data: Prisma.AccInstrumentAmendmentUpdateInput = { state: to, updatedAt: new Date(), ...(f.str('remarks') ? { remarks: f.str('remarks') } : {}) };
  if (to === 'CLIENT_LETTER' && key) data.letterKey = key;
  if (to === 'RECEIVED') {
    data.receivedDate = f.date('receivedDate') ?? asD(today());
    if (key) data.amendedCopyKey = key;
    // Apply the amended terms (logged): LC expiry / last shipment / amount, BG expiry.
    if (a.subjectType === 'LC') {
      const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: a.subjectId } });
      const patch = { ...(a.newExpiryDate ? { expiryDate: a.newExpiryDate } : {}), ...(a.newLastShipment ? { lastShipmentDate: a.newLastShipment } : {}), ...(a.newAmount ? { amount: a.newAmount } : {}) };
      await prisma.accLc.update({ where: { id: lc.id }, data: { ...patch, updatedAt: new Date() } });
      await logEdit('acc_lcs', lc.id, 'AMENDMENT', { expiryDate: ymd(lc.expiryDate), lastShipmentDate: ymd(lc.lastShipmentDate), amount: dec(lc.amount) }, { amendment: id, ...patch }, user);
      await syncLcInstrument(lc.id, user);
    } else {
      const bg = await prisma.accBgRequest.findUniqueOrThrow({ where: { id: a.subjectId } });
      const patch = { ...(a.newExpiryDate ? { expiryDate: a.newExpiryDate } : {}), ...(a.newAmount ? { amount: a.newAmount } : {}), ...(key ? { bgCopyKey: key } : {}), alertsSent: [] };
      await prisma.accBgRequest.update({ where: { id: bg.id }, data: { ...patch, updatedAt: new Date() } });
      await logEdit('acc_bg_requests', bg.id, 'AMENDMENT', { expiryDate: ymd(bg.expiryDate), amount: dec(bg.amount) }, { amendment: id, expiryDate: ymd(a.newExpiryDate), amount: dec(a.newAmount) }, user);
      if (bg.instrumentId) await prisma.accBankInstrument.update({ where: { id: bg.instrumentId }, data: { ...(a.newExpiryDate ? { expiryDate: a.newExpiryDate } : {}), ...(a.newAmount ? { amount: a.newAmount } : {}), updatedAt: new Date() } });
      if (bg.orderSecurityId) await prisma.orderSecurity.update({ where: { id: bg.orderSecurityId }, data: { ...(a.newExpiryDate ? { expiryDate: a.newExpiryDate } : {}), ...(a.newAmount ? { amount: a.newAmount } : {}) } });
    }
  }
  if (to === 'WITH_BANK') await logSubmission({ subjectType: `${a.subjectType}_AMENDMENT`, subjectId: id, f, user, subject: `${a.kind} request`, body: `Please find our request for ${a.kind.toLowerCase()} (${a.reason ?? ''}).` });
  await prisma.accInstrumentAmendment.update({ where: { id }, data });
  await logEdit('acc_instrument_amendments', id, 'state', a.state, to, user);
}

// ================================================================== submissions log (mail draft only) + acknowledgement
async function logSubmission(o: { subjectType: string; subjectId: number; f: Form; user: AuthUser; subject: string; body: string; pendingDocs?: string[] }) {
  const s = await lcbgSettings();
  const channel = o.f.oneOf('channel', ['EMAIL', 'HAND'] as const, 'EMAIL');
  const contactId = o.f.int('bankerContactId');
  const contact = contactId ? await prisma.accBankerContact.findUnique({ where: { id: contactId } }) : null;
  const co = await company();
  const body = `${contact?.rmName ? `Dear ${contact.rmName},` : 'Dear Sir / Madam,'}\n\n${o.body}\n\nRegards,\nAccounts\n${co.name}`;
  // Auto-send stays OFF (LCBG_MAIL_AUTO_SEND): the app keeps a draft / "would send"; nothing is mailed from here.
  const mailStatus = channel === 'HAND' ? 'HAND_DELIVERED' : s.autoSend ? 'WOULD_SEND' : 'DRAFT';
  const r = await prisma.accBankSubmission.create({
    data: { subjectType: o.subjectType, subjectId: o.subjectId, bankerContactId: contact?.id ?? null, channel, mailTo: channel === 'EMAIL' ? (contact?.email ?? null) : null, mailSubject: `${co.name} – ${o.subject}`, mailBody: body, mailStatus, submittedOn: o.f.date('submittedOn') ?? asD(today())!, pendingDocs: o.pendingDocs ?? [], createdByName: o.user.name },
  });
  await logCreate('acc_bank_submissions', r.id, { subjectType: o.subjectType, subjectId: o.subjectId, channel, mailStatus }, o.user);
  return r.id;
}

export async function listSubmissions() {
  const s = await lcbgSettings();
  const t = today();
  const rows = await prisma.accBankSubmission.findMany({ orderBy: { id: 'desc' }, take: 300 });
  return rows.map((r) => ({
    id: r.id, subjectType: r.subjectType, subjectId: r.subjectId, bankerContactId: r.bankerContactId, channel: r.channel, mailTo: r.mailTo, mailSubject: r.mailSubject, mailBody: r.mailBody, mailStatus: r.mailStatus,
    submittedOn: ymd(r.submittedOn)!, ackKey: r.ackKey, ackOn: ymd(r.ackOn), respondedOn: ymd(r.respondedOn), responseNote: r.responseNote, escalatedOn: ymd(r.escalatedOn), pendingDocs: (r.pendingDocs as string[]) ?? [],
    overdue: bankResponseOverdue({ submittedOn: ymd(r.submittedOn), respondedOn: ymd(r.respondedOn), escalatedOn: null }, t, s.escalateWd),
  }));
}

/** Bank acknowledgement copy (counts as the bank's response) or a response note. */
export async function recordAck(f: Form, user: AuthUser) {
  const id = f.id('id');
  const old = await prisma.accBankSubmission.findUnique({ where: { id } });
  if (!old) throw new UserError('Submission not found.');
  const file = f.file('file');
  const key = file ? (await store('accounts/bank-ack', file)).key : null;
  const note = f.str('responseNote', 1000);
  if (!key && !note) throw new UserError('Attach the acknowledgement or write the bank response.');
  const on = f.date('ackOn') ?? asD(today())!;
  const data = { ...(key ? { ackKey: key, ackOn: on } : {}), respondedOn: old.respondedOn ?? on, ...(note ? { responseNote: note } : {}) };
  await prisma.accBankSubmission.update({ where: { id }, data });
  await logEdit('acc_bank_submissions', id, 'ack', { ackKey: old.ackKey, respondedOn: ymd(old.respondedOn) }, { ackKey: key, respondedOn: ymd(data.respondedOn), note }, user);
}

// ================================================================== LC bills
type Found = Partial<Record<PackDocCode, { source: string; ref?: string | null; fileKey?: string | null }>>;

/** Find the bill's documents in the app / S3 (dispatch register, invoice, packing list, QA DCC/MDCC, tracking POD) + uploads. */
async function findDocs(b: { orderId: number | null; dispatchId: number | null; invoiceId: number | null; docUploads: unknown }): Promise<Found> {
  const found: Found = {};
  const uploads = (b.docUploads ?? {}) as Record<string, { key: string; name: string }>;
  const d = b.dispatchId ? await prisma.dispatch.findUnique({ where: { id: b.dispatchId } }) : null;
  const inv = b.invoiceId ? await prisma.invoice.findUnique({ where: { id: b.invoiceId } }) : d ? await prisma.invoice.findFirst({ where: { dispatchId: d.id } }) : null;
  if (inv) found.INVOICE = { source: 'Invoice register', ref: inv.invoiceNo };
  else if (d?.invoiceNo) found.INVOICE = { source: 'Dispatch register', ref: d.invoiceNo };
  if (d?.lrNo) found.LR = { source: 'Dispatch register (no. – attach copy)', ref: d.lrNo };
  if (d?.ewayBillNo) found.EWAY = { source: 'Dispatch register (no. – attach copy)', ref: d.ewayBillNo };
  if (d) {
    const pl = await prisma.packingList.findFirst({ where: { dispatchId: d.id }, orderBy: { id: 'desc' } });
    if (pl) found.PACKING_LIST = { source: 'Packing list (app)', ref: pl.listNo };
    const tr = await prisma.dispatchTracking.findUnique({ where: { dispatchId: d.id } }).catch(() => null);
    if (tr?.deliveredOn) found.POD = { source: 'Dispatch tracking – delivered (attach signed POD)', ref: `Delivered ${ymd(tr.deliveredOn)}` };
  }
  if (b.orderId) {
    const dcc = await prisma.qaRecord.findMany({ where: { orderId: b.orderId, form: 'DISPATCH_CLEARANCE', voidedAt: null, fileKey: { not: null } }, orderBy: { id: 'desc' } });
    const hit = dcc.find((r) => r.lotType === 'CONSIGNMENT' && r.lotId === b.dispatchId) ?? dcc.find((r) => r.lotType === 'ORDER');
    if (hit) found.INSPECTION = { source: 'QA record F-08 (DCC / MDCC)', ref: hit.reportNo ?? hit.fileName, fileKey: hit.fileKey };
  }
  for (const [code, u] of Object.entries(uploads)) found[code as PackDocCode] = { source: 'Uploaded here', ref: u.name, fileKey: u.key };
  return found;
}

export async function createBill(f: Form, user: AuthUser) {
  const lcId = f.id('lcId', 'LC');
  const lc = await prisma.accLc.findUnique({ where: { id: lcId } });
  if (!lc || lc.deletedAt) throw new UserError('LC not found.');
  const dispatchId = f.int('dispatchId');
  const d = dispatchId ? await prisma.dispatch.findUnique({ where: { id: dispatchId } }) : null;
  if (dispatchId && (!d || (lc.orderId && d.orderId !== lc.orderId))) throw new UserError('That dispatch is not on this LC\'s order.');
  let invoiceId = f.int('invoiceId');
  const inv = invoiceId ? await prisma.invoice.findUnique({ where: { id: invoiceId } }) : d ? await prisma.invoice.findFirst({ where: { dispatchId: d.id } }) : null;
  invoiceId = inv?.id ?? null;
  const amount = f.num('amount', 'Bill amount') ?? (inv ? inv.totalAmount.toNumber() : null);
  if (!amount || amount <= 0) throw new UserError('Bill amount is needed (or link the invoice).');
  const n = (await prisma.accLcBill.count({ where: { lcId } })) + 1;
  const s = await lcbgSettings();
  const shipment = d ? ymd(d.dispatchDate) : ymd(f.date('shipmentDate'));
  const data = {
    lcId, orderId: lc.orderId ?? d?.orderId ?? null, dispatchId: d?.id ?? null, invoiceId, billNo: f.str('billNo', 60) ?? `LCB/${(lc.lcNo ?? `LC${lc.id}`).replace(/\s+/g, '')}/${n}`, amount,
    actualWeightBilling: f.bool('actualWeightBilling'), podRequired: f.bool('podRequired'), shipmentDate: asD(shipment), presentationDeadline: asD(presentationDeadline(shipment, lc.presentationDays, ymd(lc.expiryDate), s.presentationDefault)), remarks: f.str('remarks'),
  };
  const r = await prisma.accLcBill.create({ data: { ...data, createdByName: user.name } });
  await logCreate('acc_lc_bills', r.id, data, user);
  await compileBill(r.id, user);
  return r.id;
}

/** Auto-compile the pack checklist from the app's documents (missing = red). */
export async function compileBill(id: number, user: AuthUser) {
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  const found = await findDocs(b);
  const list = buildChecklist(found, { asked: docsAskedByLc(lcTerms(lc).documentsRequired), actualWeightBilling: b.actualWeightBilling, podRequired: b.podRequired }, (b.docTicks ?? {}) as Record<string, { lcNoShown?: boolean; signed?: boolean }>);
  await prisma.accLcBill.update({ where: { id }, data: { checklist: list as unknown as Prisma.InputJsonValue, updatedAt: new Date() } });
  await logEdit('acc_lc_bills', id, 'checklist', null, list.map((d) => `${d.code}:${d.status}`).join(' '), user);
  return list;
}

const editableBill = (state: string) => {
  if (!['DRAFT', 'DISCREPANCY'].includes(state)) throw new UserError('The pack can be changed only while preparing (or to fix a discrepancy).');
};

export async function uploadBillDoc(f: Form, user: AuthUser) {
  const id = f.id('id');
  const code = f.req('code', 'Document', 30).toUpperCase() as PackDocCode;
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  editableBill(b.state);
  const file = f.file('file');
  if (!file) throw new UserError('Attach the document.');
  const st = await store(`accounts/lc-bills/${id}`, file);
  const uploads = { ...((b.docUploads ?? {}) as Record<string, unknown>), [code]: { key: st.key, name: file.name } };
  await prisma.accLcBill.update({ where: { id }, data: { docUploads: uploads as Prisma.InputJsonValue, ruleCheck: Prisma.JsonNull, checkedAt: null } });
  await logEdit('acc_lc_bills', id, `doc_${code}`, null, st.key, user);
  await compileBill(id, user);
}

export async function tickBillDoc(f: Form, user: AuthUser) {
  const id = f.id('id');
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  editableBill(b.state);
  const ticks: Record<string, { lcNoShown: boolean; signed: boolean }> = {};
  for (const d of (b.checklist as unknown as PackDocState[]) ?? []) ticks[d.code] = { lcNoShown: f.bool(`lc_${d.code}`), signed: f.bool(`sg_${d.code}`) };
  const patch = { docTicks: ticks as Prisma.InputJsonValue, actualWeightBilling: f.bool('actualWeightBilling'), podRequired: f.bool('podRequired'), ruleCheck: Prisma.JsonNull, checkedAt: null };
  await prisma.accLcBill.update({ where: { id }, data: patch });
  await logEdit('acc_lc_bills', id, 'doc_ticks', b.docTicks, ticks, user);
  await compileBill(id, user);
}

const CLAUSE_SCHEMA = { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: { clause: { type: 'string' }, ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['clause', 'ok'] } } }, required: ['findings'] };

/**
 * Discrepancy check before submission: fixed rules first (names, amounts, dates, document list, LC no., signatures);
 * the AI only reads the LC's free-text special clauses against the pack facts – one lite call per pack, cached by the
 * hash of clauses + facts (a re-check with nothing changed costs nothing). AI down = a WARN line, never a pass.
 */
export async function checkBill(f: Form, user: AuthUser) {
  const id = f.id('id');
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  const list = await compileBill(id, user);
  const s = await lcbgSettings();
  const co = await company();
  const order = b.orderId ? await prisma.order.findUnique({ where: { id: b.orderId }, select: { client: true, poNumber: true } }) : null;
  const inv = b.invoiceId ? await prisma.invoice.findUnique({ where: { id: b.invoiceId } }) : null;
  const others = await drawnOn(prisma, lc.id, id);
  const terms = lcTerms(lc);
  const presentOn = f.date('presentOn') ? ymd(f.date('presentOn'))! : today();
  const facts = { billAmount: n0(b.amount), invoiceAmount: dec(inv?.totalAmount), beneficiaryOnDocs: co.name, applicantOnDocs: order?.client ?? null, shipmentDate: ymd(b.shipmentDate), presentOn, otherBillsDrawn: others.drawn, earlierBills: (await prisma.accLcBill.count({ where: { lcId: lc.id, deletedAt: null, state: { not: 'CANCELLED' }, id: { lt: id } } })) };
  const rules: Discrepancy[] = ruleDiscrepancies(terms, facts, list, s.presentationDefault);
  let ai: { findings: { clause: string; ok: boolean; note?: string }[]; cached: boolean; model: string | null } | null = null;
  let aiHash: string | null = null;
  if (terms.specialClauses?.trim()) {
    const packFacts = { lcNo: terms.lcNo, amount: facts.billAmount, invoice: inv?.invoiceNo ?? null, shipmentDate: facts.shipmentDate, presentOn, beneficiary: co.name, applicant: facts.applicantOnDocs, po: order?.poNumber ?? null, documents: list.filter((d) => d.required).map((d) => `${d.label}: ${d.status}${d.ref ? ` (${d.ref})` : ''}`) };
    aiHash = sha256(JSON.stringify({ c: terms.specialClauses, p: packFacts }));
    if (!geminiConfigured()) rules.push({ code: 'AI_CLAUSES', severity: 'WARN', text: 'Special clauses not AI-checked (AI not set up) – check them by hand.' });
    else {
      try {
        const r = await accountsAiJson<{ findings: { clause: string; ok: boolean; note?: string }[] }>({
          purpose: 'LC_PACK_CLAUSES',
          hash: aiHash,
          lite: true,
          prompt: `LC special clauses (verbatim):\n${terms.specialClauses}\n\nBill pack facts (JSON):\n${JSON.stringify(packFacts)}\n\nFor each special clause say whether the pack facts comply (ok true/false) with a one-line note. Only judge what the facts show; if a clause cannot be judged from the facts, ok=false and note "check by hand".`,
          schema: CLAUSE_SCHEMA,
        });
        ai = { findings: r.data.findings ?? [], cached: r.cached, model: r.model };
        for (const x of ai.findings) if (!x.ok) rules.push({ code: 'AI_CLAUSE', severity: 'WARN', text: `Clause "${x.clause.slice(0, 120)}": ${x.note ?? 'not met'} (AI)` });
      } catch (e) {
        rules.push({ code: 'AI_CLAUSES', severity: 'WARN', text: `Special clauses not AI-checked (${(e as Error).message.slice(0, 120)}) – check them by hand.` });
      }
    }
  }
  await prisma.accLcBill.update({ where: { id }, data: { ruleCheck: rules as unknown as Prisma.InputJsonValue, aiCheck: (ai ?? Prisma.JsonNull) as Prisma.InputJsonValue | typeof Prisma.JsonNull, aiHash, checkedAt: new Date() } });
  await logEdit('acc_lc_bills', id, 'discrepancy_check', null, { block: blocking(rules).length, warn: rules.length - blocking(rules).length, ai: ai ? (ai.cached ? 'cached' : 'called') : 'none' }, user);
  return rules;
}

async function setBillState(id: number, from: string, to: string, user: AuthUser, extra: Prisma.AccLcBillUpdateInput = {}) {
  const err = assertBillMove(from, to);
  if (err) throw new UserError(err);
  const n = await prisma.accLcBill.updateMany({ where: { id, state: from }, data: { ...(extra as Prisma.AccLcBillUpdateManyMutationInput), state: to, updatedAt: new Date() } });
  if (!n.count) throw new UserError('The bill was changed meanwhile – reload.');
  await logEdit('acc_lc_bills', id, 'state', from, to, user);
}

/** Puja approves in the approval queue (controls module). Only a checked pack without blocking discrepancies goes. */
export async function submitBill(f: Form, user: AuthUser) {
  const id = f.id('id');
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  if (!b.checkedAt || !b.ruleCheck) throw new UserError('Run the discrepancy check first.');
  const rules = b.ruleCheck as unknown as Discrepancy[];
  if (blocking(rules).length) throw new UserError(`Fix the discrepancies first: ${blocking(rules).map((d) => d.text).join(' ')}`);
  const q = await submitForApproval(
    { source: QUEUE_SOURCE, approvalType: 'LC_BILL_PACK', title: `LC bill pack ${b.billNo} – LC ${lc.lcNo ?? lc.id}`, detail: `Rs ${n0(b.amount).toLocaleString('en-IN')}; ${rules.length ? `${rules.length} warning(s): ${rules.map((r) => r.text).join(' ')}` : 'no discrepancies'}`, refTable: 'acc_lc_bills', refId: id, orderId: b.orderId, amount: n0(b.amount), href: `/accounts/lc-bg?tab=bills#bill-${id}` },
    user,
  );
  await setBillState(id, b.state, 'PENDING_APPROVAL', user, { approvalQueueId: q.id });
}

/** Read Puja's decisions from the approval queue (no applier needed): approved -> APPROVED, rejected -> back to DRAFT. */
export async function syncApprovals(user: AuthUser = SYSTEM) {
  let moved = 0;
  try {
    for (const b of await prisma.accLcBill.findMany({ where: { state: 'PENDING_APPROVAL', deletedAt: null } })) {
      const d = await queueItemDecision(QUEUE_SOURCE, 'acc_lc_bills', b.id);
      if (d?.status === 'APPROVED') await setBillState(b.id, 'PENDING_APPROVAL', 'APPROVED', { ...user, name: d.by ?? user.name });
      else if (d?.status === 'REJECTED') await setBillState(b.id, 'PENDING_APPROVAL', 'DRAFT', { ...user, name: d.by ?? user.name }, { remarks: `Returned by ${d.by ?? 'approver'}: ${d.remark ?? ''}`.slice(0, 1000) });
      else continue;
      moved++;
    }
    for (const g of await prisma.accBgRequest.findMany({ where: { state: 'PENDING_APPROVAL', deletedAt: null } })) {
      const d = await queueItemDecision(QUEUE_SOURCE, 'acc_bg_requests', g.id);
      if (d?.status === 'APPROVED') await setBgState(g.id, 'PENDING_APPROVAL', 'APPROVED', { ...user, name: d.by ?? user.name });
      else if (d?.status === 'REJECTED') await setBgState(g.id, 'PENDING_APPROVAL', 'DRAFT', { ...user, name: d.by ?? user.name }, { remarks: `Returned by ${d.by ?? 'approver'}: ${d.remark ?? ''}`.slice(0, 1000) });
      else continue;
      moved++;
    }
  } catch (e) {
    if (!notMigrated(e)) throw e;
  }
  return moved;
}

/** Send to the banker: mail draft (auto-send OFF) or hand delivery; logged with the pending documents. */
export async function sendBill(f: Form, user: AuthUser) {
  const id = f.id('id');
  await syncApprovals(user);
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  if (b.state !== 'APPROVED' && b.state !== 'DISCREPANCY') throw new UserError('Puja\'s approval is needed before the pack goes to the banker.');
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  const pending = ((b.checklist as unknown as PackDocState[]) ?? []).filter((d) => d.status === 'MISSING').map((d) => d.label);
  const reSub = b.state === 'DISCREPANCY';
  await logSubmission({ subjectType: 'LC_BILL', subjectId: id, f, user, pendingDocs: pending, subject: `${reSub ? 'Corrected documents' : 'Documents'} under LC ${lc.lcNo ?? ''} – bill ${b.billNo}`, body: `We submit herewith the documents under LC No. ${lc.lcNo ?? '-'} issued by ${lc.issuingBank ?? '-'} for Rs ${n0(b.amount).toLocaleString('en-IN')} (bill ${b.billNo}) for negotiation / acceptance as per the LC terms. Kindly acknowledge receipt.` });
  const on = f.date('submittedOn') ?? asD(today());
  await setBillState(id, b.state, reSub ? 'SCRUTINY' : 'SUBMITTED', user, reSub ? { scrutinyDate: on } : { submittedDate: on });
}

/** Tracking: scrutiny, discrepancy, accepted (BOE), due, realised / discounted. Acceptance creates the BOE in the register (cash flow). */
export async function moveBill(f: Form, user: AuthUser) {
  const id = f.id('id');
  const to = f.req('to', 'Step', 30).toUpperCase();
  const b = await prisma.accLcBill.findUniqueOrThrow({ where: { id } });
  const lc = await prisma.accLc.findUniqueOrThrow({ where: { id: b.lcId } });
  const on = f.date('date') ?? asD(today())!;
  const extra: Prisma.AccLcBillUpdateInput = {};
  if (to === 'SCRUTINY') extra.scrutinyDate = on;
  if (to === 'DISCREPANCY') {
    extra.discrepancyDate = on;
    extra.discrepancyNote = f.req('note', 'Discrepancy raised by the bank', 2000);
  }
  if (to === 'CANCELLED') extra.remarks = f.req('note', 'Reason', 1000);
  if (to === 'ACCEPTED') {
    const due = f.date('dueDate') ?? asD(boeDueDate(ymd(on), lc.usanceDays));
    extra.acceptedDate = on;
    extra.dueDate = due;
    // The BOE row in the banking register drives the 13-week cash flow (inflow on the due date; the order's receivable is not counted twice).
    const boe = await prisma.accBankInstrument.create({ data: { kind: 'BOE', parentId: lc.instrumentId, orderId: b.orderId, refNo: f.str('boeRef', 120) ?? b.billNo, bank: lc.issuingBank, amount: b.amount, issueDate: on, dueDate: due, status: 'ACCEPTED', boeStatus: 'ACCEPTED', remarks: `LC bill ${b.billNo} (Accounts › LC / BG)`, createdByName: user.name } });
    await logCreate('acc_bank_instruments', boe.id, { kind: 'BOE', bill: b.billNo, dueDate: ymd(due), amount: n0(b.amount) }, user);
    extra.boeInstrumentId = boe.id;
  }
  if (to === 'REALISED' || to === 'DISCOUNTED') {
    const amount = f.num('amount', 'Amount received') ?? n0(b.amount);
    const charges = to === 'DISCOUNTED' ? (f.num('charges', 'Discount charges') ?? 0) : 0;
    if (to === 'REALISED') {
      extra.realisedDate = on;
      extra.realisedAmount = amount;
    } else {
      extra.discountedDate = on;
      extra.discountCharges = charges;
      extra.realisedAmount = amount;
    }
    if (b.state !== 'DISCOUNTED') {
      // Receivables: the client's bill is settled by the bank – a collection against the invoice (mode LC).
      if (b.orderId) {
        const c = await prisma.collection.create({ data: { orderId: b.orderId, invoiceId: b.invoiceId, receiptDate: on, amount: amount + charges, mode: 'LC', reference: `${lc.lcNo ?? 'LC'} / ${b.billNo}`, remarks: to === 'DISCOUNTED' ? `LC bill discounted, charges Rs ${charges}` : 'LC bill realised', createdByName: user.name } });
        await logCreate('collections', c.id, { amount: amount + charges, mode: 'LC', bill: b.billNo }, user);
        extra.collectionId = c.id;
      }
      // Cash flow: the BOE leaves the forecast (funded); discounting charges go to bank charges of the order.
      if (b.boeInstrumentId) {
        await prisma.accBankInstrument.update({ where: { id: b.boeInstrumentId }, data: { status: 'FUNDED', boeStatus: 'PAID', fundDate: on, updatedAt: new Date() } });
        await logEdit('acc_bank_instruments', b.boeInstrumentId, 'status', 'ACCEPTED', 'FUNDED', user);
      }
      if (charges > 0) {
        const ch = await prisma.accBankCharge.create({ data: { chargeDate: on, instrumentId: b.boeInstrumentId, orderId: b.orderId, kind: 'BOE_DISCOUNT', amount: charges, narration: `LC bill ${b.billNo} discounted`, createdByName: user.name } });
        await logCreate('acc_bank_charges', ch.id, { charges, bill: b.billNo }, user);
      }
    }
  }
  await setBillState(id, b.state, to, user, extra);
}

export async function listBills() {
  const t = today();
  const s = await lcbgSettings();
  const rows = await prisma.accLcBill.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 300 });
  const lcs = new Map((await prisma.accLc.findMany({ where: { id: { in: rows.map((r) => r.lcId) } } })).map((l) => [l.id, l]));
  const invs = new Map((await prisma.invoice.findMany({ where: { id: { in: rows.map((r) => r.invoiceId).filter((x): x is number => !!x) } }, select: { id: true, invoiceNo: true } })).map((i) => [i.id, i.invoiceNo]));
  const subs = await prisma.accBankSubmission.findMany({ where: { subjectType: 'LC_BILL', subjectId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'desc' } });
  return rows.map((r) => {
    const lc = lcs.get(r.lcId);
    const state = shouldBeDue(r.state, ymd(r.dueDate), t, s.maturityWarnDays) ? 'DUE' : r.state;
    const endDate = ymd(r.realisedDate) ?? ymd(r.discountedDate);
    const start = ymd(r.submittedDate);
    return {
      id: r.id, lcId: r.lcId, lcNo: lc?.lcNo ?? null, billNo: r.billNo, orderId: r.orderId, dispatchId: r.dispatchId, invoiceId: r.invoiceId, invoiceNo: r.invoiceId ? (invs.get(r.invoiceId) ?? null) : null, amount: n0(r.amount),
      state, label: LC_BILL_LABEL[state as keyof typeof LC_BILL_LABEL] ?? state, open: BILL_OPEN(r.state), actualWeightBilling: r.actualWeightBilling, podRequired: r.podRequired,
      shipmentDate: ymd(r.shipmentDate), presentationDeadline: ymd(r.presentationDeadline), submittedDate: start, scrutinyDate: ymd(r.scrutinyDate), discrepancyDate: ymd(r.discrepancyDate), discrepancyNote: r.discrepancyNote,
      acceptedDate: ymd(r.acceptedDate), dueDate: ymd(r.dueDate), realisedDate: ymd(r.realisedDate), discountedDate: ymd(r.discountedDate), realisedAmount: dec(r.realisedAmount),
      daysPending: start && BILL_OPEN(r.state) ? Math.max(0, Math.round((Date.parse(`${t}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000)) : start && endDate ? Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) : null,
      checklist: (r.checklist as unknown as PackDocState[]) ?? [], ruleCheck: (r.ruleCheck as unknown as Discrepancy[] | null) ?? null, aiCheck: r.aiCheck as { findings: { clause: string; ok: boolean; note?: string }[]; cached: boolean } | null, checkedAt: r.checkedAt?.toISOString() ?? null,
      alerts: billAlerts({ state, presentationDeadline: ymd(r.presentationDeadline), submittedOn: start, dueDate: ymd(r.dueDate) }, t, s),
      remarks: r.remarks, submissions: subs.filter((x) => x.subjectId === r.id).map((x) => x.id),
    };
  });
}

/** Dispatches of LC orders without a bill yet (to start a pack). */
export async function billableDispatches() {
  const lcs = await prisma.accLc.findMany({ where: { deletedAt: null, status: 'ACTIVE', orderId: { not: null } }, select: { id: true, orderId: true, lcNo: true } });
  if (!lcs.length) return [];
  const billed = new Set((await prisma.accLcBill.findMany({ where: { deletedAt: null, state: { not: 'CANCELLED' }, dispatchId: { not: null } }, select: { dispatchId: true } })).map((b) => b.dispatchId));
  const ds = await prisma.dispatch.findMany({ where: { orderId: { in: lcs.map((l) => l.orderId!) } }, orderBy: { dispatchDate: 'desc' }, take: 200, select: { id: true, orderId: true, dispatchDate: true, invoiceNo: true, wtKg: true } });
  return ds.filter((d) => !billed.has(d.id)).map((d) => ({ id: d.id, lcId: lcs.find((l) => l.orderId === d.orderId)!.id, label: `#${d.id} ${ymd(d.dispatchDate)} ${d.invoiceNo ?? ''} ${d.wtKg ? `${d.wtKg.toNumber()} kg` : ''}` }));
}

// ================================================================== BG
async function setBgState(id: number, from: string, to: string, user: AuthUser, extra: Prisma.AccBgRequestUpdateInput = {}) {
  const err = assertBgMove(from, to);
  if (err) throw new UserError(err);
  const n = await prisma.accBgRequest.updateMany({ where: { id, state: from }, data: { ...(extra as Prisma.AccBgRequestUpdateManyMutationInput), state: to, updatedAt: new Date() } });
  if (!n.count) throw new UserError('The BG was changed meanwhile – reload.');
  await logEdit('acc_bg_requests', id, 'state', from, to, user);
}

export async function saveBgRequest(f: Form, user: AuthUser) {
  const id = f.int('id');
  const po = f.str('po', 120);
  const orderId = po ? await orderIdFromPo(po) : null;
  const data = {
    bgType: f.oneOf('bgType', BG_TYPES), orderId, amount: f.reqNum('amount', 'Amount'), validityDate: f.date('validityDate', 'Validity'), claimPeriodDays: f.int('claimPeriodDays', 'Claim period'),
    beneficiary: f.str('beneficiary', 300), purpose: f.str('purpose', 500), formatDocId: f.int('formatDocId'), poDocId: f.int('poDocId'), marginPct: f.num('marginPct', 'Margin %'), marginAmount: f.num('marginAmount', 'Margin'),
    limitNote: f.str('limitNote', 500), authorityNeeded: f.bool('authorityNeeded'), bankerContactId: f.int('bankerContactId'), remarks: f.str('remarks', 1000),
  };
  noAcct(data.beneficiary, data.purpose, data.limitNote, data.remarks);
  if (data.amount <= 0) throw new UserError('Amount must be above 0.');
  const file = f.file('formatFile');
  const fmt = file ? await store('accounts/bg-format', file) : null;
  const fileData = fmt ? { formatFileKey: fmt.key, formatFileName: file!.name } : {};
  if (id) {
    const old = await prisma.accBgRequest.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('BG request not found.');
    if (old.state !== 'DRAFT') throw new UserError('Only a request being prepared can be changed.');
    await prisma.accBgRequest.update({ where: { id }, data: { ...data, ...fileData, updatedAt: new Date() } });
    await logEdit('acc_bg_requests', id, 'ALL_FIELDS', old, data, user);
    return id;
  }
  const r = await prisma.accBgRequest.create({ data: { ...data, ...fileData, createdByName: user.name } });
  await logCreate('acc_bg_requests', r.id, data, user);
  return r.id;
}

/** Banker pack contents and what is missing (client format, PO / LOA, margin / limit, authority letter). */
export async function bgPackItems(g: { orderId: number | null; formatDocId: number | null; formatFileKey: string | null; poDocId: number | null; marginPct: unknown; marginAmount: unknown; limitNote: string | null; authorityNeeded: boolean }) {
  const docs = g.orderId ? await prisma.orderDocument.findMany({ where: { orderId: g.orderId }, select: { id: true, kind: true, fileName: true, s3Key: true } }) : [];
  const fmt = g.formatFileKey ? { key: g.formatFileKey } : g.formatDocId ? { key: docs.find((d) => d.id === g.formatDocId)?.s3Key ?? null } : null;
  const poDoc = g.poDocId ? docs.find((d) => d.id === g.poDocId) : docs.find((d) => d.kind === 'PO');
  return [
    { code: 'APPLICATION', label: 'Application letter (Ceebuild letterhead)', ok: true, fileKey: null as string | null, note: 'Made by the app' },
    { code: 'FORMAT', label: 'Client BG format', ok: !!fmt?.key, fileKey: fmt?.key ?? null, note: fmt?.key ? null : 'Attach the client\'s BG format (from the PO)' },
    { code: 'PO', label: 'PO / LOA copy', ok: !!poDoc?.s3Key, fileKey: poDoc?.s3Key ?? null, note: poDoc ? poDoc.fileName : 'No PO copy on the order' },
    { code: 'MARGIN', label: 'Margin / limit details', ok: g.marginPct !== null || g.marginAmount !== null || !!g.limitNote, fileKey: null, note: g.limitNote },
    { code: 'AUTHORITY', label: 'Board resolution / authority letter', ok: true, fileKey: null, note: g.authorityNeeded ? 'Made by the app (authority letter)' : 'Not needed' },
  ];
}

export async function submitBg(f: Form, user: AuthUser) {
  const id = f.id('id');
  const g = await prisma.accBgRequest.findUniqueOrThrow({ where: { id } });
  const missing = (await bgPackItems(g)).filter((x) => !x.ok);
  if (missing.length) throw new UserError(`Banker pack incomplete: ${missing.map((m) => m.label).join(', ')}.`);
  const labels = await orderLabels([g.orderId]);
  const q = await submitForApproval(
    { source: QUEUE_SOURCE, approvalType: 'BG_REQUEST', title: `${g.bgType} Rs ${n0(g.amount).toLocaleString('en-IN')} – ${g.beneficiary ?? ''}`, detail: `${g.purpose ?? ''} valid till ${ymd(g.validityDate) ?? '-'}${g.claimPeriodDays ? ` + ${g.claimPeriodDays} d claim` : ''}`, refTable: 'acc_bg_requests', refId: id, orderId: g.orderId, party: g.orderId ? (labels.get(g.orderId)?.client ?? null) : g.beneficiary, amount: n0(g.amount), href: `/accounts/lc-bg?tab=bg#bg-${id}` },
    user,
  );
  await setBgState(id, 'DRAFT', 'PENDING_APPROVAL', user, { approvalQueueId: q.id });
}

export async function moveBg(f: Form, user: AuthUser) {
  const id = f.id('id');
  const to = f.req('to', 'Step', 30).toUpperCase();
  await syncApprovals(user);
  const g = await prisma.accBgRequest.findUniqueOrThrow({ where: { id } });
  const on = f.date('date') ?? asD(today())!;
  const file = f.file('file');
  const extra: Prisma.AccBgRequestUpdateInput = {};
  if (to === 'SENT_TO_BANK') {
    if (g.state !== 'APPROVED') throw new UserError('Puja\'s approval is needed before the request goes to the banker.');
    await logSubmission({ subjectType: 'BG_REQUEST', subjectId: id, f, user, subject: `Request for ${g.bgType} Rs ${n0(g.amount).toLocaleString('en-IN')}`, body: `Please issue a ${g.bgType === 'EMD' ? 'bank guarantee towards EMD' : g.bgType === 'ABG' ? 'advance bank guarantee' : 'performance bank guarantee'} of Rs ${n0(g.amount).toLocaleString('en-IN')} in favour of ${g.beneficiary ?? '-'}, valid till ${ymd(g.validityDate) ?? '-'}${g.claimPeriodDays ? ` with a claim period of ${g.claimPeriodDays} days` : ''}, in the enclosed format. Our application, the PO / LOA copy and the margin details are enclosed.` });
  }
  if (to === 'ISSUED') {
    const bgNo = f.req('bgNo', 'BG no.', 120);
    noAcct(bgNo);
    const expiry = f.reqDate('expiryDate', 'BG expiry');
    const claim = f.date('claimExpiryDate') ?? (g.claimPeriodDays ? asD(addDays(ymd(expiry)!, g.claimPeriodDays)) : null);
    const copy = file ? (await store('accounts/bg-copy', file)).key : null;
    Object.assign(extra, { bgNo, issueDate: f.date('issueDate') ?? on, expiryDate: expiry, claimExpiryDate: claim, releaseDate: f.date('releaseDate') ?? claim ?? expiry, ...(copy ? { bgCopyKey: copy } : {}) });
    // Register + order: the issued BG goes into acc_bank_instruments and order_securities (Billing tab).
    const kind = g.bgType === 'EMD' ? 'BG' : g.bgType;
    let securityId: number | null = null;
    if (g.orderId && g.bgType !== 'EMD') {
      const sec = await prisma.orderSecurity.create({ data: { orderId: g.orderId, kind: g.bgType, refNo: bgNo, bank: g.bankerContactId ? ((await prisma.accBankerContact.findUnique({ where: { id: g.bankerContactId } }))?.bank ?? null) : null, amount: g.amount, issueDate: (extra.issueDate as Date) ?? on, expiryDate: expiry, status: 'ACTIVE', remarks: `BG request #${id} (Accounts › LC / BG)`, createdByName: user.name } });
      securityId = sec.id;
      await logCreate('order_securities', sec.id, { kind: g.bgType, bgNo, amount: n0(g.amount) }, user);
    }
    const inst = await prisma.accBankInstrument.create({ data: { kind, orderId: g.orderId, orderSecurityId: securityId, refNo: bgNo, counterparty: g.beneficiary, amount: g.amount, marginAmount: g.marginAmount, issueDate: (extra.issueDate as Date) ?? on, expiryDate: expiry, claimExpiryDate: claim, status: 'ACTIVE', remarks: `BG request #${id}`, createdByName: user.name } });
    await logCreate('acc_bank_instruments', inst.id, { kind, bgNo, amount: n0(g.amount), from: `acc_bg_requests #${id}` }, user);
    extra.instrumentId = inst.id;
    extra.orderSecurityId = securityId;
    // The banker issued the BG = the bank responded.
    await prisma.accBankSubmission.updateMany({ where: { subjectType: 'BG_REQUEST', subjectId: id, respondedOn: null }, data: { respondedOn: on, responseNote: `BG ${bgNo} issued` } });
  }
  if (to === 'SENT_TO_CLIENT') extra.sentToClientDate = on;
  if (to === 'RELEASE_REQUESTED') extra.remarks = `${g.remarks ?? ''}\nRelease letter asked from the client on ${ymd(on)}`.trim().slice(0, 1000);
  if (to === 'RETURNED_TO_BANK') {
    const letter = file ? (await store('accounts/bg-release', file)).key : g.releaseLetterKey;
    if (!letter) throw new UserError('Attach the client\'s release letter (it goes to the bank with the original BG).');
    extra.releaseLetterKey = letter;
    extra.returnedToBankDate = on;
    await logSubmission({ subjectType: 'BG_RELEASE', subjectId: id, f, user, subject: `Cancellation of BG ${g.bgNo ?? ''}`, body: `We return herewith the original BG No. ${g.bgNo ?? '-'} for Rs ${n0(g.amount).toLocaleString('en-IN')} with the beneficiary's release letter. Kindly cancel the guarantee and release the margin / limit.` });
  }
  if (to === 'CANCELLED_BY_BANK') {
    extra.cancelledDate = on;
    if (g.instrumentId) {
      await prisma.accBankInstrument.update({ where: { id: g.instrumentId }, data: { status: 'RELEASED', updatedAt: new Date() } });
      await logEdit('acc_bank_instruments', g.instrumentId, 'status', 'ACTIVE', 'RELEASED', user);
    }
    if (g.orderSecurityId) {
      await prisma.orderSecurity.update({ where: { id: g.orderSecurityId }, data: { status: 'RELEASED', releasedDate: on } });
      await logEdit('order_securities', g.orderSecurityId, 'status', 'ACTIVE', 'RELEASED', user);
    }
    await prisma.accBankSubmission.updateMany({ where: { subjectType: 'BG_RELEASE', subjectId: id, respondedOn: null }, data: { respondedOn: on, responseNote: 'BG cancelled, limit freed' } });
  }
  if (to === 'CANCELLED') extra.remarks = f.req('note', 'Reason', 1000);
  await setBgState(id, g.state, to, user, extra);
}

export async function listBgs() {
  const t = today();
  const s = await lcbgSettings();
  const rows = await prisma.accBgRequest.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 300 });
  const labels = await orderLabels(rows.map((r) => r.orderId));
  const amds = await prisma.accInstrumentAmendment.findMany({ where: { subjectType: 'BG', subjectId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'desc' } });
  const out = [];
  for (const r of rows) {
    out.push({
      id: r.id, bgType: r.bgType, orderId: r.orderId, po: r.orderId ? (labels.get(r.orderId)?.po ?? null) : null, client: r.orderId ? (labels.get(r.orderId)?.client ?? null) : null, amount: n0(r.amount),
      validityDate: ymd(r.validityDate), claimPeriodDays: r.claimPeriodDays, beneficiary: r.beneficiary, purpose: r.purpose, formatFileKey: r.formatFileKey, formatFileName: r.formatFileName, formatDocId: r.formatDocId, poDocId: r.poDocId,
      marginPct: dec(r.marginPct), marginAmount: dec(r.marginAmount), limitNote: r.limitNote, authorityNeeded: r.authorityNeeded, bankerContactId: r.bankerContactId, state: r.state,
      bgNo: r.bgNo, issueDate: ymd(r.issueDate), expiryDate: ymd(r.expiryDate), claimExpiryDate: ymd(r.claimExpiryDate), releaseDate: ymd(r.releaseDate), bgCopyKey: r.bgCopyKey, sentToClientDate: ymd(r.sentToClientDate),
      releaseLetterKey: r.releaseLetterKey, returnedToBankDate: ymd(r.returnedToBankDate), cancelledDate: ymd(r.cancelledDate), remarks: r.remarks, live: BG_LIVE(r.state),
      alert: bgAlert({ state: r.state, expiryDate: ymd(r.expiryDate), claimExpiryDate: ymd(r.claimExpiryDate), releaseDate: ymd(r.releaseDate) }, t, s.bgAlertDays),
      pack: await bgPackItems(r),
      amendments: amds.filter((a) => a.subjectId === r.id).map((a) => ({ id: a.id, kind: a.kind, state: a.state, reason: a.reason, newExpiryDate: ymd(a.newExpiryDate), newAmount: dec(a.newAmount), open: AMENDMENT_OPEN(a.state), next: amendmentNext(a.state) })),
    });
  }
  return out;
}

/** Order documents (PO copy, BG format) of an order, to pick in a BG request. */
export async function orderDocsFor(orderIds: (number | null)[]) {
  const ids = [...new Set(orderIds.filter((x): x is number => !!x))];
  if (!ids.length) return [];
  return prisma.orderDocument.findMany({ where: { orderId: { in: ids }, s3Key: { not: null } }, select: { id: true, orderId: true, kind: true, fileName: true }, orderBy: { id: 'desc' } });
}

// ================================================================== jobs (scheduler) + Home tile
/**
 * Called by the scheduler (n8n `/api/n8n/lcbg-jobs`, daily / hourly): approvals read from the queue, accepted bills
 * that fall due, bank submissions without response for N working days escalated to Puja (once), BG alerts
 * 60 / 30 / 15 days before expiry (once per threshold), BG release dates reached. Returns the lines to send –
 * the app itself sends nothing (auto-send OFF).
 */
export async function runLcBgJobs(o: { dryRun?: boolean; today?: string } = {}) {
  const t = o.today ?? today();
  const s = await lcbgSettings();
  const approvals = o.dryRun ? 0 : await syncApprovals(SYSTEM);
  const due: string[] = [];
  for (const b of await prisma.accLcBill.findMany({ where: { state: 'ACCEPTED', deletedAt: null } })) {
    if (!shouldBeDue(b.state, ymd(b.dueDate), t, s.maturityWarnDays)) continue;
    due.push(`${b.billNo} due ${ymd(b.dueDate)}`);
    if (!o.dryRun) await setBillState(b.id, 'ACCEPTED', 'DUE', SYSTEM);
  }
  const escalations: string[] = [];
  for (const x of await prisma.accBankSubmission.findMany({ where: { respondedOn: null, escalatedOn: null } })) {
    if (!bankResponseOverdue({ submittedOn: ymd(x.submittedOn), respondedOn: null, escalatedOn: null }, t, s.escalateWd)) continue;
    escalations.push(`No bank response since ${ymd(x.submittedOn)}: ${x.mailSubject ?? `${x.subjectType} #${x.subjectId}`} – to ${s.escalateTo}`);
    if (!o.dryRun) {
      await prisma.accBankSubmission.update({ where: { id: x.id }, data: { escalatedOn: asD(t) } });
      await logEdit('acc_bank_submissions', x.id, 'escalated_on', null, `${t} -> ${s.escalateTo}`, SYSTEM);
    }
  }
  const bgAlerts: string[] = [];
  const releases: string[] = [];
  for (const g of await prisma.accBgRequest.findMany({ where: { deletedAt: null, state: { in: ['ISSUED', 'SENT_TO_CLIENT', 'RELEASE_REQUESTED', 'RETURNED_TO_BANK'] } } })) {
    const a = bgAlert({ state: g.state, expiryDate: ymd(g.expiryDate), claimExpiryDate: ymd(g.claimExpiryDate), releaseDate: ymd(g.releaseDate) }, t, s.bgAlertDays);
    const sent = new Set((g.alertsSent as string[]) ?? []);
    const threshold = a.daysLeft === null ? null : a.daysLeft < 0 ? 'EXPIRED' : [...s.bgAlertDays].sort((x, y) => x - y).find((d) => a.daysLeft! <= d);
    if (threshold !== null && threshold !== undefined && !sent.has(String(threshold))) {
      bgAlerts.push(`${g.bgType} ${g.bgNo ?? `#${g.id}`} Rs ${n0(g.amount).toLocaleString('en-IN')}: ${a.text}`);
      if (!o.dryRun) await prisma.accBgRequest.update({ where: { id: g.id }, data: { alertsSent: [...sent, String(threshold)] } });
    }
    if (a.releaseDue && !sent.has('RELEASE')) {
      releases.push(`${g.bgType} ${g.bgNo ?? `#${g.id}`}: release date ${ymd(g.releaseDate)} reached – ask ${g.beneficiary ?? 'the client'} for the release letter`);
      if (!o.dryRun) await prisma.accBgRequest.update({ where: { id: g.id }, data: { alertsSent: [...sent, 'RELEASE'] } });
    }
  }
  return { today: t, approvalsSynced: approvals, due, escalations, bgAlerts, releases, autoSend: s.autoSend, sent: false };
}

/** Puja Home tile: LC bills / BG actions due. Null when nothing is due or the tables are not migrated. */
export async function lcBgActionsDue(): Promise<{ bills: number; bgs: number; escalations: number; approvals: number; lines: string[] } | null> {
  try {
    const [bills, bgs, subs] = await Promise.all([listBills(), listBgs(), listSubmissions()]);
    const billLines = bills.filter((b) => b.open && b.alerts.some((a) => a.level === 'red' || a.code !== 'BOE_ACCEPTANCE'));
    const bgLines = bgs.filter((g) => g.alert.level === 'red' || g.alert.level === 'amber');
    const esc = subs.filter((x) => x.overdue || (x.escalatedOn && !x.respondedOn));
    const approvals = bills.filter((b) => b.state === 'PENDING_APPROVAL').length + bgs.filter((g) => g.state === 'PENDING_APPROVAL').length;
    if (!billLines.length && !bgLines.length && !esc.length && !approvals) return null;
    const lines = [...billLines.map((b) => `${b.billNo}: ${b.alerts.map((a) => a.text).join('; ')}`), ...bgLines.map((g) => `${g.bgType} ${g.bgNo ?? `#${g.id}`}: ${g.alert.text}`), ...esc.map((x) => `No bank response: ${x.mailSubject ?? x.subjectType}`)];
    return { bills: billLines.length, bgs: bgLines.length, escalations: esc.length, approvals, lines };
  } catch (e) {
    if (notMigrated(e)) return null;
    throw e;
  }
}
