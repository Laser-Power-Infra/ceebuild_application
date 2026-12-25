// Internal costing sheet (A4 portrait PDF, pdf-lib): the BOM, the cost build-up, the offer in the
// enquiry unit, the flags and the rates used, for one item or every item of a docket.
// Pure: takes the costing exactly as the costing screen has it (the stored item_costings.detail
// json = previewCosting() output) and only adds the per-head totals up – nothing is re-costed, so
// the PDF and the screen always agree. Marked "INTERNAL – not for the customer" on every page.

import { PDFDocument, StandardFonts, rgb, type RGB } from 'pdf-lib';
import { GREY, RED, Sheet } from '../fabdrawing/primitives';
import { CATEGORY_LABELS, RATE_META, type Category, type CostResult, type RateKind, type RateUsed } from './calc';
import { fabCatLabel } from './fab';
import { offerRate, quoteUnit, type OfferRate } from './units';

// ------------------------------------------------------------------ inputs

/** The stored costing (item_costings.detail = CostingPreview + ratesUsed); older rows may lack fields. */
export interface SheetDetail {
  quoteDate: string;
  bomStatus?: string | null;
  setsBasis?: string | null;
  destState?: string | null;
  destination?: { state: string | null; note?: string | null; source?: string | null } | null;
  planNote?: string | null;
  netKg?: number | null;
  itemQty?: number | null;
  itemUom?: string | null;
  result: CostResult;
  offer?: OfferRate | null;
  ratesUsed?: RateUsed[];
}

export interface SheetHeader {
  docketNo: string | null;
  partyName: string | null;
  utility?: string | null;
  deliveryState?: string | null;
  itemId: number;
  itemName: string | null;
  ourItemName?: string | null;
  qty: string | null;
  uom: string | null;
  /** Finish label (MS / painted / HDG) or "Finish not specified". */
  finish: string;
  /** null = live preview, not saved. */
  costingId: number | null;
  status: 'APPLIED' | 'DRAFT' | 'PREVIEW';
  appliedAt?: string | null;
  preparedBy: string | null;
  preparedAt?: string | null;
  bomId: number | null;
  bomRef?: string | null;
  /** Client billing basis of the costing (item_costings.billing_basis). */
  billingBasis: string | null;
  /** Admin VA approval kept with the costing (flags.vaApproval). */
  vaApproval?: { reason: string; by: string; at: string } | null;
}

/** BOM line fields the costing result does not carry (member description, length). */
export interface SheetBomLine {
  rowNo: number;
  description: string | null;
  lengthMm: number | null;
}

export interface SheetInput {
  header: SheetHeader;
  detail: SheetDetail;
  bomLines: SheetBomLine[];
}

// ------------------------------------------------------------------ model

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Indian grouping, fixed decimals: 1062178.66 -> "10,62,178.66". */
export function inrFmt(n: number | null | undefined, d = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
const num = (n: number | null | undefined, d = 3) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : String(Math.round(n * 10 ** d) / 10 ** d));

export interface BuildUpRow {
  head: string;
  working: string;
  /** Rs, all sets. */
  amount: number | null;
  /** Rs per kg of the billing-basis weight. */
  perKg: number | null;
  strong?: boolean;
  sub?: boolean;
}

export interface CostBuildUp {
  billedKg: number;
  rmGross: number;
  scrapCredit: number;
  fab: number;
  galv: number;
  galvLabour: number;
  zinc: number;
  galvTransport: number;
  freight: number;
  inspPack: number;
  paint: number;
  interest: number;
  lcbg: number;
  /** Sum of the heads (structure lines). */
  headsTotal: number;
  /** Structure cost as stored (result.structure.cost). */
  structureCost: number;
}

const rateOf = (rates: RateUsed[], kind: RateKind) => rates.find((r) => r.kind === kind) ?? null;

/**
 * Per-head totals of the costed structure lines (Rs, all sets): each line's stored head x its sets,
 * as computeCosting adds them up for result.structure. Galvanising is split into zinc (issue % x
 * zinc rate x black kg) + GI transport (Rs/kg x black kg) + labour (the rest), the same formula.
 */
