import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { callN8n, n8nConfigured } from '@/lib/n8n';
import { isFinish, offerFinishText } from '@/lib/finish';
import { offerHsn } from '@/lib/po/hsn';
import { decideOffer, extractEmails, offerBlockers, pickPartyEmails, offerContentHash, partyKey, type OfferDecision, type OfferMode } from '@/lib/offer/autoSend';
import { offerPdfName, renderOfferPdf, type OfferPdfLine } from '@/lib/offer/offerPdf';
import { offerDrawingText } from '@/lib/drawings/drawingRef';
import { currentFingerprint } from '@/modules/bomCheck/server/load';
import { MAIL_FROM } from '@/modules/inspection/server/calls';
import { loadOfferData, type OfferLine } from './data';
import { docketRateGateBlocker } from '@/modules/costing/server/rateAge';
import { offerAttachments, offerDocuments } from './documents';
import { offerUnitOfQtn } from '@/lib/offer/offerUnit';

// Offer auto-send (Puja Agarwal, GM, 01-12-2026). After a BOM check passes ("Approved – auto") or Puja
// approves a failed one, the offer PDF is rendered on the server (same content as the quotation page,
// no internal notes), stored in S3 and – only when OFFER_AUTO_SEND is ON and mail may go – sent to the
// party through n8n "ceebuild-send-mail". Every attempt is one offer_sends row (check report, PDF,
// sent time) + an edit_logs row. While OFFER_AUTO_SEND is OFF the row says WOULD_SEND: nothing is mailed.

const LOG_USER = 'Offer auto-send';

/** Why no mail may go from this process (tests, OFFER_MAIL=off, n8n missing); null = may. */
export function offerMailGuard(): string | null {
  if (process.env.NODE_TEST_CONTEXT) return 'test run – mail blocked';
  if (String(process.env.OFFER_MAIL ?? '').toLowerCase() === 'off') return 'OFFER_MAIL=off on this server';
  if (!n8nConfigured()) return 'n8n mail not set up on this server';
  return null;
}

export async function offerAutoSendOn(): Promise<boolean> {
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
  return ps?.offerAutoSend ?? false;
}

/** Party mail: the docket's offer mail, else the sender of the enquiry mail(s) of this docket. */
export async function partyEmails(docketId: number, offerEmail: string | null): Promise<{ to: string[]; source: string }> {
  const own = extractEmails(offerEmail);
  if (own.length) return { to: own, source: 'docket offer mail' };
  // No party mail on the docket: enquiry sender, else the PO sender, else other mails / the order's mail threads
  // (Puja 06-12-2026) – taken on its own instead of holding the offer.
  const [intakes, threads] = await Promise.all([
    prisma.enquiryIntake.findMany({ where: { docketId }, orderBy: { id: 'desc' }, select: { sender: true, classification: true } }),
    prisma.orderMailThread.findMany({ where: { removed: false, order: { docketId } }, orderBy: { lastDate: 'desc' }, select: { lastSender: true, participants: true } }).catch(() => []),
  ]);
  const of = (cls: string) => intakes.filter((i) => i.classification === cls);
  return pickPartyEmails([
    ...of('ENQUIRY').map((i) => ({ source: 'enquiry mail sender', text: i.sender })),
    ...of('PO').map((i) => ({ source: 'PO mail sender', text: i.sender })),
    ...intakes.filter((i) => i.classification !== 'ENQUIRY' && i.classification !== 'PO').map((i) => ({ source: `${i.classification.toLowerCase()} mail sender`, text: i.sender })),
    ...threads.map((t) => ({ source: 'order mail thread', text: t.lastSender })),
    ...threads.map((t) => ({ source: 'order mail thread', text: t.participants })),
  ]);
}

export const logoBytes = (() => {
  let cached: Uint8Array | null | undefined;
  return () => {
    if (cached !== undefined) return cached;
    try {
      cached = new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'ceebuild-logo.png')));
    } catch {
      cached = null;
    }
    return cached;
  };
})();

