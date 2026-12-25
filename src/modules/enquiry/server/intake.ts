import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { allItemsDate, stepDays, type Step, type StepDates } from '@/lib/enquiry/tracker';
import { probeLimit } from '@/lib/ai/budget';
import { readAiServiceStatus } from '@/lib/ai/serviceStatusDb';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getGeminiModel, parseGeminiAnswer } from '@/lib/gemini';
import { recentCeebuildThreads, type MailThread } from '@/lib/mailDb';
import { missedMails, missedMailsText, type MissedMail } from '@/lib/mailCoverage';
import { countsAsFail } from '@/lib/po/threadHandled';
import { lockDocketNumbers, nextDocketNumber, isUniqueViolation } from '@/lib/docketNumber';
import { differentEnquiryNo } from '@/lib/enquiry/offerQueue';
import { autoCostEnquiry, itemKey } from './autoCost';
import { detectFinish } from '@/lib/finish';
import { classifyMail, enquiryCandidate, enquiryNoKey, MAIL_CLASSES, partyKey, type MailClass } from '@/lib/enquiry/classify';
import { isMailbox, MAILBOXES, messageIdKey, sameEnquiryMail, subjectKey, threadRefFor, type Mailbox } from '@/lib/enquiry/mailboxes';

// Rev 2 §2 stage 1 (E1-E3, E6 tracker): n8n lists new mails of info@ that look like enquiries
// (mail archive search), reads each with Gemini (same paid key as PO intake) and posts the answer
// here. An ENQUIRY creates a docket with its items (or links to the docket that already exists for
// the same party / enquiry no. within 60 days); anything else is recorded so it is not read again.
// Stage 2 (E4-E5: BOM, costing, draft offer + reply, escalations) builds on these rows.

const S = { type: 'STRING', nullable: true } as const;

export const ENQUIRY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    mailClass: { type: 'STRING', enum: [...MAIL_CLASSES] },
    party: S,
    partyAddress: S,
    contactName: S,
    contactEmail: S,
    contactPhone: S,
    project: S,
    utility: S,
    billingState: S,
    deliveryState: S,
    deliveryLocation: S,
    enquiryNo: S,
    enquiryDate: S,
    dueDate: S,
    tender: { type: 'BOOLEAN' },
    terms: S,
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { description: { type: 'STRING' }, unit: S, qty: S, note: S, ourItem: S, libraryType: S }, required: ['description'] } },
    documents: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, type: { type: 'STRING', enum: ['BOQ', 'BOM', 'DRAWING', 'GTP', 'SPECIFICATION', 'OFFER', 'OTHER'] } }, required: ['name', 'type'] } },
    notes: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['mailClass', 'items', 'documents', 'notes'],
};

export function enquiryPrompt(today: string, ourItems: string[] = [], libraryTypes: string[] = [], mailbox: Mailbox = 'ceebuild') {
  const where =
    mailbox === 'puja'
      ? `in the mailbox of PUJA AGARWAL (${MAILBOXES.puja.address}), GM of LASER POWER & INFRA LIMITED and of CEEBUILD COMPANY. An enquiry for the
products below counts as an enquiry to Ceebuild whichever company it was addressed to. Puja's own forwards are not the party.
The company is CEEBUILD COMPANY`
      : `received by CEEBUILD COMPANY (${MAILBOXES.ceebuild.address})`;
  return `You are reading a mail thread ${where}, a maker of galvanised steel
fabricated structures for power distribution / transmission (cross arms, channels, clamps, earthing, fencing, stay sets ...).
Its group company is LASER POWER & INFRA LIMITED. Attached documents (BOQ, drawings, GTP, specifications) may be scanned: read
them by OCR. Today is ${today}. Return JSON matching the schema.

mailClass: ENQUIRY = someone asks Ceebuild for a price / offer / quotation / bid (RFQ, BOQ to quote, tender or GeM bid, "best
offer", "requirement" with quantities) - including enquiries forwarded internally (e.g. Laser's purchase or management team
forwarding their project's requirement to Ceebuild: then the party is LASER POWER & INFRA LTD. and the utility / project is the
end client). NOT an enquiry: Laser's or Ceebuild's own purchase enquiries to OTHER suppliers (cables, conductors, wires,
pipes ... asked from vendors, with Ceebuild only copied or forwarding) - that is OTHER. PO = a purchase / work order or LOA. AMENDMENT = a revised BOQ / corrigendum / amendment to an earlier enquiry or
order. CLARIFICATION = questions or answers about an earlier enquiry or offer. OTHER = anything else, including OUR OWN offers
and quotations sent out by Ceebuild / Laser on their own, invoices, payments, internal mails.
Classify the THREAD by the request that started it: a customer's RFQ / enquiry followed by our offer or our questions in
later messages is still an ENQUIRY (read party, items and terms from the customer's request).

For an ENQUIRY (else leave the fields null and items empty):
- party = the organisation asking for the price (never Ceebuild; Laser only when Laser itself is the buyer). partyAddress.
- contactName / contactEmail / contactPhone = the customer's own person (signature of the enquiring mail) - NEVER our people
  (anyone @ceebuildcompany.com, and Laser people unless Laser is the buyer).
- project, utility (end client / DISCOM, e.g. KESCo, SBPDCL, JSW Mahanadi), billingState (party's state), deliveryState and
  deliveryLocation (site / store), enquiryNo, enquiryDate and dueDate (bid / reply due date) as dd-mm-yyyy.
- tender = true for a tender / GeM / e-procurement bid, false for a direct purchase enquiry.
- terms = the terms asked, one line: price basis (ex-works / FOR / DAP), taxes, freight, delivery period, payment, LD.
- items = every line of the BOQ / requirement: description as printed (short form ok), unit as printed (Sqm, Set, Nos, Kg,
  MT, Km), qty, note (e.g. "mesh 50x50 for 7.08"). Skip total rows. Do not invent lines.
  ourItem = the one of OUR ITEM NAMES below that the line is (exactly as written there), else null.
  libraryType = the one of APPROVED DRAWING TYPES below that is the same structure (same voltage, pole type and
  arrangement), exactly as written there, else null. Only when it is clearly the same structure.
- documents = one entry per attached document (name exactly as in "Document n: name"): BOQ, BOM, DRAWING, GTP,
  SPECIFICATION, OFFER (our own) or OTHER.
- notes = anything the costing team must know (options asked, galvanised vs painted, drawings still to come, open queries).

OUR ITEM NAMES: ${ourItems.join(' | ') || '(none)'}
APPROVED DRAWING TYPES: ${libraryTypes.join(' | ') || '(none)'}`;
}

/** Our item names in use and the approved drawing types, for the AI to map enquiry lines onto. */
export async function mappingLists() {
  const [names, types] = await Promise.all([
    prisma.itemTable.groupBy({ by: ['ourItemName'], where: { ourItemName: { not: null } }, _count: true, orderBy: { _count: { ourItemName: 'desc' } }, take: 30 }),
    prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { itemType: true }, distinct: ['itemType'] }),
  ]);
  return {
    ourItems: names.map((n) => String(n.ourItemName ?? '').trim()).filter((n) => n && n.toUpperCase() !== 'OTHERS'),
    libraryTypes: types.map((t) => t.itemType).filter(Boolean),
  };
}

