import 'server-only';
import { prisma } from '@/lib/prisma';
import { enquiryTracker, type EnquiryRow } from '@/modules/enquiry/server/intake';
import { conversionByParty, partyGroup, pipelineFunnel, stageOf, type PipelineEnquiry } from '@/lib/growth/pipeline';
import { num } from '@/lib/growth/pricing';
import { getGrowthSettings } from './settings';

// Enquiries page (Puja 01-12-2026 23:25): pipeline, party-wise conversion by number / qty / value,
// Laser clubbed as "Laser (group)", party click -> its enquiries with state.

export type PipelineRow = PipelineEnquiry & { row: EnquiryRow; group: string };

/** MT of a docket's items: kg / MT units directly, else qty × unit weight. Null when nothing is measurable. */
function itemsMt(items: { qty: string | null; uom: string | null; unitWtOfMemberKg: string | null; weightPerPiece: string | null }[]): number | null {
  let kg = 0;
  let any = false;
  for (const i of items) {
    const q = num(i.qty);
    if (q === null) continue;
    const u = String(i.uom ?? '').toLowerCase().trim();
    if (/^(kg|kgs)$/.test(u)) kg += q;
    else if (/^(mt|ton|tons|tonne|t)$/.test(u)) kg += q * 1000;
    else {
      const w = num(i.unitWtOfMemberKg) ?? num(i.weightPerPiece);
      if (w === null) continue;
      kg += q * w;
    }
    any = true;
  }
  return any ? Math.round(kg / 10) / 100 : null;
}

export async function pipelineRows(): Promise<{ rows: PipelineRow[]; laserPatterns: string[] }> {
  const [tracker, settings] = await Promise.all([enquiryTracker(), getGrowthSettings()]);
  const docketIds = [...new Set(tracker.map((r) => r.docketId).filter((x): x is number => !!x))];
  const nos = [...new Set(tracker.map((r) => r.docketNo).filter((x): x is string => !!x))];
  const [dockets, snaps, items, intakes] = await Promise.all([
    docketIds.length ? prisma.dockerPartyName.findMany({ where: { id: { in: docketIds } }, select: { id: true, state: true, deliveryState: true } }) : [],
    docketIds.length ? prisma.quotationSnapshot.findMany({ where: { docketId: { in: docketIds } }, select: { docketId: true, totalValue: true, rev: true }, orderBy: { rev: 'desc' } }) : [],
    nos.length ? prisma.itemTable.findMany({ where: { docketNoQtnNo: { in: nos } }, select: { docketNoQtnNo: true, qty: true, uom: true, unitWtOfMemberKg: true, weightPerPiece: true } }) : [],
    prisma.enquiryIntake.findMany({ where: { id: { in: tracker.map((r) => r.id) } }, select: { id: true, extracted: true } }),
  ]);
  const rows: PipelineRow[] = tracker.map((r) => {
    const d = dockets.find((x) => x.id === r.docketId);
    const ex = (intakes.find((x) => x.id === r.id)?.extracted ?? {}) as { state?: string; deliveryState?: string };
    const snap = snaps.find((s) => s.docketId === r.docketId);
    const value = snap?.totalValue ? snap.totalValue.toNumber() : r.draftTotal;
    return {
      id: r.id,
      party: r.partyName,
      state: d?.deliveryState || d?.state || ex.deliveryState || ex.state || null,
      quotedOn: r.sentOn ?? r.quoted,
      ordered: r.ordered,
      outcome: r.outcome,
      qtyMt: itemsMt(items.filter((i) => i.docketNoQtnNo === r.docketNo)),
      value: value ?? null,
      mailDate: r.mailDate,
      row: r,
      group: partyGroup(r.partyName, settings.laserPatterns),
    };
  });
  return { rows, laserPatterns: settings.laserPatterns };
}

export async function enquiryPipeline(party: string | null) {
  const [{ rows, laserPatterns }, prospects] = await Promise.all([pipelineRows(), prisma.growthProspect.count({ where: { deletedAt: null } }).catch(() => 0)]);
  const conversion = conversionByParty(rows, laserPatterns);
  const funnel = pipelineFunnel(rows, laserPatterns, prospects);
  const stages = { ENQUIRY: 0, QUOTED: 0, CONVERTED: 0, LOST: 0, REGRET: 0 } as Record<string, number>;
  for (const r of rows) stages[stageOf(r)]++;
  return { conversion, funnel, stages, partyRows: party ? rows.filter((r) => r.group === party) : [] };
}
