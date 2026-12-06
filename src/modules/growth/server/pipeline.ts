import 'server-only';
import { prisma } from '@/lib/prisma';
import { enquiryTracker, type EnquiryRow } from '@/modules/enquiry/server/intake';
import { LASER_GROUP, conversionByParty, daysBetween, pipelineFunnel, stageOf, type PipelineEnquiry } from '@/lib/growth/pipeline';
import { num } from '@/lib/growth/pricing';
import { enquiryGroup, inPeriod, parseList, pipeStage, stageCounts, summaryByGroup, summaryByState, type PipeStage } from '@/lib/enquiry/summary';
import { getGrowthSettings } from './settings';

// Enquiries page (Puja 01-12-2026 23:25): pipeline, party-wise conversion by number / qty / value,
// Laser clubbed as "Laser (group)", party click -> its enquiries with state.

export type PipelineRow = PipelineEnquiry & {
  row: EnquiryRow;
  group: string;
  /** r3 (Puja 01-12-2026 §1): stage tile, VA %, lost reason, end client, district, edited state, Drive folder. */
  pipe: PipeStage;
  vaPct: number | null;
  lostReason: string | null;
  endClient: string | null;
  district: string | null;
  stateEdited: boolean;
  driveStatus: string;
  driveUrl: string | null;
  /** Finish asked on the items (MS_BLACK / HDG …). */
  finishes: string[];
};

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
  const [tracker, settings, itemSet] = await Promise.all([
    enquiryTracker(),
    getGrowthSettings(),
    prisma.enquiryItemSettings.findUnique({ where: { id: 1 } }).catch(() => null),
  ]);
  const docketIds = [...new Set(tracker.map((r) => r.docketId).filter((x): x is number => !!x))];
  const nos = [...new Set(tracker.map((r) => r.docketNo).filter((x): x is string => !!x))];
  const ids = tracker.map((r) => r.id);
  const [dockets, snaps, items, intakes, costs, outcomes, metas, followups] = await Promise.all([
    docketIds.length ? prisma.dockerPartyName.findMany({ where: { id: { in: docketIds } }, select: { id: true, state: true, deliveryState: true, utility: true, customerPartyId: true } }) : [],
    docketIds.length ? prisma.quotationSnapshot.findMany({ where: { docketId: { in: docketIds } }, select: { docketId: true, totalValue: true, rev: true }, orderBy: { rev: 'desc' } }) : [],
    nos.length ? prisma.itemTable.findMany({ where: { docketNoQtnNo: { in: nos } }, select: { docketNoQtnNo: true, qty: true, uom: true, unitWtOfMemberKg: true, weightPerPiece: true, finish: true } }) : [],
    prisma.enquiryIntake.findMany({ where: { id: { in: ids } }, select: { id: true, extracted: true } }),
    docketIds.length ? prisma.itemCosting.findMany({ where: { docketId: { in: docketIds } }, select: { docketId: true, itemId: true, vaPct: true, id: true }, orderBy: { id: 'desc' } }) : [],
    prisma.enquiryOutcomeDetail.findMany({ where: { intakeId: { in: ids } }, select: { intakeId: true, reasonCode: true } }),
    prisma.enquiryMeta.findMany({ where: { intakeId: { in: ids } } }).catch(() => []),
    prisma.growthFollowup.findMany({ where: { kind: 'QUOTE', refKey: { in: ids.map((i) => `enquiry:${i}`) } }, select: { refKey: true } }),
  ]);
  const partyIds = [...new Set(dockets.map((d) => d.customerPartyId).filter((x): x is number => !!x))];
  const parties = partyIds.length ? await prisma.partyMaster.findMany({ where: { id: { in: partyIds } }, select: { id: true, partyGroup: true } }) : [];
  const rules = { laserPatterns: settings.laserPatterns, laserDomains: parseList(itemSet?.laserEmailDomains), laserGroupName: itemSet?.laserGroupName ?? 'Laser' };
  const firstFollowup = settings.quoteFollowupDays[0] ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const rows: PipelineRow[] = tracker.map((r) => {
    const d = dockets.find((x) => x.id === r.docketId);
    const ex = (intakes.find((x) => x.id === r.id)?.extracted ?? {}) as { state?: string; deliveryState?: string; utility?: string; project?: string };
    const meta = metas.find((m) => m.intakeId === r.id);
    const snap = snaps.find((s) => s.docketId === r.docketId);
    const value = snap?.totalValue ? snap.totalValue.toNumber() : r.draftTotal;
    // VA %: latest costing per item of the docket, averaged.
    const seen = new Set<number>();
    const vas: number[] = [];
    for (const c of costs) {
      if (c.docketId !== r.docketId || seen.has(c.itemId)) continue;
      seen.add(c.itemId);
      vas.push(c.vaPct.toNumber());
    }
    const group = enquiryGroup({ party: r.partyName, partyGroup: parties.find((p) => p.id === d?.customerPartyId)?.partyGroup ?? null, sender: r.sender }, rules);
    return {
      id: r.id,
      party: r.partyName,
      state: meta?.stateName || d?.deliveryState || d?.state || ex.deliveryState || ex.state || null,
      quotedOn: r.sentOn ?? r.quoted,
      ordered: r.ordered,
      outcome: r.outcome,
      qtyMt: itemsMt(items.filter((i) => i.docketNoQtnNo === r.docketNo)),
      value: value ?? null,
      mailDate: r.mailDate,
      row: r,
      group,
      pipe: pipeStage({
        outcome: r.outcome,
        ordered: r.ordered,
        sentOn: r.sentOn,
        docketId: r.docketId,
        items: r.items,
        bomReady: r.bomReady,
        costed: r.costed,
        followups: followups.filter((f) => f.refKey === `enquiry:${r.id}`).length,
        sentAgeDays: r.sentOn ? daysBetween(r.sentOn.slice(0, 10), today) : null,
        firstFollowupDay: firstFollowup,
      }),
      vaPct: vas.length ? Math.round((vas.reduce((a, b) => a + b, 0) / vas.length) * 10) / 10 : null,
      lostReason: outcomes.find((o) => o.intakeId === r.id)?.reasonCode ?? (r.outcome === 'REGRET' ? 'REGRET' : null),
      endClient: meta?.endClient || d?.utility || ex.utility || ex.project || null,
      district: meta?.district ?? null,
      stateEdited: !!meta?.stateName,
      driveStatus: meta?.driveStatus ?? 'NONE',
      driveUrl: meta?.driveUrl ?? null,
      finishes: [...new Set(items.filter((i) => i.docketNoQtnNo === r.docketNo).map((i) => i.finish).filter((x): x is string => !!x))],
    };
  });
  return { rows, laserPatterns: settings.laserPatterns };
}

