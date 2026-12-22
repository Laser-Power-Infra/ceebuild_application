import 'server-only';
import { prisma } from '@/lib/prisma';
import { computeCosting, type CostLineInput } from '@/lib/costing/calc';
import { quoteUnit } from '@/lib/costing/units';
import { classifyFab } from '@/lib/costing/fab';
import { bomFlagsFor, detectFinish, FINISH_LABEL, type Finish } from '@/lib/finish';
import { getPlanSettings } from '@/modules/settings/server';
import { allRates } from './master';
import { rmPlanSettings } from './rmSettings';

// Rule 63 (Puja 22-12-2026 "ok krdo"): our cost of a target item with no applied Ceebuild costing = its latest APPROVED
// drawing in the Approved Drawing Library (the drawing's BOM lines = the standard BOM of that item), costed for ONE set
// today with the Costing Master (RM, zinc, galvanising, fabrication, wastage default, N&B) – the same computeCosting as
// every docket costing. Read-only: nothing is saved, so it always follows today's master rates. Freight is not included
// (no destination: ex-works). The finish comes from the drawing (type / remarks / line text); none stated = not costed
// (finish is never defaulted).

export interface ReferenceCost {
  drawingId: number;
  drawingNo: string;
  revision: string;
  utility: string;
  itemType: string;
  finish: Finish;
  /** One set, ex-works. */
  costPerSet: number;
  /** Billed kg of one set (galvanised weight when galvanised). */
  kgPerSet: number;
  costPerKg: number;
  /** Lines the costing could not cost (blank rate / section not in RM list) – the cost is then understated. */
  blankLines: string[];
}

export interface ReferenceSkip {
  drawingNo: string;
  itemType: string;
  why: string;
}

const dec = (v: { toNumber(): number } | null | undefined) => (v === null || v === undefined ? null : v.toNumber());

/** Approved drawings whose item type / drawing no. / remarks the matcher accepts, latest approval first. */
export async function referenceCosts(match: (text: string) => string | null): Promise<{ costs: Map<string, ReferenceCost>; skipped: ReferenceSkip[] }> {
  const drawings = await prisma.approvedDrawing
    .findMany({ where: { status: 'APPROVED' }, include: { lines: { orderBy: { rowNo: 'asc' } } }, orderBy: [{ approvalDate: 'desc' }, { id: 'desc' }] })
    .catch(() => []);
  const costs = new Map<string, ReferenceCost>();
  const skipped: ReferenceSkip[] = [];
  const picked = new Map<string, (typeof drawings)[number]>();
  for (const d of drawings) {
    const key = match(d.itemType) ?? match(`${d.drawingNo} ${d.remarks ?? ''}`);
    if (!key || !d.lines.length) continue;
    const text = `${d.itemType} ${d.remarks ?? ''} ${d.lines.map((l) => l.description ?? '').join(' ')}`;
    const finish = detectFinish(text);
    if (!finish) {
      if (!picked.has(key)) skipped.push({ drawingNo: d.drawingNo, itemType: d.itemType, why: 'finish not stated on the drawing' });
      continue;
    }
    if (!picked.has(key)) picked.set(key, d);
  }
  if (!picked.size) return { costs, skipped };

  const keys = [...new Set([...picked.values()].flatMap((d) => d.lines.map((l) => l.sectionKey).filter((k): k is string => !!k)))];
  const [sections, purchase, rates, settings, rm] = await Promise.all([
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } }),
    prisma.rmPurchaseItem.findMany({ where: { active: true }, select: { sectionKey: true, label: true } }),
    allRates(),
    getPlanSettings(),
    rmPlanSettings(),
  ]);
  const sectionKgm = Object.fromEntries(sections.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  const purchaseItems = Object.fromEntries(purchase.map((p) => [p.sectionKey, p.label]));
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

  for (const [key, d] of picked) {
    const finish = detectFinish(`${d.itemType} ${d.remarks ?? ''} ${d.lines.map((l) => l.description ?? '').join(' ')}`)!;
    const flags = bomFlagsFor(finish);
    const lines: CostLineInput[] = d.lines.map((l) => ({
      rowNo: l.rowNo,
      markNo: l.markNo,
      description: l.description,
      section: l.section,
      sectionKey: l.sectionKey,
      lengthMm: l.lengthMm,
      qtyPerSet: dec(l.qtyPerSet),
      kgPerM: dec(l.kgPerM),
      unitWtKg: dec(l.unitWtKg),
      category: l.category,
      scope: 'IN_SCOPE',
      nonBillable: l.nonBillable,
      rateKey: l.rateKey,
      sets: 1,
      group: null,
      fabCat: classifyFab({ sectionKey: l.sectionKey, section: l.section, description: l.description, lengthMm: l.lengthMm, structureType: d.itemType }),
    }));
    try {
      const r = computeCosting({
        lines,
        quoteUnit: quoteUnit('SET'),
        galvanised: flags.galvanised,
        painted: flags.painted,
        billingBasis: flags.billingBasis,
        destState: null,
        vaPct: null,
        quoteDate: today,
        sectionKgm,
        purchaseItems,
        planWastagePct: {},
        rates,
        zincMaxAgeDays: settings.zincRateMaxAgeDays,
        rmRegulars: rm.regulars,
        stdBarMm: settings.stdBarMm,
      });
      const kg = flags.billingBasis === 'GALV' ? r.structure.galvWtKg || r.structure.billedWtKg : r.structure.billedWtKg;
      if (!(r.costTotal > 0) || !(kg > 0)) {
        skipped.push({ drawingNo: d.drawingNo, itemType: d.itemType, why: 'drawing BOM could not be costed (no weight / rates)' });
        continue;
      }
      costs.set(key, {
        drawingId: d.id,
        drawingNo: d.drawingNo,
        revision: d.revision,
        utility: d.utility,
        itemType: d.itemType,
        finish,
        costPerSet: r.costTotal,
        kgPerSet: kg,
        costPerKg: r.costTotal / kg,
        blankLines: r.checks.blankLines ?? [],
      });
    } catch (e) {
      skipped.push({ drawingNo: d.drawingNo, itemType: d.itemType, why: `costing error: ${e instanceof Error ? e.message : 'error'}` });
    }
  }
  return { costs, skipped };
}

export const referenceFinishLabel = (f: Finish) => FINISH_LABEL[f];
