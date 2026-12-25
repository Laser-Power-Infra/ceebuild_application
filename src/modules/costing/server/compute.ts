import { isAdminRole } from '@/lib/auth/session';
import { rmPlanSettings } from './rmSettings';
import 'server-only';
import { freightChangeText, freightChanges } from '@/lib/freight/review';
import { requestBomCheck } from '@/modules/bomCheck/server/trigger';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { sectionKey, toNum } from '@/lib/bom/parse';
import { normalizeDocketNo } from '@/lib/dockets';
import { computeCosting, pickRate, setsFromItem, wastageFromPlan, type BillingBasis, type CostLineInput, type CostResult, type DiscountInput, type LoadBasis, type RateRow, type RateUsed } from '@/lib/costing/calc';
import { manualVa, offerRate, quoteUnit, ratePerSet, setsForSqm, unitCheck, type OfferRate, type UnitCheck } from '@/lib/costing/units';
import { manualPrices, type ManualPrice } from '@/lib/manualPrice';
import { classifyFab } from '@/lib/costing/fab';
import { classifyFabCategory } from '@/lib/costing/fabCategory';
import { freightOfItem, type ItemFreight } from '@/lib/freight/itemFreight';
import { buildPlaceIndex, DEST_MISSING, destinationOf, isExWorksBasis, type Destination } from '@/lib/freight/destination';
import { planIndent, type PlanPiece, type SectionInfo } from '@/lib/planning/cutting';
import { getPlanSettings } from '@/modules/settings/server';
import { planSettingsAsOn, sectionsAsOn } from '@/modules/masterVersions/server';
import { cutSettingsOf } from '@/modules/rm/server/common';
import { allRates } from './master';
import { weldBasisForBom } from './weld';
import { docketRateAge, type DocketRateAge } from './rateAge';
import { rateAgeLimits, rateAgeReport, type RateAgeReport } from '@/lib/costing/rateAge';
import { loadItem } from './itemBom';
import { itemBomSaleItems } from '@/lib/bom/saleItems';
import { loadSaleItemRules } from '@/modules/bom/server/saleItems';
import { NOT_COSTED_BOM_REQUIRED, BOM_BASIS_LABEL, bomBasis, bomWtPerSet, isStructureItem, offerBomBlocker, type BomBasis } from '@/lib/offerBom';
import { bomFinishMismatch, bomFlagsFor, detectFinish, FINISH_LABEL, FINISH_NOT_SPECIFIED, isFinish, matchEnquiryLine, offerLineBlockers, type Finish } from '@/lib/finish';

const dec = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

// Freight destination (Puja 30-11 item 25): the delivery destination, never the party's state.
let placeCache: { at: number; idx: Map<string, string> } | null = null;
async function placeIndex() {
  if (placeCache && Date.now() - placeCache.at < 3_600_000) return placeCache.idx;
  const rows = await prisma.freightHistory.findMany({ select: { toLoc: true, toPin: true } });
  placeCache = { at: Date.now(), idx: buildPlaceIndex(rows) };
  return placeCache.idx;
}
/** Freight destination of a docket: delivery state, else the state / PIN / place in the delivery location. */
export async function freightDestination(d: { deliveryState?: string | null; deliveryLocation?: string | null } | null): Promise<Destination> {
  const quick = destinationOf(d ?? {});
  if (quick.state || !String(d?.deliveryLocation ?? '').trim()) return quick;
  return destinationOf(d ?? {}, await placeIndex());
}
const today = () => new Date().toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface CostingPreview {
  bomId: number;
  bomStatus: string;
  quoteDate: string;
  itemQty: number | null;
  itemUom: string | null;
  /** SETS = given; WEIGHT = item kg / set weight; STRUCTURES = mixed BOM, each structure's own count. */
  setsBasis: 'SETS' | 'WEIGHT' | 'UNKNOWN' | 'STRUCTURES';
  destState: string | null;
  /** How the freight destination was found (delivery state / location / PIN / place), or why not. */
  destination: Destination;
  planNote: string | null;
  /** Net weight by section (all supplied structure pieces), for checking against a take-off. */
  sectionWeights: { key: string; label: string; kg: number; billableKg: number; inGtp: boolean; approved: boolean }[];
  netKg: number;
  result: CostResult;
  /** The offer in the enquiry's unit (Puja 30-11): kg per unit, Rs/kg, rate per unit, value = qty x rate. */
  offer: OfferRate;
  /** Rates this costing uses, their age and the one-line banner (Puja 06-12-2026). */
  rateAge?: RateAgeReport;
  /** Welding basis the costing used (Puja 06-12-2026); null = none (no welded lines, nothing entered). */
  weldBasis?: { weldedPct: number; weldMPerMt: number | null; label: string; drawingRef: string | null } | null;
}

export interface SavedCosting {
  id: number;
  quoteDate: string;
  vaPct: number;
  billingBasis: string;
  sets: number;
  sellPerKg: number;
  sellPerSet: number;
  sellTotal: number;
  nbSellTotal: number;
  boSellTotal: number;
  applied: boolean;
  appliedAt: string | null;
  createdByName: string | null;
  createdAt: string;
  okToApply: boolean;
  /** Rate in the enquiry unit (per m / set / no. / kg / MT) from the saved offer; null when not worked out. */
  offerUnit: string | null;
  offerRate: number | null;
}

/** Last quoted structure price per kg for the same item type on another docket (variance check). */
export async function lastQuoted(structureType: string | null, ourItemName: string | null): Promise<{ value: number; ref: string } | null> {
  const type = structureType || ourItemName;
  if (!type) return null;
  const rows = await prisma.$queryRaw<{ sell_per_kg: Prisma.Decimal; docket_no: string | null; created_at: Date }[]>`
    SELECT c.sell_per_kg, d.docket_no_qtn_no AS docket_no, c.created_at
    FROM item_costings c JOIN item_boms b ON b.id = c.bom_id
    LEFT JOIN "docket-party-name" d ON d.id = c.docket_id
    WHERE c.applied AND upper(coalesce(b.structure_type, '')) = upper(${type})
    ORDER BY c.applied_at DESC NULLS LAST, c.id DESC LIMIT 1`;
  if (rows[0]) return { value: rows[0].sell_per_kg.toNumber(), ref: `${rows[0].docket_no ?? 'docket'} on ${rows[0].created_at.toISOString().slice(0, 10)}` };
  // Fall back to the last price typed by hand for the same item type, this item included (per kg only).
  if (!ourItemName) return null;
  const prev = await prisma.itemTable.findFirst({
    where: { ourItemName: { equals: ourItemName, mode: 'insensitive' }, price: { not: null }, OR: [{ uomOfQtn: { equals: 'KG', mode: 'insensitive' } }, { uom: { equals: 'KG', mode: 'insensitive' } }] },
    orderBy: { id: 'desc' },
    select: { price: true, docketNoQtnNo: true },
  });
  const v = toNum(prev?.price);
  return v && v > 0 ? { value: v, ref: `${prev!.docketNoQtnNo ?? 'earlier docket'} (typed price)` } : null;
}

/** Everything the calculator needs, from the BOM, the masters and the docket. */
/** C1: BOM weight x sets vs the enquiry / PO quantity – more than this % apart blocks Apply. */
export const QTY_TOLERANCE_PCT = 5;

