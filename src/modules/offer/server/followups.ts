import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { execSettings } from '@/modules/orderExec/server/common';
import { dueSteps, fillText, istParts, salutation, type FuStep } from '@/lib/offer/followups';

// Offer follow-up + order acknowledgement (Puja 25-12-2026, voice). One row per offer and step in offer_followups.
// Stops at once when the party replied after the offer, a PO is booked, the enquiry is Lost / Regret or a newer offer
// went. Party mails / WhatsApp only while OFFER_AUTO_SEND is on (off = logged WOULD_SEND); Arpan's WhatsApp is internal.

const sql = Prisma.sql;
const BY = 'Offer follow-up (automatic)';
const OUR = /laserpowerinfra\.com|ceebuildcompany\.com|gmdalui/i;
const PUJA_FROM = 'puja.agarwal@laserpowerinfra.com';
const fmtDate = (d: Date) => istParts(d).ymd.split('-').reverse().join('-');

type Done = Map<number, Set<string>>;

async function logStep(offerSendId: number, docketId: number, step: FuStep | 'ORDER_ACK', status: string, note: string) {
  await prisma.$executeRaw(sql`INSERT INTO offer_followups (offer_send_id, docket_id, step, status, note) VALUES (${offerSendId}, ${docketId}, ${step}, ${status}, ${note.slice(0, 2000)})
    ON CONFLICT (offer_send_id, step) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, created_at = now()`);
  await prisma.editLog.create({ data: { tableName: 'offer_followups', recordId: offerSendId, fieldName: step, oldValue: null, newValue: `${status}: ${note}`.slice(0, 4000), userName: BY } }).catch(() => null);
}

async function partyGate(): Promise<{ allowed: boolean; why: string }> {
  const { offerAutoSendOn, offerMailGuard } = await import('./send');
  const guard = offerMailGuard();
  if (guard) return { allowed: false, why: guard };
  if (!(await offerAutoSendOn().catch(() => false))) return { allowed: false, why: 'OFFER_AUTO_SEND is off – logged only' };
  return { allowed: true, why: '' };
}

/** Why the follow-up of this offer stops, or null. */
async function stopReason(o: { id: number; docketId: number; sentAt: Date }): Promise<string | null> {
  const newer = await prisma.offerSend.findFirst({ where: { docketId: o.docketId, status: 'SENT', id: { gt: o.id } }, select: { id: true } });
  if (newer) return `newer offer #${newer.id} sent`;
  if (await prisma.order.findFirst({ where: { docketId: o.docketId }, select: { id: true } })) return 'PO booked';
  const closed = await prisma.enquiryIntake.findFirst({ where: { docketId: o.docketId, outcome: { in: ['LOST', 'REGRET'] } }, select: { outcome: true } });
  if (closed) return `enquiry ${closed.outcome}`;
  const replies = await prisma.enquiryIntake.findMany({ where: { docketId: o.docketId, createdAt: { gt: o.sentAt } }, select: { sender: true, subject: true } });
  const r = replies.find((x) => x.sender && !OUR.test(x.sender));
  if (r) return `party replied ("${(r.subject ?? '').slice(0, 60)}")`;
  return null;
}