export function costBuildUp(res: CostResult, rates: RateUsed[]): CostBuildUp {
  const struct = res.lines.filter((l) => l.status === 'COSTED' && l.category === 'STRUCTURE');
  const tot = (f: (l: (typeof struct)[number]) => number) => struct.reduce((a, l) => a + (f(l) || 0) * l.sets, 0);
  const black = tot((l) => l.blackWtKg);
  const galv = tot((l) => l.galv);
  const zp = rateOf(rates, 'ZINC_PCT')?.value ?? 0;
  const zr = rateOf(rates, 'ZINC_RATE')?.value ?? 0;
  const gt = rateOf(rates, 'GALV_TRANSPORT')?.value ?? 0;
  // Item 26: each line carries its own zinc pick-up split (zinc by section); older costings do not.
  const split = struct.some((l) => l.galvZinc !== undefined);
  const zinc = galv > 0 ? (split ? tot((l) => l.galvZinc ?? 0) : (zp / 100) * zr * black) : 0;
  const galvTransport = galv > 0 ? (split ? tot((l) => l.galvTransport ?? 0) : gt * black) : 0;
  const commercial = tot((l) => l.commercial);
  const interest = tot((l) => l.interest);
  const heads = {
    rmGross: tot((l) => l.rm + (l.scrapCredit ?? 0)),
    scrapCredit: tot((l) => l.scrapCredit ?? 0),
    fab: tot((l) => l.fab),
    galv,
    freight: tot((l) => l.freight),
    inspPack: tot((l) => l.inspPack),
    paint: tot((l) => l.paint ?? 0),
    interest,
    lcbg: commercial - interest,
  };
  const headsTotal = heads.rmGross - heads.scrapCredit + heads.fab + heads.galv + heads.freight + heads.inspPack + heads.paint + heads.interest + heads.lcbg;
  const out: CostBuildUp = {
    billedKg: res.structure.billedWtKg,
    rmGross: r2(heads.rmGross),
    scrapCredit: r2(heads.scrapCredit),
    fab: r2(heads.fab),
    galv: r2(galv),
    galvLabour: r2(galv - zinc - galvTransport),
    zinc: r2(zinc),
    galvTransport: r2(galvTransport),
    freight: r2(heads.freight),
    inspPack: r2(heads.inspPack),
    paint: r2(heads.paint),
    interest: r2(heads.interest),
    lcbg: r2(heads.lcbg),
    headsTotal: r2(headsTotal),
    structureCost: res.structure.cost,
  };
  return out;
}

/**
 * Costings saved before the offer-in-enquiry-unit rule (Puja 30-11) have no stored `offer`: it is
 * worked out from the stored result with the same offerRate() and inputs previewCosting uses.
 */
export function legacyOffer(d: SheetDetail, h: Pick<SheetHeader, 'qty' | 'uom'>, factor = 1): OfferRate | null {
  const res = d.result;
  const qty = d.itemQty ?? (h.qty !== null && h.qty !== '' && Number.isFinite(Number(h.qty)) ? Number(h.qty) : null);
  const uom = d.itemUom ?? h.uom;
  const eu = quoteUnit(uom);
  if (!eu) return null;
  const qKg = qty && qty > 0 && (eu === 'KG' || eu === 'MT') ? (eu === 'MT' ? qty * 1000 : qty) : null;
  return offerRate({
    qty,
    enquiryUom: uom,
    ratePerKg: qKg ? ((res.structure.sell + (res.nutsBolts?.sell ?? 0) + (res.boughtOut?.sell ?? 0)) * factor) / qKg : res.structure.sellPerKg * factor,
    billedWtKg: res.structure.billedWtKg,
    sets: res.sets ?? res.totalSets,
    otherSell: ((res.nutsBolts?.sell ?? 0) + (res.boughtOut?.sell ?? 0)) * factor,
  });
}

export interface SheetModel {
  title: string;
  header: [string, string][];
  finish: string;
  status: SheetHeader['status'];
  bom: { rows: ({ group: string } | { cells: string[]; flagged: boolean })[]; total: string[] };
  /** BOM column headers: per set, or per m when the enquiry is in metres (CEE-000540). */
  bomCols: string[];
  /** "sets" or "m" – the word for the costed quantity. */
  qtyWord: string;
  buildUp: BuildUpRow[];
  offer: [string, string][];
  flags: string[];
  notes: string[];
  rates: string[][];
}

export const BOM_COLS = ['#', 'Mark', 'Member', 'Section', 'Length mm', 'Qty/set', 'Sets', 'Black kg/set', 'Galv kg/set'];
const UNIT_WORD: Record<string, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm' };
const STATUS_TEXT: Record<SheetHeader['status'], string> = { APPLIED: 'APPLIED (price on the quotation)', DRAFT: 'DRAFT (saved, not applied)', PREVIEW: 'LIVE PREVIEW (not saved)' };