/**
 * Full-truck tonnage per despatch (Puja 02-12-2026, CEE-000541): the despatch kg of the docket's OTHER items,
 * from each one's latest costing (galvanised weight when galvanised). All items of a docket go to the same
 * delivery destination, so the trucks are chosen for the docket total and every item carries the same Rs/MT.
 */
async function docketOtherDespatchKg(docketNo: string | null, itemId: number): Promise<number> {
  if (!docketNo) return 0;
  const others = await prisma.itemTable.findMany({ where: { docketNoQtnNo: docketNo, NOT: { id: itemId } }, select: { id: true } });
  if (others.length === 0) return 0;
  const costings = await prisma.itemCosting.findMany({
    where: { itemId: { in: others.map((o) => o.id) } },
    orderBy: [{ applied: 'desc' }, { id: 'desc' }],
    select: { itemId: true, galvWtKg: true, blackWtKg: true, bom: { select: { galvanised: true } } },
  });
  const seen = new Set<number>();
  let kg = 0;
  for (const c of costings) {
    if (seen.has(c.itemId)) continue;
    seen.add(c.itemId);
    kg += (c.bom.galvanised ? c.galvWtKg : c.blackWtKg).toNumber();
  }
  return kg;
}

export async function previewCosting(bomId: number, opts: { vaPct?: number | null; quoteDate?: string | null; discount?: DiscountInput | null; /** What-if only (scripts): these rates instead of the Costing Master. */ rates?: RateRow[] }): Promise<CostingPreview> {
  const bom = await prisma.itemBom.findUnique({ where: { id: bomId }, include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } } } });
  if (!bom) throw new UserError('BOM not found.');
  const { item, docket } = await loadItem(bom.itemId);
  const quoteDate = opts.quoteDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.quoteDate) ? opts.quoteDate : today();

  const keys = [...new Set(bom.lines.map((l) => l.sectionKey).filter((k): k is string => !!k))];
  // Sale items clubbed in the structure BOM (Puja 09-12-2026) are never costed with it – RM, VA, zinc, freight –
  // whatever scope the line was given: one central rule for every costing path below.
  const saleHits = itemBomSaleItems({ ...bom, quoteUnit: item.uom }, await loadSaleItemRules());
  const saleIds = new Set([...saleHits.keys()].map((i) => bom.lines[i].id));
  const [sections, purchase, rates, settingsToday] = await Promise.all([
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true, maxBarMm: true, approved: true } }),
    prisma.rmPurchaseItem.findMany({ where: { active: true }, select: { sectionKey: true, label: true } }),
    opts.rates ? Promise.resolve(opts.rates) : allRates(),
    getPlanSettings(),
  ]);
  // Rev 2 §6: re-cost "as on" the costing date – section kg/m and settings as they were that day.
  const datedSections = await sectionsAsOn(keys, quoteDate);
  const settings = await planSettingsAsOn(settingsToday, quoteDate);
  const sectionKgm = Object.fromEntries(sections.map((s) => [s.sectionKey, datedSections.get(s.sectionKey)?.kgPerM ?? s.kgPerM.toNumber()]));
  const purchaseItems = Object.fromEntries(purchase.map((p) => [p.sectionKey, p.label]));

  // Structures: a mixed BOM takes each structure's own set count; a single structure with no count
  // takes it from the item quantity (kg / MT divided by the set weight, or nos / sets as given).
  const groups = bom.groups;
  const mixed = groups.length > 1;
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  const toLine = (l: (typeof bom.lines)[number], sets: number | null): CostLineInput => {
    const g = l.groupId ? groupOf.get(l.groupId) : undefined;
    return {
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
      scope: saleIds.has(l.id) ? 'NOT_IN_SCOPE' : l.scope,
      nonBillable: l.nonBillable,
      rateKey: l.rateKey,
      sets,
      group: mixed ? (g ? `${g.seq}. ${g.name}` : 'No structure') : null,
      // Fabrication category: set by hand on the line, else from section / description / item type.
      fabCat: l.fabCat ?? classifyFab({ sectionKey: l.sectionKey, section: l.section, description: l.description, lengthMm: l.lengthMm, structureType: g?.name ?? bom.structureType }),
    };
  };
  // Freight goes to the delivery destination (Puja 30-11): the delivery state, else the state / PIN /
  // place in the delivery location – never the party's (billing) state.
  const destination = await freightDestination(docket);
  const shipmentOtherKg = await docketOtherDespatchKg(docket?.docketNoQtnNo ?? null, item.id);
  const base = {
    shipmentOtherKg,
    galvanised: bom.galvanised,
    painted: bom.painted,
    billingBasis: bom.billingBasis as BillingBasis,
    destState: destination.state,
    quoteDate,
    sectionKgm,
    purchaseItems,
    rates,
    load: { basis: (bom.loadBasis === 'SPACE' ? 'SPACE' : 'WEIGHT') as LoadBasis, setsPerTruck: dec(bom.setsPerTruck) },
    // Item 26: coating mass from the BOM's galvanising spec; zinc rate age limit from the settings.
    galvSpec: bom.galvSpec,
    zincMaxAgeDays: settingsToday.zincRateMaxAgeDays,
    // Steel rate logic (Puja 06-12-2026): regular suppliers' quotes are firm; another length than the standard bar = cut length.
    rmRegulars: (await rmPlanSettings()).regulars,
    stdBarMm: settings.stdBarMm,
    quoteUnit: quoteUnit(item.uom),
    // Puja 25-12-2026: substation / transmission structures carry FAB_EXTRA per kg.
    fabCategory: item.fabCategory ?? classifyFabCategory(item.itemNameParty, bom.structureType, docket?.utility, docket?.deliveryLocation),
  };
  const qty = toNum(item.qty);
  const uomU = String(item.uom ?? '').trim().toUpperCase().replace(/[.s]/g, '');
  const qtyKgOf = qty === null ? null : /^(MT|TON|TONNE|TONNES|MTS)$/.test(uomU) ? qty * 1000 : /^(KG|KGS)$/.test(uomU) ? qty : null;
  // C1 (Puja 28-11): BOM weight x sets must match the enquiry / PO quantity within 5%, else Apply is blocked.
  let qtyMismatch: string | null = null;
  // Quote unit SQM (KESCo DTR fencing): sets (enclosures) = ROUNDUP(sqm / sqm per set of the item).
  const sqmPerSet = toNum(item.sqmPerSet);
  const sqmSets = quoteUnit(item.uom) === 'SQM' && qty !== null ? setsForSqm(qty, sqmPerSet) : null;
  let setsBasis: CostingPreview['setsBasis'];
  let lines: CostLineInput[];
  if (mixed) {
    setsBasis = 'STRUCTURES';
    lines = bom.lines.map((l) => {
      const g = l.groupId ? groupOf.get(l.groupId) : undefined;
      return toLine(l, g ? dec(g.sets) : null);
    });
  } else {
    const given = groups[0] ? dec(groups[0].sets) : null;
    if (given !== null && qtyKgOf) {
      // A weight-quoted item: the set count comes from the quantity (so the item total = price x quantity);
      // the BOM's own set count must agree with it within 5%.
      const oneSet = computeCosting({ ...base, lines: bom.lines.map((l) => toLine(l, 1)), vaPct: opts.vaPct ?? null, planWastagePct: {} });
      // Enquiry / PO quantities are theoretical black weights of every supplied piece.
      const setWt = oneSet.structure.blackWtKg;
      // No structure at all (a nuts & bolts / bought-out item in kg, CEE-000548 #5841: 553 kg N&B): the BOM line
      // carries the kg itself, there is no structure weight to compare – no quantity check, the BOM's set count.
      if (!(setWt > 0)) {
        setsBasis = 'SETS';
        lines = bom.lines.map((l) => toLine(l, given));
      } else {
      const bomKg = given * setWt;
      const pct = qtyKgOf > 0 ? ((bomKg - qtyKgOf) / qtyKgOf) * 100 : 0;
      if (Math.abs(pct) > QTY_TOLERANCE_PCT)
        qtyMismatch = `BOM weight ${r3(bomKg / 1000)} MT (${given} set(s) x ${r3(setWt)} kg black) vs item quantity ${r3(qtyKgOf / 1000)} MT (${pct > 0 ? '+' : ''}${r2(pct)}%)`;
      const d = setsFromItem(qty, item.uom, setWt);
      setsBasis = qtyMismatch ? 'SETS' : d.basis;
      lines = bom.lines.map((l) => toLine(l, qtyMismatch ? given : d.sets));
      }
    } else if (given !== null) {
      setsBasis = 'SETS';
      if (sqmSets !== null && Math.abs(sqmSets - given) > 1e-6) qtyMismatch = `BOM set count ${given} vs item quantity ${qty} sqm / ${sqmPerSet} sqm per set = ${sqmSets} sets`;
      if (qty !== null && qty > 0 && Math.abs(qty - given) > 1e-6 && /^(SET|SETS|NOS|NO|NUMBERS|PCS|EA)$/.test(uomU))
        qtyMismatch = `BOM set count ${given} vs item quantity ${qty} ${item.uom}`;
      lines = bom.lines.map((l) => toLine(l, given));
    } else if (sqmSets !== null) {
      setsBasis = 'SETS';
      lines = bom.lines.map((l) => toLine(l, sqmSets));
    } else {
      // Weight of one set on the billing basis (billable lines only), to turn a KG/MT quantity into sets.
      const oneSet = computeCosting({ ...base, lines: bom.lines.map((l) => toLine(l, 1)), vaPct: opts.vaPct ?? null, planWastagePct: {} });
      const setWt = oneSet.groups[0]?.billedWtPerSet ?? 0;
      const d = setsFromItem(qty, item.uom, setWt);
      setsBasis = d.basis;
      lines = bom.lines.map((l) => toLine(l, d.sets));
    }
  }

  // Wastage from the cutting plan (6 m standard / exact-multiple custom lengths, Planning Settings),
  // on the actual quantities of every structure (non-billable pieces are cut too).
  let planWastagePct: Record<string, number> = {};
  let planNote: string | null = null;
  const pieces: PlanPiece[] = [];
  const info: Record<string, SectionInfo> = {};
  for (const l of lines) {
    if (l.category !== 'STRUCTURE' || l.scope !== 'IN_SCOPE' || !l.sectionKey || !l.lengthMm || !(l.qtyPerSet && l.qtyPerSet > 0) || !(l.sets && l.sets > 0)) continue;
    const kgm = sectionKgm[l.sectionKey] ?? l.kgPerM;
    if (!kgm || !purchaseItems[l.sectionKey]) continue;
    const s = sections.find((x) => x.sectionKey === l.sectionKey);
    info[l.sectionKey] = { label: s?.label ?? l.section ?? l.sectionKey, kgPerM: kgm, maxBarMm: datedSections.get(l.sectionKey)?.maxBarMm !== undefined ? datedSections.get(l.sectionKey)!.maxBarMm ?? null : (s?.maxBarMm ?? null) };
    pieces.push({ markNo: l.markNo || `ROW ${l.rowNo}`, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qty: Math.ceil(l.qtyPerSet * l.sets - 1e-9) });
  }
  if (pieces.length) {
    try {
      const plan = planIndent(pieces, info, cutSettingsOf(settings), 'MIXED');
      // Sections needing fewer bars than the custom-length minimum take the master default wastage.
      planWastagePct = wastageFromPlan(plan.sections, settings.customMinBars);
      planNote = `Wastage from the cutting plan on the BOM quantities (sections needing under ${settings.customMinBars} bars use the master default), Mixed (custom exact-multiple + ${settings.stdBarMm} mm) bars, end allowance ${settings.endAllowanceMm} mm, kerf ${settings.kerfMm} mm${settings.confirmed ? '' : ' – Planning Settings not yet confirmed by the plant'}.`;
    } catch (e) {
      planNote = `Cutting plan could not run (${e instanceof Error ? e.message : 'error'}); master/default wastage used.`;
    }
  }

  const last = await lastQuoted(bom.structureType, item.ourItemName);
  // Welding basis of the docket (Puja 06-12-2026): saved > BOM welded lines; none for plain items.
  const { basis: weldBasis, hint: weldHint } = await weldBasisForBom(bomId, docket?.id ?? null);
  const result = computeCosting({ ...base, lines, vaPct: opts.vaPct ?? null, planWastagePct, lastPricePerKg: last, planConfirmed: settings.confirmed, discount: opts.discount ?? null, weld: weldBasis });
  if (weldHint) result.checks.messages.push(weldHint);
  const rateAge = rateAgeReport(result.ratesUsed, quoteDate, rateAgeLimits(rates, quoteDate));

  // Section-wise weight (net, all supplied pieces) for checking against an independent take-off.
  const bySection = new Map<string, { label: string; kg: number; billableKg: number; inGtp: boolean; approved: boolean }>();
  for (const l of result.lines) {
    if (l.category !== 'STRUCTURE' || !(l.sets > 0) || !l.kgPerM) continue;
    const src = lines.find((x) => x.rowNo === l.rowNo)!;
    const k = src.sectionKey ?? '?';
    const sec = sections.find((s) => s.sectionKey === k);
    const kg = (src.qtyPerSet ?? 0) * ((src.lengthMm ?? 0) / 1000) * l.kgPerM * l.sets;
    const cur = bySection.get(k) ?? { label: sec?.label ?? src.section ?? k, kg: 0, billableKg: 0, inGtp: !!sec, approved: !!sec?.approved };
    cur.kg += kg;
    if (!src.nonBillable) cur.billableKg += kg;
    bySection.set(k, cur);
  }
  // Weight of lines flagged before a kg/m was known (e.g. section not in the GTP) still counts, from the drawing's kg/m.
  for (const src of lines) {
    const res = result.lines.find((x) => x.rowNo === src.rowNo)!;
    if (src.category !== 'STRUCTURE' || res.kgPerM || !src.kgPerM || !(src.sets && src.sets > 0)) continue;
    const k = src.sectionKey ?? '?';
    const cur = bySection.get(k) ?? { label: `${src.section ?? k} (drawing kg/m)`, kg: 0, billableKg: 0, inGtp: false, approved: false };
    const kg = (src.qtyPerSet ?? 0) * ((src.lengthMm ?? 0) / 1000) * src.kgPerM * src.sets;
    cur.kg += kg;
    if (!src.nonBillable) cur.billableKg += kg;
    bySection.set(k, cur);
  }
  const sectionWeights = [...bySection.entries()]
    .map(([key, v]) => ({ key, label: v.label, kg: r3(v.kg), billableKg: r3(v.billableKg), inGtp: v.inGtp, approved: v.approved }))
    .sort((a, b) => b.kg - a.kg);
  const netKg = r3(sectionWeights.reduce((a, s) => a + s.kg, 0));

  const notApproved = sectionWeights.filter((s) => s.inGtp && !s.approved);
  if (notApproved.length) result.checks.messages.push(`Section(s) not in the approved GTP (flag – confirm with the client): ${notApproved.map((s) => `${s.label} ${r3(s.kg / 1000)} MT`).join(', ')}.`);
  const u = String(item.uom ?? '').trim().toUpperCase();
  const qtyKg = qty === null ? null : /^(MT|TON|TONNE|TONNES|MTS)$/.test(u) ? qty * 1000 : /^(KG|KGS)$/.test(u) ? qty : null;
  if (mixed && qtyKg) {
    const pct = r2(((netKg - qtyKg) / qtyKg) * 100);
    if (Math.abs(pct) > QTY_TOLERANCE_PCT) qtyMismatch = `BOM weight ${r3(netKg / 1000)} MT (black, all supplied pieces) vs item quantity ${r3(qtyKg / 1000)} MT (${pct > 0 ? '+' : ''}${pct}%)`;
    result.checks.messages.push(`BOM net weight ${r3(netKg / 1000)} MT (billable ${r3(result.structure.billedWtKg / 1000)} MT) vs item quantity ${r3(qtyKg / 1000)} MT (${pct > 0 ? '+' : ''}${pct}%).`);
  }
  // A mixed BOM quoted in sets / nos: the structures' set counts must add up to the item quantity
  // (the rate per set is the BOM weight / all sets).
  const eu = quoteUnit(item.uom);
  if (mixed && (eu === 'SET' || eu === 'NOS') && qty !== null && qty > 0 && Math.abs(result.totalSets - qty) > 1e-6)
    qtyMismatch = `BOM set count ${result.totalSets} (all structures) vs item quantity ${qty} ${item.uom}`;
  if (qtyMismatch) {
    result.checks.ok = false;
    (result.checks as { qtyMismatch?: string }).qtyMismatch = qtyMismatch;
    result.checks.messages.unshift(`BLOCKED – quantity check: ${qtyMismatch}. Differs by more than ${QTY_TOLERANCE_PCT}%: correct the set count or the item quantity before applying.`);
  }
  // Finish (Puja 30-11): costed on the item's finish only; galvanising never by default.
  const finishClash = bomFinishMismatch(item.finish, bom);
  if (finishClash || !item.finish) {
    result.checks.ok = false;
    result.checks.messages.unshift(
      finishClash
        ? `BLOCKED – finish: ${finishClash}. Recompute (Save) sets the BOM to the item finish.`
        : `BLOCKED – ${FINISH_NOT_SPECIFIED}: set the finish on the docket item before applying a price.`,
    );
  }
  if (!destination.state && !isExWorksBasis(docket?.price))
    result.checks.messages.unshift(`FLAG – ${destination.note}: the price is ex-works although the price basis is not ex-works. Set the delivery state on the docket.`);
  else if (!destination.state) result.checks.messages.push(`Price basis ex-works: no freight (${DEST_MISSING.toLowerCase()}).`);
  else if (isExWorksBasis(docket?.price)) result.checks.messages.push(`Price basis is ex-works but freight to ${destination.state} is included – check the price basis.`);
  else if (destination.source !== 'DELIVERY_STATE') result.checks.messages.push(`Freight destination: ${destination.note}.`);
  if (setsBasis === 'UNKNOWN') result.checks.messages.push('Item quantity is blank: totals are for 0 sets.');
  if (bom.status !== 'CONFIRMED') result.checks.messages.push('BOM is still a draft: confirm it before applying the price.');
  if (bom.matchLevel === 'ANY_ITEM') result.checks.messages.push('BOM is from a reference-only drawing (other utility/state): confirm with the client.');
  // Puja 30-11 (CEE-000533): the offer is in the enquiry's unit. Rate per kg (final, after any
  // discount; for a KG / MT item the structure total / the quoted kg so price x qty = the item total)
  // x kg per unit. No conversion -> "unit mismatch – conversion missing", blocked.
  const f = result.discount ? result.discount.factor : 1;
  const qKg = qty && qty > 0 && (eu === 'KG' || eu === 'MT') ? (eu === 'MT' ? qty * 1000 : qty) : null;
  const offer = offerRate({
    qty,
    enquiryUom: item.uom,
    // Item total / quoted kg: nuts & bolts and bought-outs of the item included (Puja 07-12-2026, CEE-000545 #5817:
    // a nuts & bolts item in kg had no rate – the structure part was 0).
    ratePerKg: qKg ? ((result.structure.sell + result.nutsBolts.sell + result.boughtOut.sell) * f) / qKg : result.structure.sellPerKg * f,
    billedWtKg: result.structure.billedWtKg,
    sets: result.sets ?? result.totalSets,
    sqmPerSet,
    otherSell: (result.nutsBolts.sell + result.boughtOut.sell) * f,
    totalSell: result.discount ? result.discount.finalPrice : result.grandSell,
  });
  if (offer.mismatch) {
    result.checks.ok = false;
    result.checks.messages.unshift(`BLOCKED – ${offer.mismatch.replace(/^unit/, 'Unit')}: set the enquiry unit / BOM set count before applying the price.`);
  } else if (offer.warning)
    result.checks.messages.push(
      offer.working
        ? `Warning – ${offer.warning.replace(/^unit/, 'Unit')}: offer rate = ${offer.working}.`
        : `Warning – ${offer.warning.replace(/^unit/, 'Unit')}: the costing has no price yet (BOM weight / rates blank).`,
    );
  else if (offer.working) result.checks.messages.push(`Offer in the enquiry unit: ${offer.working}.`);
  return { bomId, bomStatus: bom.status, quoteDate, itemQty: qty, itemUom: item.uom, setsBasis, destState: base.destState, destination, planNote, sectionWeights, netKg, result, offer, rateAge, weldBasis };
}

