/**
 * Kanta slips (weighbridge slips) – Puja 09-12-2026: "kanta slip attachment provision at each stage should be
 * available for both without load and with load vehicle". Every vehicle movement (galvanising OUT / IN, RM inward,
 * dispatch, outside job work OUT / IN) gets two slips: EMPTY (vehicle without load = tare) and LOADED (with load =
 * gross). Each slip is a photo / PDF, read once by AI (cached per file hash) to pre-fill slip no., vehicle, weight and
 * time; the user confirms. Net = loaded − empty, or the slip's own printed net (a difference is flagged). Pure.
 */

import type { PhotoRead } from './photoRead';

export const KANTA_STAGES = ['GALV_OUT', 'GALV_IN', 'RM_INWARD', 'DISPATCH', 'OUTSIDE_OUT', 'OUTSIDE_IN'] as const;
export type KantaStage = (typeof KANTA_STAGES)[number];
export const isKantaStage = (s: unknown): s is KantaStage => typeof s === 'string' && (KANTA_STAGES as readonly string[]).includes(s);
export const KANTA_STAGE_LABEL: Record<KantaStage, string> = {
  GALV_OUT: 'Galvanising OUT',
  GALV_IN: 'Galvanising IN (return)',
  RM_INWARD: 'RM inward',
  DISPATCH: 'Dispatch / material out',
  OUTSIDE_OUT: 'Outside job work OUT',
  OUTSIDE_IN: 'Outside job work IN',
};

export type SlipKind = 'EMPTY' | 'LOADED';
export const SLIP_KIND_LABEL: Record<SlipKind, string> = { EMPTY: 'Empty vehicle (without load)', LOADED: 'Loaded vehicle (with load)' };

/** Records a movement's slips can be linked to (weighbridge_slip_refs.ref_kind). */
export const SLIP_REF_KINDS = ['GALV_OUT_LOT', 'GALV_CHALLAN', 'RM_RECEIPT', 'DISPATCH', 'OUTSIDE_CHALLAN'] as const;
export type SlipRefKind = (typeof SLIP_REF_KINDS)[number];

/** Movement key made by the screen before the entry exists ("mv:" + random); slips are filed under it. */
export const isMoveKey = (k: unknown): k is string => typeof k === 'string' && /^mv:[A-Za-z0-9_-]{6,60}$/.test(k);

export interface SlipLite {
  kind: SlipKind;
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
  };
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