/** Everything the PDF prints, as text, from the stored costing. */
export function costingSheetModel({ header: h, detail: d, bomLines }: SheetInput): SheetModel {
  const res = d.result;
  const rates = d.ratesUsed ?? res.ratesUsed ?? [];
  const bu = costBuildUp(res, rates);
  const kg = bu.billedKg;
  const pk = (n: number) => (kg > 0 ? r2(n / kg) : null);
  const basis = h.billingBasis === 'GALV' ? 'galv' : 'black';
  const sets = res.sets ?? res.totalSets;
  const descOf = new Map(bomLines.map((l) => [l.rowNo, l]));
  // Enquiry in metres: one BOM "set" is one metre, so the columns say m, not set.
  const perM = d.offer?.unit === "MTR";
  const qtyWord = perM ? "m" : "sets";
  const bomCols = perM ? ["#", "Mark", "Member", "Section", "Length mm", "Qty/m", "Qty (m)", "Black kg/m", "Galv kg/m"] : BOM_COLS;

  const header: [string, string][] = [
    ['Docket', h.docketNo ?? '–'],
    ['Party', [h.partyName, h.utility].filter(Boolean).join(' – ') || '–'],
    ['Item', `#${h.itemId} ${h.itemName ?? ''}${h.ourItemName && h.ourItemName !== h.itemName ? ` (${h.ourItemName})` : ''}`.trim()],
    ['Enquiry qty', `${h.qty ?? '–'} ${h.uom ?? ''}`.trim()],
    ['Quote date (rates as on)', d.quoteDate],
    ['Costing', h.costingId ? `#${h.costingId} – ${STATUS_TEXT[h.status]}${h.appliedAt ? `, applied ${h.appliedAt.slice(0, 10)}` : ''}` : STATUS_TEXT[h.status]],
    ['Prepared by', `${h.preparedBy ?? '–'}${h.preparedAt ? `, ${h.preparedAt.slice(0, 16).replace('T', ' ')}` : ''}`],
    ['BOM', `${h.bomId ? `#${h.bomId}` : '–'}${h.bomRef ? ` – ${h.bomRef}` : ''}${d.bomStatus ? ` (${d.bomStatus === 'CONFIRMED' ? 'confirmed' : 'draft'})` : ''}`],
    ['Freight destination', d.destination?.state ?? d.destState ?? (d.destination?.note || 'none')],
  ];

  // ---- BOM table
  const rows: SheetModel['bom']['rows'] = [];
  let lastGroup: string | null = null;
  for (const l of res.lines) {
    if (l.group && l.group !== lastGroup) rows.push({ group: `${l.group} · ${num(l.sets, 3)} ${qtyWord}` });
    lastGroup = l.group;
    const src = descOf.get(l.rowNo);
    const status = l.status === 'COSTED' ? (l.category !== 'STRUCTURE' ? ` [${CATEGORY_LABELS[l.category as Category] ?? l.category}]` : '') : ` [${l.note ?? l.status}]`;
    rows.push({
      flagged: l.status === 'FLAGGED',
      cells: [
        String(l.rowNo),
        l.markNo ?? '',
        `${src?.description ?? ''}${status}`.trim(),
        l.section ?? CATEGORY_LABELS[l.category as Category] ?? '',
        src?.lengthMm ? String(src.lengthMm) : '–',
        num(l.qtyPerSet, 3),
        num(l.sets, 3),
        num(l.blackWtKg, 3),
        num(l.galvWtKg, 3),
      ],
    });
  }
  const total = ['', '', `Total, all ${qtyWord} (costed structure)`, '', '', '', num(sets, 3), `${inrFmt(res.structure.blackWtKg, 3)} kg`, `${inrFmt(res.structure.galvWtKg, 3)} kg`];

  // ---- cost build-up (same heads as the costing screen)
  const r = (k: RateKind) => rateOf(rates, k);
  const fabCats = [...new Set(res.lines.filter((l) => l.status === 'COSTED' && l.category === 'STRUCTURE' && l.fabCat).map((l) => `${fabCatLabel(l.fabCat)} @ Rs ${l.fabRate}${l.fabUnit === 'Rs/pc' ? '/pc' : '/kg'}`))];
  const rmRates = [...new Set(res.lines.filter((l) => l.status === 'COSTED' && l.category === 'STRUCTURE' && l.rmRate !== null).map((l) => `${l.section ?? ''} Rs ${l.rmRate}/kg${l.rmInterim ? ' (interim)' : ''}, wastage ${l.wastagePct ?? 0}%${l.wastageSource === 'CUTTING_PLAN' ? ' (cutting plan)' : l.wastageSource === 'MASTER' ? ' (master)' : ''}`))];
  const fr = res.freight;
  const galvRate = r('GALV_RATE');
  const buildUp: BuildUpRow[] = [
    { head: 'Raw material incl. wastage', working: `${inrFmt(res.structure.blackWtKg, 3)} kg black x RM rate x (1 + wastage %): ${rmRates.join('; ') || '–'}`, amount: bu.rmGross, perKg: pk(bu.rmGross) },
  ];
  if (bu.scrapCredit) buildUp.push({ head: 'less scrap credit', working: `cut-offs at Rs ${r('SCRAP_RATE')?.value ?? '–'}/kg`, amount: -bu.scrapCredit, perKg: pk(-bu.scrapCredit), sub: true });
  buildUp.push({ head: 'Fabrication / job work', working: fabCats.join('; ') || '–', amount: bu.fab, perKg: pk(bu.fab) });
  if (bu.galv > 0) {
    buildUp.push({ head: 'Galvanising (HDG)', working: 'labour + zinc + transport', amount: bu.galv, perKg: pk(bu.galv) });
    buildUp.push({ head: 'galvanising labour', working: galvRate ? `Rs ${galvRate.value} ${galvRate.unit}` : '–', amount: bu.galvLabour, perKg: pk(bu.galvLabour), sub: true });
    // Item 26: pick-up by section – show the weighted average % (zinc kg / black kg).
    const zr = r('ZINC_RATE')?.value ?? 0;
    const byLine = res.lines.some((l) => l.zincPct !== undefined && l.zincPct !== null);
    const avgPct = zr > 0 && res.structure.blackWtKg > 0 ? Math.round((bu.zinc / zr / res.structure.blackWtKg) * 10000) / 100 : 0;
    buildUp.push({
      head: 'zinc',
      working: byLine
        ? `pick-up by section (surface x coating x efficiency), average ${avgPct}% x Rs ${zr || '–'}/kg zinc on the black kg`
        : `${r('ZINC_PCT')?.value ?? '–'}% pick-up x Rs ${zr || '–'}/kg zinc on the black kg`,
      amount: bu.zinc,
      perKg: pk(bu.zinc),
      sub: true,
    });
    buildUp.push({ head: 'transport to / from galvaniser', working: `Rs ${r('GALV_TRANSPORT')?.value ?? '–'}/kg black`, amount: bu.galvTransport, perKg: pk(bu.galvTransport), sub: true });
  } else buildUp.push({ head: 'Galvanising', working: 'not galvanised – no labour / zinc / GI transport', amount: 0, perKg: 0 });
  const freightWorking = fr.exWorks
    ? d.destination?.note || 'ex-works – no freight'
    : fr.source === 'COURIER'
      ? `${fr.working ?? 'courier'} to ${fr.state ?? d.destState ?? '–'}`
    : fr.basis === 'SPACE'
      ? `load by space: ${fr.trips ?? '–'} trip(s) x Rs ${inrFmt(fr.tripRate ?? 0, 0)} (${fr.setsPerTruck ?? '–'} sets per truck) to ${fr.state ?? d.destState ?? '–'}`
      : `${fr.working ? `trucks (full-truck tonnage): ${fr.working}` : `Rs ${inrFmt(fr.ratePerMt, 0)}/MT`} to ${fr.state ?? d.destState ?? '–'}${fr.source === 'STATE_AVERAGE' ? ' – state average, no truck lane' : ''}`;
  buildUp.push({ head: 'Freight', working: freightWorking, amount: bu.freight, perKg: pk(bu.freight) });
  buildUp.push({ head: 'Inspection + packing', working: `Rs ${r('INSPECTION')?.value ?? 0} + Rs ${r('PACKING')?.value ?? 0} per kg handled`, amount: bu.inspPack, perKg: pk(bu.inspPack) });
  if (bu.paint) buildUp.push({ head: 'Painting', working: `Rs ${r('PAINT_RATE')?.value ?? '–'}/kg black`, amount: bu.paint, perKg: pk(bu.paint) });
  buildUp.push({ head: 'Interest', working: `${r('CREDIT_DAYS')?.value ?? '–'} days / 30 x ${r('INTEREST_PCT')?.value ?? '–'}% of the selling value`, amount: bu.interest, perKg: pk(bu.interest) });
  buildUp.push({ head: 'LC / BG charges', working: r('LC_BG_PCT') ? `${r('LC_BG_PCT')!.value}% of the cost` : 'not set in the master – 0 used', amount: bu.lcbg, perKg: pk(bu.lcbg) });
  const rounding = r2(bu.structureCost - bu.headsTotal);
  if (Math.abs(rounding) >= 0.01) buildUp.push({ head: 'rounding (per-line paise)', working: '', amount: rounding, perKg: null, sub: true });
  buildUp.push({ head: 'Structure cost', working: `on ${inrFmt(kg, 3)} kg billable (${basis})`, amount: bu.structureCost, perKg: res.structure.costPerKg, strong: true });
  buildUp.push({ head: `VA ${res.vaPct}%`, working: res.minVaPct !== null ? `minimum ${res.minVaPct}%` : '', amount: r2(res.structure.sell - res.structure.cost), perKg: pk(res.structure.sell - res.structure.cost) });
  buildUp.push({ head: 'Structure selling', working: '', amount: res.structure.sell, perKg: res.structure.sellPerKg, strong: true });
  if (res.nutsBolts.sell || res.nutsBolts.cost) buildUp.push({ head: 'Nuts & bolts (separate item)', working: `cost Rs ${inrFmt(res.nutsBolts.cost)}, margin ${res.nbMarginPct}%`, amount: res.nutsBolts.sell, perKg: null });
  if (res.boughtOut.sell || res.boughtOut.cost) buildUp.push({ head: 'Bought-out', working: `cost Rs ${inrFmt(res.boughtOut.cost)}, margin ${res.boMarginPct}%`, amount: res.boughtOut.sell, perKg: null });
  buildUp.push({ head: 'Total cost (base)', working: 'structure + N&B + bought-out', amount: res.costTotal, perKg: null, strong: true });
  buildUp.push({ head: 'VA amount', working: '', amount: res.vaAmount, perKg: null });
  buildUp.push({ head: 'Price before discount', working: '', amount: res.grandSell, perKg: null });
  if (res.discount) buildUp.push({ head: 'Discount', working: `${res.discount.mode} ${res.discount.value}${res.discount.reason ? ` – ${res.discount.reason}` : ''}`, amount: -res.discount.amount, perKg: null });
  buildUp.push({ head: 'Final price (before GST)', working: `effective VA ${res.checks.effectiveVaPct}%`, amount: res.discount ? res.discount.finalPrice : res.grandSell, perKg: null, strong: true });

  // ---- offer in the enquiry unit
  const f = res.discount ? res.discount.factor : 1;
  const o = d.offer ?? legacyOffer(d, h, f);
  // Per set only when the enquiry is in sets / nos; an enquiry in m / kg / MT shows its own unit (CEE-000540).
  const perSetUnit = !o?.unit || o.unit === "SET" || o.unit === "NOS";
  const offer: [string, string][] = [
    perSetUnit
      ? ["Sets", `${num(sets, 3)}${d.setsBasis ? ` (${d.setsBasis.toLowerCase()})` : ""}`]
      : ["Quantity", `${num(sets, 3)} ${UNIT_WORD[o!.unit as string] ?? ""}`.trim()],
    [`Selling Rs/kg (${basis})`, inrFmt(r2(res.structure.sellPerKg * f))],
    ["Selling Rs/MT", inrFmt(r2(res.structure.sellPerKg * f * 1000), 0)],
  ];
  if (perSetUnit) offer.push(["Rs/set (structure)", res.perSet ? inrFmt(r2(res.perSet.sell * f)) : sets > 0 && kg > 0 ? inrFmt(r2(r2(res.structure.sellPerKg * f) * r3(kg / sets))) : "–"]);

  if (o) {
    if (o.mismatch) offer.push(['Offer (enquiry unit)', `BLOCKED – ${o.mismatch}`]);
    else {
      offer.push([`Offer rate per ${o.unit ? UNIT_WORD[o.unit] : '?'}`, `Rs ${inrFmt(o.rate)}${o.kgPerUnit !== null ? `  (${o.kgPerUnit} kg/${o.unit ? UNIT_WORD[o.unit] : '?'})` : ''}`]);
      offer.push(['Offer value', `Rs ${inrFmt(o.value)}`]);
      if (o.working) offer.push(['Working', o.working]);
    }
    if (!d.offer) offer.push(['Note', 'Saved before the enquiry-unit rule: the offer is worked out from the stored costing (same conversion as the costing screen).']);
  }

  // ---- flags / open points
  const c = res.checks;
  const flags = [
    ...c.messages,
    ...(c.blankLines ?? []).map((m) => `Blank: ${m}`),
    ...(c.outsidePurchaseList ?? []).map((m) => `Not on RM list: ${m}`),
    ...(c.staleRates ?? []).map((m) => `Stale rate: ${m}`),
    ...(c.staleFreight ?? []).map((m) => `Stale freight: ${m}`),
    ...(c.interimLines?.length ? [`Interim RM rate on: ${c.interimLines.join(', ')}`] : []),
  ];
  if (h.vaApproval) flags.push(`VA approved by ${h.vaApproval.by} on ${h.vaApproval.at.slice(0, 10)}: ${h.vaApproval.reason}`);
  if (!c.ok) flags.unshift('NOT OK TO APPLY – the costing has blocking flags.');
  const notes = [d.planNote].filter((x): x is string => !!x);

  const rateRows = [...rates]
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.subject.localeCompare(b.subject))
    .map((x) => [RATE_META[x.kind as RateKind]?.label ?? x.kind, x.kind === 'FAB_RATE' ? fabCatLabel(x.subject) : x.subject, `${x.value} ${x.unit}`, x.effectiveFrom, x.source ?? '']);

  return {
    title: `Costing sheet – ${h.docketNo ?? ''} item #${h.itemId}`.trim(),
    header,
    finish: h.finish,
    status: h.status,
    bom: { rows, total },
    bomCols,
    qtyWord,
    buildUp,
    offer,
    flags,
    notes,
    rates: rateRows,
  };
}

