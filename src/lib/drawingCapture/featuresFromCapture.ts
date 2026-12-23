// Drawing-read holes / shop operations -> drawing_features rows (Puja 13-12-2026, rule 249 – pure, tested in
// tests/featuresFromCapture.test.ts). The AI drawing read gives per mark the holes (dia, nos, position from end A,
// gauge, face) and the shop operations as data (shopOps: slot / notch / bend / weld with sizes). They used to be dropped
// when the BOM was saved, so the job card showed cutting only. No new AI call and no text parsing: the same AI read.
// A value the drawing does not show stays empty; unclear rows are "to confirm".

import { withNotchSize } from '../drawingmap/notchShape';
import type { CapturedHole, CapturedShopOp } from './types';

export interface FeatureDraft {
  kind: 'HOLE' | 'SLOT' | 'BEND' | 'WELD' | 'NOTCH';
  positionsMm: number[];
  diaMm: number | null;
  offsetMm: number | null;
  face: string | null;
  count: number | null;
  bendAngle: number | null;
  weldType: string | null;
  weldSize: number | null;
  weldLength: number | null;
  note: string | null;
  toConfirm: boolean;
}

const blank = (kind: FeatureDraft['kind']): FeatureDraft => ({ kind, positionsMm: [], diaMm: null, offsetMm: null, face: null, count: null, bendAngle: null, weldType: null, weldSize: null, weldLength: null, note: null, toConfirm: false });
const WELD_TYPES = ['FILLET', 'BUTT', 'TACK', 'PLUG'];

/** Holes read from the drawing (a hole without a dia is not a feature: punching / drilling cannot be chosen). */
export function holesToFeatures(holes: CapturedHole[] | null | undefined): FeatureDraft[] {
  const out: FeatureDraft[] = [];
  for (const h of holes ?? []) {
    if (!h || !(h.diaMm > 0)) continue;
    const hasPos = h.positionMm !== null && h.positionMm !== undefined && h.positionMm >= 0;
    out.push({
      ...blank('HOLE'),
      diaMm: h.diaMm,
      count: h.nos > 0 ? h.nos : 1,
      positionsMm: hasPos ? [h.positionMm as number] : [],
      offsetMm: h.gaugeMm ?? null,
      face: h.face ?? null,
      note: h.purpose ?? null,
      // No position = the hole schedule cannot be drawn: "positions TO CONFIRM".
      toConfirm: !hasPos,
    });
  }
  return out;
}

/** Shop operations read by the AI as data -> features (unclear = to confirm, nothing filled in). */
export function shopOpsToFeatures(ops: CapturedShopOp[] | null | undefined): FeatureDraft[] {
  const out: FeatureDraft[] = [];
  for (const o of ops ?? []) {
    if (!o) continue;
    const f = blank(o.kind);
    f.positionsMm = o.positionMm !== null && o.positionMm >= 0 ? [o.positionMm] : [];
    f.face = o.face;
    f.note = o.note;
    f.toConfirm = o.sure === false;
    if (o.kind === 'BEND') {
      f.bendAngle = o.angleDeg;
      f.count = o.count;
      if (f.bendAngle === null) f.toConfirm = true;
    } else if (o.kind === 'WELD') {
      f.weldType = o.weldType && WELD_TYPES.includes(o.weldType) ? o.weldType : null;
      f.weldSize = o.sizeMm;
      f.weldLength = o.lengthMm;
    } else if (o.kind === 'SLOT') {
      f.diaMm = o.sizeMm;
      f.weldLength = o.lengthMm; // slot length: drawn at its real size
      f.note = [o.sizeMm && o.lengthMm ? `${o.sizeMm}x${o.lengthMm} slot` : null, o.note].filter(Boolean).join(' · ') || null;
      if (f.diaMm === null || f.weldLength === null) f.toConfirm = true;
    } else {
      // sizeMm = depth across the face, lengthMm = along the member (CAPTURE_PROMPT): both kept, the note says which is which.
      f.diaMm = o.sizeMm;
      f.weldLength = o.lengthMm;
      if (o.sizeMm === null || o.lengthMm === null) f.toConfirm = true;
      f.note = o.sizeMm && o.lengthMm ? withNotchSize(o.note, o.lengthMm, o.sizeMm) : o.note;
    }
    out.push(f);
  }
  return out;
}

/** All features of one drawing-read mark. */
export function captureFeatures(holes: CapturedHole[] | null | undefined, shopOps: CapturedShopOp[] | null | undefined): FeatureDraft[] {
  return [...holesToFeatures(holes), ...shopOpsToFeatures(shopOps)];
}

/** Stored mark of a feature row: "<mark>-<length>" when the drawing has the same mark at two or more lengths. */
export function featureMarkKey(mark: string, lengthMm: number | null, lengthsOfMark: Set<number> | undefined): string {
  const m = mark.trim().toUpperCase();
  return lengthMm && (lengthsOfMark?.size ?? 0) > 1 ? `${m}-${lengthMm}` : m;
}