export async function enquiryRequestSpec(mailbox: Mailbox = 'ceebuild') {
  const { ourItems, libraryTypes } = await mappingLists();
  return { model: getGeminiModel(), prompt: enquiryPrompt(new Date().toISOString().slice(0, 10), ourItems, libraryTypes, mailbox), schema: ENQUIRY_SCHEMA };
}

export const threadRef = (threadId: string) => `thread:${threadId}`;
const MAX_FAILS = 3;
const OWN_SENDER = /@ceebuildcompany\.com/i;

/** Threads already handled (any status but FAILED, or FAILED 3 times). */
async function handledThreads(ids: string[], mailbox: Mailbox = 'ceebuild') {
  if (!ids.length) return new Set<string>();
  const prefix = MAILBOXES[mailbox].refPrefix;
  const rows = await prisma.enquiryIntake.findMany({ where: { threadRef: { in: ids.map((id) => threadRefFor(mailbox, id)) } }, select: { threadRef: true, status: true, error: true } });
  const fails = new Map<string, number>();
  const done = new Set<string>();
  for (const r of rows) {
    const id = r.threadRef.slice(prefix.length);
    if (r.status === 'FAILED') {
      if (countsAsFail(r)) fails.set(id, (fails.get(id) ?? 0) + 1);
    }
    else done.add(id);
  }
  for (const [id, n] of fails) if (n >= MAX_FAILS) done.add(id);
  return done;
}

const forN8n = (t: MailThread, cls: MailClass) => ({
  threadId: t.threadId,
  subject: t.subject,
  sender: t.sender,
  date: t.date,
  preClass: cls,
  mailText: t.text.slice(0, 8000),
  files: t.files
    .filter((f) => f.kind !== 'SKIP' && f.driveId)
    .slice(0, 12)
    .map((f) => ({ name: f.name, driveId: f.driveId, kind: f.kind, link: f.link })),
});

/** An earlier enquiry row (other mailbox, or another thread of the same mail) this mail duplicates, or null. */
async function crossMailboxDuplicate(mailbox: Mailbox, messageId: string | null, sKey: string | null, mailDate: Date | null) {
  if (!messageId && !sKey) return null;
  const from = mailDate ? new Date(mailDate.getTime() - 3 * 86400_000) : null;
  const to = mailDate ? new Date(mailDate.getTime() + 3 * 86400_000) : null;
  const rows = await prisma
    .$queryRaw<{ id: number; mailbox: string | null; message_id: string | null; subject_key: string | null; mail_date: Date | null; status: string; docket_id: number | null; docket_no: string | null }[]>(Prisma.sql`
      SELECT id, mailbox, message_id, subject_key, mail_date, status, docket_id, docket_no FROM enquiry_intakes
      WHERE status NOT IN ('FAILED', 'DUPLICATE') AND (${messageId ? Prisma.sql`message_id = ${messageId}` : Prisma.sql`false`}
        OR ${sKey && from && to ? Prisma.sql`(subject_key = ${sKey} AND mail_date BETWEEN ${from} AND ${to})` : Prisma.sql`false`})
      ORDER BY id LIMIT 5`)
    .catch(() => []);
  return rows.find((r) => sameEnquiryMail({ mailbox, messageId, subjectKey: sKey, mailDate }, { mailbox: r.mailbox, messageId: r.message_id, subjectKey: r.subject_key, mailDate: r.mail_date })) ?? null;
}

/**
 * For n8n reading Puja's mailbox (or any second mailbox): which of these threads to read with the AI – not handled yet
 * and not the same enquiry already recorded from the other mailbox – with the prompt / schema / model.
 */
export async function checkEnquiryThreads(mailboxRaw: unknown, threads: { threadId?: string; messageId?: string | null; subject?: string | null; date?: string | null }[]) {
  const mailbox: Mailbox = isMailbox(mailboxRaw) ? mailboxRaw : 'ceebuild';
  const ids = threads.map((t) => String(t.threadId ?? '').trim()).filter((id) => /^[0-9a-zA-Z_-]{6,64}$/.test(id));
  const done = await handledThreads(ids, mailbox);
  const toRead: string[] = [];
  const skipped: { threadId: string; reason: string }[] = [];
  for (const t of threads) {
    const id = String(t.threadId ?? '').trim();
    if (!ids.includes(id)) continue;
    if (done.has(id)) {
      skipped.push({ threadId: id, reason: 'already read' });
      continue;
    }
    const d = t.date ? new Date(String(t.date).replace(' ', 'T')) : null;
    const dup = await crossMailboxDuplicate(mailbox, messageIdKey(t.messageId), subjectKey(t.subject), d && !Number.isNaN(d.getTime()) ? d : null);
    if (dup) skipped.push({ threadId: id, reason: `same enquiry already recorded (#${dup.id}${dup.docket_no ? `, ${dup.docket_no}` : ''})` });
    else toRead.push(id);
  }
  return { ...(await enquiryRequestSpec(mailbox)), mailbox, toRead, skipped };
}