// ------------------------------------------------------------------ PDF

const W = 210;
const H = 297;
const ML = 12;
const MR = 198;
const TOP = H - 12;
const BOTTOM = 16;
const NAVY = rgb(0.12, 0.29, 0.55);
const SHADE = rgb(0.88, 0.91, 0.96);
const PINK = rgb(0.99, 0.9, 0.9);
const AMBER = rgb(0.55, 0.33, 0);
export const INTERNAL_MARK = 'INTERNAL – not for the customer';

type Align = 'left' | 'right' | 'center';

class Writer {
  s!: Sheet;
  y = TOP;
  pages: Sheet[] = [];
  constructor(
    private pdf: PDFDocument,
    private font: Awaited<ReturnType<PDFDocument['embedFont']>>,
    private bold: Awaited<ReturnType<PDFDocument['embedFont']>>,
    private running: string,
  ) {}
  setRunning(t: string) {
    this.running = t;
  }
  newPage() {
    this.s = new Sheet(this.pdf.addPage([W * (72 / 25.4), H * (72 / 25.4)]), this.font, this.bold);
    this.pages.push(this.s);
    this.s.text('CEEBUILD – costing sheet', ML, H - 8, { size: 7, bold: true, color: NAVY });
    this.s.text(this.running, MR, H - 8, { size: 7, align: 'right', color: GREY, maxWidth: 120 });
    this.s.line(ML, H - 9.5, MR, H - 9.5, { w: 0.2, color: NAVY });
    this.y = TOP - 1;
  }
  ensure(h: number) {
    if (this.y - h < BOTTOM) this.newPage();
  }
  wrap(t: string, width: number, size: number, bold = false): string[] {
    const out: string[] = [];
    for (const para of String(t).split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const next = line ? `${line} ${w}` : w;
        if (line && this.s.textWidth(next, size, bold) > width) {
          out.push(line);
          line = w;
        } else line = next;
      }
      out.push(line);
    }
    return out.length ? out : [''];
  }
  heading(t: string) {
    // Keep the heading with the first rows of what follows.
    this.ensure(24);
    this.y -= 3;
    this.s.text(t, ML, this.y - 3, { size: 9.5, bold: true, color: NAVY });
    this.y -= 5.5;
  }
  para(t: string, o: { size?: number; bold?: boolean; color?: RGB; indent?: number } = {}) {
    const size = o.size ?? 7.5;
    const lead = size * 0.42;
    const x = ML + (o.indent ?? 0);
    for (const l of this.wrap(t, MR - x, size, o.bold)) {
      this.ensure(lead + 0.5);
      this.s.text(l, x, this.y - size * 0.36, { size, bold: o.bold, color: o.color });
      this.y -= lead;
    }
  }
  /** Bordered table with wrapped cells; repeats the head row on a new page. */
  table(widths: number[], head: string[] | null, rows: { cells: string[]; bold?: boolean; fill?: RGB; align?: Align[]; span?: boolean; color?: RGB }[], o: { size?: number; align?: Align[] } = {}) {
    const size = o.size ?? 7;
    const lead = size * 0.4;
    const drawRow = (r: { cells: string[]; bold?: boolean; fill?: RGB; align?: Align[]; span?: boolean; color?: RGB }, isHead = false) => {
      const ws = r.span ? [widths.reduce((a, b) => a + b, 0)] : widths;
      const lines = ws.map((w, i) => this.wrap(r.cells[i] ?? '', w - 2, size, r.bold || isHead));
      const h = Math.max(...lines.map((l) => l.length)) * lead + 1.8;
      if (!isHead && this.y - h < BOTTOM) {
        this.newPage();
        if (head) drawRow({ cells: head, bold: true, fill: SHADE }, true);
      }
      let x = ML;
      ws.forEach((w, i) => {
        this.s.rect(x, this.y - h, w, h, { w: 0.15, fill: r.fill, stroke: rgb(0.6, 0.6, 0.6) });
        const align = (r.align ?? o.align)?.[i] ?? 'left';
        let ty = this.y - 0.9 - size * 0.33;
        for (const l of lines[i]) {
          const tx = align === 'right' ? x + w - 1 : align === 'center' ? x + w / 2 : x + 1;
          this.s.text(l, tx, ty, { size, bold: r.bold || isHead, align, color: r.color });
          ty -= lead;
        }
        x += w;
      });
      this.y -= h;
    };
    if (head) {
      this.ensure(12);
      drawRow({ cells: head, bold: true, fill: SHADE }, true);
    }
    for (const r of rows) drawRow(r);
  }
}