async function offerContext(o: { id: number; docketId: number; docketNo: string | null; partyName: string | null; toEmails: string | null; sentAt: Date; checkReport: unknown }) {
  const d = await prisma.dockerPartyName.findUnique({ where: { id: o.docketId }, select: { docketNoQtnNo: true, utility: true, customerPartyId: true } });
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: d?.docketNoQtnNo ?? '__none__' }, select: { itemNameParty: true }, take: 3 });
  const intake = await prisma.enquiryIntake.findFirst({ where: { docketId: o.docketId, classification: 'ENQUIRY' }, orderBy: { id: 'asc' }, select: { enquiryNo: true, subject: true, threadRef: true, extracted: true } });
  const itemTxt = items.map((i) => (i.itemNameParty ?? '').slice(0, 60)).filter(Boolean).join(', ');
  const ref = [intake?.enquiryNo ? `your enquiry ${intake.enquiryNo}` : intake?.subject ? `your enquiry "${intake.subject.slice(0, 80)}"` : null, itemTxt || null, d?.utility ? `(${d.utility})` : null].filter(Boolean).join(' – ') || `docket ${o.docketNo ?? o.docketId}`;
  // Buyer: primary contact of the party master, else the enquiry mail's signature.
  let name: string | null = null;
  let phone: string | null = null;
  if (d?.customerPartyId) {
    const c = await prisma.partyContact.findFirst({ where: { partyId: d.customerPartyId, active: true, OR: [{ whatsapp: { not: null } }, { phone: { not: null } }] }, orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }], select: { name: true, whatsapp: true, phone: true } });
    if (c) {
      name = c.name;
      phone = c.whatsapp || c.phone;
    }
  }
  const x = (intake?.extracted ?? {}) as { contactName?: string | null; contactPhone?: string | null };
  if (!phone && x.contactPhone) {
    phone = x.contactPhone;
    name = name ?? x.contactName ?? null;
  }
  // Thread: the offer mail's own thread (n8n reply), else the enquiry's thread.
  const rep = (o.checkReport ?? {}) as { mailThreadId?: string | null };
  const { intakeThread } = await import('@/modules/enquiry/server/bomRequest');
  const th = rep.mailThreadId ? { mailbox: 'ceebuild' as const, threadId: rep.mailThreadId } : intakeThread(intake?.threadRef ?? null);
  return { ref, name, phone, th, docketNo: o.docketNo ?? d?.docketNoQtnNo ?? String(o.docketId), utility: d?.utility ?? null };
}

async function sendMail(p: { th: { mailbox: 'ceebuild' | 'puja'; threadId: string } | null; to: string[]; subject: string; body: string; ref: Record<string, unknown> }): Promise<{ ok: boolean; note: string }> {
  const { callN8n } = await import('@/lib/n8n');
  const { MAIL_FROM } = await import('@/modules/inspection/server/calls');
  const puja = p.th?.mailbox === 'puja';
  try {
    const res = await callN8n<{ ok?: boolean; error?: string; reply?: boolean }>(
      puja ? 'ceebuild-send-mail-laser' : 'ceebuild-send-mail',
      { from: puja ? PUJA_FROM : MAIL_FROM, mailbox: puja ? 'laser' : 'ceebuild', to: p.to, cc: PUJA_FROM, subject: p.subject, body: p.body, attachments: [], threadId: p.th?.threadId ?? null, ref: p.ref },
      AbortSignal.timeout(120_000),
    );
    if (!res || res.ok === false) return { ok: false, note: `mail not sent: ${res?.error ?? 'n8n refused'}` };
    return { ok: true, note: `${res.reply ? 'replied in thread' : 'sent'} to ${p.to.join(', ')}` };
  } catch (e) {
    return { ok: false, note: `mail not sent: ${(e as Error).message.slice(0, 200)}` };
  }
}

async function arpan() {
  const { relayPerson } = await import('@/modules/controls/server/arpanRelay');
  return relayPerson();
}

async function doneSteps(ids: number[]): Promise<Done> {
  const rows = ids.length ? await prisma.$queryRaw<{ offer_send_id: number; step: string; status: string }[]>(sql`SELECT offer_send_id, step, status FROM offer_followups WHERE offer_send_id = ANY(${ids}::int[])`) : [];
  const m: Done = new Map();
  // FAILED steps are tried again; SENT / WOULD_SEND / SKIPPED are done.
  for (const r of rows) if (r.status !== 'FAILED') m.set(r.offer_send_id, (m.get(r.offer_send_id) ?? new Set()).add(r.step));
  return m;
}