/** For n8n: mails of the last `days` days that look like enquiries and were not read yet (oldest first). */
export async function n8nEnquiryMails(days: number, wanted: number, backfill = false) {
  const limit = probeLimit((await readAiServiceStatus()).down, wanted);
  const since = Date.now() - days * 86400000;
  // Every Ceebuild thread of the period, WITH OR WITHOUT attachments: many enquiries carry the BOQ in
  // the mail text only ("Tender Enquiry for Earthmat ...", "Require 33 KV line material").
  const cands = (await recentCeebuildThreads(days))
    .filter((t) => t.date && new Date(t.date.replace(' ', 'T') + '+05:30').getTime() >= since)
    .filter((t) => enquiryCandidate(t.subject, t.sender, t.files.map((f) => f.name).join(', ')))
    // Our own quotation mails ("Quotation CEE-000534 ...") are not enquiries. A customer's RFQ thread whose
    // latest message is our reply still is (the archive shows the latest sender).
    .filter((t) => !(OWN_SENDER.test(t.sender ?? '') && /CEE-?\d{4,}/i.test(t.subject ?? '') && !/\b(rfq|enquiry|inquiry|boq)\b/i.test(t.subject ?? '')))
    .map((t) => ({ t, cls: classifyMail(t.subject, t.text) }))
    .filter((x) => x.cls === 'ENQUIRY' || x.cls === 'AMENDMENT' || x.cls === 'CLARIFICATION');
  // Puja 24-12-2026 (urgent enquiry): exec_settings ENQUIRY_FORCE_MATCH words – such threads go first, whatever the classifier says.
  const ex = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  const force = String(ex.ENQUIRY_FORCE_MATCH ?? '').split(/[,;]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (force.length) {
    const all = await recentCeebuildThreads(days).catch(() => [] as MailThread[]);
    const forced = all.filter((t) => force.some((w) => `${t.subject ?? ''} ${t.sender ?? ''} ${t.text}`.toLowerCase().includes(w)) && !cands.some((c) => c.t.threadId === t.threadId));
    cands.unshift(...forced.map((t) => ({ t, cls: 'ENQUIRY' as MailClass })));
  }
  const done = await handledThreads(cands.map((c) => c.t.threadId));
  const isForced = (t: MailThread) => force.some((w) => `${t.subject ?? ''} ${t.sender ?? ''} ${t.text}`.toLowerCase().includes(w));
  // Puja 25-12-2026: order by enquiry kind (purchase > tender > rest, settings), oldest first within a kind – never by party.
  void isForced;
  const { enquiryKind, kindRank } = await import('@/lib/enquiry/priority');
  const rank = (t: MailThread) => kindRank(enquiryKind(t.subject, t.text, t.sender), ex);
  const fresh = cands.filter((c) => !done.has(c.t.threadId)).sort((a, b) => rank(a.t) - rank(b.t) || String(a.t.date).localeCompare(String(b.t.date)));
  // Same enquiry already recorded from Puja's mailbox: not read again (one enquiry per unique thread, user 05-12-2026).
  const keep: typeof fresh = [];
  for (const c of fresh) {
    if (keep.length >= limit) break;
    const d = c.t.date ? new Date(c.t.date.replace(' ', 'T') + '+05:30') : null;
    if (await crossMailboxDuplicate('ceebuild', null, subjectKey(c.t.subject), d && !Number.isNaN(d.getTime()) ? d : null)) continue;
    keep.push(c);
  }
  const mails = keep.map((c) => forN8n(c.t, c.cls));
  return { ...(await enquiryRequestSpec()), backfill, candidates: cands.length, mails };
}

interface RawEnquiry {
  mailClass?: string;
  party?: string | null;
  partyAddress?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  project?: string | null;
  utility?: string | null;
  billingState?: string | null;
  deliveryState?: string | null;
  deliveryLocation?: string | null;
  enquiryNo?: string | null;
  enquiryDate?: string | null;
  dueDate?: string | null;
  tender?: boolean;
  terms?: string | null;
  items?: { description?: string; unit?: string | null; qty?: string | null; note?: string | null; ourItem?: string | null; libraryType?: string | null }[];
  documents?: { name?: string; type?: string }[];
  notes?: string[];
}

export interface N8nEnquiryPayload {
  threadId?: string;
  /** ceebuild (default) | puja – which mailbox the thread is from. */
  mailbox?: string | null;
  /** Message-ID header of the thread's first message (cross-mailbox duplicate check). */
  messageId?: string | null;
  subject?: string | null;
  sender?: string | null;
  date?: string | null;
  files?: { name?: string; kind?: string; link?: string | null; error?: string | null }[];
  gemini?: { status?: number; text?: string } | null;
  model?: string | null;
  note?: string | null;
  /** 90-day backfill: an enquiry with no docket is listed (BACKLOG), no docket is created. */
  backfill?: boolean;
}

const str = (v: unknown, n = 300) => {
  const s = String(v ?? '').trim();
  return s && s.toLowerCase() !== 'null' ? s.slice(0, n) : null;
};
/** dd-mm-yyyy / yyyy-mm-dd / "18 Sep 2026" -> Date (UTC midnight) or null. */
function dateOf(v: unknown): Date | null {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return new Date(Date.UTC(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]));
  const d = new Date(s);
  return s && !Number.isNaN(d.getTime()) ? new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) : null;
}
const qtyOf = (v: unknown) => {
  const m = String(v ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? m[0] : null;
};

/** Docket of the same party (and enquiry no. / utility when known) made from 60 days before the mail on. */
const stateKey = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '') || null;

/**
 * The docket this mail belongs to, or null. In order: the enquiry no. (earlier intake, or in a docket's
 * attachment names, e.g. the JSW RFQ no. in its PDF name); same party + same utility; the only docket
 * of that utility; same party + same delivery state; the party's only docket. Window: dockets made
 * from 60 days before the mail on.
 */
/** Open order this enquiry mail is really a request on (see src/lib/enquiry/orderRequest.ts). */
async function orderRequestFor(e: RawEnquiry, subject: string | null) {
  const { orderRequestMatch } = await import('@/lib/enquiry/orderRequest');
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true, project: true, docketNo: true } });
  const x = e as unknown as { project?: string | null; notes?: string[] | null; terms?: string | null; items?: { qty?: unknown }[] | null };
  return orderRequestMatch(
    { party: e.party ?? null, project: x.project ?? null, enquiryNo: e.enquiryNo ?? null, subject, text: [...(x.notes ?? []), x.terms ?? ''].join(' '), items: (x.items ?? []).map((i) => ({ qty: i?.qty })) },
    orders,
  );
}

