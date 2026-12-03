import 'server-only';
import { prisma } from '@/lib/prisma';
import { getSettings } from '@/modules/admin/server/settings';
import { enquiryDrawingOptions } from '@/modules/itemMaster/server/enquiryOptions';
import { approvalMarks, fillTemplate, wordingFrom, type ApprovalMark, type Wording } from '@/lib/offer/wording';

// "Subject to approval" / "Regret" marks on the offer lines of a docket (03-12-2026 r4). Source = the
// pre-approved drawing options of the docket's enquiry (r3, enquiry_drawing_choices + the mandatory
// utility flag). Wording from admin_settings (lib/offer/wording.ts).

export async function offerWording(): Promise<Wording> {
  return wordingFrom(await getSettings().catch(() => ({})));
}

export interface OfferApproval {
  /** Offer line text per item id ("Subject to approval of drawing / QAP by KESCo" / "Regret - not quoted"). */
  lines: Map<number, { mark: ApprovalMark; text: string; note: string | null }>;
  /** Extra term printed after the standard terms when any line is subject to approval. */
  term: { label: string; text: string } | null;
}

export async function offerApprovalMarks(docketId: number, utility: string | null, itemIds: number[]): Promise<OfferApproval> {
  const empty: OfferApproval = { lines: new Map(), term: null };
  if (!itemIds.length) return empty;
  const intakes = await prisma.enquiryIntake.findMany({ where: { docketId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!intakes.length) return empty;
  const [choices, mandatoryRules] = await Promise.all([
    prisma.enquiryDrawingChoice.findMany({ where: { intakeId: { in: intakes.map((i) => i.id) }, itemId: { in: itemIds } }, orderBy: { chosenAt: 'desc' } }),
    prisma.utilityDrawingRule.count({ where: { deletedAt: null, active: true, mandatory: true } }),
  ]);
  // The mandatory-utility flag needs the option list (only computed when such a rule exists at all).
  const flagged = new Set<number>();
  if (mandatoryRules > 0) {
    const opts = await enquiryDrawingOptions(intakes[0].id).catch(() => null);
    for (const it of opts?.items ?? []) if (it.flag) flagged.add(it.itemId);
  }
  const choiceOf = new Map<number, (typeof choices)[number]>();
  for (const c of choices) if (!choiceOf.has(c.itemId)) choiceOf.set(c.itemId, c);
  const marks = approvalMarks(itemIds.map((id) => ({ itemId: id, choice: choiceOf.get(id)?.choice ?? null, flagged: flagged.has(id) })));
  if (!marks.size) return empty;
  const w = await offerWording();
  const vars = { utility };
  const lines: OfferApproval['lines'] = new Map();
  for (const [id, mark] of marks) lines.set(id, { mark, text: fillTemplate(mark === 'REGRET' ? w.regretLine : w.lineClause, vars), note: choiceOf.get(id)?.note ?? null });
  const anySta = [...marks.values()].includes('SUBJECT_TO_APPROVAL');
  return { lines, term: anySta ? { label: w.termLabel, text: fillTemplate(w.termText, vars) } : null };
}