export async function listCostings(itemId: number): Promise<SavedCosting[]> {
  const rows = await prisma.itemCosting.findMany({ where: { itemId }, orderBy: { id: 'desc' }, take: 20 });
  return rows.map((c) => ({
    id: c.id,
    quoteDate: c.quoteDate.toISOString().slice(0, 10),
    vaPct: c.vaPct.toNumber(),
    billingBasis: c.billingBasis,
    sets: c.sets.toNumber(),
    sellPerKg: c.sellPerKg.toNumber(),
    sellPerSet: c.sellPerSet.toNumber(),
    sellTotal: c.sellTotal.toNumber(),
    nbSellTotal: c.nbSellTotal.toNumber(),
    boSellTotal: c.boSellTotal.toNumber(),
    applied: c.applied,
    appliedAt: c.appliedAt?.toISOString() ?? null,
    createdByName: c.createdByName,
    createdAt: c.createdAt.toISOString(),
    okToApply: !!(c.flags as { ok?: boolean } | null)?.ok,
    offerUnit: (c.detail as { offer?: { unit?: string | null } } | null)?.offer?.unit ?? null,
    offerRate: (c.detail as { offer?: { rate?: number | null } } | null)?.offer?.rate ?? null,
  }));
}

export async function costingDetail(id: number) {
  const c = await prisma.itemCosting.findUnique({ where: { id } });
  if (!c) throw new UserError('Costing not found.');
  return { id: c.id, quoteDate: c.quoteDate.toISOString().slice(0, 10), detail: c.detail as unknown as CostingPreview, createdByName: c.createdByName };
}