/** Job `offer-followups` (every 30 min): runs the due steps of every sent offer since OFFER_FU_FROM. */
export async function runOfferFollowups(opts: { now?: Date } = {}) {
  const ex = await execSettings();
  if (String(ex.OFFER_FU_ON ?? 'true').toLowerCase() === 'false') return { status: 'off (exec_settings OFFER_FU_ON)' };
  const now = opts.now ?? new Date();
  const from = new Date(`${String(ex.OFFER_FU_FROM || '2026-12-25')}T00:00:00+05:30`);
  const offers = await prisma.offerSend.findMany({ where: { status: 'SENT', sentAt: { gte: from } }, orderBy: { id: 'asc' }, select: { id: true, docketId: true, docketNo: true, partyName: true, toEmails: true, sentAt: true, checkReport: true } });
  const done = await doneSteps(offers.map((o) => o.id));
  const { offerValidityDays } = await import('./offerRules');
  const { offerValidTill } = await import('@/lib/offer/offerRules');
  const days = await offerValidityDays();
  const gate = await partyGate();
  const rel = await arpan();
  const arpanList: { o: (typeof offers)[number]; line: string }[] = [];
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  for (const o of offers) {
    if (!o.sentAt) continue;
    const have = done.get(o.id) ?? new Set<string>();
    const validTill = offerValidTill(o.sentAt, days);
    const steps = dueSteps(o.sentAt, now, validTill, have);
    if (!steps.length) continue;
    const stop = await stopReason({ id: o.id, docketId: o.docketId, sentAt: o.sentAt });
    if (stop) {
      if (!have.has('STOPPED')) await logStep(o.id, o.docketId, 'STOPPED' as FuStep, 'SKIPPED', `follow-up stopped: ${stop}`);
      bump('stopped');
      continue;
    }
    const c = await offerContext({ ...o, sentAt: o.sentAt });
    const to = (o.toEmails ?? '').split(/[,;\s]+/).filter((e) => /@/.test(e) && !OUR.test(e));
    const vars = { salutation: salutation(c.name), ref: c.ref, to: o.toEmails ?? '', from: c.th?.mailbox === 'puja' ? PUJA_FROM : 'info@ceebuildcompany.com', arpan: rel.mobile ? `${rel.name}, ${rel.mobile}` : rel.name, docket: c.docketNo, date: fmtDate(o.sentAt), party: o.partyName ?? '' };
    const subject = `Re: CEEBUILD : Offer ${c.docketNo} – ${c.utility ?? 'supply'}`;
    for (const step of steps) {
      if (step === 'BUYER_WA') {
        if (!c.phone) {
          await logStep(o.id, o.docketId, step, 'SKIPPED', 'no buyer mobile in the party master / enquiry mail – WhatsApp not sent');
          continue;
        }
        const text = fillText(String(ex.OFFER_FU_BUYER_WA), vars);
        if (!gate.allowed) {
          await logStep(o.id, o.docketId, step, 'WOULD_SEND', `${gate.why} | to ${c.phone}: ${text}`);
          continue;
        }
        const { waQueue } = await import('@/lib/wa/outbox');
        const r = await waQueue([c.phone], text, { kind: 'OFFER_FOLLOWUP', toName: c.name ?? o.partyName, refTable: 'offer_sends', refId: o.id }).catch((e: Error) => [{ ok: false, error: e.message }]);
        await logStep(o.id, o.docketId, step, r.every((x) => x.ok) ? 'SENT' : 'FAILED', `to ${c.phone}${r.every((x) => x.ok) ? '' : `: ${r.map((x) => ('error' in x ? x.error : '')).join('; ')}`}`);
        bump(step);
      } else if (step === 'MAIL_11' || step === 'MAIL_16') {
        if (!to.length) {
          await logStep(o.id, o.docketId, step, 'SKIPPED', 'no party email on the offer');
          continue;
        }
        const body = fillText(String(step === 'MAIL_11' ? ex.OFFER_FU_MAIL1 : ex.OFFER_FU_MAIL2), vars);
        if (!gate.allowed) {
          await logStep(o.id, o.docketId, step, 'WOULD_SEND', `${gate.why} | ${subject}`);
          continue;
        }
        const r = await sendMail({ th: c.th, to, subject, body, ref: { kind: 'OFFER_FOLLOWUP', step, offerSendId: o.id, docketNo: c.docketNo } });
        await logStep(o.id, o.docketId, step, r.ok ? 'SENT' : 'FAILED', r.note);
        bump(step);
      } else if (step === 'ARPAN_WA') {
        arpanList.push({ o, line: `• ${c.docketNo} – ${o.partyName ?? ''} – ${c.ref.slice(0, 90)} – sent ${fmtDate(o.sentAt)} to ${o.toEmails ?? '-'}${c.phone ? ` (buyer ${c.phone})` : ''}` });
      } else if (step === 'VALIDITY_END') {
        // Puja's decision through the Arpan relay (rule 320 / 369): Approve = keep open (revised offer at today's
        // rates), Return = close (Lost – no response). Recorded in her name, entered by Arpan.
        const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
        const q = await submitForApproval(
          { source: 'offerkeep', approvalType: 'PUJA_OFFER_KEEP_OPEN', title: `${c.docketNo}: offer validity ended (${validTill}) – keep the enquiry open?`, detail: `${o.partyName ?? ''} – ${c.ref}. Offer sent ${fmtDate(o.sentAt)} to ${o.toEmails ?? '-'}, no PO / reply. Approve = keep open: a revised offer at today's rates goes through the normal costing, BOM check and VA rules. Return = close the enquiry (Lost – no response).`.slice(0, 2000), refTable: 'offer_sends', refId: o.id, party: o.partyName, amount: null, href: `/dockets/${o.docketId}` },
          { id: 0, name: BY },
        );
        await logStep(o.id, o.docketId, step, 'SENT', `queued for Puja's decision via Arpan (approval #${q.id})`);
        bump(step);
      }
    }
  }
  // Arpan: one message per kind per run, every offer once.
  const toArpan = async (items: { o: (typeof offers)[number]; line: string }[], step: FuStep, tpl: string) => {
    if (!items.length) return;
    const text = fillText(tpl, { list: items.map((x) => x.line).join('\n') }).slice(0, 3500);
    let status = 'SENT';
    let note = `to ${rel.name} ${rel.mobile ?? ''}`;
    if (process.env.NODE_TEST_CONTEXT) [status, note] = ['WOULD_SEND', 'test run'];
    else if (!rel.mobile) [status, note] = ['FAILED', `no WhatsApp number for ${rel.name}`];
    else {
      const { waQueue } = await import('@/lib/wa/outbox');
      const r = await waQueue([rel.mobile], text, { kind: 'OFFER_FOLLOWUP_ARPAN', toName: rel.name, refTable: 'offer_followups' }).catch((e: Error) => [{ ok: false, error: e.message }]);
      if (!r.every((x) => x.ok)) [status, note] = ['FAILED', r.map((x) => ('error' in x ? x.error : '')).join('; ')];
    }
    for (const x of items) await logStep(x.o.id, x.o.docketId, step, status, `${note} (${items.length} offer(s) in one message)`);
    bump(step);
  };
  await toArpan(arpanList, 'ARPAN_WA', String(ex.OFFER_FU_ARPAN_WA));
  return { status: 'ok', offers: offers.length, partyMail: gate.allowed ? 'on' : gate.why, ...counts };
}

