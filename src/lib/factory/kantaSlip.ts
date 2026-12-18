/**
 * Kanta slips (weighbridge slips) – Puja 09-12-2026: "kanta slip attachment provision at each stage should be
 * available for both without load and with load vehicle". Every vehicle movement (galvanising OUT / IN, RM inward,
 * dispatch, outside job work OUT / IN) gets two slips: EMPTY (vehicle without load = tare) and LOADED (with load =
 * gross). Each slip is a photo / PDF, read once by AI (cached per file hash) to pre-fill slip no., vehicle, weight and
 * time; the user confirms. Net = loaded − empty, or the slip's own printed net (a difference is flagged). Pure.
 */

import type { PhotoRead } from './photoRead';

/**
 * Stages of a slip (weighbridge_slips.stage, free text). Rule 218 (Puja 10-12-2026, "in the pictures and notes section add
 * the kanta weight slip" – every screen with photos and notes): + production entry, scrap sale, vehicle trip (gate in /
 * out), small cash / emergency purchase.
 */
export const KANTA_STAGES = ['GALV_OUT', 'GALV_IN', 'RM_INWARD', 'DISPATCH', 'OUTSIDE_OUT', 'OUTSIDE_IN', 'PRODUCTION', 'SCRAP_SALE', 'VEHICLE_TRIP', 'CASH_PURCHASE'] as const;
export type KantaStage = (typeof KANTA_STAGES)[number];
export const isKantaStage = (s: unknown): s is KantaStage => typeof s === 'string' && (KANTA_STAGES as readonly string[]).includes(s);
export const KANTA_STAGE_LABEL: Record<KantaStage, string> = {
  GALV_OUT: 'Galvanising OUT',
  GALV_IN: 'Galvanising IN (return)',
  RM_INWARD: 'RM inward',
  DISPATCH: 'Dispatch / material out',
  OUTSIDE_OUT: 'Outside job work OUT',
  OUTSIDE_IN: 'Outside job work IN',
  PRODUCTION: 'Production entry',
  SCRAP_SALE: 'Scrap sale',
  VEHICLE_TRIP: 'Vehicle trip (gate in / out)',
  CASH_PURCHASE: 'Small cash / emergency purchase',
};

// PART1..PART4 (Puja 18-12-2026): a truck carrying two UoM groups (e.g. kg-billed and nos / set items) is weighed after
// each group is loaded, so one movement can have weighments in between: EMPTY → PART1 → … → LOADED (final).
export const PART_KINDS = ['PART1', 'PART2', 'PART3', 'PART4'] as const;
export type SlipKind = 'EMPTY' | 'LOADED' | (typeof PART_KINDS)[number];
export const SLIP_KIND_LABEL: Record<SlipKind, string> = {
  EMPTY: 'Empty vehicle (without load)',
  PART1: 'Weighment 2 – after part load',
  PART2: 'Weighment 3 – after part load',
  PART3: 'Weighment 4 – after part load',
  PART4: 'Weighment 5 – after part load',
  LOADED: 'Loaded vehicle (final, with full load)',
};
export const isSlipKind = (k: unknown): k is SlipKind => k === 'EMPTY' || k === 'LOADED' || (PART_KINDS as readonly unknown[]).includes(k);
/** Order of the weighments of one movement. */
export const slipKindOrder = (k: SlipKind) => (k === 'EMPTY' ? 0 : k === 'LOADED' ? 99 : Number(k.slice(4)));

/**
 * Records a movement's slips can be linked to (weighbridge_slip_refs.ref_kind, free text – a new kind needs no migration).
 * One kind per record table, whichever screen made the record (an RM receipt from Factory › RM inward, the order's RM
 * receipt tab or the purchase entry is always RM_RECEIPT), so the slips show wherever that record is viewed.
 */
export const SLIP_REF_KINDS = ['GALV_OUT_LOT', 'GALV_CHALLAN', 'RM_RECEIPT', 'DISPATCH', 'OUTSIDE_CHALLAN', 'PRODUCTION_ENTRY', 'SCRAP_SALE', 'VEHICLE_INDENT', 'CASH_PURCHASE'] as const;
export type SlipRefKind = (typeof SLIP_REF_KINDS)[number];
export const isSlipRefKind = (k: unknown): k is SlipRefKind => typeof k === 'string' && (SLIP_REF_KINDS as readonly string[]).includes(k);