/**
 * Puja 30-11: the BOM is costed on the item's finish. When they disagree (e.g. an MS line on a BOM
 * still marked galvanised), recomputing sets the BOM's galvanised / painted / billing basis from the
 * item finish, logged. Nothing changes when the finish is not set or is OTHER.
 */
export async function syncBomFinish(bomId: number, user: AuthUser) {
  const bom = await prisma.itemBom.findUnique({ where: { id: bomId }, select: { id: true, itemId: true, galvanised: true, painted: true, billingBasis: true } });
  if (!bom) return false;
  const item = await prisma.itemTable.findUnique({ where: { id: bom.itemId }, select: { finish: true } });
  if (!isFinish(item?.finish) || item.finish === 'OTHER' || !bomFinishMismatch(item.finish, bom)) return false;
  const want = bomFlagsFor(item.finish as Finish, bom.billingBasis === 'BLACK' ? 'BLACK' : 'GALV');
  await prisma.$transaction(async (tx) => {
    await tx.itemBom.update({ where: { id: bomId }, data: want });
    const logs = (['galvanised', 'painted', 'billingBasis'] as const)
      .filter((k) => String(bom[k]) !== String(want[k]))
      .map((k) => ({ tableName: 'item_boms', recordId: bomId, fieldName: k, oldValue: String(bom[k]), newValue: `${want[k]} (item finish ${FINISH_LABEL[item.finish as Finish]})`, ...auditUser(user) }));
    if (logs.length) await tx.editLog.createMany({ data: logs });
  });
  return true;
}