/** Puja's keep open / close decision on an expired offer (approval queue source `offerkeep`, entered by Arpan). */
export async function decideKeepOpen(offerSendId: number, keepOpen: boolean, remark: string, byName: string) {
  const o = await prisma.offerSend.findUnique({ where: { id: offerSendId }, select: { docketId: true, docketNo: true } });
  if (!o) return 'Offer not found.';
  const note = `${keepOpen ? 'Kept open' : 'Closed'} after offer validity – decided by ${byName}${remark.trim() ? ` – ${remark.trim()}` : ''}`;
  if (!keepOpen) {
    const r = await prisma.enquiryIntake.updateMany({ where: { docketId: o.docketId, outcome: null }, data: { outcome: 'LOST', outcomeNote: `Lost – no response. ${note}`.slice(0, 1000) } });
    await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: o.docketId, fieldName: 'outcome', oldValue: null, newValue: `LOST (no response, ${r.count} enquiry row(s)): ${note}`.slice(0, 4000), userName: byName } });
    await logStep(offerSendId, o.docketId, 'VALIDITY_END', 'SENT', `decided CLOSE: ${note}`);
    return `${o.docketNo ?? o.docketId}: enquiry closed as Lost – no response.`;
  }
  await logStep(offerSendId, o.docketId, 'VALIDITY_END', 'SENT', `decided KEEP OPEN: ${note}`);
  void reviseAtToday(o.docketId, byName).catch((e) => console.error('[offer follow-up] revised offer', o.docketId, e));
  return `${o.docketNo ?? o.docketId}: kept open – a revised offer at today's rates goes through the normal checks.`;
}