/**
 * The record table (+ its id column) behind each ref kind (rule 218: a slip is linked to a saved record only).
 * PRODUCTION_ENTRY = the card / stage / other production entries (production_entry.entry_id).
 */
export const SLIP_REF_TABLE: Record<SlipRefKind, { table: string; id: string }> = {
  GALV_OUT_LOT: { table: 'galv_out_lots', id: 'id' },
  GALV_CHALLAN: { table: 'galv_challans', id: 'id' },
  RM_RECEIPT: { table: 'rm_receipts', id: 'id' },
  DISPATCH: { table: 'dispatches', id: 'id' },
  OUTSIDE_CHALLAN: { table: 'outside_challans', id: 'id' },
  PRODUCTION_ENTRY: { table: 'production_entry', id: 'entry_id' },
  SCRAP_SALE: { table: 'scrap_sales', id: 'id' },
  VEHICLE_INDENT: { table: 'vehicle_indents', id: 'id' },
  CASH_PURCHASE: { table: 'purchase_cash_buys', id: 'id' },
};

/** Stages whose slips may be linked to a record of each kind (an OUT / IN challan takes the slips of its direction). */
export const SLIP_REF_STAGES: Record<SlipRefKind, readonly KantaStage[]> = {
  GALV_OUT_LOT: ['GALV_OUT'],
  GALV_CHALLAN: ['GALV_OUT', 'GALV_IN'],
  RM_RECEIPT: ['RM_INWARD'],
  DISPATCH: ['DISPATCH'],
  OUTSIDE_CHALLAN: ['OUTSIDE_OUT', 'OUTSIDE_IN'],
  PRODUCTION_ENTRY: ['PRODUCTION'],
  SCRAP_SALE: ['SCRAP_SALE'],
  VEHICLE_INDENT: ['VEHICLE_TRIP'],
  CASH_PURCHASE: ['CASH_PURCHASE'],
};
export const refKindTakesStage = (refKind: unknown, stage: unknown): boolean => isSlipRefKind(refKind) && isKantaStage(stage) && SLIP_REF_STAGES[refKind].includes(stage);

/** Movement key made by the screen before the entry exists ("mv:" + random); slips are filed under it. */
export const isMoveKey = (k: unknown): k is string => typeof k === 'string' && /^mv:[A-Za-z0-9_-]{6,60}$/.test(k);

