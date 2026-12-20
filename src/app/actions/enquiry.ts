'use server';

import { write, toId, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { approveBacklog, setEnquiryOutcome } from '@/modules/enquiry/server/intake';

// Rev 2 §2 E5: Admin (Puja) gives a backlog enquiry its docket number, or closes an enquiry
// (PO received / Lost / Regret with a reason), or reopens it.

export async function approveBacklogAction(id: unknown) {
  return write((user) => approveBacklog(toId(id, 'enquiry'), user), { roles: ADMIN_ROLES });
}

export async function setEnquiryOutcomeAction(id: unknown, outcome: unknown, note: unknown, detail?: unknown) {
  const d = (detail && typeof detail === 'object' ? detail : {}) as Record<string, unknown>;
  const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
  return write(
    (user) =>
      setEnquiryOutcome(toId(id, 'enquiry'), typeof outcome === 'string' && outcome ? outcome : null, typeof note === 'string' ? note : null, user, {
        reasonCode: typeof d.reasonCode === 'string' ? d.reasonCode : null,
        competitor: typeof d.competitor === 'string' ? d.competitor : null,
        l1RatePerKg: num(d.l1RatePerKg),
        l1ValueRs: num(d.l1ValueRs),
        ourRatePerKg: num(d.ourRatePerKg),
        itemHint: typeof d.itemHint === 'string' ? d.itemHint : null,
      }),
    { roles: ADMIN_ROLES },
  );
}

// Enquiry auto-close as lost (Puja 06-12-2026): Admin sets the days and may run it now (dry run first).
export async function saveEnquiryAutoLostDaysAction(days: unknown) {
  return write(async (user) => (await import('@/modules/enquiry/server/autoLost')).saveAutoLostDays(days, user), { roles: ADMIN_ROLES });
}
export async function runEnquiryAutoLostAction(dryRun: unknown) {
  return write(async (user) => (await import('@/modules/enquiry/server/autoLost')).runEnquiryAutoLost({ dryRun: dryRun !== false, by: user.name }), { roles: ADMIN_ROLES });
}

// Fix 31 (Puja 06-12-2026): approved offers not sent (Send = offer auto-send path; OFFER_AUTO_SEND off = "would send"),
// one docket = one enquiry (Admin renumbers / marks duplicate), Regret? batch list (Regret / Lost / Keep open).
export async function sendApprovedOffersAction(docketIds: unknown) {
  return write(
    async (user) => (await import('@/modules/enquiry/server/offerQueue')).sendApprovedOffers((Array.isArray(docketIds) ? docketIds : [docketIds]).map((x) => toId(x, 'docket')), user),
    { roles: ADMIN_ROLES },
  );
}
export async function resolveDocketDuplicateAction(intakeId: unknown, action: unknown) {
  return write(async (user) => (await import('@/modules/enquiry/server/offerQueue')).resolveDocketDuplicate(toId(intakeId, 'enquiry'), String(action ?? ''), user), { roles: ADMIN_ROLES });
}
export async function batchEnquiryDecisionAction(ids: unknown, decision: unknown, reason: unknown, code: unknown) {
  return write(
    async (user) =>
      (await import('@/modules/enquiry/server/offerQueue')).batchEnquiryDecision(Array.isArray(ids) ? ids : [], String(decision ?? ''), String(reason ?? ''), typeof code === 'string' && code ? code : null, user),
    { roles: ADMIN_ROLES },
  );
}

// Enquiry annexure upload + enquiry logged by hand (user 05-12-2026). FormData: `input` (JSON) and `files` (one or more).
const ANNEX_MAX = 12 * 1024 * 1024;
async function upFiles(form: FormData) {
  const out: { name: string; type: string; bytes: Buffer }[] = [];
  for (const f of form.getAll('files')) {
    if (!f || typeof f !== 'object' || !('arrayBuffer' in f)) continue;
    const file = f as File;
    if (!file.size) continue;
    if (file.size > ANNEX_MAX) throw new UserError(`${file.name} is larger than 12 MB.`);
    out.push({ name: file.name || 'annexure', type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
  }
  return out;
}
const formInput = (form: FormData) => {
  try {
    const v = JSON.parse(String(form.get('input') ?? '{}'));
    return (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  } catch {
    throw new UserError('Invalid form.');
  }
};

export async function attachAnnexureAction(form: FormData) {
  return write(
    async (user) => {
      const { attachAnnexure } = await import('@/modules/enquiry/server/annexure');
      return attachAnnexure(toId(formInput(form).intakeId, 'enquiry'), await upFiles(form), user);
    },
    { roles: rolesWith('costing.edit'), fallback: 'Could not read the annexure' },
  );
}

export async function logEnquiryAction(form: FormData) {
  return write(
    async (user) => {
      const { logEnquiry } = await import('@/modules/enquiry/server/annexure');
      return logEnquiry(formInput(form), await upFiles(form), user);
    },
    { roles: rolesWith('costing.edit'), fallback: 'Could not log the enquiry' },
  );
}

// Puja 20-12-2026: offers mailed by hand from the mailbox – found in the mail archive (offer PDF of the docket) or marked.
export async function syncOffersSentByMailAction() {
  return write(async (user) => (await import('@/modules/enquiry/server/offerQueue')).syncOffersSentByMail(user.name), { roles: ADMIN_ROLES });
}
export async function markOfferSentByHandAction(docketId: unknown, remark: unknown) {
  return write(async (user) => (await import('@/modules/enquiry/server/offerQueue')).markOfferSentByHand(toId(docketId, 'docket'), String(remark ?? ''), user), { roles: ADMIN_ROLES });
}