function drawSheet(w: Writer, m: SheetModel) {
  w.setRunning(m.title);
  w.newPage();
  const s = w.s;
  s.text('CEEBUILD COMPANY PRIVATE LIMITED', ML, w.y - 5, { size: 13, bold: true, color: NAVY });
  s.text('Internal costing sheet', MR, w.y - 5, { size: 10, bold: true, align: 'right' });
  const badge = m.status === 'APPLIED' ? 'APPLIED' : m.status === 'DRAFT' ? 'DRAFT' : 'PREVIEW';
  s.text(badge, MR, w.y - 10, { size: 9, bold: true, align: 'right', color: m.status === 'APPLIED' ? rgb(0.05, 0.45, 0.2) : AMBER });
  w.y -= 13;
  // Header: two columns of label / value.
  const half = Math.ceil(m.header.length / 2);
  const left = m.header.slice(0, half);
  const right = m.header.slice(half);
  const rows = left.map((l, i) => ({ cells: [l[0], l[1], right[i]?.[0] ?? '', right[i]?.[1] ?? ''] }));
  w.table([24, 69, 26, 67], null, rows.map((r) => ({ ...r })), { size: 7.5 });
  w.y -= 1.5;
  w.para(`Finish: ${m.finish}`, { size: 8, bold: true, color: /not specified/i.test(m.finish) ? RED : undefined });

  w.heading('BOM');
  w.table(
    [7, 14, 50, 26, 15, 14, 18, 21, 21],
    m.bomCols ?? BOM_COLS,
    [
      ...m.bom.rows.map((r) => ('group' in r ? { cells: [r.group], span: true, bold: true, fill: SHADE } : { cells: r.cells, fill: r.flagged ? PINK : undefined, align: ['left', 'left', 'left', 'left', 'right', 'right', 'right', 'right', 'right'] as Align[] })),
      { cells: m.bom.total, bold: true, align: ['left', 'left', 'left', 'left', 'right', 'right', 'right', 'right', 'right'] as Align[] },
    ],
    { size: 6.8 },
  );

  w.heading(`Cost build-up (all ${m.qtyWord ?? "sets"})`);
  w.table(
    [46, 92, 28, 20],
    ['Head', 'Basis / working', 'Rs', 'Rs/kg'],
    m.buildUp.map((b) => ({
      cells: [b.sub ? `   ${b.head}` : b.head, b.working, inrFmt(b.amount), b.perKg === null ? '' : inrFmt(b.perKg)],
      bold: b.strong,
      fill: b.strong ? SHADE : undefined,
      color: b.sub ? GREY : undefined,
      align: ['left', 'left', 'right', 'right'] as Align[],
    })),
    { size: 7 },
  );

  w.heading('Offer (enquiry unit)');
  w.table([46, 140], null, m.offer.map(([k, v]) => ({ cells: [k, v], bold: /^Offer/.test(k) })), { size: 7.5 });

  w.heading('Flags / open points');
  if (!m.flags.length) w.para('All checks passed.', { color: rgb(0.05, 0.45, 0.2) });
  for (const f of m.flags) w.para(`• ${f}`, { color: /BLOCKED|NOT OK|below|Blank|Not on RM|Stale|missing|mismatch|RED FLAG/i.test(f) ? RED : undefined, indent: 0 });
  for (const n of m.notes) w.para(n, { color: GREY });

  w.heading('Rates used (masters, effective dates)');
  w.table([42, 34, 24, 20, 66], ['Master', 'Subject', 'Value', 'From', 'Source'], m.rates.map((r) => ({ cells: r })), { size: 6.5 });
}

