import 'server-only';
import { prisma } from '@/lib/prisma';

// Puja 25-12-2026: an enquiry that names its item only generically ("GI fabricated items") gets a docket with that line
// and ONE professional reply asking the party for the BOM / drawings. It goes as a REPLY on the party's own enquiry
// thread ("purane mail pe hi jayega"), from the mailbox the enquiry came to: Ceebuild mailbox -> n8n ceebuild-send-mail
// (info@ceebuild), Puja's mailbox -> ceebuild-send-mail-laser; n8n replies in the thread (threadId) with everyone on it
// in To / CC (never Souvik / Samrat / laserentry). Only while the offer auto-send switch is on
// (off = "would send" logged). Once per enquiry (edit_logs enquiry_intakes / bom_request). The docket then waits for
// the party's BOM, which is read by the normal rules.

const FROM = 'puja.agarwal@laserpowerinfra.com';

/** Mailbox + Gmail thread of an enquiry intake (thread:<id> = Ceebuild mailbox, puja:thread:<id> = Puja's). */
export function intakeThread(threadRef: string | null | undefined): { mailbox: 'ceebuild' | 'puja'; threadId: string } | null {
  const m = /^(puja:)?thread:([0-9A-Za-z_-]{6,64})$/.exec(String(threadRef ?? '').trim());
  return m ? { mailbox: m[1] ? 'puja' : 'ceebuild', threadId: m[2] } : null;
}
const emailOf = (s: string | null | undefined) => /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(s ?? '')?.[0] ?? null;

export function bomRequestMail(p: { subject: string | null; docketNo: string; item: string; contactName?: string | null }) {
  const subj = (p.subject ?? '').trim();
  return {
    subject: /^re:/i.test(subj) ? subj : `Re: ${subj || 'Your enquiry'}`,
    body: [
      `Dear ${p.contactName?.trim() ? p.contactName.trim() : 'Sir / Madam'},`,
      '',
      `Thank you for your enquiry for "${p.item}". We have registered it under our reference ${p.docketNo}.`,
      '',
      'To prepare an accurate offer, kindly share the bill of materials (BOM) / approved drawings with the item-wise quantities, the required finish (hot-dip galvanised / painted / black) and the delivery location.',
      '',
      'We will submit our offer promptly on receipt.',
      '',
      'Regards,',
      'Puja Agarwal',
      'GM – R&D and Operations',
      'Laser Power & Infra Limited (Ceebuild)',
    ].join('\n'),
  };
}

export async function requestBomForGenericEnquiry(intakeId: number, docketNo: string, item: string) {
  const done = await prisma.editLog.findFirst({ where: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'bom_request' }, select: { id: true } });
  if (done) return { status: 'already' as const };
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId }, select: { subject: true, sender: true, extracted: true, threadRef: true } });
  if (!intake) return { status: 'missing' as const };
  const x = (intake.extracted ?? {}) as { contactEmail?: string | null; contactName?: string | null };
  const to = emailOf(x.contactEmail) ?? emailOf(intake.sender);
  const m = bomRequestMail({ subject: intake.subject, docketNo, item, contactName: x.contactName });
  const { offerAutoSendOn } = await import('@/modules/offer/server/send');
  const auto = await offerAutoSendOn().catch(() => false);
  let status: string;
  if (!to) status = 'WOULD_SEND – no party e-mail';
  else if (!auto || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) status = 'WOULD_SEND – OFFER_AUTO_SEND off';
  else {
    try {
      const { callN8n, n8nConfigured } = await import('@/lib/n8n');
      if (!n8nConfigured()) throw new Error('n8n not set up');
      const th = intakeThread(intake.threadRef);
      const hook = th?.mailbox === 'ceebuild' ? 'ceebuild-send-mail' : 'ceebuild-send-mail-laser';
      const res = await callN8n<{ ok?: boolean; error?: string; reply?: boolean }>(hook, { from: th?.mailbox === 'ceebuild' ? 'info@ceebuildcompany.com' : FROM, mailbox: th?.mailbox === 'ceebuild' ? 'ceebuild' : 'laser', to: [to], cc: FROM, subject: m.subject, body: m.body, attachments: [], threadId: th?.threadId ?? null, ref: { kind: 'ENQUIRY_BOM_REQUEST', intakeId, docketNo } }, AbortSignal.timeout(120_000));
      if (!res || res.ok === false) throw new Error(res?.error || 'n8n did not send');
      status = res.reply ? 'SENT (reply in the enquiry thread)' : 'SENT';
    } catch (e) {
      status = `FAILED – ${(e as Error).message.slice(0, 200)}`;
    }
  }
  // Only a SENT mail closes it (bom_request); a would-send is logged once (bom_request_draft) and tried again later.
  const field = status.startsWith('SENT') ? 'bom_request' : 'bom_request_draft';
  const logged = field === 'bom_request' ? null : await prisma.editLog.findFirst({ where: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: field, newValue: { startsWith: status } }, select: { id: true } });
  if (!logged) await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: field, oldValue: null, newValue: `${status}: ${to ?? '-'} | ${m.subject}`.slice(0, 4000), userName: 'Enquiry intake (auto)' } });
  return { status, to };
}