/** PDF lines exactly as the page prints them: the rate column shows the rate only (no working, no manual / unit warnings). */
export function pdfLines(items: OfferLine[]): OfferPdfLine[] {
  const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return items.map((i) => ({
    partyItem: i.itemNameParty || '-',
    ourItem: i.ourItemName || '-',
    finishText: !i.separateLine ? offerFinishText(i.finish, i.finishNote) : null,
    drawingText: !i.separateLine ? offerDrawingText(i.drawingRef) : null,
    hsn: offerHsn(i),
    qty: i.qty || '-',
    uom: i.uom || '-',
    // r4: a regretted line is listed but not priced.
    rate: i.approval?.mark === 'REGRET' ? 'REGRET' : i.offer && !i.offer.mismatch && !i.offer.same && i.offer.rate !== null ? inr(i.offer.rate) : i.price || '-',
    unitOfQtn: offerUnitOfQtn(i),
    value: i.approval?.mark === 'REGRET' ? null : (i.offer?.value ?? null),
    approvalText: i.approval?.text ?? null,
  }));
}

/** Offer validity printed on every offer (Puja 25-12-2026: never more than 7 days). */
async function validityTerm() {
  const { offerValidityDays } = await import('./offerRules');
  const { validityTermText } = await import('@/lib/offer/offerRules');
  return { label: 'Validity :', text: validityTermText(await offerValidityDays()) };
}

/** Server-rendered offer PDF of a docket (preview / send). */
export async function offerPdf(docketId: number) {
  const data = await loadOfferData(docketId);
  if (!data) throw new UserError('Docket not found.');
  const d = data.docket;
  const bytes = await renderOfferPdf({
    docket: { id: d.id, docketNo: d.docketNoQtnNo, partyName: d.partyName, address: d.address, utility: d.utility, deliveryLocation: d.deliveryLocation, price: d.price, payment: d.payment, delivery: d.delivery, warranty: d.warranty, approval: d.approval, inspection: d.inspection },
    lines: pdfLines(data.items),
    logoPng: logoBytes(),
    extraTerms: [...(data.approvalTerm ? [data.approvalTerm] : []), ...data.weldTerms, await validityTerm()],
  });
  return { bytes, fileName: offerPdfName({ docketNo: d.docketNoQtnNo, id: d.id, partyName: d.partyName }), data };
}

/**
 * Read-only: what the offer auto-send would do for a docket given a BOM check status (dry runs).
 * Writes nothing, renders nothing, mails nothing.
 */
export async function previewOffer(docketId: number, checkStatus: string, mode: OfferMode = 'AUTO') {
  const data = await loadOfferData(docketId);
  if (!data) throw new UserError('Docket not found.');
  const d = data.docket;
  const pk = partyKey(d.partyName);
  const [partyHold, globalOn, emails, rateBlock] = await Promise.all([pk ? prisma.offerPartyHold.findUnique({ where: { partyKey: pk } }) : null, offerAutoSendOn(), partyEmails(docketId, d.offerEmail), docketRateGateBlocker(docketId)]);
  // Puja 06-12-2026: a used rate older than RATE_AGE_DAYS RED_DAYS holds the offer (unless an Admin overrode it).
  const blockers = [...offerBlockers(data.items, isFinish), ...(rateBlock ? [rateBlock] : [])];
  const decision = decideOffer({ mode, checkStatus, checkCurrent: true, globalOn, docketHold: d.offerHoldForPuja ? { reason: d.offerHoldReason } : null, partyHold: partyHold ? { reason: partyHold.reason } : null, blockers, to: emails.to, mailGuard: offerMailGuard() });
  const value = Math.round(data.items.reduce((a, i) => a + (i.offer?.value ?? 0), 0) * 100) / 100;
  return { decision, blockers, to: emails.to, toSource: emails.source, value, lines: data.items.length, globalOn };
}

export interface ProcessResult {
  offerSendId: number | null;
  decision: OfferDecision;
  skipped?: string;
}

