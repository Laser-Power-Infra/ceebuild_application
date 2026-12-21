import 'server-only';
import { prisma } from '@/lib/prisma';

/**
 * "No docket for this order": a PO that came without an offer of ours in the app. The order needs a docket, so it
 * goes on one shared placeholder docket (made on first use, logged); an Admin can move it to the real docket later
 * from the order's PO tab (changeOrderDocket). Nothing is quoted on it, so no quotation lines / BOM are copied.
 */
export const NO_DOCKET_NO = 'NO-DOCKET';
export const NO_DOCKET_LABEL = 'No docket – PO without our offer';

export async function noDocketId(userName: string): Promise<number> {
  const d = await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: NO_DOCKET_NO }, select: { id: true } });
  if (d) return d.id;
  const n = await prisma.dockerPartyName.upsert({
    where: { docketNoQtnNo: NO_DOCKET_NO },
    update: {},
    create: { docketNoQtnNo: NO_DOCKET_NO, partyName: NO_DOCKET_LABEL, type: 'NO_DOCKET', attachments: 'PO booked without an offer (docket) in the app – move the order to its docket when one is found.' },
    select: { id: true },
  });
  await prisma.editLog.create({
    data: { tableName: 'docket-party-name', recordId: n.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ docket: NO_DOCKET_NO, label: NO_DOCKET_LABEL }), userId: null, userName: userName.slice(0, 200) },
  });
  return n.id;
}
