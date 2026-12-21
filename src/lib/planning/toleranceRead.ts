// Drawing tolerance read from the APPROVED drawing sheet (Puja 21-12-2026 "update kro sbko": every mark's tolerance on
// record so the 6 am review can adjust lengths to the received bars). One AI read per sheet (cached per file hash);
// these pure rules turn the answer into the mark's tolerance row (rule 220 sources only: the mark's own approved drawing –
// general tolerance note / title block / the dimension's own tolerance). Never another drawing, the bar supply tolerance
// or a GTP / weight tolerance. Pure (tests/toleranceRead.test.ts).
import type { DrawingTolerance } from './cuttingReview';

export interface ToleranceAnswer {
  /** General tolerance on the sheet that applies to lengths (note / title block), if any. */
  general: { found: boolean; text: string; type: 'PCT' | 'MM' | 'NONE' | ''; plus: number; minus: number; readFrom: 'NOTE' | 'TITLE_BLOCK' | 'NONE' | ''; confidence: 'HIGH' | 'LOW' | 'NONE' | '' } | null;
  /** Marks whose length dimension carries its own tolerance, or whose holes are dimensioned from both ends. */
  marks: { markNo: string; text: string; type: 'PCT' | 'MM' | 'NONE' | ''; plus: number; minus: number; holesFromBothEnds: boolean; confidence: 'HIGH' | 'LOW' | 'NONE' | '' }[];
  /** Words on the sheet that look like a tolerance but are about weight / mass / section (never used for lengths). */
  ignored: string[];
}

// No empty string in an enum: Gemini refuses the whole request (400 "enum[2]: cannot be empty", 21-12-2026) – "not
// stated" is NONE, read the same as blank.
export const TOLERANCE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    general: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        found: { type: 'BOOLEAN' },
        text: { type: 'STRING' },
        type: { type: 'STRING', enum: ['PCT', 'MM', 'NONE'] },
        plus: { type: 'NUMBER' },
        minus: { type: 'NUMBER' },
        readFrom: { type: 'STRING', enum: ['NOTE', 'TITLE_BLOCK', 'NONE'] },
        confidence: { type: 'STRING', enum: ['HIGH', 'LOW', 'NONE'] },
      },
      required: ['found', 'text', 'type', 'plus', 'minus', 'readFrom', 'confidence'],
    },
    marks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          markNo: { type: 'STRING' },
          text: { type: 'STRING' },
          type: { type: 'STRING', enum: ['PCT', 'MM', 'NONE'] },
          plus: { type: 'NUMBER' },
          minus: { type: 'NUMBER' },
          holesFromBothEnds: { type: 'BOOLEAN' },
          confidence: { type: 'STRING', enum: ['HIGH', 'LOW', 'NONE'] },
        },
        required: ['markNo', 'text', 'type', 'plus', 'minus', 'holesFromBothEnds', 'confidence'],
      },
    },
    ignored: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['general', 'marks', 'ignored'],
};

export function tolerancePrompt(drawingNo: string, marks: { markNo: string; lengthMm: number | null }[]): string {
  return [
    `This is the client's APPROVED fabrication drawing ${drawingNo}. Read ONLY the tolerance that applies to the CUT LENGTH of the members.`,
    'general: the general tolerance note or title-block tolerance for lengths / linear dimensions (e.g. "Tolerance ±1%", "Unless otherwise stated ±2 mm", "+0.5 mm"). found=false when the sheet has none.',
    '- type PCT for %, MM for millimetres; plus and minus as positive numbers (±1% = plus 1, minus 1; "+2/-0 mm" = plus 2, minus 0).',
    '- readFrom NOTE (general notes) or TITLE_BLOCK.',
    '- NEVER report a weight / mass / section / galvanising / thickness tolerance (e.g. "±5% on weight", IS 1852 rolling tolerance, coating) as a length tolerance – list those words under "ignored".',
    `marks: only for these marks, when their LENGTH dimension has its own tolerance written next to it, or their holes are dimensioned from BOTH ends (fit-up): ${marks.map((m) => `${m.markNo}${m.lengthMm ? ` (${m.lengthMm} mm)` : ''}`).join(', ') || '–'}.`,
    'Use NONE for type / readFrom / confidence when the value is not written.',
    'confidence HIGH only when the text is clearly legible and clearly about lengths; otherwise LOW. Do not guess values that are not written.',
  ].join('\n');
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/** Upper bounds a length tolerance can sensibly have (anything above is a misread – kept "to confirm"). */
export const MAX_PLUS = { PCT: 10, MM: 100 } as const;

/**
 * The tolerance row of one mark from the sheet's answer: the mark's own dimension tolerance first, else the general one.
 * CONFIRMED = clear, length tolerance in range; TO_CONFIRM = low confidence / out of range; NONE = sheet has none.
 */
export function markToleranceFromAnswer(a: ToleranceAnswer | null, markNo: string, drawingNo: string, revision: string | null): (DrawingTolerance & { note: string }) | null {
  if (!a) return null;
  const key = String(markNo).trim().toUpperCase();
  const own = (a.marks ?? []).find((m) => String(m.markNo).trim().toUpperCase() === key || key.endsWith(`/${String(m.markNo).trim().toUpperCase()}`));
  const g = a.general && a.general.found ? a.general : null;
  const stated = (t: string | undefined) => t === 'PCT' || t === 'MM';
  const src = own && stated(own.type) && Number.isFinite(num(own.plus)) && own.text ? { ...own, readFrom: 'DIMENSION' as const } : g && stated(g.type) ? { ...g, holesFromBothEnds: !!own?.holesFromBothEnds } : null;
  if (!src) {
    return { type: 'MM', plus: 0, minus: 0, drawingNo, revision, readFrom: 'NOTE', appliesToLength: !own?.holesFromBothEnds, status: 'NONE', note: `no length tolerance on the approved drawing${(a.ignored ?? []).length ? ` (ignored: ${(a.ignored ?? []).join('; ').slice(0, 120)})` : ''}` };
  }
  const type: 'PCT' | 'MM' = src.type === 'PCT' ? 'PCT' : 'MM';
  const plus = num(src.plus);
  const minus = num(src.minus);
  const inRange = Number.isFinite(plus) && Number.isFinite(minus) && plus <= MAX_PLUS[type];
  const status = src.confidence === 'HIGH' && inRange ? 'CONFIRMED' : 'TO_CONFIRM';
  return {
    type,
    plus: Number.isFinite(plus) ? plus : 0,
    minus: Number.isFinite(minus) ? minus : 0,
    drawingNo,
    revision,
    readFrom: src.readFrom === 'TITLE_BLOCK' ? 'TITLE_BLOCK' : src.readFrom === 'DIMENSION' ? 'DIMENSION' : 'NOTE',
    appliesToLength: !src.holesFromBothEnds,
    status,
    note: `read from the approved drawing: "${String(src.text).slice(0, 120)}"${status === 'TO_CONFIRM' ? (inRange ? ' – low confidence, to confirm' : ' – value out of range, to confirm') : ''}`,
  };
}