async function existingDocket(e: RawEnquiry, mailDate: Date | null, subject: string | null, excludeIntakeId?: number, mail?: { sender: string | null; kind: string }) {
  const from = new Date((mailDate ?? new Date()).getTime() - 60 * 86400000);
  const dockets = await prisma.dockerPartyName.findMany({
    where: { createdAt: { gte: from } },
    orderBy: { id: 'desc' },
    select: { id: true, partyName: true, utility: true, state: true, deliveryState: true, attachments: true },
  });
  const no = enquiryNoKey(e.enquiryNo) ?? enquiryNoKey(String(subject ?? '').match(/\b\d{8,12}\b/)?.[0]);
  if (no) {
    const prev = await prisma.enquiryIntake.findMany({
      where: { enquiryNo: { not: null }, docketId: { not: null }, ...(excludeIntakeId ? { id: { not: excludeIntakeId } } : {}) },
      select: { enquiryNo: true, docketId: true },
    });
    const p = prev.find((x) => enquiryNoKey(x.enquiryNo) === no);
    if (p) return p.docketId;
    const byFile = dockets.find((d) => String(d.attachments ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').includes(no));
    if (byFile) return byFile.id;
  }
  const pKey = partyKey(e.party);
  const uKey = partyKey(e.utility);
  const sKey = stateKey(e.deliveryState);
  const same = pKey ? dockets.filter((d) => partyKey(d.partyName) === pKey) : [];
  // A docket of the same utility counts only for the same customer (or when the utility is the customer
  // itself, e.g. JSW): another contractor's docket for the same DISCOM is a different enquiry.
  const ofUtility = uKey ? dockets.filter((d) => (partyKey(d.utility) === uKey && (!pKey || partyKey(d.partyName) === pKey)) || partyKey(d.partyName) === uKey) : [];
  const sameState = sKey ? same.filter((d) => stateKey(d.deliveryState ?? d.state) === sKey) : [];
  const hit =
    (uKey ? same.find((d) => partyKey(d.utility) === uKey) : undefined) ??
    (ofUtility.length === 1 ? ofUtility[0] : undefined) ??
    (sameState.length === 1 ? sameState[0] : undefined) ??
    // The party's only docket, unless it is clearly for another utility.
    (same.length === 1 && (!uKey || !same[0].utility) ? same[0] : undefined);
  if (!hit) return null;
  // Puja 20-12-2026: party / utility / state only narrow the search – the mail joins the docket only when an enquiry
  // on it has the same subject and the same sender (same sender domain for an amendment / clarification).
  const onDocket = await prisma.enquiryIntake.findMany({ where: { docketId: hit.id, ...(excludeIntakeId ? { id: { not: excludeIntakeId } } : {}) }, select: { sender: true, subject: true } });
  const { sameMailAsDocket } = await import('@/lib/enquiry/mailboxes');
  if (!sameMailAsDocket({ sender: mail?.sender ?? null, subject, kind: mail?.kind ?? String(e.mailClass ?? 'ENQUIRY') }, onDocket)) return null;
  return hit.id;
}

/** Re-check the link of rows already read (after the matching rules change). CREATED rows are left alone. */
export async function relinkEnquiries() {
  const rows = await prisma.enquiryIntake.findMany({ where: { status: { in: ['LINKED', 'BACKLOG', 'NOT_ENQUIRY'] }, classification: { in: ['ENQUIRY', 'AMENDMENT', 'CLARIFICATION'] } } });
  const changes: string[] = [];
  for (const r of rows) {
    const e = (r.extracted ?? {}) as RawEnquiry;
    const id = await existingDocket(e, r.mailDate, r.subject, r.id, { sender: r.sender, kind: r.classification });
    const status = id ? 'LINKED' : r.classification === 'ENQUIRY' ? 'BACKLOG' : 'NOT_ENQUIRY';
    if (id === r.docketId && status === r.status) continue;
    const d = id ? await prisma.dockerPartyName.findUnique({ where: { id }, select: { docketNoQtnNo: true } }) : null;
    await prisma.enquiryIntake.update({ where: { id: r.id }, data: { status, docketId: id, docketNo: d?.docketNoQtnNo ?? null } });
    changes.push(`${r.id} ${r.status}${r.docketNo ? ` ${r.docketNo}` : ''} -> ${status}${d?.docketNoQtnNo ? ` ${d.docketNoQtnNo}` : ''} (${String(r.subject ?? '').slice(0, 60)})`);
  }
  return changes;
}

/** n8n posts back one mail it read. Idempotent per thread (a FAILED read may be retried). */
const OUR_DOMAIN = /@ceebuildcompany.com/i;
const REGRET_NOTE = /unable to (quote|offer|participate)|regret|not (an )?approved vendor|not in (our )?(manufacturing )?scope|out of (our )?scope|cannot (quote|offer)|not interested|do not manufacture/i;

/**
 * Puja 25-12-2026 ("agar GI fabricated item likha hai tab to uski enquiry banani padegi"): a mail that names the item only
 * generically ("GI fabricated items", "structure material", "earthing material") still gets a docket with that one line
 * (qty / unit when written); only a mail naming no item at all waits without a docket. Rules only, no AI.
 */
const GENERIC_ITEM = /\b((?:hot[\s-]?dip(?:ped)?\s+)?(?:g\.?\s?i\.?|galvani[sz]ed|m\.?\s?s\.?|steel|fabricat\w*)\s+(?:[a-z.-]+\s+){0,3}?(?:items?|materials?|structures?|parts?|clamps?|poles?|channels?|angles?|flats?|strips?|works?)|(?:fabricat\w*|structur\w*|substation|tower|earthing|fencing|pole|line)\s+(?:items?|materials?|structures?|works?))\b/i;
const QTY_UNIT = /\b(\d+(?:[.,]\d+)?)\s*(mt|m\.t\.|tons?|tonnes?|kgs?|nos?\.?|sets?|pcs|mtrs?|meters?|km)\b/i;
export function genericItemFromMail(subject: string | null | undefined, e: { notes?: unknown; terms?: unknown; project?: unknown }) {
  const text = [subject ?? '', ...(Array.isArray(e.notes) ? e.notes : [e.notes]), e.terms, e.project].filter(Boolean).map(String).join(' . ');
  const m = GENERIC_ITEM.exec(text);
  if (!m) return null;
  const q = QTY_UNIT.exec(text);
  const description = m[1].replace(/\s+/g, ' ').trim();
  return { description: description.charAt(0).toUpperCase() + description.slice(1), qty: q ? q[1].replace(',', '.') : null, unit: q ? q[2].toUpperCase().replace(/\./g, '') : null, note: 'Generic line from the enquiry mail – BOM / drawings requested from the party (Puja 25-12-2026)' };
}

/** An enquiry mail with no item list and no files: no docket. Returns the intake fields, or null. */
export function noItemsHold(e: { items?: unknown; notes?: unknown; terms?: unknown; project?: unknown }, sender: string | null, fileCount: number, subject?: string | null) {
  if ((Array.isArray(e.items) && e.items.length) || fileCount > 0) return null;
  if (!OUR_DOMAIN.test(sender ?? '') && genericItemFromMail(subject, e)) return null;
  const notes = (Array.isArray(e.notes) ? e.notes : [e.notes]).filter(Boolean).map(String).join('; ');
  if (OUR_DOMAIN.test(sender ?? '') && REGRET_NOTE.test(notes))
    return { outcome: 'REGRET', outcomeNote: `Auto: our reply regretted it – ${notes}`.slice(0, 500), error: null };
  return { outcome: null, outcomeNote: null, error: `No item list in the mail${notes ? ` – ${notes}` : ''}`.slice(0, 1000) };
}

/**
 * One mail read by n8n, from either mailbox (user 05-12-2026). One enquiry per unique thread: the same thread again
 * returns the existing row; the same enquiry already recorded from the other mailbox is kept only as a DUPLICATE row
 * linked to the first (so it is not read again) – never a second enquiry / docket.
 */
export async function ingestEnquiry(p: N8nEnquiryPayload) {
  const threadId = String(p.threadId ?? '').trim();
  if (!/^[0-9a-zA-Z_-]{6,64}$/.test(threadId)) throw new UserError('threadId is missing or invalid.');
  const mailbox: Mailbox = isMailbox(p.mailbox) ? p.mailbox : 'ceebuild';
  const ref = threadRefFor(mailbox, threadId);
  const messageId = messageIdKey(p.messageId);
  const sKey = subjectKey(p.subject);
  const mailDate = p.date ? new Date(String(p.date).replace(' ', 'T') + '+05:30') : null;
  const same = await prisma.enquiryIntake.findFirst({ where: { threadRef: ref, status: { not: 'FAILED' } }, orderBy: { id: 'desc' } });
  if (same) return { id: same.id, status: same.status, docketId: same.docketId, docketNo: same.docketNo, duplicate: true };
  const dup = await crossMailboxDuplicate(mailbox, messageId, sKey, mailDate && !Number.isNaN(mailDate.getTime()) ? mailDate : null);
  if (dup) {
    const row = await prisma.enquiryIntake.create({
      data: { threadRef: ref, subject: str(p.subject, 500), sender: str(p.sender, 300), mailDate: mailDate && !Number.isNaN(mailDate.getTime()) ? mailDate : null, classification: 'ENQUIRY', status: 'DUPLICATE', docketId: dup.docket_id, docketNo: dup.docket_no, error: `Same enquiry already recorded from ${MAILBOXES[(dup.mailbox as Mailbox) ?? 'ceebuild']?.label ?? 'the other mailbox'} (#${dup.id})` },
    });
    await stamp(row.id, mailbox, messageId, sKey, dup.id);
    return { id: row.id, status: 'DUPLICATE', docketId: dup.docket_id, docketNo: dup.docket_no, duplicate: true, duplicateOf: dup.id };
  }
  const out = await ingestEnquiryThread(p, ref);
  if (out?.id) await stamp(out.id, mailbox, messageId, sKey, null);
  return out;
}

/** Mailbox, Message-ID and subject key on the row (raw: columns of migration 20261206090000; skipped until applied). */
async function stamp(id: number, mailbox: Mailbox, messageId: string | null, sKey: string | null, dupOf: number | null) {
  await prisma.$executeRaw(Prisma.sql`UPDATE enquiry_intakes SET mailbox = ${mailbox}, message_id = ${messageId}, subject_key = ${sKey}, dup_of_id = ${dupOf} WHERE id = ${id}`).catch(() => null);
}

async function ingestEnquiryThread(p: N8nEnquiryPayload, ref: string) {
  const existing = await prisma.enquiryIntake.findFirst({ where: { threadRef: ref, status: { not: 'FAILED' } }, orderBy: { id: 'desc' } });
  if (existing) return { id: existing.id, status: existing.status, docketId: existing.docketId, docketNo: existing.docketNo, duplicate: true };

  const base = {
    threadRef: ref,
    subject: str(p.subject, 500),
    sender: str(p.sender, 300),
    mailDate: p.date ? new Date(String(p.date).replace(' ', 'T') + '+05:30') : null,
    files: (p.files ?? []).map((f) => ({ name: str(f.name, 200), kind: str(f.kind, 20), link: str(f.link, 500), error: str(f.error, 200) })) as Prisma.InputJsonValue,
    model: str(p.model, 100),
  };
  if (base.mailDate && Number.isNaN(base.mailDate.getTime())) base.mailDate = null;

  let e: RawEnquiry;
  try {
    if (!p.gemini) throw new UserError(p.note || 'The mail was not read by the AI.');
    e = parseGeminiAnswer<RawEnquiry>(Number(p.gemini.status) || 0, String(p.gemini.text ?? ''), 'enquiry_mail_n8n', base.model);
  } catch (err) {
    const row = await prisma.enquiryIntake.create({ data: { ...base, classification: 'OTHER', status: 'FAILED', error: (err as Error).message.slice(0, 1000) } });
    return { id: row.id, status: row.status, docketId: null, docketNo: null };
  }
  const cls = (MAIL_CLASSES as readonly string[]).includes(String(e.mailClass)) ? (e.mailClass as MailClass) : 'OTHER';
  const extracted = e as unknown as Prisma.InputJsonValue;
  const common = { ...base, classification: cls, extracted, partyName: str(e.party, 300), enquiryNo: str(e.enquiryNo, 100), dueDate: dateOf(e.dueDate) };
  // An amendment / clarification belongs to its docket (a revised BOQ updates the existing docket, E2).
  let linkId = cls === 'ENQUIRY' || cls === 'AMENDMENT' || cls === 'CLARIFICATION' ? await existingDocket(e, base.mailDate, base.subject, undefined, { sender: base.sender, kind: cls }) : null;
  // Fix 31 (CEE-000543 on two enquiries): a new ENQUIRY whose enquiry no. differs from the docket's enquiry is a
  // separate enquiry – it gets its own docket number instead of sharing that docket.
  if (linkId && cls === 'ENQUIRY') {
    const onDocket = await prisma.enquiryIntake.findMany({ where: { docketId: linkId, classification: 'ENQUIRY' }, select: { enquiryNo: true } });
    if (differentEnquiryNo(e.enquiryNo, onDocket.map((x) => x.enquiryNo))) linkId = null;
  }
  if (cls !== 'ENQUIRY' && !linkId) {
    const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'NOT_ENQUIRY' } });
    return { id: row.id, status: row.status, classification: cls, docketId: null, docketNo: null };
  }

  if (linkId) {
    const d = await prisma.dockerPartyName.findUnique({ where: { id: linkId }, select: { docketNoQtnNo: true } });
    const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'LINKED', docketId: linkId, docketNo: d?.docketNoQtnNo ?? null } });
    // Draft prices for the docket the mail was linked to (they were only made for new dockets before).
    try {
      await autoCostEnquiry(row.id);
    } catch (err) {
      console.error('[enquiry intake] auto cost of linked docket', d?.docketNoQtnNo, (err as Error).message);
    }
    return { id: row.id, status: row.status, docketId: linkId, docketNo: d?.docketNoQtnNo ?? null };
  }
  // A request on an EXISTING order (same party + its project / PO / docket, or items without quantities) is not a
  // new enquiry: no docket (user 05-12-2026, LCC "Requirement of Embedded Materials ... Chelligada" -> CEE-000543).
  const onOrder = await orderRequestFor(e, base.subject);
  if (onOrder) {
    const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'ORDER_REQUEST', error: `Request on order ${onOrder.order.poNumber} (${onOrder.reason}) – no new docket` } });
    try {
      const { addKnownThread } = await import('@/modules/orderMails/server');
      await addKnownThread(onOrder.order.id, { threadId: String(p.threadId), subject: base.subject, sender: base.sender, date: base.mailDate }, { source: 'ENQUIRY_INTAKE', note: 'Request on this order (enquiry intake)' });
    } catch (err) {
      console.error('[enquiry intake] map thread to order', (err as Error).message);
    }
    return { id: row.id, status: row.status, orderId: onOrder.order.id, docketId: null, docketNo: null };
  }

  // 90-day backfill (E1): list the old enquiry with no docket; no docket number is taken without approval.
  if (p.backfill) {
    const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'BACKLOG' } });
    return { id: row.id, status: row.status, docketId: null, docketNo: null };
  }

  // No item list and no files: no docket (the number is the Quotation No.). It waits in the
  // tracker; if our own reply already regretted it, it is closed as REGRET.
  const hold = noItemsHold(e, base.sender, (p.files ?? []).length, base.subject);
  if (hold) {
    const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'BACKLOG', ...hold } });
    return { id: row.id, status: row.status, outcome: row.outcome, docketId: null, docketNo: null };
  }

  // New docket "Enquiry – to cost", items from the BOQ.
  const row = await prisma.enquiryIntake.create({ data: { ...common, status: 'BACKLOG' } });
  return createDocketForIntake(row.id, 'n8n enquiry intake');
}