/**
 * Generate (and send / log) the offer of a docket after its BOM check run `runId`. Never throws for a
 * business reason: the outcome is the offer_sends row. Idempotent per offer content: an identical offer
 * already sent (or "would send") for this docket is not repeated.
 */
export async function processOffer(docketId: number, runId: number, mode: OfferMode, byName: string): Promise<ProcessResult> {
  const run = await prisma.bomCheckRun.findUnique({ where: { id: runId }, include: { results: { orderBy: { id: 'asc' }, select: { checkCode: true, title: true, status: true, hardFail: true, reason: true, explanation: true } } } });
  if (!run || run.docketId !== docketId) throw new UserError('BOM check run not found for this docket.');
  const latest = await prisma.bomCheckRun.findFirst({ where: { docketId }, orderBy: { id: 'desc' }, select: { id: true } });
  const fp = await currentFingerprint(docketId);
  const checkCurrent = latest?.id === run.id && (fp === null || fp === run.fingerprint);
  const data = await loadOfferData(docketId);
  if (!data) throw new UserError('Docket not found.');
  const d = data.docket;
  const pk = partyKey(d.partyName);
  const [partyHold, globalOn, emails] = await Promise.all([
    pk ? prisma.offerPartyHold.findUnique({ where: { partyKey: pk } }) : null,
    offerAutoSendOn(),
    partyEmails(docketId, d.offerEmail),
  ]);
  // Puja 06-12-2026: a used rate older than RATE_AGE_DAYS RED_DAYS holds the offer (unless an Admin overrode it).
  const rateBlock = await docketRateGateBlocker(docketId);
  const blockers = [...offerBlockers(data.items, isFinish), ...(rateBlock ? [rateBlock] : [])];
  // Puja 23-12-2026: items, BOM and cost also read by two AI readers. Her own Approve (PUJA_APPROVED) stands above it.
  let checkStatus = run.status;
  let aiFinding: string | null = null;
  if (mode === 'AUTO' && checkCurrent) {
    const ai = await (await import('./aiCheck')).offerAiCheck(docketId, run);
    checkStatus = ai.status;
    aiFinding = ai.blocker;
    if (ai.blocker) blockers.push(ai.blocker);
    const item = await (await import('@/modules/enquiry/server/itemCheck')).itemCheckBlocker(docketId);
    if (item) blockers.push(item);
  }
  const decision = decideOffer({
    mode,
    checkStatus,
    checkCurrent,
    globalOn,
    docketHold: d.offerHoldForPuja ? { reason: d.offerHoldReason } : null,
    partyHold: partyHold ? { reason: partyHold.reason } : null,
    blockers,
    aiFinding,
    to: emails.to,
    mailGuard: offerMailGuard(),
  });
  const value = Math.round(data.items.reduce((a, i) => a + (i.offer?.value ?? 0), 0) * 100) / 100;
  const lines = pdfLines(data.items);
  // The printed drawing no. (Puja 09-12-2026) is left out of the hash: adding it does not make already-sent offers "changed".
  const hashLines = lines.map(({ drawingText: _drg, ...l }) => l);
  const hash = offerContentHash({ docket: [d.partyName, d.address, d.utility, d.deliveryLocation, d.price, d.payment, d.delivery, d.warranty, d.approval, d.inspection], lines: hashLines, to: emails.to, ...(data.weldTerms.length ? { terms: data.weldTerms } : {}) });
  const report = {
    runId: run.id,
    status: checkStatus,
    decidedBy: run.decidedByName,
    decidedAt: run.decidedAt?.toISOString() ?? null,
    counts: { pass: run.passCount, fail: run.failCount, na: run.naCount, pending: run.pendingCount },
    results: run.results.map((r) => ({ code: r.checkCode, title: r.title, status: r.status, hardFail: r.hardFail, reason: r.reason.slice(0, 600), explanation: r.explanation?.slice(0, 600) ?? null })),
    blockers,
    emailSource: emails.source,
  };

  // A newer BOM check passed and the offer is no longer held: older HELD entries of the docket are cleared so they
  // stop showing as held (CEE-000541, Puja 06-12-2026). Logged, never deleted.
  if (decision.action !== 'HELD') await clearOldHeld(docketId, run.id, `BOM check run #${run.id} ${checkStatus}`);
  if (decision.action !== 'HELD') {
    const dup = await prisma.offerSend.findFirst({ where: { docketId, contentHash: hash, status: { in: decision.action === 'SEND' ? ['SENT'] : ['SENT', 'WOULD_SEND'] } }, select: { id: true, status: true } });
    if (dup) return { offerSendId: dup.id, decision, skipped: `same offer already ${dup.status === 'SENT' ? 'sent' : 'logged'} (#${dup.id})` };
  } else {
    const dup = await prisma.offerSend.findFirst({ where: { docketId, bomCheckRunId: run.id, status: 'HELD', reason: decision.reason }, select: { id: true } });
    if (dup) return { offerSendId: dup.id, decision, skipped: `already held (#${dup.id})` };
  }

  let s3Key: string | null = null;
  let fileName: string | null = null;
  let pdfBytes: Uint8Array | null = null;
  let status: string = decision.action === 'SEND' ? 'SENT' : decision.action;
  let error: string | null = null;
  let messageId: string | null = null;
  let sentAt: Date | null = null;
  if (decision.action !== 'HELD') {
    const pdf = await offerPdf(docketId);
    pdfBytes = pdf.bytes;
    fileName = pdf.fileName;
    try {
      const { archiveFile } = await import('@/lib/s3');
      s3Key = await archiveFile('offers', fileName, Buffer.from(pdfBytes), 'application/pdf');
    } catch (e) {
      error = `PDF not stored in S3: ${(e as Error).message.slice(0, 200)}`;
    }
  }
  const cc = await approverEmails();
  // Puja 24-12-2026: our drawing (logo + title block with this project) goes with every offer – from the repository when
  // the same drawing exists (title block only), else a new set recorded for reuse.
  if (decision.action !== 'HELD') (report as Record<string, unknown>).drawings = await (await import('./offerDrawings')).ensureOfferDrawings(docketId).catch((e) => [`drawings: ${(e as Error).message.slice(0, 120)}`]);
  // Copies of every linked document go with the offer (user 05-12-2026); listed on the offer log either way.
  const docs = decision.action !== 'HELD' ? await offerDocuments(docketId).catch(() => []) : [];
  const extra = decision.action === 'SEND' && pdfBytes ? await offerAttachments(docs, pdfBytes.length).catch(() => ({ attachments: [], enclosures: [] })) : { attachments: [], enclosures: docs.map((x) => `${x.kind}: ${x.name}${x.link ? ` – ${x.link}` : ''}`) };
  (report as Record<string, unknown>).documents = extra.enclosures;
  const isBasis = await asPerIsBasis(docketId);
  if (decision.action === 'SEND' && pdfBytes && fileName) {
    try {
      const res = await callN8n<{ ok?: boolean; messageId?: string; threadId?: string; error?: string }>(
        'ceebuild-send-mail',
        {
          from: MAIL_FROM,
          to: emails.to,
          cc,
          subject: `CEEBUILD : Offer ${d.docketNoQtnNo ?? d.id} – ${d.utility ?? 'supply'}`,
          body: offerMailBody(d.partyName, d.docketNoQtnNo ?? String(d.id), d.utility, extra.enclosures, isBasis),
          attachments: [{ fileName, mimeType: 'application/pdf', base64: Buffer.from(pdfBytes).toString('base64') }, ...extra.attachments],
          ref: { kind: 'OFFER', docketId, docketNo: d.docketNoQtnNo, runId: run.id, mode },
        },
        AbortSignal.timeout(60_000),
      );
      if (!res || res.ok === false) throw new Error(res?.error ?? 'n8n refused');
      messageId = res.messageId ?? null;
      // The offer mail's thread: follow-up mails reply in it (Puja 25-12-2026).
      if (res.threadId) (report as Record<string, unknown>).mailThreadId = res.threadId;
      sentAt = new Date();
    } catch (e) {
      status = 'FAILED';
      error = [error, `mail not sent: ${(e as Error).message.slice(0, 300)}`].filter(Boolean).join('; ');
    }
  }
  const row = await prisma.offerSend.create({
    data: {
      docketId,
      docketNo: d.docketNoQtnNo,
      partyName: d.partyName,
      bomCheckRunId: run.id,
      mode,
      status,
      reason: decision.reason.slice(0, 2000),
      toEmails: emails.to.join(', ') || null,
      ccEmails: decision.action === 'SEND' ? cc.join(', ') || null : null,
      fileName,
      s3Key,
      contentHash: hash,
      offerValue: value,
      checkReport: report as unknown as Prisma.InputJsonValue,
      messageId,
      error,
      decidedByName: mode === 'PUJA_APPROVED' ? byName : null,
      sentAt,
    },
  });
  await prisma.editLog.create({
    data: {
      tableName: 'offer_sends',
      recordId: row.id,
      fieldName: 'ALL_FIELDS',
      oldValue: 'NONE (New Record)',
      newValue: JSON.stringify({ docketId, docketNo: d.docketNoQtnNo, runId: run.id, mode, status, reason: decision.reason, to: emails.to, value, s3Key, error }).slice(0, 4000),
      userName: `${LOG_USER} – ${byName}`,
    },
  });
  return { offerSendId: row.id, decision };
}

