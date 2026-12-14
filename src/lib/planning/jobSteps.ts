// Production plan steps per mark (Puja 28-11-2026). Pure functions.
//
// Rules:
//  - The steps of a mark come from its approved drawing (drawing features entered against the
//    drawing + mark), in the drawing's sequence. Nothing is assumed: no drawing or no drawing
//    detail -> the mark is held ("Drawing detail missing – enter from approved drawing").
//  - Cutting is always the first step: saw for channels and angles, shearing for flats and rounds.
//  - Holes are grouped per diameter (one step per size). Punching up to MAX_PUNCH_DIA, drilling above.
//  - A cut is not counted where the piece end is the bar end.

import { familyOf } from '@/lib/costing/calc';
import { consumedMm } from './lotMapping';
import type { Operation } from './machines';

/** Kinds of drawing feature an operation can be read from. NONE = drawing shows cutting only. */
export const FEATURE_KINDS = ['HOLE', 'SLOT', 'NOTCH', 'CHAMFER', 'BEND', 'WELD', 'MARKING', 'NONE'] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];
export const FEATURE_LABELS: Record<FeatureKind, string> = {
  HOLE: 'Holes',
  SLOT: 'Slots',
  NOTCH: 'Notching',
  CHAMFER: 'Chamfer / taper cut',
  BEND: 'Bending',
  WELD: 'Welding',
  MARKING: 'Marking / numbering',
  NONE: 'No other operation (cut only)',
};

/** Holes up to this diameter are punched; larger ones are drilled. */
export const MAX_PUNCH_DIA = 26;

export interface FeatureRow {
  kind: string;
  count: number | null;
  /** Positions from end A, comma separated; counted when `count` is empty. */
  positions: string | null;
  diaMm: number | null;
  bendAngle?: number | null;
  weldType?: string | null;
  note?: string | null;
}

export interface JobStep {
  /** Stable key for bookings: CUT, HOLE_18, SLOT, NOTCH, BEND, WELD, MARKING, CHAMFER. */
  key: string;
  op: Operation;
  label: string;
  /** Units of work per piece (holes, bends, joints, ...). Cutting is counted per bar, so 0 here. */
  perPiece: number;
}

export interface MarkSteps {
  steps: JobStep[];
  /** Set when the mark must be held. */
  hold: string | null;
}

const countOf = (f: FeatureRow) => {
  if (f.count && f.count > 0) return f.count;
  const n = String(f.positions ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean).length;
  return n || 1;
};

/** Cutting method by section: saw (cropping machine) for channels and angles, shearing for flats and rounds. */
export function cutStep(sectionKey: string): JobStep {
  const fam = familyOf(sectionKey);
  const saw = fam === 'CHANNEL' || fam === 'ANGLE' || fam === 'PIPE';
  return { key: 'CUT', op: saw ? 'CROPPING' : 'SHEARING', label: saw ? 'Cutting (saw)' : 'Cutting (shearing)', perPiece: 0 };
}

/** Steps of one mark from its drawing features (in drawing order). */
export function stepsFromFeatures(sectionKey: string, drawingFound: boolean, features: FeatureRow[]): MarkSteps {
  const steps: JobStep[] = [cutStep(sectionKey)];
  if (!drawingFound) return { steps, hold: 'Drawing missing – link the approved drawing for this mark' };
  const real = features.filter((f) => f.kind !== 'NONE');
  if (real.length === 0 && !features.some((f) => f.kind === 'NONE')) return { steps, hold: 'Drawing detail missing – enter from approved drawing' };
  const add = (key: string, op: Operation, label: string, n: number) => {
    const cur = steps.find((s) => s.key === key);
    if (cur) cur.perPiece += n;
    else steps.push({ key, op, label, perPiece: n });
  };
  for (const f of real) {
    const n = countOf(f);
    switch (f.kind) {
      case 'HOLE': {
        if (!f.diaMm || f.diaMm <= 0) return { steps, hold: 'Drawing detail missing – hole diameter not given' };
        const d = Math.round(f.diaMm * 10) / 10;
        add(`HOLE_${d}`, d <= MAX_PUNCH_DIA ? 'PUNCHING' : 'DRILLING', `Holes Ø${d}`, n);
        break;
      }
      case 'SLOT':
        add('SLOT', 'PUNCHING', 'Slots', n);
        break;
      case 'NOTCH':
        add('NOTCH', 'NOTCHING', 'Notching', n);
        break;
      case 'CHAMFER':
        add('CHAMFER', 'NOTCHING', 'Chamfer / taper cut', n);
        break;
      case 'BEND':
        add('BEND', 'BENDING', f.bendAngle ? `Bending ${f.bendAngle}°` : 'Bending', n);
        break;
      case 'WELD':
        add('WELD', 'WELDING', 'Welding', n);
        break;
      case 'MARKING':
        add('MARKING', 'NUMBERING', 'Marking / numbering', 1);
        break;
      case 'FISHTAIL':
        // Fish-tail end (ASSAM_DRG_1412): slit along the root = an end cut, then each leg bent outward (2 bends).
        add('NOTCH', 'NOTCHING', 'Notching', n);
        add('BEND', 'BENDING', f.bendAngle ? `Bending ${f.bendAngle}°` : 'Bending', 2 * n);
        break;
      default:
        return { steps, hold: `Drawing detail missing – unknown operation ${f.kind}` };
    }
  }
  return { steps, hold: null };
}

/** Cuts on one bar: one per piece, less one when the last piece ends at the bar end (no leftover). */
export function cutsPerBar(barMm: number, lengths: number[], kerfMm: number, endAllowanceMm: number) {
  if (lengths.length === 0) return 0;
  const left = barMm - consumedMm(lengths, kerfMm) - endAllowanceMm;
  return left <= 0 ? lengths.length - 1 : lengths.length;
}

/** Split a drawing-linked mark "EPC-PD-2023-HT-029/909-1940" into drawing no and the drawing's mark. */
export function splitMark(markNo: string, lengthMm: number | null, drawingHint?: string | null): { drawingNo: string | null; mark: string } {
  const m = String(markNo).trim();
  const i = m.lastIndexOf('/');
  const drawingNo = drawingHint?.trim() || (i > 0 ? m.slice(0, i) : null);
  let mark = i > 0 ? m.slice(i + 1) : m;
  if (lengthMm && mark.endsWith(`-${lengthMm}`)) mark = mark.slice(0, -String(lengthMm).length - 1);
  return { drawingNo, mark: mark.toUpperCase() };
}

export interface MachineRate {
  code: string;
  operation: string;
  ratePerHour: number;
  units: number;
}

/** Machine for an operation (first active one) and the hours for `units` of work. */
export function machineFor(op: Operation, units: number, machines: MachineRate[]) {
  const m = machines.find((x) => x.operation === op && x.ratePerHour > 0);
  if (!m) return { code: null as string | null, hours: null as number | null };
  return { code: m.code, hours: Math.round((units / (m.ratePerHour * Math.max(1, m.units))) * 100) / 100 };
}