export interface PipelineFilter {
  party: string | null;
  from: string | null;
  to: string | null;
  /** Include (default) or exclude Laser (group). */
  laser: 'include' | 'exclude';
}

export async function enquiryPipeline(f: PipelineFilter | string | null) {
  const flt: PipelineFilter = typeof f === 'object' && f !== null ? f : { party: f ?? null, from: null, to: null, laser: 'include' };
  const [{ rows: all, laserPatterns }, prospects] = await Promise.all([pipelineRows(), prisma.growthProspect.count({ where: { deletedAt: null } }).catch(() => 0)]);
  const rows = all.filter((r) => inPeriod(r.mailDate, flt.from, flt.to) && (flt.laser === 'include' || r.group !== LASER_GROUP));
  const conversion = conversionByParty(rows, laserPatterns);
  const funnel = pipelineFunnel(rows, laserPatterns, prospects);
  const stages = { ENQUIRY: 0, QUOTED: 0, CONVERTED: 0, LOST: 0, REGRET: 0 } as Record<string, number>;
  for (const r of rows) stages[stageOf(r)]++;
  const sumRows = rows.map((r) => ({ id: r.id, group: r.group, state: r.state, stage: r.pipe, quoted: !!r.quotedOn || r.pipe === 'WON', qtyMt: r.qtyMt, value: r.value, vaPct: r.vaPct, lostReason: r.lostReason }));
  return {
    conversion,
    funnel,
    stages,
    pipeTiles: stageCounts(rows.map((r) => ({ stage: r.pipe }))),
    summary: summaryByGroup(sumRows),
    byState: summaryByState(sumRows),
    partyRows: flt.party ? rows.filter((r) => r.group === flt.party) : [],
    partyStates: flt.party ? summaryByState(sumRows.filter((r) => r.group === flt.party)) : [],
    laserRows: rows.filter((r) => r.group === LASER_GROUP),
    filter: flt,
    rows,
  };
}
