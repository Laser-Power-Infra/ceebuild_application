'use server';

import { write, toId } from '@/lib/actionResult';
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