export interface SlipLite {
  kind: SlipKind;
  /** What was loaded before this weighment (part-load slips), e.g. "kg items". */
  label?: string | null;
  weightKg: number | null;
  printedNetKg: number | null;
  slipNo: string | null;
  vehicleNo: string | null;
  confirmed: boolean;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Weight of one slip from the AI read. The empty slip's weight is the tare (one weighing: its only weight);
 * the loaded slip's weight is the gross (one weighing: its only weight). A printed net (both weighings on one slip)
 * is kept apart as printedNetKg.
 */
export function slipFromRead(kind: SlipKind, r: PhotoRead): { weightKg: number | null; printedNetKg: number | null; slipNo: string | null; vehicleNo: string | null; slipDate: string | null } {
  // A slip with one weighing may print it under either name: it is that slip's weight.
  const weight = kind === 'EMPTY' ? (r.tareKg ?? r.grossKg) : (r.grossKg ?? r.tareKg);
  // Net only when the slip carries it (printed, or both weighings on the same slip).
  const printedNet = r.netKg !== null && (!r.netWorkedOut || (r.grossKg !== null && r.tareKg !== null)) ? r.netKg : null;
  return { weightKg: weight, printedNetKg: printedNet, slipNo: r.slipNo, vehicleNo: r.vehicleNo, slipDate: r.date };
}

export type MovementState = 'NONE' | 'SLIP_PENDING' | 'COMPLETE';
export interface MovementNet {
  state: MovementState;
  /** What is still missing, plain words (empty when complete). */
  missing: string[];
  emptyKg: number | null;
  loadedKg: number | null;
  /** loaded − empty (both confirmed), else the printed net of a confirmed slip, else null. */
  netKg: number | null;
  computedNetKg: number | null;
  printedNetKg: number | null;
  /** |printed − computed| when both exist. */
  printedDiffKg: number | null;
  /** True when the printed net differs from loaded − empty by more than tolKg. */
  printedDiffers: boolean;
  slipNos: string[];
  vehicleNos: string[];
  /** The two slips name different vehicles. */
  vehicleDiffers: boolean;
  /** Load groups between weighments (Puja 18-12-2026): one row per confirmed slip after the empty one, in order. */
  stages: { kind: SlipKind; label: string | null; slipNo: string | null; weightKg: number; netKg: number }[];
}

/**
 * Net of one vehicle movement from its confirmed slips (the latest of each kind). The movement stays
 * "slip pending" until both the empty and the loaded slip are confirmed; either can come first.
 */
export function movementNet(slips: SlipLite[], tolKg = 1): MovementNet {
  const ok = slips.filter((s) => s.confirmed);
  const empty = ok.find((s) => s.kind === 'EMPTY') ?? null;
  const loaded = ok.find((s) => s.kind === 'LOADED') ?? null;
  const missing: string[] = [];
  if (!empty || empty.weightKg === null) missing.push('empty vehicle slip');
  if (!loaded || loaded.weightKg === null) missing.push('loaded vehicle slip');
  const computed = empty?.weightKg != null && loaded?.weightKg != null ? r3(loaded.weightKg - empty.weightKg) : null;
  const printed = loaded?.printedNetKg ?? empty?.printedNetKg ?? null;
  const diff = computed !== null && printed !== null ? r3(Math.abs(printed - computed)) : null;
  const vehicles = [...new Set(ok.map((s) => (s.vehicleNo ?? '').toUpperCase().replace(/[\s-]/g, '')).filter(Boolean))];
  const state: MovementState = !ok.length ? 'NONE' : computed !== null && computed > 0 ? 'COMPLETE' : 'SLIP_PENDING';
  if (computed !== null && computed <= 0) missing.push('loaded weight not above the empty weight – check the slips');
  return {
    state,
    missing: state === 'COMPLETE' ? [] : missing,
    emptyKg: empty?.weightKg ?? null,
    loadedKg: loaded?.weightKg ?? null,
    netKg: computed !== null && computed > 0 ? computed : printed,
    computedNetKg: computed,
    printedNetKg: printed,
    printedDiffKg: diff,
    printedDiffers: diff !== null && diff > tolKg,
    slipNos: [...new Set(ok.map((s) => s.slipNo).filter((x): x is string => !!x))],
    vehicleNos: vehicles,
    vehicleDiffers: vehicles.length > 1,
    stages: loadStages(ok),
  };
}

/** Net of each load group: each confirmed weighment minus the one before it (empty first, final last). */
export function loadStages(slips: SlipLite[]): MovementNet['stages'] {
  const seq = slips
    .filter((s) => s.confirmed && s.weightKg !== null)
    .sort((a, b) => slipKindOrder(a.kind) - slipKindOrder(b.kind));
  if (!seq.length || seq[0].kind !== 'EMPTY') return [];
  const out: MovementNet['stages'] = [];
  for (let i = 1; i < seq.length; i++) {
    out.push({ kind: seq[i].kind, label: seq[i].label ?? null, slipNo: seq[i].slipNo, weightKg: seq[i].weightKg!, netKg: r3(seq[i].weightKg! - seq[i - 1].weightKg!) });
  }
  return out;
}

export interface WeightCheck {
  diffKg: number | null;
  /** (slip net − standard) / standard × 100. */
  diffPct: number | null;
  over: boolean;
  text: string;
}

/** Slip net kg vs the standard black kg of the picked pieces (BOM length × kg/m); over tolPct = flagged. */
export function weightCheck(netKg: number | null, stdKg: number | null, tolPct: number, label = "computed"): WeightCheck {
  if (netKg === null || netKg <= 0) return { diffKg: null, diffPct: null, over: false, text: 'Slip net not yet known' };
  if (stdKg === null || stdKg <= 0) return { diffKg: null, diffPct: null, over: false, text: `${label[0].toUpperCase()}${label.slice(1)} kg not known` };
  const diffKg = r3(netKg - stdKg);
  const diffPct = r2((diffKg / stdKg) * 100);
  const over = Math.abs(diffPct) > tolPct;
  return { diffKg, diffPct, over, text: `Slip net ${netKg.toLocaleString('en-IN')} kg vs ${label} ${stdKg.toLocaleString('en-IN')} kg: ${diffPct > 0 ? '+' : ''}${diffPct} %${over ? ` – outside ±${tolPct} %` : ` (within ±${tolPct} %)`}` };
}

/** Standard black kg of picked pieces: Σ unit kg × pieces; null when any picked mark has no unit weight. */
export function standardKg(lines: { unitWtKg: number | null; pieces: number }[]): number | null {
  if (!lines.length || lines.some((l) => l.unitWtKg === null || !(l.unitWtKg > 0))) return null;
  return r3(lines.reduce((t, l) => t + (l.unitWtKg ?? 0) * l.pieces, 0));
}

/** Split a total kg over orders in proportion to their standard kg (last one takes the rounding). */
export function splitKg(total: number, shares: number[]): number[] {
  const sum = shares.reduce((t, s) => t + Math.max(0, s), 0);
  if (!shares.length) return [];
  if (sum <= 0) return shares.map((_, i) => (i === 0 ? r3(total) : 0));
  const out = shares.map((s) => r3((total * Math.max(0, s)) / sum));
  out[out.length - 1] = r3(total - out.slice(0, -1).reduce((t, x) => t + x, 0));
  return out;
}

/** One line for packing lists / challans: "Kanta: empty … kg, loaded … kg, net … kg, slip …" (pending said so). */
export function kantaText(n: Pick<MovementNet, 'state' | 'emptyKg' | 'loadedKg' | 'netKg' | 'slipNos'> | null): string {
  if (!n || n.state === 'NONE') return 'Kanta slip pending';
  const f = (x: number | null) => (x === null ? '–' : x.toLocaleString('en-IN'));
  return `Kanta: empty ${f(n.emptyKg)} kg, loaded ${f(n.loadedKg)} kg, net ${n.state === 'COMPLETE' ? f(n.netKg) : '– (slip pending)'} kg${n.slipNos.length ? `, slip ${n.slipNos.join(' / ')}` : ''}`;
}

/** "Kanta net … kg (loaded … − empty …, slip …)" – the line a screen adds to its notes / remarks. */
export function kantaNote(n: Pick<MovementNet, 'netKg' | 'loadedKg' | 'emptyKg' | 'slipNos'>): string {
  return `Kanta net ${n.netKg} kg (loaded ${n.loadedKg} − empty ${n.emptyKg}${n.slipNos.length ? `, slip ${n.slipNos.join(' / ')}` : ''})`;
}

/** Put the kanta line into a note: replaces an earlier kanta line, else appended with " · ". */
export function mergeKantaNote(cur: string, note: string): string {
  return cur.includes('Kanta net') ? cur.replace(/Kanta net [^)]*\)/, note) : [cur, note].filter(Boolean).join(' · ');
}