/**
 * Save the costing (rates snapshot + result). With `apply`, also write the selling price to the
 * quotation item so it flows into the offer PDF: per kg for KG/MT items, per set otherwise.
 * Applying needs a confirmed BOM and no blank weight/rate; below-minimum VA needs an Admin.
 */
export async function saveCosting(
  bomId: number,
  opts: { vaPct?: number | null; quoteDate?: string | null; apply: boolean; note?: string; discount?: DiscountInput | null; vaApprovalReason?: string | null },
  user: AuthUser,
) {
  // Rev 2 §7: discount is Admin only and needs a reason.
  if (opts.discount) {
    if (!isAdminRole(user.role)) throw new UserError('Only an Admin can give a discount.');
    if (!opts.discount.reason?.trim()) throw new UserError('Give the reason for the discount.');
  }
  await syncBomFinish(bomId, user);
  const p = await previewCosting(bomId, opts);
  const r = p.result;
  // Discount scales every price (per kg, per set, N&B, bought-out) to the final price.
  const f = r.discount ? r.discount.factor : 1;
  // VA band (25-11): below the minimum is blocked for everyone (checks.ok is false); between the
  // minimum and the default VA needs an Admin's approval with a reason, kept with the costing.
  const vaApproval =
    r.checks.vaNeedsApproval && opts.vaApprovalReason?.trim() ? { reason: opts.vaApprovalReason.trim().slice(0, 300), by: user.name, at: new Date().toISOString() } : null;
  if (opts.apply) {
    if (p.bomStatus !== 'CONFIRMED') throw new UserError('The BOM is not approved yet: the automatic BOM check (docket costing page) must pass, or Puja must approve it, before the price is applied.');
    if (r.checks.belowMinVa) throw new UserError(`VA ${r.checks.effectiveVaPct}% is below the minimum ${r.minVaPct}%: blocked.`);
    if (!r.checks.ok) throw new UserError(`Cannot apply: ${r.checks.messages.join(' ')}`);
    if (r.checks.vaNeedsApproval) {
      if (!isAdminRole(user.role)) throw new UserError(`VA ${r.checks.effectiveVaPct}% is below the default: an Admin must approve it.`);
      if (!vaApproval) throw new UserError(`VA ${r.checks.effectiveVaPct}% is below the default: give the reason for the approval.`);
    }
  }
  const bom = await prisma.itemBom.findUnique({ where: { id: bomId }, select: { itemId: true, docketId: true, billingBasis: true } });
  const priceFields = (() => {
    if (!opts.apply) return null;
    // Puja 30-11 (CEE-000533): the quote unit is the enquiry unit, always – per kg / per MT / per set /
    // per no. / per metre – with the rate converted through kg per unit (p.offer). Never per kg for an
    // enquiry in sets. No conversion = blocked (checks.ok is false, so Apply was refused above).
    const o = p.offer;
    if (o.mismatch || o.rate === null) throw new UserError(`Cannot apply: ${o.mismatch ?? 'the costing has no price yet (BOM weight / rates are blank)'}.`);
    const billed = o.unit === 'KG' || o.unit === 'MT' ? (r.perSet ? (r.groups[0]?.billedWtPerSet ?? 0) : r.structure.billedWtKg) : o.unit === 'MTR' ? `${o.kgPerUnit} KG/MTR` : o.unit === 'SQM' ? `${o.kgPerUnit} KG/SQM` : o.kgPerUnit ?? '';
    return {
      price: String(o.rate),
      uomOfQtn: o.unit ?? (String(p.itemUom ?? '').trim() || null),
      weightPerPiece: String(billed),
      priceSource: 'COSTING',
      priceApprovedBy: null as string | null,
      // 30-11: the costing is the single source of freight; the item shows its freight per kg (inside the price).
      freightPerKg: String(r.freight.perKg ?? Math.round(r.freight.ratePerMt) / 1000),
    };
  })();

  return prisma.$transaction(async (tx) => {
    const c = await tx.itemCosting.create({
      data: {
        bomId,
        itemId: bom!.itemId,
        docketId: bom!.docketId,
        quoteDate: new Date(`${p.quoteDate}T00:00:00Z`),
        vaPct: r.vaPct,
        billingBasis: bom!.billingBasis,
        sets: r.sets ?? r.totalSets,
        blackWtKg: r.structure.blackWtKg,
        galvWtKg: r.structure.galvWtKg,
        costTotal: r2(r.structure.cost + r.nutsBolts.cost + r.boughtOut.cost),
        // Final (after discount) prices; the detail JSON keeps the price before discount and the discount.
        sellTotal: r.discount ? r.discount.finalPrice : r.grandSell,
        sellPerKg: r2(r.structure.sellPerKg * f),
        // Rate per set = rate per kg x kg per set (billing basis), mixed BOMs too (was 0 when there was
        // more than one structure, CEE-000533); the offer rate when the enquiry is in sets / nos.
        sellPerSet: (p.offer.unit === 'SET' || p.offer.unit === 'NOS') && p.offer.rate !== null ? p.offer.rate : p.offer.unit === 'SQM' && p.offer.ratePerSet ? p.offer.ratePerSet : ratePerSet(r.structure.sellPerKg * f, r.structure.billedWtKg, r.sets ?? r.totalSets),
        nbSellTotal: r2(r.nutsBolts.sell * f),
        boSellTotal: r2(r.boughtOut.sell * f),
        detail: { ...p, ratesUsed: r.ratesUsed } as unknown as Prisma.InputJsonValue,
        flags: { ...r.checks, vaApproval } as unknown as Prisma.InputJsonValue,
        applied: !!priceFields,
        appliedAt: priceFields ? new Date() : null,
        createdById: user.id,
        createdByName: user.name,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'item_costings',
        recordId: c.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({
          bomId,
          quoteDate: p.quoteDate,
          vaPct: r.vaPct,
          sellPerKg: r2(r.structure.sellPerKg * f),
          offer: { unit: p.offer.unit, kgPerUnit: p.offer.kgPerUnit, rate: p.offer.rate, value: p.offer.value, mismatch: p.offer.mismatch },
          sellTotal: r.discount ? r.discount.finalPrice : r.grandSell,
          discount: r.discount ? { mode: r.discount.mode, value: r.discount.value, amount: r.discount.amount, reason: r.discount.reason, effectiveVaPct: r.discount.effectiveVaPct } : null,
          vaApproval,
          applied: !!priceFields,
        }),
        ...auditUser(user),
      },
    });
    if (priceFields) {
      await tx.itemCosting.updateMany({ where: { itemId: bom!.itemId, id: { not: c.id }, applied: true }, data: { applied: false } });
      const item = await tx.itemTable.findUnique({ where: { id: bom!.itemId } });
      await tx.itemTable.update({ where: { id: bom!.itemId }, data: priceFields });
      const logs = (Object.keys(priceFields) as (keyof typeof priceFields)[])
        .filter((k) => String(item?.[k] ?? '') !== priceFields[k])
        .map((k) => ({ tableName: 'iteam-table', recordId: bom!.itemId, fieldName: k, oldValue: item?.[k] ?? null, newValue: `${priceFields[k]} (BOM costing #${c.id})`, ...auditUser(user) }));
      if (logs.length) await tx.editLog.createMany({ data: logs });
    }
    // Puja 01-12: the costing is part of the BOM check (C3 / C9 / C12) – re-check the docket.
    requestBomCheck({ bomId }, priceFields ? 'COSTING_APPLIED' : 'COSTING_SAVED', `costing #${c.id} of BOM #${bomId}`, user);
    return { id: c.id, applied: !!priceFields };
  });
}