/** Older HELD offer rows of a docket -> CLEARED (reason kept + note); edit_logs per row. */
export async function clearOldHeld(docketId: number, runId: number, why: string): Promise<number> {
  const old = await prisma.offerSend.findMany({ where: { docketId, status: 'HELD', OR: [{ bomCheckRunId: null }, { bomCheckRunId: { lt: runId } }] }, select: { id: true, reason: true } });
  for (const o of old) {
    await prisma.offerSend.update({ where: { id: o.id }, data: { status: 'CLEARED', reason: `${o.reason ?? ''} – cleared: ${why}`.slice(0, 2000) } });
    await prisma.editLog.create({ data: { tableName: 'offer_sends', recordId: o.id, fieldName: 'status', oldValue: 'HELD', newValue: `CLEARED – ${why}`, userName: LOG_USER } });
  }
  return old.length;
}

async function approverEmails(): Promise<string[]> {
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { bomCheckApproverEmail: true } });
  return (ps?.bomCheckApproverEmail ?? '').split(/[;,\s]+/).filter((x) => /@/.test(x));
}

/** Lines whose BOM was listed as per IS (no technical specification with the enquiry): stated in the offer. */
async function asPerIsBasis(docketId: number): Promise<string[]> {
  const intake = await prisma.enquiryIntake.findFirst({ where: { docketId, status: { not: 'FAILED' } }, orderBy: { id: 'desc' }, select: { autoCost: true } });
  const lines = ((intake?.autoCost ?? null) as { lines?: { description?: string | null; basis?: string; isStandards?: string[] }[] } | null)?.lines ?? [];
  return lines.filter((l) => l.basis === 'AS_PER_IS' || (l.isStandards?.length ?? 0) > 0).map((l) => `${(l.description ?? 'Item').slice(0, 80)}: ${(l.isStandards ?? []).join('; ')}`);
}