export interface KantaFillFields {
  /** The screen's weight field (kg). */
  net?: string;
  vehicle?: string;
  note?: string;
  slipNo?: string;
}

/**
 * Values a screen's fields take from a complete movement (rule 218, same as the first kanta screens): weight = net (shown
 * yellow for the user to check), vehicle / slip no. only when empty, the kanta line merged into the note. Only the keys
 * present in `cur` are returned; null = slips not complete (nothing is filled).
 */
export function kantaFill(n: Pick<MovementNet, 'state' | 'netKg' | 'loadedKg' | 'emptyKg' | 'slipNos' | 'vehicleNos'>, cur: KantaFillFields): KantaFillFields | null {
  if (n.state !== 'COMPLETE' || n.netKg === null) return null;
  const out: KantaFillFields = {};
  if (cur.net !== undefined) out.net = String(n.netKg);
  if (cur.vehicle !== undefined) out.vehicle = cur.vehicle || n.vehicleNos[0] || '';
  if (cur.slipNo !== undefined) out.slipNo = cur.slipNo || n.slipNos.join(' / ');
  if (cur.note !== undefined) out.note = mergeKantaNote(cur.note, kantaNote(n));
  return out;
}

/** Short status of a movement for a list cell: "Net 10,250 kg" / "Slip pending – empty vehicle slip". */
export function kantaBrief(n: Pick<MovementNet, 'state' | 'netKg' | 'missing'> | null): string {
  if (!n || n.state === 'NONE') return 'No kanta slip';
  if (n.state === 'COMPLETE' && n.netKg !== null) return `Net ${n.netKg.toLocaleString('en-IN')} kg`;
  return `Slip pending${n.missing.length ? ` – ${n.missing.join(', ')}` : ''}`;
}