export interface DocketCostRow {
  itemId: number;
  itemNameParty: string | null;
  ourItemName: string | null;
  qty: string | null;
  uom: string | null;
  price: string | null;
  uomOfQtn: string | null;
  /** sqm per set (enclosure) for a per-sqm enquiry (KESCo DTR fencing); null = not set. */
  sqmPerSet: number | null;
  /** "Freight rate changed – re-cost?" with old vs new (applied costing's freight vs today's master); null = unchanged. */
  freightChanged: string | null;
  bomId: number | null;
  bomStatus: string | null;
  bomSource: string | null;
  drawingRef: string | null;
  matchLevel: string | null;
  costingId: number | null;
  sellPerKg: number | null;
  sellPerSet: number | null;
  sets: number | null;
  sellTotal: number | null;
  nbSellTotal: number | null;
  boSellTotal: number | null;
  vaPct: number | null;
  flags: { belowMinVa?: boolean; variancePct?: number | null; ok?: boolean } | null;
  /** Typed price: review state (null = system costed). */
  manual: ManualPrice | null;
  /** Unit of quote vs unit of the enquiry (offer value in the client's unit). */
  unit: UnitCheck;
  /** Cost per kg the manual price is judged against: saved BOM costing, else an estimate from the item name. */
  cost: { perKg: number | null; basis: 'COSTING' | 'ESTIMATE' | null; note: string | null };
  /** VA % of a manual line (offer rate vs cost), and below the minimum. */
  manualVa: { vaPct: number | null; belowMin: boolean } | null;
  /** Finish of the line (null = not specified) and how it was set; BOM finish when a BOM exists. */
  finish: string | null;
  finishSource: string | null;
  finishNote: string | null;
  bomGalvanised: boolean | null;
  /** Enquiry vs offer: finish not specified / "Offer differs from enquiry: ..." (subset of blockers). */
  finishBlockers: string[];
  /** Why this line stops the offer being finalised. */
  blockers: string[];
  /** Offer stage (Puja 30-11, P2): which BOM / assembly the price is based on. */
  offerBom: OfferBomStatus;
  /**
   * Freight per kg (30-11): from the applied BOM costing (read-only, inside the price – never added
   * again); a typed freightPerKg only on an item with no costing ("MANUAL").
   */
  freight: ItemFreight;
}

export interface OfferBomStatus {
  /** Fabricated structure item (needs a BOM); bought-out / traded items do not. */
  structure: boolean;
  basis: BomBasis;
  label: string;
  bomStatus: string | null;
  drawingRef: string | null;
  wtPerSetKg: number | null;
  /** Structure groups (mixed BOM) and marks. */
  structures: number;
  marks: number;
  /** Latest item assembly drawing (offer-stage drawing capture), if any. */
  assemblyDrawingId: number | null;
  /** "Quoted without BOM – item not confirmed" (blocks the freeze unless an Admin overrides). */
  blocker: string | null;
}

/**
 * Enquiry-vs-offer comparison inputs for items: the line as read from the enquiry mail (latest reading
 * of the docket's enquiry intakes that has the same text) and the latest logged qty edit (a revision).
 */
export async function enquiryRefs(docketId: number | null, items: { id: number; itemNameParty: string | null }[]) {
  const ids = items.map((i) => i.id);
  const [intakes, qtyLogs] = await Promise.all([
    docketId ? prisma.enquiryIntake.findMany({ where: { docketId }, orderBy: [{ mailDate: 'desc' }, { id: 'desc' }], select: { extracted: true } }) : Promise.resolve([]),
    ids.length
      ? prisma.editLog.findMany({ where: { tableName: 'iteam-table', recordId: { in: ids }, fieldName: { in: ['qty', 'uom'] } }, orderBy: { id: 'desc' }, select: { recordId: true, fieldName: true, newValue: true, userName: true, createdAt: true } })
      : Promise.resolve([]),
  ]);
  type Line = { description?: string | null; qty?: unknown; unit?: string | null };
  const readings = intakes.map((r) => ((r.extracted as { items?: Line[] } | null)?.items ?? []).filter((l) => l && typeof l === 'object'));
  type Revision = { to: string | null; by: string | null; at?: string | null };
  const out: Record<number, { enquiryLine: { qty: string | null; unit: string | null } | null; qtyRevision: Revision | null; uomRevision: Revision | null }> = {};
  for (const i of items) {
    let hit: Line | null = null;
    for (const lines of readings) if ((hit = matchEnquiryLine(i.itemNameParty, lines))) break;
    const log = qtyLogs.find((l) => l.recordId === i.id && l.fieldName === 'qty');
    // A logged unit edit (e.g. CEE-000540 Mtr -> KG on the party's revised request) is a deliberate revision.
    const ulog = qtyLogs.find((l) => l.recordId === i.id && l.fieldName === 'uom');
    out[i.id] = {
      enquiryLine: hit ? { qty: hit.qty === null || hit.qty === undefined ? null : String(hit.qty), unit: hit.unit ?? null } : null,
      qtyRevision: log ? { to: log.newValue, by: log.userName } : null,
      uomRevision: ulog ? { to: ulog.newValue, by: ulog.userName, at: ulog.createdAt.toISOString().slice(0, 10) } : null,
    };
  }
  return out;
}

