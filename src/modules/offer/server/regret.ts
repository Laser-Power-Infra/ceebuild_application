import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { renderRegretPdf } from '@/lib/offer/regretPdf';
import { regretReason } from '@/lib/offer/wording';
import { offerWording } from './approvalWording';
import { logoBytes } from './send';

/**
 * Regret letter of an enquiry closed as REGRET (03-12-2026 r4). The reason is the one recorded with the
 * Regret action (enquiry_intakes.outcome_note, edit_logs). Rendered for download only: never mailed.
 */
export async function regretLetterPdf(intakeId: number) {
  const r = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!r) throw new UserError('Enquiry not found.');
  if (r.outcome !== 'REGRET') throw new UserError('Close the enquiry as "Regret" (with the reason) first.');
  const reason = regretReason(r.outcomeNote);
  if (!reason) throw new UserError('No regret reason recorded – reopen and regret it again with the reason.');
  const docket = r.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: r.docketId } }) : null;
  const e = (r.extracted ?? {}) as { party?: string; contactName?: string; utility?: string; enquiryNo?: string; enquiryDate?: string };
  const enquiryNo = r.enquiryNo || e.enquiryNo || null;
  const enquiryRef = enquiryNo ? `No. ${enquiryNo}${e.enquiryDate ? ` dated ${e.enquiryDate}` : ''}` : r.subject ? `"${r.subject.slice(0, 120)}"` : null;
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('-');
  const ref = r.docketNo || docket?.docketNoQtnNo || `ENQ-${r.id}`;
  const bytes = await renderRegretPdf({
    ref,
    date: today,
    partyName: docket?.partyName || e.party || r.partyName,
    address: docket?.address ?? null,
    contactName: e.contactName ?? null,
    utility: docket?.utility || e.utility || null,
    enquiryRef,
    reason,
    wording: await offerWording(),
    logoPng: logoBytes(),
  });
  return { bytes, fileName: `Regret_${ref}.pdf` };
}