/** Keep open: re-cost every item at today's rates, then the BOM check queues the revised offer (party request). */
export async function reviseAtToday(docketId: number, byName: string) {
  const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: d?.docketNoQtnNo ?? '__none__' }, select: { id: true } });
  const boms = items.length ? await prisma.itemBom.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, status: true } }) : [];
  const latest = new Map<number, { id: number; status: string | null }>();
  for (const b of boms) if (!latest.has(b.itemId)) latest.set(b.itemId, { id: b.id, status: b.status });
  const { previewCosting, saveCosting } = await import('@/modules/costing/server/compute');
  const { N8N_USER } = await import('@/lib/n8n');
  const user = { ...N8N_USER, username: 'offer-followup', name: byName };
  const notes: string[] = [];
  for (const b of latest.values()) {
    try {
      const pv = await previewCosting(b.id, {});
      await saveCosting(b.id, { apply: b.status === 'CONFIRMED' && pv.result.checks.ok, note: "Revised offer at today's rates – enquiry kept open after validity" }, user);
    } catch (e) {
      notes.push(`BOM #${b.id}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  const { runBomCheck } = await import('@/modules/bomCheck/server/run');
  await runBomCheck(docketId, { trigger: 'REVISED_OFFER_KEEP_OPEN', triggerDetail: `party enquiry kept open after validity – revised offer at today's rates${notes.length ? ` (${notes.join('; ')})` : ''}`, byName, force: true });
  await prisma.editLog.create({ data: { tableName: 'docker-party-name', recordId: docketId, fieldName: 'revised_offer', oldValue: null, newValue: `Re-costed at today's rates, BOM check run (revised offer through the offer rules)${notes.length ? ` – ${notes.join('; ')}` : ''}`.slice(0, 4000), userName: byName } });
}

/** Follow-up steps of the docket's offers, for the offer panel. */
export async function followupsForDocket(docketId: number) {
  const rows = await prisma.$queryRaw<{ offer_send_id: number; step: string; status: string; note: string | null; created_at: Date }[]>(sql`SELECT offer_send_id, step, status, note, created_at FROM offer_followups WHERE docket_id = ${docketId} ORDER BY created_at DESC LIMIT 30`).catch(() => []);
  return rows.map((r) => ({ offerSendId: r.offer_send_id, step: r.step, status: r.status, note: r.note, at: r.created_at.toISOString() }));
}

// ---------------------------------------------------------------- order acknowledgement

/** Acknowledge an accepted order on the PO thread (once per order; a revision "R1" is its own order). */
export async function sendOrderAck(orderId: number, byName = BY) {
  const done = await prisma.$queryRaw<{ status: string }[]>(sql`SELECT status FROM offer_followups WHERE offer_send_id = ${-orderId} AND step = 'ORDER_ACK'`).catch(() => []);
  if (done[0] && done[0].status !== 'FAILED') return { status: 'already', note: done[0].status };
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, poDate: true, docketId: true, deliveryDue: true, poExtract: true, lines: { select: { itemName: true }, take: 3 } } });
  if (!o) return { status: 'no order' };
  const ex = await execSettings();
  const rows = await prisma.contractReviewRow.findMany({ where: { orderId, deletedAt: null }, orderBy: [{ seq: 'asc' }], select: { label: true, poValue: true, decision: true, finalComment: true, aiComment: true } });
  const { deviationPoints } = await import('@/lib/orderExec/contractReview');
  const dev = deviationPoints(rows);
  const pe = (o.poExtract ?? {}) as Record<string, unknown>;
  const period = [pe.deliveryPeriod, pe.delivery, pe.deliverySchedule].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  let delivery = o.deliveryDue ? ` (delivery date ${fmtDate(o.deliveryDue)})` : period ? ` (${period.slice(0, 120)})` : '';
  if (String(ex.ACK_USE_FORECAST).toLowerCase() === 'true') {
    const v = await import('@/modules/cockpit/server/completionHistory').then((m) => m.orderCompletionView(orderId)).catch(() => null);
    const f = v?.lots.length ? { date: v.lots.map((l) => l.forecast).sort().slice(-1)[0] } : null;
    if (f?.date) delivery = ` (expected completion ${f.date})`;
  }
  const items = o.lines.map((l) => l.itemName ?? '').filter(Boolean).join(', ').slice(0, 160) || 'the ordered items';
  const body = fillText(String(ex.ORDER_ACK_MAIL), { salutation: 'Dear Sir / Madam,', po: o.poNumber, podate: fmtDate(o.poDate), items, delivery, deviations: dev.length ? `Confirmed deviations from the contract review:\n${dev.map((x) => `- ${x}`).join('\n')}` : '' });
  const thread = await prisma.orderMailThread.findFirst({ where: { orderId, removed: false, category: { in: ['PO/Order', 'Enquiry/Offer'] } }, orderBy: [{ category: 'desc' }, { lastDate: 'desc' }], select: { threadId: true } }).catch(() => null);
  const { partyEmails } = await import('./send');
  const to = (await partyEmails(o.docketId, null)).to.filter((e) => !OUR.test(e));
  const subject = `Re: Purchase Order ${o.poNumber} – order acknowledgement`;
  const gate = await partyGate();
  if (!gate.allowed) {
    await logStep(-orderId, o.docketId, 'ORDER_ACK', 'WOULD_SEND', `${gate.why} | ${subject} | to ${to.join(', ') || '-'}${thread ? ' (PO thread)' : ''}`);
    return { status: 'WOULD_SEND' };
  }
  if (!to.length && !thread) {
    await logStep(-orderId, o.docketId, 'ORDER_ACK', 'SKIPPED', 'no PO mail thread and no party email');
    return { status: 'SKIPPED' };
  }
  const r = await sendMail({ th: thread ? { mailbox: 'puja', threadId: thread.threadId } : null, to, subject, body, ref: { kind: 'ORDER_ACK', orderId, po: o.poNumber, by: byName } });
  await logStep(-orderId, o.docketId, 'ORDER_ACK', r.ok ? 'SENT' : 'FAILED', r.note);
  return { status: r.ok ? 'SENT' : 'FAILED', note: r.note };
}

/** Catch-up job part: orders whose contract review was approved on/after ORDER_ACK_FROM without an acknowledgement. */
export async function runOrderAcks() {
  const ex = await execSettings();
  const from = new Date(`${String(ex.ORDER_ACK_FROM || '2026-12-25')}T00:00:00+05:30`);
  const setups = await prisma.orderSetup.findMany({ where: { reviewStatus: 'APPROVED', approvedAt: { gte: from } }, select: { orderId: true } });
  const out: Record<string, number> = {};
  for (const s of setups) {
    const r = await sendOrderAck(s.orderId).catch((e) => ({ status: `error ${(e as Error).message.slice(0, 60)}` }));
    out[r.status] = (out[r.status] ?? 0) + 1;
  }
  return out;
}
