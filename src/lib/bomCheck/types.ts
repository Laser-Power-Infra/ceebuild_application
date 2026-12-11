// Automated BOM check per docket (Puja Agarwal, GM, 01-12-2026). Client-safe types, no I/O.
//
// The BOM confirmation against an offer is no longer a manual approval: fixed rules C1-C12 decide
// Pass / Fail (AI only reads drawings / GTP and writes the explanation of differences). All pass =
// "Approved – auto"; any fail = "Pending – Puja" (mail). Hard fails (C2, C4, C6 section missing; C3 Unit is soft)
// cannot be approved: the BOM must be corrected. Puja's approval to SEND the offer is unchanged.

import type { PickupContext } from '../costing/zinc';

export const CHECK_CODES = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12'] as const;
export type CheckCode = (typeof CHECK_CODES)[number];

export const CHECK_TITLE: Record<CheckCode, string> = {
  C1: 'Scope',
  C2: 'Material and finish',
  C3: 'Unit',
  C4: 'Drawing match (AI reading)',
  C5: 'Assembly',
  C6: 'Section and weight',
  C7: 'Quantity',
  C8: 'Bought-outs',
  C9: 'Galvanising',
  C10: 'History',
  C11: 'Supply lengths',
  C12: 'Costing sanity',
};

/** PENDING = could not be decided (AI unavailable for the drawing reading): never a pass. */
export type CheckStatus = 'PASS' | 'FAIL' | 'NA' | 'PENDING';

export interface SourceRef {
  /** Drawing / GTP file name (or "item", "BOM #12", "costing #40" for data from the app). */
  file: string;
  page: number | null;
  what: string;
}

export interface CheckResult {
  code: CheckCode;
  title: string;
  status: CheckStatus;
  /** A failure that cannot be approved (only corrected): C2, C4, C6 section missing (C3 Unit is soft). */
  hardFail: boolean;
  reason: string;
  /** One line per difference / failure (fed to the AI explanation, shown on the report). */
  diffs: string[];
  details: Record<string, unknown>;
  sourceRefs: SourceRef[];
}

/** Docket-level BOM check status. */
export type RunStatus = 'APPROVED_AUTO' | 'PENDING_PUJA' | 'APPROVED_PUJA' | 'SENT_BACK';

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  APPROVED_AUTO: 'Approved – auto',
  PENDING_PUJA: 'Pending – Puja',
  APPROVED_PUJA: 'Approved – Puja',
  SENT_BACK: 'Sent back',
};

/** Tolerances and limits (Costing Master kind BOM_CHECK, MIN_VA_PCT, ZINC_PCT; plan_settings). null = missing in the master. */
export interface Tolerances {
  lenTolMm: number | null;
  wtTolPct: number | null;
  histWtPct: number | null;
  kgmTolPct: number | null;
  rateBandPct: number | null;
  rateBandMonths: number | null;
  /** Longest supply length (plan_settings.supplier_max_bar_mm, 7 m). */
  maxSupplyMm: number | null;
  minVaPct: number | null;
  /**
   * Item 26: zinc pick-up masters in force (coating masses, galvaniser efficiency, flat ZINC_PCT
   * fallback) – the same zincPickup() as the costing. null = none in the master.
   */
  pickup: PickupContext | null;
}

export interface BomLineIn {
  id: number;
  rowNo: number;
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  category: string;
  scope: string;
  rateKey: string | null;
  groupId: number | null;
  /** Per-piece sale item clubbed in the structure BOM (Puja 09-12-2026): why (badge + reason); its scope is NOT_IN_SCOPE here. */
  saleItem?: string | null;
}

export interface BomIn {
  id: number;
  itemId: number;
  source: string;
  drawingRef: string | null;
  fileName: string | null;
  galvanised: boolean;
  painted: boolean;
  billingBasis: string;
  /** Item 26: galvanising spec of the BOM (coating mass for the zinc pick-up); null = DEFAULT. */
  galvSpec?: string | null;
  status: string;
  lines: BomLineIn[];
  groups: { id: number; name: string; sets: number | null; siteSets: Record<string, number> | null }[];
}

export interface DrawingLineIn {
  mark: string | null;
  name: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  page: number | null;
}

export type DrawingIn =
  | { status: 'NONE'; reason: string }
  | { status: 'PENDING_AI'; reason: string; file: string }
  | {
      status: 'OK';
      file: string;
      /** Members as read from the drawing (AI, cached per file hash). */
      members: DrawingLineIn[];
      gtp: { item: string; section: string; specification: string; page: number | null }[];
      weightKg: { value: number; page: number | null } | null;
      /** Assembly made from the drawing (capture draft BOM): mark and qty per set. */
      assembly: { mark: string; sectionKey: string | null; lengthMm: number | null; qtyPerSet: number }[] | null;
      /** Marks with a generated part drawing. */
      partMarks: string[] | null;
    };

export interface CostingIn {
  id: number;
  sets: number;
  blackWtKg: number;
  galvWtKg: number;
  billingBasis: string;
  vaPct: number;
  sellPerKg: number;
  applied: boolean;
}

export interface ItemIn {
  id: number;
  label: string;
  itemNameParty: string | null;
  ourItemName: string | null;
  size: string | null;
  uom: string | null;
  qty: number | null;
  price: number | null;
  uomOfQtn: string | null;
  finish: string | null;
  finishSource: string | null;
  weightPerPiece: string | null;
  /** sqm per set (enclosure) for a SQM enquiry / quote. */
  sqmPerSet?: number | null;
  /** Fabricated (HSN 7308) item: needs a BOM. */
  structure: boolean;
  /** The line as read from the enquiry mail (unit / qty as the party asked). */
  enquiryLine: { qty: string | null; unit: string | null } | null;
  /** Latest logged unit edit of the docket line (who / when): a deliberate revision of the enquiry unit. */
  uomRevision?: { to: string | null; by: string | null; at?: string | null } | null;
  bom: BomIn | null;
  drawing: DrawingIn;
  costing: CostingIn | null;
  /** Manual (typed) price: VA % vs cost. */
  manualVa: { vaPct: number | null; ratePerKg: number | null } | null;
  /** Last approved BOM of the same item for the same utility / state (another docket). */
  history: { bomId: number; docketNo: string | null; level: string; wtPerSetKg: number | null; marks: string[]; structures: number } | null;
  /** Sell Rs/kg of offers of the same item in the last N months (other dockets). */
  rateBand: { n: number; min: number; max: number } | null;
}

export interface DocketCheckInput {
  docketId: number;
  docketNo: string | null;
  items: ItemIn[];
  /** BOMs made against this docket whose item is no longer on it. */
  orphanBoms: { bomId: number; itemId: number; lines: number }[];
  /** Section master: kg/m (IS, locked). */
  sections: Record<string, { kgPerM: number; locked: boolean }>;
  tol: Tolerances;
}