export function offerMailBody(party: string | null, offerNo: string, utility: string | null, enclosures: string[] = [], isBasis: string[] = []): string {
  return [
    'Dear Sir / Madam,',
    '',
    `Please find attached our offer ${offerNo}${utility ? ` for supply under ${utility}` : ''}${party ? ` for ${party}` : ''}, with the price schedule (Annexure-A) and our terms and conditions.`,
    ...(isBasis.length ? ['', 'No technical specification was attached to your enquiry: the bill of material is as per the Indian Standards –', ...isBasis.map((x) => `  • ${x}`)] : []),
    ...(enclosures.length ? ['', 'Enclosures (documents of this enquiry / offer):', ...enclosures.map((x) => `  • ${x}`)] : []),
    'We look forward to your valued order. Please feel free to contact us for any clarification.',
    '',
    'Thanks & Regards,',
    'Ms. Puja Agarwal',
    'For Ceebuild Company Private Limited',
    'Contact: 88200 44755 / 96747 55238',
  ].join('\n');
}

/** Fire-and-forget hook from the BOM check (never throws into the check). */
export function queueOffer(docketId: number, runId: number, mode: OfferMode, byName: string) {
  void processOffer(docketId, runId, mode, byName).catch((e) => console.error(`Offer auto-send of docket ${docketId} (run ${runId}) failed`, e));
}