/** All items of a docket with their BOM and applied costing, for the docket summary. */
export async function docketCosting(docketId: number) {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) throw new UserError('Docket not found.');
  const no = docket.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : '';
  const items = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, orderBy: { id: 'asc' } }) : [];
  const ids = items.map((i) => i.id);
  const [boms, costings, latest, manual, rates] = await Promise.all([
    prisma.itemBom.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' } }),
    prisma.itemCosting.findMany({ where: { itemId: { in: ids }, applied: true }, orderBy: { id: 'desc' } }),
    prisma.itemCosting.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' }, select: { itemId: true, costTotal: true, blackWtKg: true, galvWtKg: true, billingBasis: true, sets: true, id: true } }),
    manualPrices(items),
    allRates(),
  ]);
  const quoteDate = today();
  const minVa = pickRate(rates, 'MIN_VA_PCT', null, quoteDate);
  const minVaPct = minVa ? minVa.value : null;
  const destination = await freightDestination(docket);
  const destState = destination.state;
  const estimates = await estimateCosts(items.filter((i) => manual[i.id] && !latest.some((c) => c.itemId === i.id)), rates, quoteDate, destState);
  const refs = await enquiryRefs(docket.id, items);
  const offerBoms = await offerBomStatuses(items, boms);
  const rows: DocketCostRow[] = items.map((i) => {
    const b = boms.find((x) => x.itemId === i.id) ?? null;
    const c = costings.find((x) => x.itemId === i.id) ?? null;
    const lc = latest.find((x) => x.itemId === i.id) ?? null;
    const m = manual[i.id] ?? null;
    // kg per set (billing basis) from the saved costing; the item's unit weight otherwise.
    const kgOf = (x: NonNullable<typeof lc>) => (x.billingBasis === 'GALV' ? x.galvWtKg : x.blackWtKg).toNumber();
    const kgPerSet = lc && lc.sets.toNumber() > 0 ? r3(kgOf(lc) / lc.sets.toNumber()) : null;
    const unit = unitCheck({ qty: toNum(i.qty), enquiryUom: i.uom, price: toNum(i.price), quoteUom: i.uomOfQtn, kgPerSet, unitWeight: i.weightPerPiece, sqmPerSet: toNum(i.sqmPerSet) });
    const cost: DocketCostRow['cost'] =
      lc && kgOf(lc) > 0
        ? { perKg: r2(lc.costTotal.toNumber() / kgOf(lc)), basis: 'COSTING', note: `BOM costing #${lc.id}` }
        : estimates[i.id] ?? { perKg: null, basis: null, note: m ? 'No BOM and no section in the item name: VA % cannot be judged – create the BOM' : null };
    const mva = m ? manualVa(unit.ratePerKg, cost.perKg, minVaPct) : null;
    const blockers: string[] = [];
    if (m && m.review !== 'APPROVED') blockers.push(m.review === 'REJECTED' ? `manual price rejected${m.remarks ? ` (${m.remarks})` : ''}` : 'manual price – Admin approval pending');
    // Puja 30-11: finish must be specified and the offer line must match the enquiry line.
    const finishBlockers = offerLineBlockers({
      enquiryText: i.itemNameParty,
      finish: i.finish,
      finishSource: i.finishSource,
      ourItemName: i.ourItemName,
      size: i.size,
      qty: i.qty,
      uom: i.uom,
      bom: b,
      enquiryLine: refs[i.id]?.enquiryLine ?? null,
      qtyRevision: refs[i.id]?.qtyRevision ?? null,
      uomRevision: refs[i.id]?.uomRevision ?? null,
      // Puja 30-11 (CEE-000533): never quote per kg when the enquiry is per set – a priced line whose
      // quote unit is not the enquiry unit is blocked even when it can be converted (re-apply the costing).
      // User 09-12-2026: a unit mismatch is a soft warning, never an offer blocker (the docket costing
      // page still shows it as an amber badge from row.unit.mismatch).
      unitMismatch: null,
    });
    blockers.push(...finishBlockers);
    // Item 25: no price yet (an estimate is only a reference) = not costed, blocks the offer.
    if (!String(i.price ?? '').trim()) blockers.push(NOT_COSTED_BOM_REQUIRED);
    return {
      itemId: i.id,
      itemNameParty: i.itemNameParty,
      ourItemName: i.ourItemName,
      qty: i.qty,
      uom: i.uom,
      price: i.price,
      uomOfQtn: i.uomOfQtn,
      sqmPerSet: toNum(i.sqmPerSet),
      freightChanged: c ? freightChangeText(freightChanges(((c.detail as { ratesUsed?: RateUsed[] } | null)?.ratesUsed ?? []), rates, quoteDate)) : null,
      bomId: b?.id ?? null,
      bomStatus: b?.status ?? null,
      bomSource: b?.source ?? null,
      drawingRef: b?.drawingRef ?? null,
      matchLevel: b?.matchLevel ?? null,
      costingId: c?.id ?? null,
      sellPerKg: c ? c.sellPerKg.toNumber() : null,
      sellPerSet: c ? c.sellPerSet.toNumber() : null,
      sets: c ? c.sets.toNumber() : null,
      sellTotal: c ? c.sellTotal.toNumber() : null,
      nbSellTotal: c ? c.nbSellTotal.toNumber() : null,
      boSellTotal: c ? c.boSellTotal.toNumber() : null,
      vaPct: c ? c.vaPct.toNumber() : null,
      flags: (c?.flags as DocketCostRow['flags']) ?? null,
      manual: m,
      unit,
      cost,
      manualVa: mva,
      finish: i.finish,
      finishSource: i.finishSource,
      finishNote: i.finishNote,
      bomGalvanised: b ? b.galvanised : null,
      finishBlockers,
      blockers: offerBoms[i.id].blocker ? [...blockers, offerBoms[i.id].blocker!] : blockers,
      offerBom: offerBoms[i.id],
      freight: freightOfItem(i.priceSource === 'MANUAL' ? null : (c?.detail ?? null), i.freightPerKg),
    };
  });
  // Puja 06-12-2026: one banner + table of the rates the applied costings use; red (> RED_DAYS) blocks the offer PDF.
  const rateAge: DocketRateAge | null = await docketRateAge(docket.id).catch((e) => {
    console.error('[costing] rate age', e);
    return null;
  });
  const total = r2(rows.reduce((a, r) => a + (r.sellTotal ?? 0), 0));
  // Offer value in the client's unit, every priced line (costed or manual).
  const offerTotal = r2(rows.reduce((a, r) => a + (r.unit.offerValue ?? 0), 0));
  return {
    docket: { id: docket.id, docketNo: docket.docketNoQtnNo, partyName: docket.partyName, utility: docket.utility, state: docket.state, deliveryLocation: docket.deliveryLocation, deliveryState: docket.deliveryState },
    destination,
    // Puja 30-11: no destination and the price basis is not ex-works = the offer would silently be ex-works.
    freightFlag: !destination.state && !isExWorksBasis(docket.price) ? `${destination.note}. Set the delivery state on the docket – the offer is not ex-works.` : null,
    priceExWorks: isExWorksBasis(docket.price),
    rows,
    total,
    offerTotal,
    minVaPct,
    blocked: [
      ...rows.filter((r) => r.blockers.length).map((r) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 40)}: ${r.blockers.join('; ')}`),
      ...(rateAge && !rateAge.gate.ok ? [`Offer PDF: ${rateAge.gate.reason}`] : []),
    ],
    rateAge,
  };
}

/** Offer stage: the BOM / assembly behind each item's price (latest BOM per item), and the no-BOM blocker. */
export async function offerBomStatuses(
  items: { id: number; hsn: string | null; ourItemName: string | null; itemNameParty: string | null; ourItemNot: string | null; price: string | null }[],
  boms: { id: number; itemId: number; source: string; drawingId: number | null; drawingRef: string | null; status: string }[],
): Promise<Record<number, OfferBomStatus>> {
  const latest = new Map<number, (typeof boms)[number]>();
  for (const b of [...boms].sort((x, y) => y.id - x.id)) if (!latest.has(b.itemId)) latest.set(b.itemId, b);
  const bomIds = [...latest.values()].map((b) => b.id);
  const ids = items.map((i) => i.id);
  const [lines, groups, captures, drawings, sections] = await Promise.all([
    bomIds.length
      ? prisma.itemBomLine.findMany({ where: { bomId: { in: bomIds } }, select: { bomId: true, markNo: true, category: true, scope: true, sectionKey: true, kgPerM: true, lengthMm: true, qtyPerSet: true, unitWtKg: true } })
      : Promise.resolve([]),
    bomIds.length ? prisma.itemBomGroup.groupBy({ by: ['bomId'], where: { bomId: { in: bomIds } }, _count: { _all: true } }) : Promise.resolve([]),
    bomIds.length ? prisma.drawingCapture.findMany({ where: { itemBomId: { in: bomIds } }, select: { itemBomId: true } }) : Promise.resolve([]),
    ids.length ? prisma.generatedDrawing.findMany({ where: { itemId: { in: ids }, kind: 'ASSEMBLY', status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true } }) : Promise.resolve([]),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
  ]);
  const kgm = Object.fromEntries(sections.map((x) => [x.sectionKey, x.kgPerM.toNumber()]));
  const out: Record<number, OfferBomStatus> = {};
  for (const i of items) {
    const b = latest.get(i.id) ?? null;
    const ls = b ? lines.filter((l) => l.bomId === b.id) : [];
    const struct = ls.filter((l) => l.category === 'STRUCTURE');
    const basis = bomBasis(b, !!b && captures.some((c) => c.itemBomId === b.id));
    const structure = isStructureItem(i);
    out[i.id] = {
      structure,
      basis,
      label: BOM_BASIS_LABEL[basis],
      bomStatus: b?.status ?? null,
      drawingRef: b?.drawingRef ?? null,
      wtPerSetKg: b ? bomWtPerSet(ls.map((l) => ({ ...l, kgPerM: dec(l.kgPerM), qtyPerSet: dec(l.qtyPerSet), unitWtKg: dec(l.unitWtKg) })), kgm) : null,
      structures: b ? (groups.find((g) => g.bomId === b.id)?._count._all ?? 0) : 0,
      marks: new Set(struct.map((l) => l.markNo ?? '').filter(Boolean)).size,
      assemblyDrawingId: drawings.find((d) => d.itemId === i.id)?.id ?? null,
      blocker: offerBomBlocker({ structure, price: i.price, bomLines: b ? struct.length : null }),
    };
  }
  return out;
}

/** Section named in an item description, e.g. "GI Flat 50x6 mm Riser" -> FLAT50X6. */
export function sectionFromName(name: string | null | undefined): string | null {
  const m = String(name ?? '').toUpperCase().replace(/[×*]/g, 'X').match(/\b(FLAT|ISA|ANGLE|ISMC|CHANNEL|MC)\s*(\d+(?:\s*X\s*\d+){1,2})/);
  return m ? sectionKey(`${m[1]} ${m[2]}`) : null;
}

/**
 * Cost per kg of a typed-price line with no BOM: one metre of the section named in the item (family
 * RM rate, plain-cut fabrication, GI when the name says GI, freight to the docket's state) through the
 * normal costing. An estimate, shown as one, so the margin can be judged before approval.
 */
async function estimateCosts(items: { id: number; itemNameParty: string | null; finish?: string | null }[], rates: RateRow[], quoteDate: string, destState: string | null) {
  const out: Record<number, DocketCostRow['cost']> = {};
  const keyed = items.map((i) => ({ i, key: sectionFromName(i.itemNameParty) })).filter((x): x is { i: (typeof items)[number]; key: string } => !!x.key);
  if (!keyed.length) return out;
  const keys = [...new Set(keyed.map((x) => x.key))];
  const [sections, purchase] = await Promise.all([
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } }),
    prisma.rmPurchaseItem.findMany({ where: { active: true }, select: { sectionKey: true, label: true } }),
  ]);
  const kgm = Object.fromEntries(sections.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  for (const { i, key } of keyed) {
    // Flats not in the GTP master: 7.85 kg/m per 1000 mm2 of cross-section.
    const flat = key.match(/^FLAT(\d+)X(\d+)$/);
    const k = kgm[key] ?? (flat ? r3((Number(flat[1]) * Number(flat[2]) * 7.85) / 1000) : null);
    if (!k) continue;
    // Galvanised only when the line's finish is HDG (Puja 30-11), never guessed for an MS / unstated line.
    const galvanised = (isFinish(i.finish) ? i.finish : detectFinish(i.itemNameParty)) === 'HDG';
    const res = computeCosting({
      lines: [{ rowNo: 1, markNo: null, description: i.itemNameParty, section: key, sectionKey: key, lengthMm: 1000, qtyPerSet: 1, kgPerM: k, unitWtKg: null, category: 'STRUCTURE', scope: 'IN_SCOPE', nonBillable: false, rateKey: null, sets: 1, group: null, fabCat: classifyFab({ sectionKey: key, section: key, description: i.itemNameParty, lengthMm: 1000, structureType: null }) ?? 'CH_ANG' }],
      galvanised,
      billingBasis: galvanised ? 'GALV' : 'BLACK',
      destState,
      vaPct: 0,
      quoteDate,
      sectionKgm: { [key]: k },
      purchaseItems: Object.fromEntries(purchase.map((p) => [p.sectionKey, p.label])),
      planWastagePct: {},
      rates,
    });
    if (res.structure.costPerKg > 0)
      out[i.id] = { perKg: res.structure.costPerKg, basis: 'ESTIMATE', note: `estimate (no BOM): ${key} at Rs ${res.lines[0].rmRate ?? '?'}/kg RM, plain cut${galvanised ? ', GI' : ''}${destState ? `, freight to ${destState}` : ''}` };
  }
  return out;
}
