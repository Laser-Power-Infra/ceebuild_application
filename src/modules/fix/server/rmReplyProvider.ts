import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { FixModel } from '@/lib/fix/core';
import { mailById, overdueSteelReplies, queueEnquiry } from '@/modules/costing/server/rmEnquiry';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// "No steel offer from <supplier> for N days" (Puja 06-12-2026): a regular supplier did not reply to a steel rate
// enquiry within RM_REPLY_WAIT_DAYS. Fix = send the enquiry again (queued for n8n, Laser mailbox), enter the offer by
// hand (WhatsApp / phone), or "no offer this time" with a reason. Row key = "<mailId>:<sent yyyy-mm-dd>" – a resend
// gives a new sent date, so the flag comes back if that one is not answered either.

export const RMREPLY_LIST = 'rmreply';
const BACK = '/purchase/home#steel-rate';
const dmy = (s: string) => s.slice(0, 10).split('-').reverse().join('-');

async function load(rowKey: string): Promise<FixModel | null> {
  const mailId = Number(rowKey.split(':')[0]);
  const m = Number.isInteger(mailId) ? await mailById(mailId) : null;
  if (!m) return null;
  const od = (await overdueSteelReplies()).rows.find((r) => r.mailId === mailId);
  return {
    listKey: RMREPLY_LIST,
    rowKey,
    title: `No steel offer from ${m.supplier}`,
    owner: 'Purchase',
    whatsWrong: od ? `${m.supplier} has not sent a steel offer for ${od.days} days after the rate enquiry CB-RATE-${m.enquiryId}.` : `The enquiry CB-RATE-${m.enquiryId} to ${m.supplier} is answered or closed.`,
    facts: [
      { label: 'Enquiry', value: `CB-RATE-${m.enquiryId}` },
      { label: 'Supplier', value: m.supplier },
      { label: 'Sent on', value: m.sentAt ? dmy(m.sentAt) : '–' },
      { label: 'Sent to', value: m.toEmail ?? '–' },
      { label: 'Sent again before', value: String(m.resendCount) },
    ],
    suggestions: [{ choice: 'resend', title: 'Send the enquiry again', detail: 'Queued for n8n – goes from the Laser mailbox with the same [CB-RATE] tag.', ruleOk: true, ruleNote: null, score: 1 }],
    creates: [{ label: 'Enter the offer by hand', href: `/purchase/home?offer=${m.id}#steel-rate`, note: 'Rate given on WhatsApp / phone – the same checks apply.' }],
    notApplicable: { label: 'No offer this time', ruleOk: true, ruleNote: null, placeholder: 'Why (no stock, supplier busy, will quote next week …)' },
    state: (await fixStates(RMREPLY_LIST)).get(rowKey),
    back: BACK,
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const mailId = Number(rowKey.split(':')[0]);
  const m = Number.isInteger(mailId) ? await mailById(mailId) : null;
  if (!m) throw new UserError('This enquiry mail is no longer there.');
  if (input.kind === 'suggestion' && input.choice === 'resend') {
    const msg = await queueEnquiry(m.enquiryId, m.id, user, true);
    await saveFix({ listKey: RMREPLY_LIST, rowKey, action: 'CONFIRM', ruleOk: true, ruleNote: 'Enquiry sent again', targetLabel: `Resent to ${m.supplier}`, owner: 'Purchase' }, user);
    return msg;
  }
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Say why there is no offer.');
    await saveFix({ listKey: RMREPLY_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: true, ruleNote: 'No offer this time', reason: input.reason, targetLabel: m.supplier, owner: 'Purchase' }, user);
    return 'Closed: no offer this time.';
  }
  throw new UserError('Choose Send again, enter the offer by hand, or No offer this time.');
}

export const rmReplyProvider: FixProvider = {
  listKey: RMREPLY_LIST,
  title: 'Steel rate enquiry – no offer',
  caps: ['purchase.edit'],
  load,
  apply,
};