// ------------------------------------------------------------------ holds, log, approve

export async function offerPanel(docketId: number) {
  const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { id: true, partyName: true, offerHoldForPuja: true, offerHoldReason: true, offerEmail: true } });
  if (!d) throw new UserError('Docket not found.');
  const pk = partyKey(d.partyName);
  const [hold, globalOn, emails, log] = await Promise.all([
    pk ? prisma.offerPartyHold.findUnique({ where: { partyKey: pk } }) : null,
    offerAutoSendOn(),
    partyEmails(docketId, d.offerEmail),
    prisma.offerSend.findMany({ where: { docketId }, orderBy: { id: 'desc' }, take: 30 }),
  ]);
  // Puja 25-12-2026: offer validity + the latest BOM-change review (party request / our side, VA, ways to cut cost).
  const change = await (await import('./offerRules')).offerChangeStatus(docketId).catch(() => ({ last: null, review: null }));
  return {
    validity: change.last ? { sentAt: change.last.sentAt.toISOString(), validTill: change.last.validTill, valid: change.last.valid, days: change.last.days } : null,
    changeReview: change.review ? { askedBy: change.review.asked_by, outcome: change.review.outcome, note: change.review.note, newVaPct: change.review.new_va_pct, options: Array.isArray(change.review.options) ? change.review.options.map(String) : [], at: change.review.created_at.toISOString() } : null,
    followups: await (await import('./followups')).followupsForDocket(docketId).catch(() => []),
    globalOn,
    mailGuard: offerMailGuard(),
    docketHold: d.offerHoldForPuja,
    docketHoldReason: d.offerHoldReason,
    partyName: d.partyName,
    partyHold: !!hold,
    partyHoldReason: hold?.reason ?? null,
    offerEmail: d.offerEmail,
    to: emails.to,
    toSource: emails.source,
    log: log.map((r) => ({
      id: r.id,
      runId: r.bomCheckRunId,
      mode: r.mode,
      status: r.status,
      reason: r.reason,
      to: r.toEmails,
      value: r.offerValue?.toNumber() ?? null,
      pdfUrl: r.s3Key ? `/api/attachments/${encodeURIComponent(r.s3Key)}` : null,
      error: r.error,
      decidedBy: r.decidedByName,
      sentAt: r.sentAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      checks: summariseChecks(r.checkReport),
    })),
  };
}

function summariseChecks(rep: unknown): string {
  const r = rep as { status?: string; counts?: { pass: number; fail: number; na: number; pending: number }; results?: { code: string; status: string }[] } | null;
  if (!r?.counts) return '';
  const fails = (r.results ?? []).filter((x) => x.status === 'FAIL' || x.status === 'PENDING').map((x) => x.code);
  return `${r.status ?? ''} · ${r.counts.pass} pass, ${r.counts.fail} fail, ${r.counts.na} N/A${fails.length ? ` (${fails.join(', ')})` : ''}`;
}