/**
 * Docket + items for an enquiry row (new mail, or a BACKLOG enquiry approved by an Admin), then the
 * same-day draft prices. The docket number is the Quotation No., so this runs only for a new
 * enquiry or on approval.
 */
export async function createDocketForIntake(intakeId: number, byName: string) {
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!intake) throw new UserError('Enquiry not found.');
  if (intake.docketId) return { id: intake.id, status: intake.status, docketId: intake.docketId, docketNo: intake.docketNo };
  const e = (intake.extracted ?? {}) as RawEnquiry;
  let items = (e.items ?? []).filter((i) => str(i.description)).slice(0, 200);
  // Puja 25-12-2026: a generically named item ("GI fabricated items") gets its one docket line + a BOM / drawing request.
  const generic = !items.length && !OUR_DOMAIN.test(intake.sender ?? '') ? genericItemFromMail(intake.subject, e) : null;
  if (generic) items = [generic];
  // Puja 25-12-2026 (CEE-000553 "H-Beam RSJ pole": a docket with no party and no item): an enquiry without an item list is
  // never given an empty docket – it waits "awaiting the party's BOM / drawings" until its items are read (annexure / reply).
  if (!items.length) {
    const why = `No item list – awaiting the party's BOM / drawings before a docket is made${intake.error ? ` (${intake.error.replace(/^No item list in the mail\s*–?\s*/, '').slice(0, 300)})` : ''}`;
    if (intake.status !== 'BACKLOG' || intake.error !== why) await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { status: 'BACKLOG', error: why.slice(0, 1000) } });
    throw new UserError(`${why}. Attach the enquiry BOM / drawing (Read file) and the docket is made with its items.`);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const out = await prisma.$transaction(async (tx) => {
        // Fix 31: one allocation at a time (advisory lock until commit); the unique index stays the final check.
        await lockDocketNumbers(tx);
        const { nextDocketNo } = await nextDocketNumber(tx);
        const d = await tx.dockerPartyName.create({
          data: {
            docketNoQtnNo: nextDocketNo,
            partyName: (str(e.party, 300) ?? 'UNKNOWN PARTY').toUpperCase(),
            address: str(e.partyAddress, 500),
            state: str(e.billingState, 100),
            deliveryState: str(e.deliveryState, 100),
            deliveryLocation: str(e.deliveryLocation, 300),
            utility: str(e.utility, 100),
            type: e.tender ? 'Tender' : 'Purchase',
          },
        });
        if (items.length)
          await tx.itemTable.createMany({
            data: items.map((i) => {
              const itemNameParty = [str(i.description, 400), str(i.note, 200)].filter(Boolean).join(' – ');
              // Finish from the enquiry wording; not stated = null (flagged, never defaulted to galvanised).
              const finish = detectFinish(itemNameParty);
              return {
              docketNoQtnNo: nextDocketNo,
              itemNameParty,
              finish,
              finishSource: finish ? 'ENQUIRY' : null,
              uom: str(i.unit, 30),
              qty: qtyOf(i.qty),
              ourItemName: str(i.ourItem, 100),
              };
            }),
          });
        await tx.enquiryIntake.update({ where: { id: intakeId }, data: { status: 'CREATED', docketId: d.id, docketNo: nextDocketNo } });
        await tx.editLog.create({
          data: {
            tableName: 'docket-party-name',
            recordId: d.id,
            fieldName: 'ALL_FIELDS',
            oldValue: 'NONE (New Record)',
            newValue: JSON.stringify({ docketNo: nextDocketNo, source: 'Enquiry intake', enquiryIntakeId: intakeId, subject: intake.subject, items: items.length, by: byName }),
            userName: byName,
          },
        });
        return { id: intakeId, status: 'CREATED', docketId: d.id, docketNo: nextDocketNo };
      });
      // Stage 2: draft prices the same day (best effort; the docket is kept even if costing fails).
      await autoCostEnquiry(out.id).catch((err) => console.error('[enquiry auto-cost]', out.id, err));
      if (generic)
        await import('./bomRequest').then((b) => b.requestBomForGenericEnquiry(intakeId, out.docketNo, generic.description)).catch((err) => console.error('[enquiry bom request]', intakeId, err));
      return out;
    } catch (err) {
      if (!isUniqueViolation(err) || attempt === 2) throw err;
    }
  }
  throw new Error('Could not get a docket number.');
}

