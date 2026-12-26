// M14 quotation costing from a BOM. Pure functions (no I/O) so every number can be unit-tested.
//
// Per structure line, for ONE set (totals are then x sets):
//   black wt  = qty/set x length x kg/m (kg/m from the GTP section master)
//   galv wt   = black wt x (1 + zinc pick-up %)           (black wt when not galvanised)
//               Item 26 (Puja 30-11): pick-up % per section = surface m²/kg x coating g/m² (COATING_GSM,
//               spec / ISO 1461 band) x galvaniser efficiency (GALV_EFFICIENCY) - src/lib/costing/zinc.ts;
//               the flat ZINC_PCT DEFAULT only for a section that cannot be measured
//   RM        = black wt x RM rate x (1 + wastage %)       (wastage: master override, else cutting plan)
//   fab       = black wt x Rs/kg, or qty x Rs/pc: the rate of the line's own fabrication category
//               (job-work chart, src/lib/costing/fab.ts); a line with no category is flagged
//   galv      = GI cost per kg black (Rev 2 §4.3) = labour (GALV_RATE) + zinc issue % x zinc rate
//               (ZINC_PCT x ZINC_RATE) + GI transport, all on the black wt (labour on galv wt when
//               its unit is Rs/kg galv). Zinc is therefore inside the VA base (Rev 2 §4.6).
//   freight   = despatch wt / 1000 x Rs/MT (destination state); no destination = ex-works (0).
//               Rs/MT (30-11, full-truck tonnage): the costing's total despatch weight to the state is
//               carried on the cheapest set of whole trucks from the truck-class lanes (FREIGHT_LANE
//               "STATE|MT"), Rs/MT = trip cost / despatch MT; no lane = state average FREIGHT_MT (flagged)
//   inspection, packing = Rs/kg x billed wt
//   LC/BG     = base x LC/BG %
//   interest  = credit days / 30 x INTEREST_PCT (% per 30 days) of the SELLING value before GST
//               (Rev 2 §4.5: 45 days x 1% = 1.5%). Solved in closed form, B = base + LC/BG:
//               sell = B x (1 + VA) / (1 - i x (1 + VA)),  interest = i x sell
//   cost      = B + interest;  selling = cost x (1 + VA %)
// VA %: docket value, else the VA_PCT master (default 12%), else the minimum VA %.
// Mixed BOM: each line carries the set count of its structure; totals are line x sets.
// Nuts & bolts (category NUTS_BOLTS) and bought-out lines are costed from their own rate; their
// margin is their own margin % when set, else the VA % (Rev 2 §3: VA on the full cost base);
// interest/LC included; they are kept out of the structure weight and per-kg price and quoted as
// separate offer lines.
// Values still pending (minimum VA, LC/BG, inspection, packing, kerf/end allowance) do not block the
// costing (Rev 2 §4.1/§4.7): 0 is used and the line is listed under checks.pendingMasters.
// Only lines in the purchase scope are costed (IN_SCOPE, BOUGHT_OUT); NOT_IN_SCOPE / CLIENT_SUPPLY
// are listed but excluded. Non-billable lines are supplied, so they are costed, but their weight is
// not billed: their cost is carried on the billable kg.

import { STALE_LANE_TEXT, chooseTrucks, laneRefOf, parseLaneSubject, truckPlanText, type TruckPlan } from '../freight/lanes';
import { zincPickup, type PickupContext } from './zinc';
import { weldCostOf, weldPerM, weldRatesOn } from './weld';
import { REGULAR_SUPPLIERS_DEFAULT, RM_FIRM_MAX_DAYS_DEFAULT, baseRate, shortCutExtra, steelLot, type BaseRate, type SteelLot } from './rmRate';

export const RATE_KINDS = [
  'RM_RATE',
  'WASTAGE_PCT',
  'FAB_RATE',
  'GALV_RATE',
  'ZINC_PCT',
  'ZINC_RATE',
  'GALV_TRANSPORT',
  'FREIGHT_MT',
  'FREIGHT_TRIP',
  'FREIGHT_LANE',
  // Puja 25-12-2026: despatch below COURIER_RULE MAX_KG (1 MT) goes by courier, Rs/kg per destination state.
  'FREIGHT_COURIER',
  'COURIER_RULE',
  'PAINT_RATE',
  'INTEREST_PCT',
  'CREDIT_DAYS',
  'LC_BG_PCT',
  'INSPECTION',
  'PACKING',
  'MIN_VA_PCT',
  'VA_FLOOR_PCT',
  'VA_PCT',
  'VA_PCT_NON_KG',
  'NB_RATE',
  'NB_MARGIN_PCT',
  'NB_QUOTE_RATE',
  'BOUGHT_OUT',
  'BO_MARGIN_PCT',
  'SCRAP_RATE',
  'SCRAP_NORM_PCT',
  'BOM_CHECK',
  'COATING_GSM',
  'GALV_EFFICIENCY',
  'GALV_ZINC_PCT',
  'GALV_TRANSPORT_ROUTE',
  'OVERHEAD_PER_KG',
  'NB_SMALL_LOT_KG',
  'MACHINE_ISSUE',
  'CONSUMABLE_MOQ',
  // Steel rate logic (Puja 06-12-2026): quantity slabs, size extras, market index, firm-rate age, enquiry rules.
  'RM_LOT_EXTRA',
  'RM_LOT_SLAB_KG',
  'RM_SIZE_EXTRA',
  'RM_INDEX',
  'RM_FIRM_MAX_DAYS',
  'RM_AUTO_MAX_MOVE_PCT',
  'RM_ENQUIRY_MIN_MT',
  'RM_REPLY_WAIT_DAYS',
  // Costing-page rate banner (Puja 06-12-2026): OK_DAYS (no flag) / RED_DAYS (red, blocks the offer PDF).
  'RATE_AGE_DAYS',
  // Welding content (Puja 06-12-2026): cost of the welded portion, and the basis slab / re-price tolerance.
  'WELD_COST',
  'WELD_BASIS',
  // Puja 25-12-2026: extra fabrication Rs/kg for substation / transmission line structures (material bringing, handling).
  'FAB_EXTRA',
] as const;
export type RateKind = (typeof RATE_KINDS)[number];

