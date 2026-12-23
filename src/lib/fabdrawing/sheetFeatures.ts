// Part-drawing features from the client-approved sheet (Puja handover 08-12-2026, T2) – pure part, tested.
// One AI read per sheet (cached by file hash) gives, per mark of the drawing, only what the sheet SHOWS: holes (dia,
// count, positions from end A, gauge / edge offset), slots, notches / copes, bends (angle, position, inside radius),
// welds, and the blank length of a bent clamp. Nothing is assumed: a value the sheet does not show stays empty and the
// mark is reported "Feature data missing – sheet needed". Every row is saved as source DRAWING; unsure rows to_confirm.
import { parseFeature, type FabFeature } from './geometry';

export const SHEET_FEATURE_KEY = (hash: string) => `sheetfeat1:${hash}`;

export interface SheetFeatureRow {
  kind: 'HOLE' | 'SLOT' | 'NOTCH' | 'BEND' | 'WELD';
  positionsMm?: number[] | null;
  diaMm?: number | null;
  offsetMm?: number | null;
  face?: string | null;
  count?: number | null;
  bendAngle?: number | null;
  bendRadius?: number | null;
  weldType?: string | null;
  weldSize?: number | null;
  weldLength?: number | null;
  note?: string | null;
  /** false when the value was hard to read / inferred from a view – saved as "to confirm". */
  sure?: boolean | null;
}
export interface SheetMarkAnswer {
  markNo: string;
  /** Blank (developed) length of a bent part when the sheet prints it. */
  blankLengthMm?: number | null;
  features?: SheetFeatureRow[] | null;
  /** What the sheet does not show for this mark (e.g. "hole positions not dimensioned"). */
  notShown?: string | null;
}
export interface SheetAnswer {
  marks: SheetMarkAnswer[];
}

const n = { type: 'number', nullable: true };
const s = { type: 'string', nullable: true };
export const SHEET_FEATURE_SCHEMA = {
  type: 'object',
  properties: {
    marks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          markNo: { type: 'string' },
          blankLengthMm: n,
          notShown: s,
          features: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['HOLE', 'SLOT', 'NOTCH', 'BEND', 'WELD'] },
                positionsMm: { type: 'array', items: { type: 'number' }, nullable: true },
                diaMm: n,
                offsetMm: n,
                face: s,
                count: n,
                bendAngle: n,
                bendRadius: n,
                weldType: s,
                weldSize: n,
                weldLength: n,
                note: s,
                sure: { type: 'boolean', nullable: true },
              },
              required: ['kind'],
            },
          },
        },
        required: ['markNo'],
      },
    },
  },
  required: ['marks'],
};

export function sheetFeaturePrompt(drawingNo: string, marks: { markNo: string; description: string | null; section: string | null; lengthMm: number | null }[]): string {
  const list = marks.map((m) => `${m.markNo} | ${m.description ?? ''} | ${m.section ?? ''} | ${m.lengthMm ?? ''} mm`).join('\n');
  return `Approved fabrication drawing ${drawingNo}. Its marks (mark | member | section | cut length):\n${list}\n
For EACH mark above, read from the drawing only what is dimensioned or written on it:
- HOLE: diaMm, count, positionsMm = distances of the holes from end A (one end of the piece) in mm, offsetMm = gauge / edge distance, face (e.g. "web", "leg A", "flange").
- SLOT: diaMm = slot width, weldLength = slot length, size also in note (e.g. "18x25 slot"), positions, offset, face.
- NOTCH: diaMm = depth across the face, weldLength = size along the member, positionsMm = centre from end A (0 = cut at end A, the cut length = cut at end B), face,
  note starts with the shape: "corner cut" (slanting), "V notch" or "square notch", and the edge "toe" or "heel". Not clear which size is which = sure false.
- BEND: bendAngle (degrees), positionsMm = where the bend is from end A, bendRadius = inside radius. blankLengthMm = the developed / blank length if printed.
- WELD: weldType (FILLET / BUTT / TACK / PLUG), weldSize, weldLength, what is welded in note.
- sure = false when a value is hard to read or taken from a view without a dimension.
Rules: NEVER invent or calculate a value the drawing does not show – leave it null. If the drawing gives no feature
detail for a mark, return the mark with no features and notShown saying what is missing. Use the mark numbers exactly
as listed. Do not return marks that are not listed.`;
}

const pos = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const normMark = (m: string) => m.trim().toUpperCase();

export interface SheetPlanMark {
  markNo: string;
  features: FabFeature[];
  blankLengthMm: number | null;
  missing: string | null;
  errors: string[];
}

/** AI answer -> features per listed mark (source DRAWING; unsure = to confirm). Marks not listed are ignored. */
export function sheetAnswerToFeatures(ans: SheetAnswer | null | undefined, marks: { markNo: string; lengthMm: number | null }[]): SheetPlanMark[] {
  const byMark = new Map((ans?.marks ?? []).filter((m) => m?.markNo).map((m) => [normMark(m.markNo), m]));
  return marks.map((m) => {
    const a = byMark.get(normMark(m.markNo));
    const out: SheetPlanMark = { markNo: m.markNo, features: [], blankLengthMm: pos(a?.blankLengthMm), missing: null, errors: [] };
    for (const f of a?.features ?? []) {
      const positions = (f.positionsMm ?? []).filter((x) => typeof x === 'number' && Number.isFinite(x));
      const hasValue = positions.length || pos(f.diaMm) || pos(f.count) || pos(f.bendAngle) || pos(f.weldLength) || pos(f.weldSize) || String(f.note ?? '').trim();
      if (!hasValue) continue; // a bare "there is a hole" with nothing dimensioned is not a feature
      const r = parseFeature(
        {
          markNo: m.markNo,
          kind: f.kind,
          source: 'DRAWING',
          positions: positions.join(', '),
          diaMm: pos(f.diaMm) ?? '',
          offsetMm: pos(f.offsetMm) ?? '',
          face: f.face ?? '',
          count: pos(f.count) ?? '',
          bendAngle: pos(f.bendAngle) ?? '',
          bendRadius: pos(f.bendRadius) ?? '',
          weldType: f.weldType ?? '',
          weldSize: pos(f.weldSize) ?? '',
          weldLength: pos(f.weldLength) ?? '',
          toConfirm: f.sure === false,
          note: String(f.note ?? '').trim(),
        },
        m.lengthMm,
      );
      if ('error' in r) out.errors.push(r.error);
      else out.features.push({ ...r.feature, note: [r.feature.note, 'read from the approved sheet (AI) – check'].filter(Boolean).join(' · ').slice(0, 300) });
    }
    if (out.blankLengthMm && out.features.some((f) => f.kind === 'BEND')) {
      const b = out.features.find((f) => f.kind === 'BEND')!;
      b.note = `${b.note ?? ''} · blank ${out.blankLengthMm} mm (sheet)`.slice(0, 300);
    }
    if (!out.features.length) out.missing = String(a?.notShown ?? '').trim().slice(0, 200) || (a ? 'no feature dimensioned on the sheet' : 'mark not found on the sheet');
    return out;
  });
}