export const OUTCOMES = ['PO', 'LOST', 'REGRET'] as const;
type Actor = { id: number; name: string; role: string };

/**
 * E5 exits: an enquiry is closed only by "PO received", "Lost" or a "Regret" with a reason approved
 * by an Admin (Puja). Reopen (outcome null) clears it. Every change is in the edit log.
 */
/** Lost details (Growth 7D): reason code is mandatory for LOST; competitor / L1 feed pricing intelligence. */
export interface LostDetail {
  reasonCode?: string | null;
  competitor?: string | null;
  l1RatePerKg?: number | null;
  l1ValueRs?: number | null;
  ourRatePerKg?: number | null;
  itemHint?: string | null;
}

export async function setEnquiryOutcome(intakeId: number, outcome: string | null, note: string | null, user: Actor, detail: LostDetail = {}) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can close or reopen an enquiry.');
  const r = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!r) throw new UserError('Enquiry not found.');
  const o = outcome && (OUTCOMES as readonly string[]).includes(outcome) ? outcome : null;
  if (outcome && !o) throw new UserError('Outcome is PO, LOST or REGRET.');
  const reason = String(note ?? '').trim().slice(0, 500) || null;
  if ((o === 'REGRET' || o === 'LOST') && !reason) throw new UserError(`Give the reason for ${o === 'REGRET' ? 'the regret' : 'losing it'}.`);
  // Lost reason code is mandatory (monthly lost-by-reason summary on the Growth tab).
  const code = String(detail.reasonCode ?? '').trim().toUpperCase() || null;
  if (o === 'LOST') {
    if (!code) throw new UserError('Choose the lost reason code.');
    const known = await prisma.lostReasonCode.findFirst({ where: { code, active: true } });
    if (!known) throw new UserError(`Unknown lost reason code ${code}.`);
  }
  const stamp = `${user.name} ${new Date().toISOString().slice(0, 10)}`;
  await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { outcome: o, outcomeNote: o ? (reason ? `${reason} – ${stamp}` : stamp) : null } });
  await prisma.editLog.create({
    data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'outcome', oldValue: r.outcome ?? '', newValue: o ? `${o}${code ? ` [${code}]` : ''}${reason ? `: ${reason}` : ''}` : 'reopened', userId: user.id, userName: user.name },
  });
  if (o === 'LOST') {
    const pos = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
    const d = { reasonCode: code, competitor: String(detail.competitor ?? '').trim().slice(0, 200) || null, l1RatePerKg: pos(detail.l1RatePerKg), l1ValueRs: pos(detail.l1ValueRs), ourRatePerKg: pos(detail.ourRatePerKg), itemHint: String(detail.itemHint ?? '').trim().slice(0, 300) || null, note: reason, byName: user.name, updatedAt: new Date() };
    await prisma.enquiryOutcomeDetail.upsert({ where: { intakeId }, create: { intakeId, ...d }, update: d });
    await prisma.editLog.create({ data: { tableName: 'enquiry_outcome_details', recordId: intakeId, fieldName: 'lost_detail', oldValue: '', newValue: JSON.stringify(d).slice(0, 1000), userId: user.id, userName: user.name } });
  }
  return { id: intakeId, outcome: o };
}

/** Admin approves a BACKLOG enquiry: it gets its docket (Quotation No.) and draft prices. */
export async function approveBacklog(intakeId: number, user: Actor) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can give an enquiry its docket number.');
  const r = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  // ORDER_REQUEST: a mail read as a request on an open order; if it really is a new enquiry, the Admin makes the docket.
  if (!r || (r.status !== 'BACKLOG' && r.status !== 'ORDER_REQUEST')) throw new UserError('Only a backlog enquiry can be approved.');
  return createDocketForIntake(intakeId, user.name);
}