/** Summary page for a docket PDF: one row per item. */
export interface DocketSummaryRow {
  itemId: number;
  item: string;
  qty: string;
  costing: string;
  ratePerKg: number | null;
  offerRate: string;
  value: number | null;
}

/** A4 portrait PDF: optional docket summary page, then one costing sheet per item. */
export async function renderCostingSheetPdf(
  sheets: SheetModel[],
  o: { title: string; generatedBy: string; generatedAt: string; summary?: { heading: string; lines: string[]; rows: DocketSummaryRow[]; total: number } },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(o.title);
  pdf.setAuthor('Ceebuild');
  pdf.setSubject(INTERNAL_MARK);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(pdf, font, bold, o.title);
  if (o.summary) {
    w.newPage();
    w.s.text('CEEBUILD COMPANY PRIVATE LIMITED', ML, w.y - 5, { size: 13, bold: true, color: NAVY });
    w.s.text('Docket costing summary', MR, w.y - 5, { size: 10, bold: true, align: 'right' });
    w.y -= 10;
    w.para(o.summary.heading, { size: 9, bold: true });
    for (const l of o.summary.lines) w.para(l, { size: 7.5 });
    w.y -= 2;
    w.table(
      [12, 62, 22, 30, 16, 22, 22],
      ['Item', 'Description', 'Qty', 'Costing', 'Rs/kg', 'Offer rate', 'Value Rs'],
      [
        ...o.summary.rows.map((r) => ({ cells: [`#${r.itemId}`, r.item, r.qty, r.costing, r.ratePerKg === null ? '–' : inrFmt(r.ratePerKg), r.offerRate, r.value === null ? '–' : inrFmt(r.value, 0)], align: ['left', 'left', 'left', 'left', 'right', 'right', 'right'] as Align[] })),
        { cells: ['', 'Total (costed items, offer value)', '', '', '', '', inrFmt(o.summary.total, 0)], bold: true, align: ['left', 'left', 'left', 'left', 'right', 'right', 'right'] as Align[] },
      ],
      { size: 7 },
    );
  }
  for (const m of sheets) drawSheet(w, m);
  if (!w.pages.length) {
    w.newPage();
    w.para('No costing to print.');
  }
  const n = w.pages.length;
  w.pages.forEach((s, i) => {
    s.line(ML, 11, MR, 11, { w: 0.2, color: GREY });
    s.text(INTERNAL_MARK, ML, 7.5, { size: 8, bold: true, color: RED });
    s.text(`Generated ${o.generatedAt} by ${o.generatedBy}`, W / 2, 7.5, { size: 6.5, align: 'center', color: GREY });
    s.text(`Page ${i + 1} of ${n}`, MR, 7.5, { size: 7, align: 'right', color: GREY });
  });
  return pdf.save();
}

/** Safe file name, e.g. "Costing_CEE-000533_item5758_C18.pdf". */
export function costingPdfName(docketNo: string | null, itemId: number | null, costingId: number | null): string {
  const parts = ['Costing', docketNo ?? '', itemId ? `item${itemId}` : 'all-items', costingId ? `C${costingId}` : ''].filter(Boolean);
  return `${parts.join('_').replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`;
}