/** Label, allowed units and what the subject means, per kind (drives the Costing Master UI). */
export const RATE_META: Record<RateKind, { label: string; units: string[]; subject: string; perSubject: boolean }> = {
  RM_RATE: { label: 'RM rate', units: ['Rs/kg'], subject: 'RM purchase item', perSubject: true },
  WASTAGE_PCT: { label: 'Wastage % (override of cutting plan)', units: ['%'], subject: 'RM purchase item or DEFAULT', perSubject: true },
  FAB_RATE: { label: 'Fabrication / conversion', units: ['Rs/kg', 'Rs/pc'], subject: 'Fabrication category (job-work chart)', perSubject: true },
  FAB_EXTRA: { label: 'Extra fabrication (material bringing / handling) by item category', units: ['Rs/kg'], subject: 'SUBSTATION_TX (substation / transmission structures) or DISTRIBUTION', perSubject: true },
  // Item 26: DEFAULT = the default galvaniser used by the costing (Sinha); other galvanisers as
  // GALVANISER|CLASS (STRUCTURAL / THIN / PIPE / RE_GI) for reference and comparison.
  GALV_RATE: { label: 'Galvanising labour', units: ['Rs/kg black', 'Rs/kg galv'], subject: 'DEFAULT (default galvaniser) or GALVANISER|CLASS, e.g. SOLITARE|STRUCTURAL', perSubject: true },
  // Costing uses DEFAULT; the BOM check (C9) uses a thickness band when given (THK<=5, THK>5 …), else DEFAULT.
  ZINC_PCT: { label: 'Zinc pick-up % – flat fallback (section not measurable)', units: ['%'], subject: 'DEFAULT', perSubject: true },
  ZINC_RATE: { label: 'Zinc rate', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  GALV_TRANSPORT: { label: 'Transport to/from galvaniser', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  FREIGHT_MT: { label: 'Freight (FOR)', units: ['Rs/MT'], subject: 'Destination state or DEFAULT', perSubject: true },
  FREIGHT_TRIP: { label: 'Freight per truck trip (load by space)', units: ['Rs/trip'], subject: 'Destination state or DEFAULT', perSubject: true },
  FREIGHT_LANE: { label: 'Freight lane: trip rate per state and truck class', units: ['Rs/trip'], subject: 'STATE|truck MT (e.g. BIHAR|10)', perSubject: true },
  FREIGHT_COURIER: { label: 'Courier freight (despatch below 1 MT)', units: ['Rs/kg'], subject: 'Destination state or DEFAULT', perSubject: true },
  COURIER_RULE: { label: 'Courier rule: MAX_KG (courier below this despatch kg), MIN_CHARGE (Rs per shipment)', units: ['kg', 'Rs'], subject: 'MAX_KG or MIN_CHARGE', perSubject: true },
  PAINT_RATE: { label: 'Painting (painted finish)', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  INTEREST_PCT: { label: 'Interest % per 30 days (on selling value)', units: ['%'], subject: 'DEFAULT', perSubject: false },
  CREDIT_DAYS: { label: 'Credit days', units: ['days'], subject: 'DEFAULT', perSubject: false },
  LC_BG_PCT: { label: 'LC / BG charges', units: ['%'], subject: 'DEFAULT', perSubject: false },
  INSPECTION: { label: 'Inspection', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  PACKING: { label: 'Packing', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  SCRAP_RATE: { label: 'Scrap credit (cut-offs under 300 mm)', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  // Puja 20-12-2026: scrap norm per stage for the Scrap page (subject = stage name, DEFAULT = all stages).
  SCRAP_NORM_PCT: { label: 'Scrap norm % of input (per stage; DEFAULT = all)', units: ['%'], subject: 'DEFAULT', perSubject: true },
  MIN_VA_PCT: { label: 'Minimum VA %', units: ['%'], subject: 'DEFAULT', perSubject: false },
  VA_FLOOR_PCT: { label: 'VA floor % – per set / no. / m items (rule 39: never under it)', units: ['%'], subject: 'DEFAULT', perSubject: false },
  VA_PCT: { label: 'Default VA % (on full cost base incl. zinc)', units: ['%'], subject: 'DEFAULT', perSubject: false },
  // Puja 07-12-2026: an item quoted per set / pc / no. / m / sqm (any unit other than kg / MT) takes this default VA (25).
  VA_PCT_NON_KG: { label: 'Default VA % – items quoted per set / pc / no. / m (not kg / MT)', units: ['%'], subject: 'DEFAULT', perSubject: false },
  NB_RATE: { label: 'Nuts & bolts', units: ['Rs/kg', 'Rs/set'], subject: 'Size (e.g. M16X40), DEFAULT, or SMALL_LOT (Rs/kg when the total bolt kg of the costing is under NB_SMALL_LOT_KG)', perSubject: true },
  NB_MARGIN_PCT: { label: 'Nuts & bolts margin %', units: ['%'], subject: 'DEFAULT', perSubject: false },
  // Puja 07-12-2026: nuts & bolts are quoted at a fixed selling rate per kg by finish (GI 120, MS 100), not cost + margin.
  NB_QUOTE_RATE: { label: 'Nuts & bolts quote rate (selling Rs/kg)', units: ['Rs/kg'], subject: 'GI (galvanised) or MS (black / painted)', perSubject: true },
  BOUGHT_OUT: { label: 'Bought-out item', units: ['Rs/no'], subject: 'Item name (danger board, stay set ...)', perSubject: true },
  BO_MARGIN_PCT: { label: 'Bought-out margin %', units: ['%'], subject: 'DEFAULT', perSubject: false },
  // BOM auto-check tolerances (Puja 01-12-2026): LEN_TOL_MM, WT_TOL_PCT, HIST_WT_PCT, KGM_TOL_PCT, RATE_BAND_PCT, RATE_BAND_MONTHS.
  BOM_CHECK: { label: 'BOM check tolerance', units: ['mm', '%', 'months'], subject: 'LEN_TOL_MM / WT_TOL_PCT / HIST_WT_PCT / KGM_TOL_PCT / RATE_BAND_PCT / RATE_BAND_MONTHS / RECEIPT_WT_PCT (RM receipt typed kg vs standard)', perSubject: true },
  // Item 26 (Puja 30-11): theoretical zinc pick-up = surface m²/kg x coating mass x galvaniser efficiency.
  COATING_GSM: { label: 'Coating mass required (zinc pick-up)', units: ['g/m2'], subject: 'DEFAULT (610) or ISO1461|THK<1.5 / ISO1461|THK<=3 / ISO1461|THK<=6 / ISO1461|THK>6', perSubject: true },
  GALV_EFFICIENCY: { label: 'Galvaniser efficiency (actual zinc / theoretical)', units: ['x'], subject: 'DEFAULT (default galvaniser, 1.0) or galvaniser name', perSubject: true },
  // The galvanisers' own (contractual) zinc consumption %, kept beside the theoretical pick-up.
  GALV_ZINC_PCT: { label: 'Galvaniser zinc consumption % (contract)', units: ['%'], subject: 'GALVANISER|ITEM|SPEC, e.g. SINHA|FLAT 3MM|IS', perSubject: true },
  GALV_TRANSPORT_ROUTE: { label: 'GI transport per route (transporter chart)', units: ['Rs/MT', 'Rs/trip'], subject: 'TRANSPORTER|FROM>TO[|LOAD], e.g. SANJAY|CEEBUILD>SINHA', perSubject: true },
  // Finance module (Puja 01-12-2026): monthly consumables + factory overhead / monthly tonnage, effective from the 1st of the month.
  OVERHEAD_PER_KG: { label: 'Consumables + factory overhead (monthly cost ÷ monthly tonnage) – actual-cost module only', units: ['Rs/kg'], subject: 'DEFAULT', perSubject: false },
  // Puja 01-12-2026: total bolt kg of a costing below this = small-lot nuts & bolts rate (NB_RATE SMALL_LOT).
  NB_SMALL_LOT_KG: { label: 'Nuts & bolts small-lot threshold (total bolt kg)', units: ['kg'], subject: 'DEFAULT', perSubject: false },
  // R84 (Puja 04-12-2026): machine problem deadlines by priority, minutes (fix P3 in days).
  MACHINE_ISSUE: { label: 'Machine problem deadlines (hourly check → job card)', units: ['min', 'days'], subject: 'P1_ASSESS_MIN / P1_FIX_MIN / P2_ASSESS_MIN / P2_FIX_SHIFT / P3_FIX_DAYS', perSubject: true },
  // R82 (Puja 04-12-2026): consumable MOQ by formula; a manual change over DEVIATION_PCT needs Puja.
  CONSUMABLE_MOQ: { label: 'Consumable MOQ (months of need, reorder weeks, approval %)', units: ['months', 'weeks', '%'], subject: 'MOQ_MONTHS / REORDER_WEEKS / DEVIATION_PCT', perSubject: true },
  // Steel rate logic (Puja 06-12-2026): rates Rs/kg excl. GST, landed Dhulagarh, full-truck basis.
  RM_LOT_EXTRA: { label: 'Steel quantity adder (whole costing slab; short cut-length line)', units: ['Rs/kg'], subject: 'TRUCK_10MT / PART_5MT / SMALL_1MT / LOOSE / SHORT_CUT_LINE', perSubject: true },
  RM_LOT_SLAB_KG: { label: 'Steel quantity slab – from (kg)', units: ['kg'], subject: 'TRUCK_10MT / PART_5MT / SMALL_1MT', perSubject: true },
  RM_SIZE_EXTRA: { label: 'Steel size extra (on the family rate only)', units: ['Rs/kg'], subject: 'Section key, e.g. FLAT25X3', perSubject: true },
  RM_INDEX: { label: 'Steel market index (provisional rate when the firm rate is old)', units: ['Rs/kg'], subject: 'CHANNEL / ANGLE / FLAT / ROD', perSubject: true },
  RM_FIRM_MAX_DAYS: { label: 'Steel firm rate valid for (days)', units: ['days'], subject: 'DEFAULT', perSubject: false },
  RM_AUTO_MAX_MOVE_PCT: { label: 'Steel reply auto-accepted within ± % of the last firm rate', units: ['%'], subject: 'DEFAULT', perSubject: false },
  RM_ENQUIRY_MIN_MT: { label: 'Steel rate enquiry quantity (MT)', units: ['MT'], subject: 'DEFAULT', perSubject: false },
  RM_REPLY_WAIT_DAYS: { label: 'Steel enquiry – days to wait for a reply', units: ['days'], subject: 'DEFAULT', perSubject: false },
  RATE_AGE_DAYS: { label: 'Rate age flag on the costing (days)', units: ['days'], subject: 'OK_DAYS (no flag up to it) / RED_DAYS (red over it, blocks the offer PDF)', perSubject: true },
  WELD_COST: { label: 'Welding – cost of the welded portion', units: ['Rs/m', '%'], subject: 'LABOUR_PER_M / CONSUMABLE_PER_M / GRINDING_PER_M (Rs per weld-m) / EXTRA_ZINC_PCT (% of welded kg)', perSubject: true },
  WELD_BASIS: { label: 'Welding basis – safe slab and re-price limit', units: ['%', 'm/MT', 'nos/MT'], subject: 'SAFE_WELDED_PCT / SAFE_WELD_M_PER_MT / SAFE_JOINTS_PER_MT / REPRICE_TOL_PCT', perSubject: true },
};

export const FAB_TYPES = ['PLAIN_CUT', 'CLAMP_BENT', 'WELDED'] as const;
export type FabType = (typeof FAB_TYPES)[number];
export const FAB_LABELS: Record<FabType, string> = { PLAIN_CUT: 'Plain cut', CLAMP_BENT: 'Clamp / bent', WELDED: 'Welded assembly' };

export const CATEGORIES = ['STRUCTURE', 'NUTS_BOLTS', 'BOUGHT_OUT'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = { STRUCTURE: 'Structure', NUTS_BOLTS: 'Nuts & Bolts – separate item', BOUGHT_OUT: 'Bought-out' };

export const SCOPES = ['IN_SCOPE', 'NOT_IN_SCOPE', 'BOUGHT_OUT', 'CLIENT_SUPPLY'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_LABELS: Record<Scope, string> = { IN_SCOPE: 'In scope', NOT_IN_SCOPE: 'Not in scope', BOUGHT_OUT: 'Bought-out', CLIENT_SUPPLY: 'Client supply' };

export type BillingBasis = 'BLACK' | 'GALV';

export interface RateRow {
  id: number;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  /** yyyy-mm-dd */
  effectiveFrom: string;
  /** Where the figure came from; "INTERIM ..." marks a provisional rate. */
  source?: string | null;
  /** ESTIMATE | QUOTE | PO | GRN | ACTUAL (Rev 2 §4.1). */
  rateType?: string | null;
  /** Supplier of a QUOTE / PO rate (steel: only regular suppliers' quotes are firm). */
  supplier?: string | null;
  /** Update frequency in days set on the master row (freight rates are flagged when older). */
  updateFreqDays?: number | null;
  /** yyyy-mm-dd end of validity (Admin freight lane override: expires automatically). */
  validTo?: string | null;
}

export const RATE_TYPES = ['ESTIMATE', 'QUOTE', 'PO', 'GRN', 'ACTUAL'] as const;

/** Rate marked provisional: rate type ESTIMATE, or a legacy "INTERIM ..." source. */
export const isInterim = (r: { source?: string | null; rateType?: string | null } | null | undefined) =>
  !!r && (r.rateType === 'ESTIMATE' || /^\s*INTERIM\b/i.test(r.source ?? ''));

/** RM section families (Rev 2 §4.1: rate lookup = size row -> family row -> "No RM rate"). */
export const RM_FAMILIES = ['CHANNEL', 'ANGLE', 'FLAT', 'ROD', 'PIPE', 'WIRE_MESH', 'PLATE', 'SQ'] as const;
/** Family of a section key: ISMC.. -> CHANNEL, ISA.. -> ANGLE, FLAT.. -> FLAT, RB.. -> ROD. */
export function familyOf(key: string | null | undefined): (typeof RM_FAMILIES)[number] | null {
  const k = String(key ?? '').toUpperCase();
  if (/^ISMC\d/.test(k)) return 'CHANNEL';
  if (/^ISA\d/.test(k)) return 'ANGLE';
  if (/^FLAT\d/.test(k)) return 'FLAT';
  if (/^(RB|RD|ROUND)\d/.test(k)) return 'ROD'; // RD = round bar family (rates kept under ROD)
  if (/^PLATE\d/.test(k)) return 'PLATE';
  if (/^SQ\d/.test(k)) return 'SQ';
  if (/^(GI|MS)?(PIPE|TUBE)\d/.test(k)) return 'PIPE';
  if (/^(GI)?(WIREMESH|MESH|CHAINLINK|WELDMESH|WIREFABRIC)/.test(k)) return 'WIRE_MESH';
  return null;
}

export const normSubject = (s: string | null | undefined) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ') || 'DEFAULT';

/**
 * The rate in force on `date`: latest effective date <= date, for the exact subject first, then
 * DEFAULT (when `fallbackDefault`). Ties on the same date: the newest row (highest id) wins.
 */
export function pickRate(rates: RateRow[], kind: RateKind, subject: string | null, date: string, fallbackDefault = true): RateRow | null {
  const want = normSubject(subject);
  const best = (subj: string) =>
    rates
      .filter((r) => r.kind === kind && normSubject(r.subject) === subj && r.effectiveFrom <= date)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.id - a.id))[0] ?? null;
  return best(want) ?? (fallbackDefault && want !== 'DEFAULT' ? best('DEFAULT') : null);
}

export interface CostLineInput {
  rowNo: number;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  /** kg/m as read from the drawing (used only when the GTP master has no entry). */
  kgPerM: number | null;
  unitWtKg: number | null;
  category: string;
  scope: string;
  /** Supplied but not billed (e.g. stay clamps): cost is carried on the billable kg. */
  nonBillable: boolean;
  rateKey: string | null;
  /** Sets of the structure this line belongs to (mixed BOMs: each structure has its own count); null = unknown. */
  sets: number | null;
  /** Structure (group) name; null for a single-structure BOM. */
  group: string | null;
  /** Fabrication category (FAB_RATE subject) of a structure line; null = none matched (flagged). */
  fabCat?: string | null;
}

export interface CostInput {
  lines: CostLineInput[];
  /** Unit of the quote (= the enquiry unit, quoteUnit()): any unit other than KG / MT takes VA_PCT_NON_KG as the default VA. */
  quoteUnit?: string | null;
  /** Item category (Puja 25-12-2026): SUBSTATION_TX adds Costing Master FAB_EXTRA per kg to every fabricated line. */
  fabCategory?: string | null;
  galvanised: boolean;
  billingBasis: BillingBasis;
  destState: string | null;
  /**
   * Full-truck tonnage per DESPATCH (Puja 02-12-2026, CEE-000541): despatch kg of the docket's other items going
   * to the same destination. Trucks are chosen for this item + those items together and every item carries the
   * same Rs/MT, instead of each small item paying for a truck of its own.
   */
  shipmentOtherKg?: number | null;
  /** VA % to quote on the structure; null = the Costing Master minimum. */
  vaPct: number | null;
  /** yyyy-mm-dd: rates in force on this date are used. */
  quoteDate: string;
  /** GTP section master: section key -> kg/m. */
  sectionKgm: Record<string, number>;
  /** RM purchase list: section key -> label. Structure lines outside it are flagged, not costed. */
  purchaseItems: Record<string, string>;
  /** Wastage % per section from the cutting plan. */
  planWastagePct: Record<string, number>;
  rates: RateRow[];
  /** Last quoted structure price per kg for the same item type (variance check). */
  lastPricePerKg?: { value: number; ref: string } | null;
  /**
   * Planning Settings (end allowance / kerf) confirmed by the plant. False blocks Apply: the
   * cutting-plan wastage is not final. Undefined = not checked (unit tests).
   */
  planConfirmed?: boolean;
  /** Docket / item discount (Rev 2 §7), Admin only, with a reason. */
  discount?: DiscountInput | null;
  /** Freight load basis (25-11): WEIGHT = Rs/MT; SPACE = ROUNDUP(sets / sets per truck) trips x trip rate. */
  load?: { basis: LoadBasis; setsPerTruck: number | null } | null;
  /** Painted finish: PAINT_RATE Rs/kg on the black weight (not with galvanised). */
  painted?: boolean;
  /** Item 26: galvanising spec of the BOM ("ISO 1461", "610 g/m2", "86 micron"); null = COATING_GSM DEFAULT. */
  galvSpec?: string | null;
  /** Item 26: zinc rate older than this many days is flagged (plan_settings, 15); default STALE_RATE_DAYS. */
  zincMaxAgeDays?: number;
  /** Steel rate logic: regular suppliers whose quotes are firm (plan setting RM_REGULAR_SUPPLIERS). */
  rmRegulars?: string[];
  /** Standard bar length (Planning Settings): a line of another length is a cut length. */
  stdBarMm?: number;
  /**
   * Welding basis of the docket (Puja 06-12-2026): this % of every structure line's black kg is the welded
   * portion, costed with WELD_COST per weld-m (weld-m per MT of welded steel) + extra zinc. Null = no welding cost.
   */
  weld?: { weldedPct: number; weldMPerMt: number | null; label?: string } | null;
}

export const LOAD_BASES = ['WEIGHT', 'SPACE'] as const;
export type LoadBasis = (typeof LOAD_BASES)[number];

/** Freight block of a costing (how freight was worked out). */
export interface FreightResult {
  basis: LoadBasis;
  exWorks: boolean;
  /** Destination state (null = ex-works). */
  state?: string | null;
  /**
   * TRUCK_LANE = cheapest whole trucks from the truck-class lanes; STATE_AVERAGE = state FREIGHT_MT /
   * FREIGHT_TRIP (no truck lane, flagged); NONE = no freight rate (missing master); EX_WORKS.
   */
  source?: 'TRUCK_LANE' | 'STATE_AVERAGE' | 'COURIER' | 'NONE' | 'EX_WORKS';
  /** Despatch weight (galvanised weight when galvanised), MT. */
  despatchMt?: number;
  /** Trucks chosen for the despatch weight (TRUCK_LANE). */
  plan?: TruckPlan | null;
  /** "9.2 MT to Bihar: 1 x 10 MT truck @ Rs 26,000 = Rs 26,000 -> Rs 2,826/MT". */
  working?: string | null;
  /** Freight per despatched kg (Rs/MT / 1000). */
  perKg?: number;
  /** Rs/MT used on the lines (SPACE: the trip cost spread over the dispatched tonnes). */
  ratePerMt: number;
  setsPerTruck: number | null;
  trips: number | null;
  tripRate: number | null;
  total: number;
  perSet: number | null;
}

export const DISCOUNT_MODES = ['PCT', 'RS_PER_KG', 'LUMP'] as const;
export type DiscountMode = (typeof DISCOUNT_MODES)[number];
export const DISCOUNT_LABELS: Record<DiscountMode, string> = { PCT: '% of price', RS_PER_KG: 'Rs per kg (billed structure kg)', LUMP: 'Lump sum Rs' };
export interface DiscountInput {
  mode: DiscountMode;
  value: number;
  reason?: string | null;
}

export interface DiscountResult {
  mode: DiscountMode;
  value: number;
  reason: string | null;
  /** Cost base (structure + N&B + bought-out), Rs. */
  costTotal: number;
  /** Price before discount (= grand sell), Rs. */
  priceBefore: number;
  amount: number;
  /** Final price before GST, Rs. */
  finalPrice: number;
  /** Final / before (applied to every price: per kg, per set, N&B, bought-out). */
  factor: number;
  finalSellPerKg: number;
  /** VA % left after the discount = (final - cost) / cost. */
  effectiveVaPct: number;
  belowMinVa: boolean;
}

/** Rev 2 §7: cost base -> VA -> price before discount -> discount -> final price -> effective VA %. */
export function applyDiscount(d: DiscountInput, r: { grandSell: number; costTotal: number; billedWtKg: number; sellPerKg: number; minVaPct: number | null }): DiscountResult {
  const v = Math.max(0, d.value || 0);
  const raw = d.mode === 'PCT' ? (r.grandSell * Math.min(v, 100)) / 100 : d.mode === 'RS_PER_KG' ? v * r.billedWtKg : v;
  const amount = Math.min(raw, r.grandSell);
  const finalPrice = r.grandSell - amount;
  const factor = r.grandSell > 0 ? finalPrice / r.grandSell : 1;
  const effectiveVaPct = r.costTotal > 0 ? ((finalPrice - r.costTotal) / r.costTotal) * 100 : 0;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    mode: d.mode,
    value: v,
    reason: d.reason?.trim() || null,
    costTotal: round(r.costTotal),
    priceBefore: round(r.grandSell),
    amount: round(amount),
    finalPrice: round(finalPrice),
    factor,
    finalSellPerKg: round(r.sellPerKg * factor),
    effectiveVaPct: round(effectiveVaPct),
    belowMinVa: r.minVaPct !== null && effectiveVaPct < r.minVaPct - 1e-9,
  };
}

export type LineStatus = 'COSTED' | 'EXCLUDED' | 'FLAGGED';

export interface LineResult {
  rowNo: number;
  markNo: string | null;
  section: string | null;
  category: string;
  scope: string;
  group: string | null;
  sets: number;
  billable: boolean;
  status: LineStatus;
  /** Why the line is excluded / flagged, or a remark (non-billable). */
  note: string | null;
  /** The Costing Master rate this line needs and could not find (a "Set rate" button adds it). */
  missingRate?: { kind: 'BOUGHT_OUT'; subject: string } | null;
  qtyPerSet: number;
  kgPerM: number | null;
  kgPerMSource: 'GTP' | 'DRAWING' | null;
  /** Per ONE set of its structure. */
  blackWtKg: number;
  galvWtKg: number;
  wastagePct: number | null;
  wastageSource: 'MASTER' | 'CUTTING_PLAN' | 'DEFAULT' | null;
  rmRate: number | null;
  /** RM rate is provisional (marked INTERIM in the Costing Master). */
  rmInterim: boolean;
  /** Steel rate parts (Puja 06-12-2026): base (firm / provisional / old / estimate) + slab + short cut line + size extra = rmRate. */
  rmParts?: { base: number; basis: BaseRate['basis']; label: string; tone: BaseRate['tone']; ageDays: number; slab: number; shortCut: number; size: number };
  fabCat: string | null;
  fabRate: number | null;
  fabUnit: string | null;
  /** Per one set, Rs. RM net of the scrap credit. */
  rm: number;
  /** Scrap credit on the cutting wastage (cut-offs under 300 mm sold as scrap), Rs per set. */
  scrapCredit?: number;
  fab: number;
  galv: number;
  /** Item 26: zinc pick-up % of this line and how it was worked out (galvanised lines only). */
  zincPct?: number | null;
  zincBasis?: string | null;
  /** Galvanising split, Rs per set: labour + zinc + GI transport = galv. */
  galvLabour?: number;
  galvZinc?: number;
  galvTransport?: number;
  /** Welding of the welded portion (Puja 06-12-2026): labour + consumables + grinding + extra zinc, Rs per set. */
  weld?: number;
  freight: number;
  inspPack: number;
  /** Painting, Rs per set (painted finish). */
  paint: number;
  /** LC/BG + interest, Rs per set. */
  commercial: number;
  /** Interest part of `commercial` (credit days / 30 x % of the selling value). */
  interest: number;
  cost: number;
  sell: number;
  /** Margin used on this line (VA % for structure, own margin for N&B / bought-out). */
  marginPct: number;
}

export interface RateUsed {
  id: number;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  effectiveFrom: string;
  source?: string | null;
  rateType?: string | null;
}

export interface Bucket {
  blackWtKg: number;
  galvWtKg: number;
  cost: number;
  sell: number;
}

export interface GroupResult {
  name: string;
  sets: number;
  /** Structure only, per one set. */
  blackWtPerSet: number;
  galvWtPerSet: number;
  billedWtPerSet: number;
  sellPerSet: number;
  /** Structure only, all sets. */
  blackWtKg: number;
  billedWtKg: number;
  sell: number;
  /** N&B + bought-out of this structure, all sets. */
  otherSell: number;
}

export interface CostResult {
  lines: LineResult[];
  groups: GroupResult[];
  vaPct: number;
  minVaPct: number | null;
  nbMarginPct: number;
  boMarginPct: number;
  /** Sets of a single-structure BOM; null for a mixed BOM. */
  sets: number | null;
  /** All structures' sets added up (information only). */
  totalSets: number;
  /** Structure only, per one set (single-structure BOM only). */
  perSet: Bucket | null;
  /** Structure only, all sets. */
  structure: Bucket & { sellPerKg: number; costPerKg: number; billedWtKg: number; nonBillableWtKg: number };
  nutsBolts: { cost: number; sell: number; perSetSell: number | null; lot?: NbLot };
  /** Steel quantity slab of the whole costing (Puja 06-12-2026). */
  steelLot?: SteelLot;
  boughtOut: { cost: number; sell: number; perSetSell: number | null };
  grandSell: number;
  /** Cost base of everything costed (structure + N&B + bought-out), Rs. */
  costTotal: number;
  /** VA amount = price before discount - cost base, Rs. */
  vaAmount: number;
  /** Discount block (null = no discount). Final price = discount.finalPrice, else grandSell. */
  discount: DiscountResult | null;
  freight: FreightResult;
  /** Welded portion (Puja 06-12-2026), all sets; null = no welding basis. */
  weld?: { weldedPct: number; weldMPerMt: number | null; label: string | null; weldedKg: number; weldM: number; labour: number; consumable: number; grinding: number; extraZinc: number; total: number; perM: number } | null;
  ratesUsed: RateUsed[];
  checks: {
    /** Effective VA (after any discount) below the minimum: blocked (cannot be applied). */
    belowMinVa: boolean;
    /** Effective VA between the minimum and the default: needs approval (Admin) with a reason. */
    vaNeedsApproval: boolean;
    /** VA % the checks were made on (after the discount when there is one). */
    effectiveVaPct: number;
    variancePct: number | null;
    varianceRef: string | null;
    /** Lines with blank weight, rate or set count (they stop the price being applied). */
    blankLines: string[];
    outsidePurchaseList: string[];
    nonBillable: string[];
    /** Costing Master / Planning Settings values not entered yet (they stop the price being applied). */
    missingMasters: string[];
    /** Values still pending from Accounts / plant: 0 used, flagged, costing NOT blocked (Rev 2 §4.7). */
    pendingMasters: string[];
    /** Lines priced with a provisional (INTERIM) RM rate. */
    interimLines: string[];
    staleRates?: string[];
    /** Freight rates older than their update frequency (30 days when none is set). */
    staleFreight?: string[];
    /** True when the price may be applied to the quotation. */
    ok: boolean;
    messages: string[];
  };
}

/** Nuts & bolts lot rule (Puja 01-12-2026): which rate basis applied to the per-kg bolt lines. */
export interface NbLot {
  /** Total bolt weight of the costing (qty x unit wt x sets, per-kg lines), kg. */
  totalKg: number;
  thresholdKg: number;
  /** SMALL_LOT = total under the threshold and a SMALL_LOT rate exists; STANDARD = size / DEFAULT rate. */
  applied: 'SMALL_LOT' | 'STANDARD';
  smallLotRate: number | null;
  text: string;
}

/** Default small-lot threshold when the Costing Master has no NB_SMALL_LOT_KG row. */
export const NB_SMALL_LOT_KG_DEFAULT = 100;

/** Pure: decide the nuts & bolts lot basis from the total bolt kg. */
export function nbLotRule(totalKg: number, thresholdKg: number, smallLotRate: number | null): NbLot {
  const small = totalKg > 0 && totalKg < thresholdKg && smallLotRate !== null;
  const kg = Math.round(totalKg * 1000) / 1000;
  return {
    totalKg: kg,
    thresholdKg,
    applied: small ? 'SMALL_LOT' : 'STANDARD',
    smallLotRate,
    text: small
      ? `Nuts & bolts small lot: ${kg} kg < ${thresholdKg} kg – small-lot rate Rs ${smallLotRate}/kg used`
      : totalKg > 0 && totalKg < thresholdKg
        ? `Nuts & bolts ${kg} kg < ${thresholdKg} kg but no SMALL_LOT rate in the Costing Master – size / DEFAULT rate used`
        : `Nuts & bolts ${kg} kg (>= ${thresholdKg} kg): size / DEFAULT rate used`,
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const COSTED_SCOPES = new Set(['IN_SCOPE', 'BOUGHT_OUT']);

/**
 * Costing Master subject to use when a bought-out line's own name has no rate (CEE-000548, 10-12-2026: "H.T. Earthing
 * Set Complete" / "L.T. Earthing Complete" came out at Rs 0). A pipe earthing set (earthing + pipe / set / complete,
 * not a coil, strip, wire, rod, plate, knob or hook) takes the EARTHING PIPE rate, shown on the line. Null = no alias.
 */
export function boughtOutAlias(subject: string | null | undefined): string | null {
  const s = String(subject ?? '').toUpperCase();
  if (/EARTH/.test(s) && /(PIPE|SET|COMPLETE)/.test(s) && !/(COIL|STRIP|WIRE|ROD|PLATE|KNOB|HOOK)/.test(s)) return 'EARTHING PIPE';
  return null;
}

export function computeCosting(input: CostInput): CostResult {
  const used = new Map<number, RateUsed>();
  // Puja 30-11 item 25: a galvanised item is priced (and freighted) on the galvanised weight, never black.
  const billingBasis: BillingBasis = input.galvanised ? 'GALV' : input.billingBasis;
  const take = (kind: RateKind, subject: string | null, fallbackDefault = true) => {
    const r = pickRate(input.rates, kind, subject, input.quoteDate, fallbackDefault);
    if (r)
      used.set(r.id, {
        id: r.id,
        kind: r.kind,
        subject: r.subject,
        value: r.value,
        unit: r.unit,
        effectiveFrom: r.effectiveFrom,
        source: r.source ?? null,
        rateType: r.rateType ?? (isInterim(r) ? 'ESTIMATE' : null),
      });
    return r;
  };
  const val = (r: RateRow | null) => (r ? r.value : 0);

  const minVa = take('MIN_VA_PCT', null);
  const nonKgQuote = !!input.quoteUnit && input.quoteUnit !== 'KG' && input.quoteUnit !== 'MT';
  const vaDefault = (nonKgQuote ? take('VA_PCT_NON_KG', null) : null) ?? take('VA_PCT', null);
  const vaPct = input.vaPct ?? (vaDefault ? vaDefault.value : minVa ? minVa.value : 0);
  const va = vaPct / 100;
  const nbMargin = take('NB_MARGIN_PCT', null);
  const boMargin = take('BO_MARGIN_PCT', null);

  // Commercial and plant-wide factors (same for every line).
  // Item 26: zinc pick-up per section (surface x coating x efficiency); flat ZINC_PCT only as fallback.
  const pickCtx = pickupContextOn(input.rates, input.quoteDate, null, input.galvSpec ?? null);
  const pickupOf = (key: string | null, kgm: number | null) => zincPickup(key, kgm, pickCtx);
  const zincOf = (key: string | null, kgm: number | null) => (pickupOf(key, kgm)?.pct ?? 0) / 100;
  const galvRate = input.galvanised ? take('GALV_RATE', null) : null;
  const zincRate = input.galvanised ? val(take('ZINC_RATE', null)) : 0;
  const galvTransport = input.galvanised ? val(take('GALV_TRANSPORT', null)) : 0;
  // C5 (Puja 28-11): cutting wastage is credited back at the scrap rate (offcuts under 300 mm).
  const scrapRate = val(take('SCRAP_RATE', null));
  // No destination = ex-works: no freight.
  const destState = String(input.destState ?? '').trim();
  const exWorks = !destState;
  const loadBasis: LoadBasis = input.load?.basis === 'SPACE' ? 'SPACE' : 'WEIGHT';
  const setsPerTruck = input.load?.setsPerTruck && input.load.setsPerTruck > 0 ? input.load.setsPerTruck : null;
  const paintRate = input.painted && !input.galvanised ? val(take('PAINT_RATE', null)) : 0;
  // Pre-pass: total despatch weight (structure, in scope; galvanised weight when galvanised) and sets.
  const setsOf = new Map<string, number>();
  let despatchKg = 0;
  for (const l of input.lines) {
    if (l.category !== 'STRUCTURE' || l.scope !== 'IN_SCOPE') continue;
    const sets = l.sets !== null && l.sets > 0 ? l.sets : 0;
    setsOf.set(l.group ?? '', sets);
    const k = (l.sectionKey && input.sectionKgm[l.sectionKey]) || (l.kgPerM && l.kgPerM > 0 ? l.kgPerM : 0);
    const black = ((l.qtyPerSet ?? 0) * (l.lengthMm ?? 0) * k) / 1000;
    despatchKg += (input.galvanised ? black * (1 + zincOf(l.sectionKey, k || null)) : black) * sets;
  }
  // 30-11 full-truck tonnage: truck-class lanes of the state in force on the costing date, and the
  // cheapest set of whole trucks for the despatch weight (trucks only, each truck paid in full).
  // Puja 25-12-2026: a despatch (whole docket shipment) below Costing Master COURIER_RULE MAX_KG goes by courier:
  // Rs/kg of the destination state (FREIGHT_COURIER, else DEFAULT) x kg, at least COURIER_RULE MIN_CHARGE.
  const shipKg0 = despatchKg + (input.shipmentOtherKg && input.shipmentOtherKg > 0 ? input.shipmentOtherKg : 0);
  const courierMax = exWorks ? null : pickRate(input.rates, 'COURIER_RULE', 'MAX_KG', input.quoteDate, false);
  const courier = !exWorks && !!courierMax && courierMax.value > 0 && shipKg0 > 0 && shipKg0 < courierMax.value;
  if (courier) take('COURIER_RULE', 'MAX_KG', false);
  const courierRate = courier ? take('FREIGHT_COURIER', destState) : null;
  const courierMin = courier ? take('COURIER_RULE', 'MIN_CHARGE', false) : null;
  const courierTotal = courier && courierRate ? Math.max(courierRate.value * shipKg0, courierMin?.value ?? 0) : 0;
  const laneRows = exWorks || courier ? [] : truckLanesOn(input.rates, destState, input.quoteDate);
  const capOf = (r: RateRow) => parseLaneSubject(normSubject(r.subject))!.capacityMt;
  // Trucks are chosen for the whole despatch (this item + the docket's other items to the same place).
  const shipKg = despatchKg + (input.shipmentOtherKg && input.shipmentOtherKg > 0 ? input.shipmentOtherKg : 0);
  const plan = laneRows.length && despatchKg > 0 ? chooseTrucks(shipKg / 1000, laneRows.map((r) => ({ capacityMt: capOf(r), tripRate: r.value }))) : null;
  if (plan) for (const t of plan.trucks) take('FREIGHT_LANE', laneRows.find((r) => capOf(r) === t.capacityMt)!.subject, false);
  const hasLanes = laneRows.length > 0;
  // SPACE (bulky, sets per truck): the trip rate of the truck class chosen for the weight (largest
  // class of the plan); no truck lane = the state FREIGHT_TRIP.
  const laneTrip = plan ? plan.trucks[0].tripRate : null;
  const tripRate = !exWorks && !courier && loadBasis === 'SPACE' ? (laneTrip !== null ? { value: laneTrip } : hasLanes ? null : take('FREIGHT_TRIP', destState)) : null;
  const stateMt = !exWorks && !courier && loadBasis === 'WEIGHT' && !hasLanes ? take('FREIGHT_MT', destState) : null;
  // WEIGHT: Rs/MT = trip cost of the chosen trucks / despatch MT (state average when no truck lane).
  // SPACE: the truck fills by volume, so freight = trips x trip rate, spread over the dispatched
  // tonnes and charged per kg like the WEIGHT basis.
  let freightMt = exWorks ? 0 : courier ? (courierRate ? courierTotal / (shipKg0 / 1000) : 0) : loadBasis === 'WEIGHT' ? (plan ? plan.total / (shipKg / 1000) : val(stateMt)) : 0;
  const freightSource: NonNullable<FreightResult['source']> = exWorks
    ? 'EX_WORKS'
    : courier
      ? courierRate ? 'COURIER' : 'NONE'
      : hasLanes
      ? 'TRUCK_LANE'
      : (loadBasis === 'WEIGHT' ? stateMt : tripRate)
        ? 'STATE_AVERAGE'
        : 'NONE';
  let spaceTrips: number | null = null;
  let spaceSets = 0;
  if (!exWorks && !courier && loadBasis === 'SPACE') {
    spaceSets = [...setsOf.values()].reduce((a, b) => a + b, 0);
    if (setsPerTruck && spaceSets > 0) spaceTrips = Math.ceil(spaceSets / setsPerTruck - 1e-9);
    if (spaceTrips && tripRate && despatchKg > 0) freightMt = (spaceTrips * tripRate.value) / (despatchKg / 1000);
  }
  const inspection = val(take('INSPECTION', null));
  const packing = val(take('PACKING', null));
  // Interest: % per 30 days of credit, charged on the selling value before GST.
  const interestPct = val(take('INTEREST_PCT', null)) / 100;
  const creditDays = val(take('CREDIT_DAYS', null));
  const interestFactor = interestPct * (creditDays / 30);
  const lcbg = val(take('LC_BG_PCT', null)) / 100;
  /** Base B (before interest) -> { interest, cost, sell } at margin m (fraction). */
  const price = (b: number, m: number) => {
    const denom = 1 - interestFactor * (1 + m);
    const sell = denom > 0 ? (b * (1 + m)) / denom : b * (1 + m);
    const interest = denom > 0 ? interestFactor * sell : 0;
    return { interest, cost: b + interest, sell };
  };

  // Masters still blank: listed, and Apply is blocked until they are filled (a 0 entered is filled).
  const missingMasters: string[] = [];
  const need = (kind: RateKind, label: string, subject: string | null = null) => {
    if (!pickRate(input.rates, kind, subject, input.quoteDate)) missingMasters.push(label);
  };
  // Pending values (Accounts / plant): flagged, 0 used, costing not blocked.
  const pendingMasters: string[] = [];
  const pending = (kind: RateKind, label: string) => {
    if (!pickRate(input.rates, kind, null, input.quoteDate)) pendingMasters.push(`${label} – pending, 0 used`);
  };
  if (input.vaPct === null && !vaDefault && !minVa) missingMasters.push('Default VA %');
  if (courier && !courierRate) missingMasters.push(`Courier rate missing – freight not included (Rs/kg, ${input.destState})`);
  if (!exWorks && !courier && loadBasis === 'WEIGHT' && !hasLanes) need('FREIGHT_MT', `Freight Rs/MT (${input.destState})`, input.destState);
  if (!exWorks && !courier && loadBasis === 'SPACE') {
    if (!hasLanes) need('FREIGHT_TRIP', `Freight Rs/trip (${input.destState})`, input.destState);
    if (!setsPerTruck) missingMasters.push('Sets per truck (BOM, load by space)');
  }
  if (input.painted && !input.galvanised) need('PAINT_RATE', 'Painting rate (painted finish)');
  need('INTEREST_PCT', 'Interest % per 30 days');
  need('CREDIT_DAYS', 'Credit days');
  pending('MIN_VA_PCT', 'Minimum VA %');
  pending('LC_BG_PCT', 'LC / BG charges %');
  pending('INSPECTION', 'Inspection cost');
  pending('PACKING', 'Packing cost');
  // C4 (Puja 28-11): a default (ESTIMATE) value is used so quotes are not under-costed, but it is
  // flagged "default – confirm" until Accounts confirm it from the Ceebuild cost sheets.
  for (const [kind, lbl] of [['LC_BG_PCT', 'LC / BG charges'], ['INSPECTION', 'Inspection cost'], ['PACKING', 'Packing cost']] as const) {
    const r = pickRate(input.rates, kind, null, input.quoteDate);
    if (r && isInterim(r)) pendingMasters.push(`${lbl} ${r.value} ${r.unit} – default – confirm`);
  }
  if (input.galvanised) {
    need('GALV_RATE', 'Galvanising labour (GI cost master)');
    if (!pickRate(input.rates, 'COATING_GSM', null, input.quoteDate)) need('ZINC_PCT', 'Coating mass (COATING_GSM) or flat zinc pick-up % (GI cost master)');
    need('ZINC_RATE', 'Zinc rate (GI cost master)');
    need('GALV_TRANSPORT', 'Galvaniser transport (GI cost master)');
  }
  if (input.planConfirmed === false) pendingMasters.push('End allowance / kerf – not confirmed by the plant, 0 used (Planning Settings)');
  const interimLines: string[] = [];

  const blank: string[] = [];
  const outside: string[] = [];
  const nonBillable: string[] = [];
  const familyLines: string[] = [];
  const poRateLines: string[] = [];
  const weightDiffs: string[] = [];
  const flatZincLines: string[] = [];
  if (input.galvanised && pickCtx.efficiency !== 1) take('GALV_EFFICIENCY', null);
  const label =(l: CostLineInput) => `${l.group ? `${l.group}: ` : ''}row ${l.rowNo}${l.markNo ? ` (mark ${l.markNo})` : ''}`;
  // Nuts & bolts lot (Puja 01-12-2026): total bolt kg (per-kg weight lines in scope) vs the threshold.
  let nbTotalKg = 0;
  for (const l of input.lines)
    if (l.category === 'NUTS_BOLTS' && COSTED_SCOPES.has(l.scope) && l.scope !== 'BOUGHT_OUT' && l.unitWtKg && l.unitWtKg > 0 && (l.qtyPerSet ?? 0) > 0 && (l.sets ?? 0) > 0)
      nbTotalKg += (l.qtyPerSet ?? 0) * l.unitWtKg * (l.sets ?? 0);
  const nbSmallRow = nbTotalKg > 0 ? pickRate(input.rates, 'NB_RATE', 'SMALL_LOT', input.quoteDate, false) : null;
  const nbThresholdRow = nbTotalKg > 0 ? pickRate(input.rates, 'NB_SMALL_LOT_KG', null, input.quoteDate) : null;
  const nbLot = nbTotalKg > 0 ? nbLotRule(nbTotalKg, nbThresholdRow ? nbThresholdRow.value : NB_SMALL_LOT_KG_DEFAULT, nbSmallRow && nbSmallRow.unit === 'Rs/kg' ? nbSmallRow.value : null) : null;

  // Steel rate logic (Puja 06-12-2026): the whole costing's black steel (all sections, all sets – one truck carries
  // mixed sections) decides the quantity slab; per section + length the kg for the short cut-length rule.
  const rmOpts = { regulars: input.rmRegulars ?? REGULAR_SUPPLIERS_DEFAULT, maxDays: pickRate(input.rates, 'RM_FIRM_MAX_DAYS', null, input.quoteDate)?.value ?? RM_FIRM_MAX_DAYS_DEFAULT };
  let steelKg = 0;
  const cutKg = new Map<string, number>();
  for (const l of input.lines) {
    if (l.category !== 'STRUCTURE' || l.scope !== 'IN_SCOPE' || !l.sectionKey || !input.purchaseItems[l.sectionKey] || !(l.lengthMm && l.lengthMm > 0)) continue;
    const k = input.sectionKgm[l.sectionKey] ?? standardKgm(l.sectionKey) ?? (l.kgPerM && l.kgPerM > 0 ? l.kgPerM : null);
    if (!k) continue;
    const kg = ((l.qtyPerSet ?? 0) * l.lengthMm * k * (l.sets ?? 0)) / 1000;
    steelKg += kg;
    const ck = `${l.sectionKey}|${l.lengthMm}`;
    cutKg.set(ck, (cutKg.get(ck) ?? 0) + kg);
  }
  const lotVal = (kind: 'RM_LOT_EXTRA' | 'RM_LOT_SLAB_KG', subj: string) => take(kind, subj, false)?.value;
  const lot = steelKg > 0
    ? steelLot(steelKg, { TRUCK_10MT: lotVal('RM_LOT_SLAB_KG', 'TRUCK_10MT'), PART_5MT: lotVal('RM_LOT_SLAB_KG', 'PART_5MT'), SMALL_1MT: lotVal('RM_LOT_SLAB_KG', 'SMALL_1MT') }, Object.fromEntries((['TRUCK_10MT', 'PART_5MT', 'SMALL_1MT', 'LOOSE'] as const).map((s) => [s, pickRate(input.rates, 'RM_LOT_EXTRA', s, input.quoteDate, false)?.value]).filter(([, v]) => v !== undefined)))
    : null;
  if (lot) take('RM_LOT_EXTRA', lot.slab, false);
  const rmBases: BaseRate[] = [];
  const useRow = (r: RateRow) =>
    used.set(r.id, { id: r.id, kind: r.kind, subject: r.subject, value: r.value, unit: r.unit, effectiveFrom: r.effectiveFrom, source: r.source ?? null, rateType: r.rateType ?? (isInterim(r) ? 'ESTIMATE' : null) });
  // Welding basis (Puja 06-12-2026): only when a basis with a welded share is given.
  const weldOn = input.weld && input.weld.weldedPct > 0 ? input.weld : null;
  const weldRates = weldOn ? weldRatesOn(input.rates, input.quoteDate) : null;
  if (weldRates) for (const r of weldRates.rows) useRow(r);
  const weldAcc = { weldedKg: 0, weldM: 0, labour: 0, consumable: 0, grinding: 0, extraZinc: 0 };

  const lines: LineResult[] = input.lines.map((l) => {
    const qty = l.qtyPerSet ?? 0;
    const base: LineResult = {
      rowNo: l.rowNo,
      markNo: l.markNo,
      section: l.section,
      category: l.category,
      scope: l.scope,
      group: l.group,
      sets: l.sets !== null && l.sets > 0 ? l.sets : 0,
      billable: !l.nonBillable,
      status: 'EXCLUDED',
      note: null,
      qtyPerSet: qty,
      kgPerM: null,
      kgPerMSource: null,
      blackWtKg: 0,
      galvWtKg: 0,
      wastagePct: null,
      wastageSource: null,
      rmRate: null,
      rmInterim: false,
      fabCat: l.category === 'STRUCTURE' ? (l.fabCat ?? null) : null,
      fabRate: null,
      fabUnit: null,
      rm: 0,
      fab: 0,
      galv: 0,
      freight: 0,
      inspPack: 0,
      paint: 0,
      commercial: 0,
      interest: 0,
      cost: 0,
      sell: 0,
      marginPct: 0,
    };
    if (!COSTED_SCOPES.has(l.scope)) return { ...base, note: l.scope === 'CLIENT_SUPPLY' ? 'Client supply' : 'Not in purchase scope' };
    if (!(qty > 0)) {
      blank.push(`${label(l)}: qty per set is blank`);
      return { ...base, status: 'FLAGGED', note: 'Qty per set is blank' };
    }
    if (l.sets === null || Number.isNaN(l.sets)) {
      blank.push(`${label(l)}: no set count for ${l.group ?? 'the structure'}`);
      return { ...base, status: 'FLAGGED', note: 'No set count for this structure' };
    }
    if (!(l.sets > 0)) return { ...base, note: '0 sets of this structure' };
    if (l.nonBillable) nonBillable.push(label(l));

    // Bought-out (scope or category): purchase rate per number, own margin.
    if (l.scope === 'BOUGHT_OUT' || l.category === 'BOUGHT_OUT') {
      const key = l.rateKey || l.description;
      const own = take('BOUGHT_OUT', key, false);
      const alias = own ? null : (boughtOutAlias(key) ?? boughtOutAlias(l.description));
      const rate = own ?? (alias && normSubject(alias) !== normSubject(key) ? take('BOUGHT_OUT', alias, false) : null);
      if (!rate) {
        blank.push(`${label(l)}: no bought-out rate for "${normSubject(key)}"`);
        return { ...base, category: 'BOUGHT_OUT', status: 'FLAGGED', note: `No bought-out rate for ${normSubject(key)}`, missingRate: { kind: 'BOUGHT_OUT', subject: normSubject(key) } };
      }
      const purchase = qty * rate.value;
      const lc = purchase * lcbg;
      const m = boMargin ? boMargin.value : vaPct;
      const p = price(purchase + lc, m / 100);
      return { ...base, category: 'BOUGHT_OUT', status: 'COSTED', note: own ? null : `No rate for ${normSubject(key)} – ${normSubject(alias)} rate used`, rmRate: rate.value, rm: r2(purchase), commercial: r2(lc + p.interest), interest: r2(p.interest), cost: r2(p.cost), sell: r2(p.sell), marginPct: m };
    }

    // Nuts & bolts: own rate (Rs/kg needs unit wt, or Rs/set), own margin.
    if (l.category === 'NUTS_BOLTS') {
      const small = nbLot?.applied === 'SMALL_LOT' && !!(l.unitWtKg && l.unitWtKg > 0);
      const rate = small ? take('NB_RATE', 'SMALL_LOT', false) : take('NB_RATE', l.rateKey);
      if (small) take('NB_SMALL_LOT_KG', null);
      if (!rate) {
        blank.push(`${label(l)}: no nuts & bolts rate for "${normSubject(l.rateKey)}"`);
        return { ...base, status: 'FLAGGED', note: 'No nuts & bolts rate' };
      }
      let purchase: number;
      let wt = 0;
      if (rate.unit === 'Rs/kg') {
        if (!(l.unitWtKg && l.unitWtKg > 0)) {
          blank.push(`${label(l)}: nuts & bolts rate is per kg but the unit weight is blank`);
          return { ...base, status: 'FLAGGED', note: 'Unit weight blank (rate is Rs/kg)' };
        }
        wt = qty * l.unitWtKg;
        purchase = wt * rate.value;
      } else purchase = qty * rate.value;
      const lc = purchase * lcbg;
      const m = nbMargin ? nbMargin.value : vaPct;
      const p = price(purchase + lc, m / 100);
      const lotNote = small ? `Small-lot rate (bolts ${nbLot!.totalKg} kg < ${nbLot!.thresholdKg} kg)` : null;
      // Puja 07-12-2026: selling price = quote rate per kg of the finish (NB_QUOTE_RATE GI / MS) when the master has it;
      // the cost stays the purchase cost, the margin shown is what the quote rate leaves.
      const qWt = wt > 0 ? wt : l.unitWtKg && l.unitWtKg > 0 ? qty * l.unitWtKg : 0;
      const quote = qWt > 0 ? take('NB_QUOTE_RATE', input.galvanised ? 'GI' : 'MS', false) : null;
      if (quote) {
        const sell = qWt * quote.value;
        const note = [lotNote, `Quoted at Rs ${quote.value}/kg (${input.galvanised ? 'GI' : 'MS'} nuts & bolts rate)`].filter(Boolean).join('; ');
        return { ...base, status: 'COSTED', note, blackWtKg: r3(qWt), galvWtKg: r3(qWt), rmRate: rate.value, rm: r2(purchase), commercial: r2(lc + p.interest), interest: r2(p.interest), cost: r2(p.cost), sell: r2(sell), marginPct: p.cost > 0 ? r2(((sell - p.cost) / p.cost) * 100) : m };
      }
      return { ...base, status: 'COSTED', note: lotNote, blackWtKg: r3(wt), galvWtKg: r3(wt), rmRate: rate.value, rm: r2(purchase), commercial: r2(lc + p.interest), interest: r2(p.interest), cost: r2(p.cost), sell: r2(p.sell), marginPct: m };
    }

    // Structure.
    const key = l.sectionKey;
    if (!key) {
      blank.push(`${label(l)}: section is blank`);
      return { ...base, status: 'FLAGGED', note: 'Section is blank' };
    }
    // RM rate: size row, else family row (Rev 2 §4.1). Puja 30-11 item 25: a section that is not on
    // the RM purchase list cannot be BOM-costed at all ("Section not in RM list – cannot cost"), even
    // when its family has a rate – add it to the list (with its standard kg/m) first.
    const fam = familyOf(key);
    const famRate = fam ? pickRate(input.rates, 'RM_RATE', fam, input.quoteDate, false) : null;
    const onList = !!input.purchaseItems[key];
    // Standard weight, never typed (item 25): the section master (IS 808 / IS 1239), else for a flat
    // width x thickness x 0.00785 kg/m; the drawing's kg/m only when there is no standard at all.
    const std = input.sectionKgm[key] ?? standardKgm(key);
    const typed = l.kgPerM && l.kgPerM > 0 ? l.kgPerM : null;
    if (!onList) {
      outside.push(`${label(l)}: ${l.section ?? key}`);
      const k = std ?? typed;
      return { ...base, status: 'FLAGGED', note: `${SECTION_NOT_IN_RM_LIST}: ${l.section ?? key}`, kgPerM: k, kgPerMSource: std ? 'GTP' : k ? 'DRAWING' : null };
    }
    const itemLabel = input.purchaseItems[key] ?? l.section ?? key;
    const kgm = std ?? typed;
    const kgmSource = std ? 'GTP' : kgm ? 'DRAWING' : null;
    if (std && typed && Math.abs(typed - std) / std > 0.02) weightDiffs.push(`${label(l)}: ${l.section ?? key} typed ${typed} kg/m, standard ${std} kg/m used`);
    if (!kgm || !(l.lengthMm && l.lengthMm > 0)) {
      blank.push(`${label(l)}: ${!kgm ? 'kg/m (not in GTP sections)' : 'length'} is blank`);
      return { ...base, status: 'FLAGGED', note: !kgm ? 'kg/m blank – add the section to GTP Sections' : 'Length blank', kgPerM: kgm };
    }
    // Steel rate logic (Puja 06-12-2026): base = firm (fresh PO / GRN / regular quote) or provisional (old firm +
    // index move) – size row first, else family; C3 kept: a newer family PO / GRN beats an older size quote.
    void famRate;
    const br = baseRate(input.rates, key, input.quoteDate, rmOpts);
    if (!br) {
      blank.push(`${label(l)}: no RM rate for ${itemLabel}`);
      return { ...base, status: 'FLAGGED', note: `No RM rate for ${itemLabel}`, kgPerM: kgm, kgPerMSource: kgmSource };
    }
    useRow(br.row);
    for (const r of br.indexRows) useRow(r);
    rmBases.push(br);
    const sizeRow = pickRate(input.rates, 'RM_RATE', key, input.quoteDate, false);
    const preferFam = br.from === 'FAMILY' && !!sizeRow;
    if (br.from === 'FAMILY' && !preferFam) familyLines.push(`${label(l)}: ${itemLabel} at the ${fam} family rate`);
    if (preferFam) poRateLines.push(`${label(l)}: ${itemLabel} at the ${br.row.rateType} rate ${br.row.value} of ${br.row.effectiveFrom}`);
    // Size extra only on a family rate (a size row already includes it); slab adder on every line; a short
    // cut-length line of a full-truck costing gets its own small adder.
    const sizeX = br.from === 'FAMILY' ? (take('RM_SIZE_EXTRA', key, false)?.value ?? 0) : 0;
    const slabX = lot?.adder ?? 0;
    const shortRow = lot?.slab === 'TRUCK_10MT' ? pickRate(input.rates, 'RM_LOT_EXTRA', 'SHORT_CUT_LINE', input.quoteDate, false) : null;
    const cutX = shortCutExtra(lot?.slab ?? 'LOOSE', cutKg.get(`${key}|${l.lengthMm}`) ?? 0, !!input.stdBarMm && l.lengthMm !== input.stdBarMm, pickRate(input.rates, 'RM_LOT_SLAB_KG', 'PART_5MT', input.quoteDate, false)?.value, shortRow?.value);
    if (cutX && shortRow) useRow(shortRow);
    const rmRate = { ...br.row, value: r2(br.value + slabX + cutX + sizeX) };
    const rmParts = { base: br.value, basis: br.basis, label: br.label, tone: br.tone, ageDays: br.ageDays, slab: slabX, shortCut: cutX, size: sizeX };
    if (!l.fabCat) {
      blank.push(`${label(l)}: no fabrication category matches (set it on the line)`);
      return { ...base, status: 'FLAGGED', note: 'No fabrication category matches – not costed', kgPerM: kgm, kgPerMSource: kgmSource };
    }
    // Plain section supply (NO_FAB, Puja 24-12-2026): no fabrication rate is taken – cost 0, and no old-rate flag.
    const fabRateRow = l.fabCat === 'NO_FAB' ? { value: 0, unit: 'Rs/kg' } : take('FAB_RATE', l.fabCat, false);
    if (!fabRateRow) {
      blank.push(`${label(l)}: no fabrication rate for ${l.fabCat}`);
      return { ...base, status: 'FLAGGED', note: `No fabrication rate for ${l.fabCat}`, kgPerM: kgm, kgPerMSource: kgmSource };
    }
    if (input.galvanised && !galvRate) {
      blank.push(`${label(l)}: no galvanising rate`);
      return { ...base, status: 'FLAGGED', note: 'No galvanising rate', kgPerM: kgm, kgPerMSource: kgmSource };
    }

    const black = (qty * l.lengthMm * kgm) / 1000;
    const pick = input.galvanised ? pickupOf(key, kgm) : null;
    if (input.galvanised && !pick) {
      blank.push(`${label(l)}: no zinc pick-up (no coating mass / ZINC_PCT in the Costing Master)`);
      return { ...base, status: 'FLAGGED', note: 'No zinc pick-up', kgPerM: kgm, kgPerMSource: kgmSource };
    }
    const zinc = pick ? pick.pct / 100 : 0;
    if (pick) {
      if (pick.source === 'FLAT') {
        take('ZINC_PCT', null);
        flatZincLines.push(`${label(l)}: ${l.section ?? key}`);
      } else if (pick.coatingFrom) {
        const subj = pick.coatingFrom === 'DEFAULT' ? 'DEFAULT' : pick.coatingFrom.startsWith('ISO 1461 ') ? `ISO1461|${pick.coatingFrom.slice(9)}` : null;
        if (subj) take('COATING_GSM', subj, false);
      }
    }
    const galvWt = input.galvanised ? black * (1 + zinc) : black;
    const override = take('WASTAGE_PCT', key, false);
    let wastagePct: number;
    let wastageSource: LineResult['wastageSource'];
    if (override) {
      wastagePct = override.value;
      wastageSource = 'MASTER';
    } else if (input.planWastagePct[key] !== undefined) {
      wastagePct = input.planWastagePct[key];
      wastageSource = 'CUTTING_PLAN';
    } else {
      wastagePct = val(take('WASTAGE_PCT', null));
      wastageSource = 'DEFAULT';
    }
    const scrapCredit = black * (wastagePct / 100) * scrapRate;
    const rm = black * rmRate.value * (1 + wastagePct / 100) - scrapCredit;
    // Per-kg rates on the black weight, per-piece rates on the BOM qty.
    const fabExtraRow = input.fabCategory && l.fabCat !== 'NO_FAB' ? take('FAB_EXTRA', input.fabCategory, false) : null;
    const fab = (fabRateRow.unit === 'Rs/pc' ? qty * fabRateRow.value : black * fabRateRow.value) + (fabExtraRow ? black * fabExtraRow.value : 0);
    const rmInterim = isInterim(rmRate);
    if (rmInterim) interimLines.push(label(l));
    // GI cost: labour + zinc issue % x zinc rate + transport (Rev 2 §4.3).
    const galvLabour = input.galvanised && galvRate ? galvRate.value * (galvRate.unit === 'Rs/kg galv' ? galvWt : black) : 0;
    const galvZinc = input.galvanised && galvRate ? zinc * zincRate * black : 0;
    const galvTr = input.galvanised && galvRate ? galvTransport * black : 0;
    const galv = galvLabour + galvZinc + galvTr;
    const freight = (galvWt / 1000) * freightMt;
    // Inspection / packing per kg of the weight handled (billed or not: the clamp is still packed).
    const inspPack = (inspection + packing) * (billingBasis === 'GALV' ? galvWt : black);
    const paint = paintRate * black;
    // Welded portion of the line (Puja 06-12-2026): weld-m x (labour + consumables + grinding) + extra zinc.
    const wc = weldOn ? weldCostOf(black, weldOn, weldRates!, input.galvanised, zincRate) : null;
    if (wc) {
      weldAcc.weldedKg += wc.weldedKg * base.sets;
      weldAcc.weldM += wc.weldM * base.sets;
      weldAcc.labour += wc.labour * base.sets;
      weldAcc.consumable += wc.consumable * base.sets;
      weldAcc.grinding += wc.grinding * base.sets;
      weldAcc.extraZinc += wc.extraZinc * base.sets;
    }
    const weld = wc ? wc.total : 0;
    const baseCost = rm + fab + galv + freight + inspPack + paint + weld;
    const lc = baseCost * lcbg;
    const p = price(baseCost + lc, va);
    return {
      ...base,
      status: 'COSTED',
      note: l.nonBillable ? 'Non-billable: supplied, cost carried on billable kg' : null,
      kgPerM: kgm,
      kgPerMSource: kgmSource,
      blackWtKg: r3(black),
      galvWtKg: r3(galvWt),
      wastagePct: r2(wastagePct),
      wastageSource,
      rmRate: rmRate.value,
      rmParts,
      rmInterim,
      fabRate: fabRateRow.value,
      fabUnit: fabRateRow.unit,
      rm: r2(rm),
      scrapCredit: r2(scrapCredit),
      fab: r2(fab),
      galv: r2(galv),
      zincPct: pick ? r2(pick.pct) : null,
      zincBasis: pick ? pick.basis : null,
      galvLabour: r2(galvLabour),
      galvZinc: r2(galvZinc),
      galvTransport: r2(galvTr),
      ...(wc ? { weld: r2(weld) } : {}),
      freight: r2(freight),
      inspPack: r2(inspPack),
      paint: r2(paint),
      commercial: r2(lc + p.interest),
      interest: r2(p.interest),
      cost: r2(p.cost),
      sell: r2(p.sell),
      marginPct: vaPct,
    };
  });

  const costed = lines.filter((l) => l.status === 'COSTED');
  const tot = (ls: LineResult[], f: (l: LineResult) => number) => ls.reduce((a, l) => a + f(l) * l.sets, 0);
  const struct = costed.filter((l) => l.category === 'STRUCTURE');
  const nb = costed.filter((l) => l.category === 'NUTS_BOLTS');
  const bo = costed.filter((l) => l.category === 'BOUGHT_OUT');
  const billedOf = (l: LineResult) => (l.billable ? (billingBasis === 'GALV' ? l.galvWtKg : l.blackWtKg) : 0);

  // Per structure.
  const groupNames = [...new Set(input.lines.map((l) => l.group ?? ''))];
  const groups: GroupResult[] = groupNames.map((g) => {
    const gl = lines.filter((l) => (l.group ?? '') === g);
    const sets = gl.find((l) => l.sets > 0)?.sets ?? 0;
    const gs = gl.filter((l) => l.status === 'COSTED' && l.category === 'STRUCTURE');
    const one = (f: (l: LineResult) => number) => gs.reduce((a, l) => a + f(l), 0);
    return {
      name: g || 'Structure',
      sets,
      blackWtPerSet: r3(one((l) => l.blackWtKg)),
      galvWtPerSet: r3(one((l) => l.galvWtKg)),
      billedWtPerSet: r3(one(billedOf)),
      sellPerSet: r2(one((l) => l.sell)),
      blackWtKg: r3(one((l) => l.blackWtKg) * sets),
      billedWtKg: r3(one(billedOf) * sets),
      sell: r2(one((l) => l.sell) * sets),
      otherSell: r2(gl.filter((l) => l.status === 'COSTED' && l.category !== 'STRUCTURE').reduce((a, l) => a + l.sell * l.sets, 0)),
    };
  });
  const single = groups.length === 1 ? groups[0] : null;

  const billedWt = tot(struct, billedOf);
  const sell = tot(struct, (l) => l.sell);
  const cost = tot(struct, (l) => l.cost);
  const structure = {
    blackWtKg: r3(tot(struct, (l) => l.blackWtKg)),
    galvWtKg: r3(tot(struct, (l) => l.galvWtKg)),
    cost: r2(cost),
    sell: r2(sell),
    billedWtKg: r3(billedWt),
    nonBillableWtKg: r3(tot(struct.filter((l) => !l.billable), (l) => (billingBasis === 'GALV' ? l.galvWtKg : l.blackWtKg))),
    sellPerKg: billedWt > 0 ? r2(sell / billedWt) : 0,
    costPerKg: billedWt > 0 ? r2(cost / billedWt) : 0,
  };
  const perSet: Bucket | null =
    single && single.sets > 0
      ? { blackWtKg: single.blackWtPerSet, galvWtKg: single.galvWtPerSet, cost: r2(cost / single.sets), sell: single.sellPerSet }
      : null;
  const nbSell = tot(nb, (l) => l.sell);
  const boSell = tot(bo, (l) => l.sell);
  const nutsBolts = { cost: r2(tot(nb, (l) => l.cost)), sell: r2(nbSell), perSetSell: single && single.sets > 0 ? r2(nbSell / single.sets) : null, ...(nbLot ? { lot: nbLot } : {}) };
  const boughtOut = { cost: r2(tot(bo, (l) => l.cost)), sell: r2(boSell), perSetSell: single && single.sets > 0 ? r2(boSell / single.sets) : null };

  const messages: string[] = [];
  if (exWorks) messages.push('No destination: priced ex-works (no freight).');
  if (nbLot) messages.push(nbLot.text + '.');
  const courierWorking = courier && courierRate
    ? `Courier (below ${r3(courierMax!.value / 1000)} MT): ${r3(shipKg0)} kg x Rs ${courierRate.value}/kg${courierMin && courierRate.value * shipKg0 < courierMin.value ? ` (minimum Rs ${courierMin.value} applied)` : ''} = Rs ${r2(courierTotal)} -> Rs ${Math.round(freightMt)}/MT`
    : null;
  if (courierWorking) messages.push(`Freight by courier: ${courierWorking}.`);
  const freightWorking = courierWorking ?? (plan ? truckPlanText(plan, destState) : null);
  if (freightWorking && !courier && loadBasis === 'WEIGHT')
    messages.push(
      `Freight (full-truck tonnage): ${freightWorking}${shipKg > despatchKg + 0.5 ? ` – despatch of the whole docket (this item ${r3(despatchKg / 1000)} MT + other items ${r3((shipKg - despatchKg) / 1000)} MT)` : ''}.`,
    );
  if (freightSource === 'STATE_AVERAGE') messages.push(`Freight from state average – no truck lane for ${destState} (${loadBasis === 'WEIGHT' ? `Rs ${stateMt!.value}/MT` : `Rs ${tripRate!.value}/trip`}).`);
  let variancePct: number | null = null;
  if (input.lastPricePerKg && input.lastPricePerKg.value > 0 && structure.sellPerKg > 0) {
    variancePct = r2(((structure.sellPerKg - input.lastPricePerKg.value) / input.lastPricePerKg.value) * 100);
    messages.push(`${variancePct > 0 ? '+' : ''}${variancePct}% vs last quoted Rs ${input.lastPricePerKg.value}/kg (${input.lastPricePerKg.ref}).`);
  }
  if (missingMasters.length) messages.push(`Not yet in the masters (price cannot be applied): ${missingMasters.join('; ')}.`);
  if (familyLines.length) messages.push(`${familyLines.length} line(s) priced at the section-family RM rate (no rate for the exact size): ${familyLines.slice(0, 5).join('; ')}${familyLines.length > 5 ? ' …' : ''}.`);
  if (poRateLines.length) messages.push(`${poRateLines.length} line(s) priced at the purchase order / GRN rate (newer than the size quote): ${poRateLines.slice(0, 3).join('; ')}${poRateLines.length > 3 ? ' …' : ''}.`);
  if (pendingMasters.length) messages.push(`Pending (flagged, costing not blocked): ${pendingMasters.join('; ')}.`);
  if (flatZincLines.length)
    messages.push(`Zinc pick-up at the flat ${pickCtx.fallbackPct}% for ${flatZincLines.length} line(s) whose section cannot be measured: ${flatZincLines.slice(0, 5).join('; ')}${flatZincLines.length > 5 ? ' …' : ''}.`);
  // C2 (Puja 28-11): steel rates older than 7 days on the costing date are red-flagged; item 26: the
  // zinc rate older than the plan-settings age limit (15 days) – "Zinc rate older than 15 days".
  const zincAge = input.zincMaxAgeDays ?? STALE_RATE_DAYS;
  // Steel (Puja 06-12-2026): a firm rate older than RM_FIRM_MAX_DAYS is red only when no index moves it on
  // ("Old rate – enquiry pending") or there is no firm rate at all; a provisional (index) rate is grey, not red.
  const oldSteel = new Map<number, BaseRate>();
  for (const b of rmBases) if ((b.basis === 'OLD' || b.basis === 'ESTIMATE') && b.ageDays > rmOpts.maxDays) oldSteel.set(b.row.id, b);
  const staleRates = [
    ...[...used.values()]
      .filter((r) => r.kind === 'ZINC_RATE' && daysBetween(r.effectiveFrom, input.quoteDate) > zincAge)
      .map((r) => `${zincStaleText(zincAge)}: Rs ${r.value}/kg dated ${r.effectiveFrom} (${daysBetween(r.effectiveFrom, input.quoteDate)} days)`),
    ...[...oldSteel.values()].map((b) => `RM ${b.row.subject} Rs ${b.row.value} dated ${b.row.effectiveFrom} (${b.ageDays} days) – ${b.label}`),
  ];
  if (lot) messages.unshift(lot.text);
  const prov = rmBases.filter((b) => b.basis === 'PROVISIONAL');
  if (prov.length) messages.push(`Steel rate provisional (firm rate older than ${rmOpts.maxDays} days, moved by the market index): ${[...new Set(prov.map((b) => `${b.row.subject} ${b.value}`))].slice(0, 5).join('; ')}.`);
  // Puja 06-12-2026: the old rates are no longer listed here – the costing page shows one banner and a table of
  // the rates this costing uses (src/lib/costing/rateAge.ts); staleRates stays in the checks (costing sheet PDF).
  // 30-11: freight rates older than their update frequency (30 days when none is set).
  const staleFreight = [...used.values()]
    .filter((r) => FREIGHT_KINDS.has(r.kind))
    .map((r) => ({ r, days: daysBetween(r.effectiveFrom, input.quoteDate), freq: freightFreqDays(input.rates.find((x) => x.id === r.id)) }))
    .filter((x) => x.days > x.freq)
    .map(({ r, days, freq }) => `${r.kind === 'FREIGHT_LANE' ? 'lane' : r.kind === 'FREIGHT_TRIP' ? 'trip' : 'Rs/MT'} ${r.subject} Rs ${r.value} dated ${r.effectiveFrom} (${days} days, due every ${freq})`);
  if (staleFreight.length) messages.push(`Freight rate overdue: ${staleFreight.join('; ')}. Rebuild the freight lanes / update the Freight Master.`);
  // Puja 30-11 item 25: a lane with no trip in the 6 months before the costing date is not marked up;
  // it is flagged for logistics to confirm.
  const sixMonthsBefore = (() => {
    const d = new Date(`${input.quoteDate}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 6);
    return d.toISOString().slice(0, 10);
  })();
  const staleLanes = [...used.values()]
    .filter((r) => FREIGHT_KINDS.has(r.kind))
    .map((r) => ({ r, last: laneRefOf(r.source).lastDate }))
    .filter((x) => x.last !== null && x.last < sixMonthsBefore)
    .map(({ r, last }) => `${r.subject} (last trip ${last})`);
  if (staleLanes.length) {
    staleFreight.push(...staleLanes.map((s) => `${STALE_LANE_TEXT}: ${s}`));
    messages.push(`${STALE_LANE_TEXT}: ${staleLanes.join('; ')}.`);
  }
  if (interimLines.length) messages.push(`${interimLines.length} line(s) use an INTERIM RM rate (supplier quote) – replace with the PO/GRN rate when purchase sends it.`);
  if (blank.length) messages.push(`${blank.length} line(s) have a blank weight, rate or set count.`);
  if (outside.length) messages.push(`${SECTION_NOT_IN_RM_LIST} – ${outside.length} line(s): ${outside.slice(0, 5).join('; ')}${outside.length > 5 ? ' …' : ''}. Add the section to the RM purchase list (with its standard kg/m) first.`);
  if (weightDiffs.length) messages.push(`Typed kg/m differs from the standard (standard used): ${weightDiffs.slice(0, 5).join('; ')}${weightDiffs.length > 5 ? ' …' : ''}.`);
  if (nonBillable.length) messages.push(`${nonBillable.length} non-billable line(s): supplied and costed, but their ${r3(structure.nonBillableWtKg / 1000)} MT is not billed – the cost is carried on the billable kg.`);
  const fractional = groups.filter((g) => g.sets > 0 && Math.abs(g.sets - Math.round(g.sets)) > 1e-6);
  if (fractional.length) messages.push(`Fractional set count: ${fractional.map((g) => `${g.name} ${g.sets}`).join('; ')}.`);
  const grandSell = r2(structure.sell + nutsBolts.sell + boughtOut.sell);
  const costTotal = r2(structure.cost + nutsBolts.cost + boughtOut.cost);
  const discount =
    input.discount && input.discount.value > 0
      ? applyDiscount(input.discount, { grandSell, costTotal, billedWtKg: structure.billedWtKg, sellPerKg: structure.sellPerKg, minVaPct: minVa ? minVa.value : null })
      : null;
  if (discount) messages.push(`Discount Rs ${discount.amount} (${DISCOUNT_LABELS[discount.mode]} ${discount.value}${discount.reason ? `, ${discount.reason}` : ''}): final price Rs ${discount.finalPrice}, effective VA ${discount.effectiveVaPct}%.`);
  // VA band (25-11): below the minimum = blocked; minimum up to the default = Admin approval + reason.
  const effectiveVaPct = discount ? discount.effectiveVaPct : vaPct;
  const belowMinVa = !!minVa && effectiveVaPct < minVa.value - 1e-9;
  const vaNeedsApproval = !belowMinVa && !!vaDefault && effectiveVaPct < vaDefault.value - 1e-9;
  if (belowMinVa) messages.push(`VA ${effectiveVaPct}% is below the minimum ${minVa!.value}%: blocked, the price cannot be applied.`);
  else if (vaNeedsApproval) messages.push(`VA ${effectiveVaPct}% is below the default ${vaDefault!.value}%: needs approval with a reason before it is applied.`);
  const freightTotal = r2(lines.reduce((a, l) => a + l.freight * l.sets, 0));
  const freight: FreightResult = {
    basis: loadBasis,
    exWorks,
    state: exWorks ? null : destState,
    source: freightSource,
    despatchMt: r3(despatchKg / 1000),
    plan,
    working: freightWorking,
    perKg: Math.round(freightMt) / 1000,
    ratePerMt: r2(freightMt),
    setsPerTruck,
    trips: spaceTrips,
    tripRate: tripRate ? tripRate.value : null,
    total: freightTotal,
    perSet: loadBasis === 'SPACE' && spaceSets > 0 ? r2(freightTotal / spaceSets) : null,
  };
  if (loadBasis === 'SPACE' && !exWorks && spaceTrips) messages.push(`Freight by space: ${spaceSets} sets / ${setsPerTruck} per truck = ${spaceTrips} trip(s) x Rs ${tripRate?.value ?? 0} = Rs ${freightTotal}.`);
  if (paintRate) messages.push(`Painted finish: Rs ${paintRate}/kg on the black weight.`);
  const totalSets = r3(groups.reduce((a, g) => a + g.sets, 0));
  if (!(totalSets > 0)) messages.push('No set count: check the item quantity / structure set counts.');
  if (costed.length === 0) messages.push('No line could be costed.');
  const perM = weldRates ? weldPerM(weldRates) : 0;
  const weld: CostResult['weld'] = weldOn
    ? {
        weldedPct: weldOn.weldedPct,
        weldMPerMt: weldOn.weldMPerMt,
        label: weldOn.label ?? null,
        weldedKg: r3(weldAcc.weldedKg),
        weldM: r2(weldAcc.weldM),
        labour: r2(weldAcc.labour),
        consumable: r2(weldAcc.consumable),
        grinding: r2(weldAcc.grinding),
        extraZinc: r2(weldAcc.extraZinc),
        total: r2(weldAcc.labour + weldAcc.consumable + weldAcc.grinding + weldAcc.extraZinc),
        perM: r2(perM),
      }
    : null;
  if (weld) {
    messages.push(
      `Welding (${weld.label ?? 'basis'}): ${weld.weldedPct}% welded = ${r3(weld.weldedKg / 1000)} MT${weld.weldMPerMt ? ` x ${weld.weldMPerMt} weld-m/MT = ${weld.weldM} weld-m x Rs ${weld.perM}/m` : ' – weld-m per MT not set, no welding labour'}${weld.extraZinc ? ` + extra zinc Rs ${weld.extraZinc}` : ''} = Rs ${weld.total} (before VA).`,
    );
    if (weldRates && weldRates.rows.some((r) => isInterim(r))) messages.push('Welding rates are ESTIMATE defaults in the Costing Master (WELD_COST) – confirm.');
    if (weldRates && !weldRates.rows.length) messages.push('Welding rates (WELD_COST) not in the Costing Master: 0 used.');
  }

  return {
    lines,
    groups,
    vaPct,
    minVaPct: minVa ? minVa.value : null,
    nbMarginPct: nbMargin ? nbMargin.value : vaPct,
    boMarginPct: boMargin ? boMargin.value : vaPct,
    sets: single ? single.sets : null,
    totalSets,
    perSet,
    structure,
    nutsBolts,
    ...(lot ? { steelLot: lot } : {}),
    boughtOut,
    grandSell,
    costTotal,
    vaAmount: r2(grandSell - costTotal),
    discount,
    freight,
    weld,
    ratesUsed: [...used.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.subject.localeCompare(b.subject)),
    checks: {
      belowMinVa,
      vaNeedsApproval,
      effectiveVaPct: r2(effectiveVaPct),
      variancePct,
      varianceRef: input.lastPricePerKg?.ref ?? null,
      blankLines: blank,
      outsidePurchaseList: outside,
      nonBillable,
      missingMasters,
      pendingMasters,
      interimLines,
      staleRates,
      staleFreight,
      ok: blank.length === 0 && outside.length === 0 && missingMasters.length === 0 && totalSets > 0 && costed.length > 0 && !belowMinVa,
      messages,
    },
  };
}

const PURCHASE_TYPES = new Set(['PO', 'GRN', 'ACTUAL']);
/**
 * C3: true when the family row is a purchase rate (PO / GRN) newer than the size row and the size row
 * is only a quote / estimate - the rate actually paid replaces the quote.
 */
export function preferPurchaseRate(size: Pick<RateRow, 'effectiveFrom' | 'rateType'>, family: Pick<RateRow, 'effectiveFrom' | 'rateType'>): boolean {
  return PURCHASE_TYPES.has(String(family.rateType ?? '')) && !PURCHASE_TYPES.has(String(size.rateType ?? '')) && family.effectiveFrom > size.effectiveFrom;
}

export const SECTION_NOT_IN_RM_LIST = 'Section not in RM list – cannot cost';
/** Steel density as kg/m per mm² of section (7.85 kg/dm³). */
export const STEEL_KG_PER_M_PER_MM2 = 0.00785;
/**
 * Standard kg/m of a section key when it is not in the section master: flats / strips = width x
 * thickness x 0.00785 (FLAT25X3 -> 0.589). Null for anything else (channels / angles from IS 808 and
 * pipes from IS 1239 come from the section master).
 */
export function standardKgm(key: string | null | undefined): number | null {
  const m = String(key ?? '').toUpperCase().match(/^FLAT(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  return m ? Math.round(Number(m[1]) * Number(m[2]) * STEEL_KG_PER_M_PER_MM2 * 1000) / 1000 : null;
}

const FREIGHT_KINDS = new Set(['FREIGHT_LANE', 'FREIGHT_MT', 'FREIGHT_TRIP', 'FREIGHT_COURIER']);
/** Freight rates are due on the master's update frequency; 30 days when none is set (30-11). */
export const FREIGHT_DEFAULT_FREQ_DAYS = 30;
export const freightFreqDays = (r: { updateFreqDays?: number | null } | null | undefined) =>
  r?.updateFreqDays != null && r.updateFreqDays > 0 ? r.updateFreqDays : FREIGHT_DEFAULT_FREQ_DAYS;
export const isFreightKind = (kind: string) => FREIGHT_KINDS.has(kind);

/**
 * Truck-class lanes (FREIGHT_LANE "STATE|MT") of `state` in force on `date`: one row per class, the
 * latest version on or before the date. A class whose latest row is 0 is dropped (lane withdrawn).
 */
/** The Admin override of a freight lane (STATE|MT) valid on `date`, newest first; null when none. */
export function laneOverrideOn(rates: RateRow[], subject: string, date: string): RateRow | null {
  const s = normSubject(subject);
  return (
    rates
      .filter((r) => r.kind === 'FREIGHT_LANE' && r.rateType === 'OVERRIDE' && normSubject(r.subject) === s && r.effectiveFrom <= date && (!r.validTo || r.validTo >= date))
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.id - a.id))[0] ?? null
  );
}

export function truckLanesOn(rates: RateRow[], state: string, date: string): RateRow[] {
  const st = normSubject(state);
  const subjects = new Set(rates.filter((r) => r.kind === 'FREIGHT_LANE' && parseLaneSubject(normSubject(r.subject))?.state === st).map((r) => normSubject(r.subject)));
  const out: RateRow[] = [];
  // Admin override (rate type OVERRIDE, Puja 01-12-2026): wins while valid on the date, then expires
  // and the derived lane rate applies again.
  const derived = rates.filter((r) => !(r.kind === 'FREIGHT_LANE' && r.rateType === 'OVERRIDE'));
  for (const s of subjects) {
    const ov = laneOverrideOn(rates, s, date);
    const r = ov ?? pickRate(derived, 'FREIGHT_LANE', s, date, false);
    if (r && r.value > 0) out.push(r);
  }
  const cap = (r: RateRow) => parseLaneSubject(normSubject(r.subject))!.capacityMt;
  return out.sort((a, b) => cap(a) - cap(b));
}

/** Steel rates older than this many days are red-flagged (C2); zinc uses plan_settings.zinc_rate_max_age_days. */
export const STALE_RATE_DAYS = 7;
/** Item 26 flag text. */
export const zincStaleText = (days: number) => `Zinc rate older than ${days} days`;

/**
 * Item 26: zinc pick-up masters in force on `date` - coating masses (COATING_GSM, all subjects),
 * galvaniser efficiency (GALV_EFFICIENCY of `galvaniser`, else DEFAULT, else 1.0) and the flat
 * ZINC_PCT DEFAULT fallback.
 */
export function pickupContextOn(rates: RateRow[], date: string, galvaniser: string | null, spec: string | null): PickupContext {
  const coatingSubjects = [...new Set(rates.filter((r) => r.kind === 'COATING_GSM').map((r) => normSubject(r.subject)))];
  const coating = coatingSubjects.map((s) => pickRate(rates, 'COATING_GSM', s, date, false)).filter((r): r is RateRow => !!r).map((r) => ({ subject: normSubject(r.subject), value: r.value }));
  const eff = pickRate(rates, 'GALV_EFFICIENCY', galvaniser, date);
  const flat = pickRate(rates, 'ZINC_PCT', null, date);
  return { coating, efficiency: eff && eff.value > 0 ? eff.value : 1, fallbackPct: flat ? flat.value : null, spec };
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function setsFromItem(qty: number | null, uom: string | null, setWtKg: number): { sets: number; basis: 'SETS' | 'WEIGHT' | 'UNKNOWN' } {
  if (qty === null || !(qty > 0)) return { sets: 0, basis: 'UNKNOWN' };
  const u = String(uom ?? '').trim().toUpperCase().replace(/[.\s]/g, '');
  if (/^(KG|KGS)$/.test(u)) return { sets: setWtKg > 0 ? r3(qty / setWtKg) : 0, basis: 'WEIGHT' };
  if (/^(MT|TON|TONNE|TONNES|MTS)$/.test(u)) return { sets: setWtKg > 0 ? r3((qty * 1000) / setWtKg) : 0, basis: 'WEIGHT' };
  return { sets: qty, basis: 'SETS' };
}

/** Wastage % per section from a cutting plan's section summaries: scrap / net x 100. */
/**
 * Wastage % per section from a cutting plan's section summaries: scrap / net x 100. A section that
 * needs fewer than `minBars` bars is left out (the Costing Master default applies): a few short
 * pieces would otherwise carry a whole bar (offcut goes to stock), e.g. 787% on 2 pieces of 338 mm.
 */
export function wastageFromPlan(sections: { sectionKey: string; netKg: number; scrapKg: number; bars?: number }[], minBars = 0): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sections) if (s.netKg > 0 && (s.bars ?? Infinity) >= minBars) out[s.sectionKey] = r2((s.scrapKg / s.netKg) * 100);
  return out;
}

/**
 * C2: zinc and steel RM rates in force on `date` that are older than STALE_RATE_DAYS (for the
 * overview red flags and the costing screen). One row per kind + subject, oldest first.
 */
export function staleCurrentRates(rates: RateRow[], date: string, zincMaxAgeDays = STALE_RATE_DAYS): (RateRow & { days: number })[] {
  const out: (RateRow & { days: number })[] = [];
  for (const kind of ['ZINC_RATE', 'RM_RATE'] as const) {
    for (const subject of new Set(rates.filter((r) => r.kind === kind).map((r) => normSubject(r.subject)))) {
      const r = pickRate(rates, kind, subject, date, false);
      if (!r) continue;
      const days = daysBetween(r.effectiveFrom, date);
      if (days > (kind === 'ZINC_RATE' ? zincMaxAgeDays : STALE_RATE_DAYS)) out.push({ ...r, days });
    }
  }
  return out.sort((a, b) => b.days - a.days);
}

/**
 * 30-11: freight rates in force on `date` (truck-class lanes, state Rs/MT and Rs/trip) older than their
 * update frequency (30 days when none is set). Withdrawn lanes (value 0) are skipped. Oldest first.
 */
export function staleFreightRates(rates: RateRow[], date: string): (RateRow & { days: number; freq: number })[] {
  const out: (RateRow & { days: number; freq: number })[] = [];
  for (const kind of ['FREIGHT_LANE', 'FREIGHT_MT', 'FREIGHT_TRIP'] as const) {
    for (const subject of new Set(rates.filter((r) => r.kind === kind).map((r) => normSubject(r.subject)))) {
      const r = pickRate(rates, kind, subject, date, false);
      if (!r || !(r.value > 0)) continue;
      const days = daysBetween(r.effectiveFrom, date);
      const freq = freightFreqDays(r);
      if (days > freq) out.push({ ...r, days, freq });
    }
  }
  return out.sort((a, b) => b.days - a.days);
}