export interface ReminderRow {
  id: number;
  partyName: string | null;
  subject: string | null;
  docketNo: string | null;
  dueDate: string | null;
  daysToDue: number | null;
  /** Docket id and the approved-offer date (null = no offer approved yet). */
  docketId?: number | null;
  quoted?: string | null;
  reason: string;
  severity: 'RED' | 'AMBER' | 'INFO';
}

/** E5 escalation list for the daily n8n mail: due date passed, due within 2 days, drafts waiting, backlog. */
export async function enquiryReminders(opts: { skipMissedMails?: boolean } = {}): Promise<{ rows: ReminderRow[]; red: number; text: string; missed: MissedMail[]; items: string[] }> {
  const rows = (await enquiryTracker()).filter((r) => !r.outcome && !r.ordered && !r.sentOn);
  const out: ReminderRow[] = [];
  for (const r of rows) {
    const base = { id: r.id, partyName: r.partyName, subject: r.subject, docketNo: r.docketNo, dueDate: r.dueDate, daysToDue: r.daysToDue, docketId: r.docketId, quoted: r.quoted };
    // Backlog (90-day backfill) first: old enquiries are a decision list, not an alarm.
    if (r.status === 'ORDER_REQUEST') continue; // a request on an open order, not an enquiry to quote
    if (r.status === 'BACKLOG') out.push({ ...base, reason: 'Old enquiry without a docket – approve (docket no.), Lost or Regret', severity: 'INFO' });
    else if (r.daysToDue !== null && r.daysToDue < 0) out.push({ ...base, reason: `Due date passed ${-r.daysToDue} day(s) ago without an offer sent`, severity: 'RED' });
    else if (r.daysToDue !== null && r.daysToDue <= 2) out.push({ ...base, reason: `Due in ${r.daysToDue} day(s) – offer not sent`, severity: 'RED' });
    else if (r.draftTotal !== null && !r.quoted) out.push({ ...base, reason: `Draft offer ready${r.budgetary ? ' (budgetary)' : ''} – waiting for approval`, severity: 'AMBER' });
    else if (!r.quoted) out.push({ ...base, reason: 'Docket open – BOM / costing to finish', severity: 'AMBER' });
  }
  const order = { RED: 0, AMBER: 1, INFO: 2 } as const;
  out.sort((a, b) => order[a.severity] - order[b.severity] || (a.daysToDue ?? 999) - (b.daysToDue ?? 999));
  const line = (x: ReminderRow) =>
    `- [${x.severity}] ${x.docketNo ?? 'no docket'} | ${x.partyName ?? '?'} | ${String(x.subject ?? '').slice(0, 80)}${x.dueDate ? ` | due ${x.dueDate}` : ''}\n  ${x.reason}`;
  // Safety net: PO / enquiry mails of the last 2 days that neither n8n reader recorded (listed first).
  let missed: MissedMail[] = [];
  try {
    if (!opts.skipMissedMails) missed = await missedMails(2);
  } catch (e) {
    console.error('[enquiry reminders] missed mails check', e);
  }
  const body = out.length ? out.map(line).join('\n') : 'No open enquiry needs action.';
  const text = missed.length ? `${missedMailsText(missed)}\n\n${body}` : body;
  // Puja 21-12-2026: one WhatsApp message (and one number) per enquiry / unread mail, never one big digest.
  // Puja 21-12-2026: every message starts with the company it refers to, in bold (WhatsApp *bold*).
  const items = [...missed.map((m) => `*Ceebuild* – ${missedMailsText([m]).replace(/^MAILS NOT READ[^\n]*\n- /, 'Mail not read (PO / enquiry missed?): ')}`), ...out.map((x) => `*Ceebuild* – ${line(x).replace(/^- /, '')}\nDashboard: Quotation > Enquiries`)];
  return { rows: out, red: out.filter((x) => x.severity === 'RED').length + missed.length, text, missed, items };
}