/** "Hold for Puja" on a docket (Admin). */
export async function setDocketHold(docketId: number, hold: boolean, reason: string, user: AuthUser) {
  const why = reason.trim().slice(0, 500) || null;
  return prisma.$transaction(async (tx) => {
    const d = await tx.dockerPartyName.findUnique({ where: { id: docketId }, select: { offerHoldForPuja: true, offerHoldReason: true } });
    if (!d) throw new UserError('Docket not found.');
    await tx.dockerPartyName.update({ where: { id: docketId }, data: { offerHoldForPuja: hold, offerHoldReason: hold ? why : null } });
    await tx.editLog.create({ data: { tableName: 'docket-party-name', recordId: docketId, fieldName: 'offer_hold_for_puja', oldValue: `${d.offerHoldForPuja}${d.offerHoldReason ? ` (${d.offerHoldReason})` : ''}`, newValue: `${hold}${hold && why ? ` (${why})` : ''}`, ...auditUser(user) } });
    return { docketId, hold };
  });
}

/** "Hold for Puja" for every docket of a party (Admin). */
export async function setPartyHold(partyName: string, hold: boolean, reason: string, user: AuthUser) {
  const pk = partyKey(partyName);
  if (!pk) throw new UserError('Party name is blank.');
  const why = reason.trim().slice(0, 500) || null;
  return prisma.$transaction(async (tx) => {
    const cur = await tx.offerPartyHold.findUnique({ where: { partyKey: pk } });
    if (hold) {
      const row = cur ? await tx.offerPartyHold.update({ where: { id: cur.id }, data: { reason: why, partyName: partyName.slice(0, 300) } }) : await tx.offerPartyHold.create({ data: { partyKey: pk, partyName: partyName.slice(0, 300), reason: why, createdByName: user.name } });
      await tx.editLog.create({ data: { tableName: 'offer_party_holds', recordId: row.id, fieldName: 'hold', oldValue: cur ? `hold (${cur.reason ?? ''})` : 'no hold', newValue: `hold${why ? ` (${why})` : ''} – ${partyName}`, ...auditUser(user) } });
    } else if (cur) {
      await tx.offerPartyHold.delete({ where: { id: cur.id } });
      await tx.editLog.create({ data: { tableName: 'offer_party_holds', recordId: cur.id, fieldName: 'DELETED', oldValue: JSON.stringify(cur), newValue: null, ...auditUser(user) } });
    }
    return { partyKey: pk, hold };
  });
}

/** Party mail for the offer (blank = enquiry sender). */
export async function setOfferEmail(docketId: number, email: string, user: AuthUser) {
  const list = extractEmails(email, []);
  const v = list.join(', ') || null;
  if (email.trim() && !list.length) throw new UserError('Give a valid mail address.');
  return prisma.$transaction(async (tx) => {
    const d = await tx.dockerPartyName.findUnique({ where: { id: docketId }, select: { offerEmail: true } });
    if (!d) throw new UserError('Docket not found.');
    await tx.dockerPartyName.update({ where: { id: docketId }, data: { offerEmail: v } });
    await tx.editLog.create({ data: { tableName: 'docket-party-name', recordId: docketId, fieldName: 'offer_email', oldValue: d.offerEmail, newValue: v, ...auditUser(user) } });
    return { docketId, offerEmail: v };
  });
}

/** Global OFFER_AUTO_SEND (Admin). */
export async function setOfferAutoSend(on: boolean, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const ps = await tx.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
    await tx.planSettings.upsert({ where: { id: 1 }, create: { id: 1, offerAutoSend: on, updatedByName: user.name }, update: { offerAutoSend: on, updatedByName: user.name } });
    await tx.editLog.create({ data: { tableName: 'plan_settings', recordId: 1, fieldName: 'offer_auto_send', oldValue: String(ps?.offerAutoSend ?? false), newValue: String(on), ...auditUser(user) } });
    return { on };
  });
}

/** Puja releases a held offer (Hold for Puja / earlier held): generate + send now on the latest approved check. */
export async function releaseHeldOffer(docketId: number, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) can release an offer.');
  const latest = await prisma.bomCheckRun.findFirst({ where: { docketId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!latest) throw new UserError('No BOM check on this docket yet.');
  if (latest.status !== 'APPROVED_AUTO' && latest.status !== 'APPROVED_PUJA') throw new UserError('The BOM check is not approved: approve the BOM first (Approve also sends the offer).');
  return processOffer(docketId, latest.id, 'PUJA_APPROVED', user.name);
}