export interface EnquiryRow {
  id: number;
  status: string;
  classification: string;
  subject: string | null;
  sender: string | null;
  partyName: string | null;
  enquiryNo: string | null;
  mailDate: string | null;
  dueDate: string | null;
  docketId: number | null;
  docketNo: string | null;
  items: number;
  bomReady: number;
  costed: number;
  quoted: string | null;
  sentOn: string | null;
  ordered: boolean;
  outcome: string | null;
  daysToDue: number | null;
  stage: string;
  /** Stage 2 draft (never applied): total and whether any line is budgetary / estimated. */
  draftTotal: number | null;
  budgetary: boolean;
  needs: string[];
  /** Step dates (yyyy-mm-dd) and days in each step (Puja 01-12-2026, src/lib/enquiry/tracker.ts). */
  steps: StepDates;
  stepDays: Record<Step, number | null>;
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** E6 tracker: each enquiry with its stage (received -> docket -> BOM -> costed -> offer -> sent -> PO / lost). */
export async function enquiryTracker(): Promise<EnquiryRow[]> {
  const rows = await prisma.enquiryIntake.findMany({ where: { status: { in: ['CREATED', 'LINKED', 'BACKLOG', 'ORDER_REQUEST'] } }, orderBy: { id: 'desc' }, take: 300 });
  const ids = [...new Set(rows.map((r) => r.docketId).filter((x): x is number => !!x))];
  const dockets = ids.length ? await prisma.dockerPartyName.findMany({ where: { id: { in: ids } }, select: { id: true, docketNoQtnNo: true, createdAt: true } }) : [];
  const nos = dockets.map((d) => d.docketNoQtnNo).filter((x): x is string => !!x);
  const [items, boms, costs, snaps, orders, sends] = await Promise.all([
    nos.length ? prisma.itemTable.findMany({ where: { docketNoQtnNo: { in: nos } }, select: { id: true, docketNoQtnNo: true } }) : [],
    ids.length ? prisma.itemBom.findMany({ where: { docketId: { in: ids } }, select: { docketId: true, itemId: true, createdAt: true } }) : [],
    ids.length ? prisma.itemCosting.findMany({ where: { docketId: { in: ids } }, select: { docketId: true, itemId: true, createdAt: true } }) : [],
    ids.length ? prisma.quotationSnapshot.findMany({ where: { docketId: { in: ids } }, select: { docketId: true, status: true, quotedOn: true, createdAt: true } }) : [],
    ids.length ? prisma.order.findMany({ where: { docketId: { in: ids } }, select: { docketId: true } }) : [],
    ids.length ? prisma.offerSend.findMany({ where: { docketId: { in: ids }, status: { in: ['SENT', 'WOULD_SEND'] } }, select: { docketId: true, status: true, createdAt: true, sentAt: true } }) : [],
  ]);
  const todayYmd = new Date().toISOString().slice(0, 10);
  const first = (xs: (Date | null | undefined)[]) => xs.filter((x): x is Date => !!x).map((x) => x.toISOString().slice(0, 10)).sort()[0] ?? null;
  const today = Date.now();
  return rows.map((r) => {
    const no = dockets.find((d) => d.id === r.docketId)?.docketNoQtnNo ?? r.docketNo;
    const its = items.filter((i) => i.docketNoQtnNo === no);
    const bomReady = new Set(boms.filter((b) => b.docketId === r.docketId).map((b) => b.itemId)).size;
    const costed = new Set(costs.filter((c) => c.docketId === r.docketId).map((c) => c.itemId)).size;
    const sn = snaps.filter((s) => s.docketId === r.docketId);
    const sent = sn.find((s) => s.status === 'SENT');
    const ordered = orders.some((o) => o.docketId === r.docketId);
    // Step dates (E6 tracker): a step is reached when every item of the docket has reached it.
    const itemIds = its.map((i) => i.id);
    const sd = sends.filter((x) => x.docketId === r.docketId);
    const steps: StepDates = {
      received: ymd(r.mailDate ?? r.createdAt),
      docket: r.docketId ? ymd(dockets.find((d) => d.id === r.docketId)?.createdAt ?? null) : null,
      bom: allItemsDate(itemIds, boms.filter((b) => b.docketId === r.docketId).map((b) => ({ itemId: b.itemId, at: b.createdAt }))),
      costed: allItemsDate(itemIds, costs.filter((c) => c.docketId === r.docketId).map((c) => ({ itemId: c.itemId, at: c.createdAt }))),
      approved: first([...sn.map((x) => x.createdAt), ...sd.map((x) => x.createdAt)]),
      sent: first([...sn.filter((x) => x.status === 'SENT').map((x) => x.quotedOn), ...sd.filter((x) => x.status === 'SENT').map((x) => x.sentAt ?? x.createdAt)]),
    };
    const stage = r.outcome
      ? r.outcome
      : ordered
        ? 'PO received'
        : sent
          ? 'Offer sent'
          : sn.length
            ? 'Offer approved'
            : its.length && costed >= its.length
              ? 'Costed – offer to draft'
              : its.length && bomReady >= its.length
                ? 'BOM ready – to cost'
                : r.docketId
                  ? 'Docket – BOM to make'
                  : r.status === 'BACKLOG' && r.error?.startsWith('No item list')
                    ? 'No item list – get BOQ, then approve'
                    : r.status === 'BACKLOG'
                    ? 'Backlog – no docket (approve to create)'
                    : r.status === 'ORDER_REQUEST'
                    ? `${r.error ?? 'Request on an open order – no new docket'} (approve only if it is a new enquiry)`
                    : 'Received';
    return {
      id: r.id,
      status: r.status,
      classification: r.classification,
      subject: r.subject,
      sender: r.sender,
      partyName: r.partyName,
      enquiryNo: r.enquiryNo,
      mailDate: ymd(r.mailDate),
      dueDate: ymd(r.dueDate),
      docketId: r.docketId,
      docketNo: no,
      items: its.length,
      bomReady,
      costed,
      quoted: ymd(sn[0]?.quotedOn ?? null),
      sentOn: ymd(sent?.quotedOn ?? null),
      ordered,
      outcome: r.outcome,
      daysToDue: r.dueDate ? Math.ceil((r.dueDate.getTime() - today) / 86400000) : null,
      stage,
      draftTotal: (r.autoCost as { total?: number | null } | null)?.total ?? null,
      budgetary: !!(r.autoCost as { budgetary?: boolean } | null)?.budgetary,
      needs: (r.autoCost as { needs?: string[] } | null)?.needs ?? [],
      steps,
      stepDays: stepDays(steps, todayYmd),
    };
  });
}

/** Counts of the last run for n8n's run log. */
export async function enquiryIntakeCounts() {
  const g = await prisma.enquiryIntake.groupBy({ by: ['status'], _count: true });
  return Object.fromEntries(g.map((x) => [x.status, x._count]));
}

/**
 * Daily repair of enquiry dockets (Puja 25-12-2026, "permanent fix, not temporary"): an intake marked CREATED whose docket
 * row is missing, or that shares its docket number with an earlier CREATED enquiry of another party / enquiry no.
 * (number race before fix 31, e.g. CEE-000543 = LCC embedded materials + Laser 33 kV line), is put right by the same rules
 * as a new mail: a request on an existing order becomes ORDER_REQUEST (no docket), otherwise it gets its own docket number.
 * The earliest intake keeps the number. Every change is in edit_logs. Never sends anything.
 */
export async function repairIntakeDockets(byName = 'Enquiry docket repair (daily)') {
  const rows = await prisma.enquiryIntake.findMany({ where: { status: { in: ['CREATED', 'LINKED'] }, classification: 'ENQUIRY', docketNo: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, docketId: true, docketNo: true, partyName: true, enquiryNo: true, subject: true, extracted: true, status: true } });
  const ids = [...new Set(rows.map((r) => r.docketId).filter((x): x is number => !!x))];
  const have = new Set((await prisma.dockerPartyName.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((d) => d.id));
  const byNo = new Map<string, typeof rows>();
  for (const r of rows) byNo.set(r.docketNo!, [...(byNo.get(r.docketNo!) ?? []), r]);
  const norm = (x: string | null) => (x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(PVT|PRIVATE|LTD|LIMITED|MS)/g, '');
  const out: string[] = [];
  for (const [no, list] of byNo) {
    const keep = list[0];
    for (const r of list) {
      const missing = !!r.docketId && !have.has(r.docketId);
      const shared = r !== keep && r.status === 'CREATED' && (norm(r.partyName) !== norm(keep.partyName) || differentEnquiryNo(r.enquiryNo, [keep.enquiryNo]));
      if (!missing && !shared) continue;
      const e = (r.extracted ?? {}) as RawEnquiry;
      const onOrder = await orderRequestFor(e, r.subject).catch(() => null);
      if (onOrder) {
        await prisma.enquiryIntake.update({ where: { id: r.id }, data: { status: 'ORDER_REQUEST', docketId: null, docketNo: null, error: `Request on order ${onOrder.order.poNumber} (${onOrder.reason}) – no new docket (repair: was on ${no})` } });
        await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: r.id, fieldName: 'docket_no', oldValue: no, newValue: `ORDER_REQUEST on ${onOrder.order.poNumber} – ${missing ? 'docket missing' : `shared ${no} with enquiry #${keep.id}`}`, userName: byName } });
        out.push(`#${r.id} ${no} -> request on order ${onOrder.order.poNumber}`);
        continue;
      }
      await prisma.enquiryIntake.update({ where: { id: r.id }, data: { status: 'BACKLOG', docketId: null, docketNo: null } });
      try {
        const made = await createDocketForIntake(r.id, byName);
        await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: r.id, fieldName: 'docket_no', oldValue: no, newValue: `${made.docketNo} – ${missing ? 'docket row was missing' : `${no} stays with enquiry #${keep.id}`} (daily repair)`, userName: byName } });
        out.push(`#${r.id} ${no} -> own docket ${made.docketNo}`);
      } catch (err) {
        out.push(`#${r.id} ${no} -> waiting: ${(err as Error).message.slice(0, 120)}`);
      }
    }
  }
  return out;
}
