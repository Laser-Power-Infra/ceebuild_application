// Rule 267 (Puja 18-12-2026: "drawing se dekh kr code me inbuilt karo"): a mark the automatic part drawings cannot make
// because the cut length or the holes / bends / welds are missing is filled from the client's approved drawing by the
// app itself – nobody types it. Pure rules here; the server side is src/modules/drawingmap/server/fillFromDrawing.ts,
// called by autoPartDrawingsForOrder before it reports "cannot generate".
//  - Cut length: the length of the SAME mark on its approved drawing line (approved_drawing_lines.length_mm), only when
//    the approved line's section is the BOM line's section (or not given). Draft BOM = written on the BOM line, marked
//    "from approved drawing – to confirm" (Satya checks it at BOM validation). ✓ Correct BOM = never changed here: the
//    value is listed as "approved drawing gives N mm – Fix line" (Fix line by the BOM owner / Admin, rule unchanged).
//  - Holes / bends / welds: the approved sheets and the uploaded part drawings of the order are read (the existing reads
//    PD_FEATURES_1312 + HOLES_CAPTURE_1012: one AI read per file hash, cached; never invented, unsure = to confirm).
//    The automatic path runs this read at most once per order per day, and only while such marks are open.
// Tests: tests/fillFromDrawing.test.ts.

export interface FillRow {
  pieceId: number;
  markNo: string;
  sectionKey: string | null;
  lengthMm: number | null;
  approved: { drawingNo: string; revision: string; sectionKey: string | null; lengthMm: number | null } | null;
}

export interface CutLengthFill {
  pieceId: number;
  markNo: string;
  lengthMm: number;
  source: string;
}

const normKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Marks whose BOM cut length is missing and whose approved drawing line gives one (same section or section not given). */
export function cutLengthFills(rows: FillRow[]): { fills: CutLengthFill[]; notFound: string[] } {
  const fills: CutLengthFill[] = [];
  const notFound: string[] = [];
  const seen = new Set<number>();
  for (const r of rows) {
    if (seen.has(r.pieceId)) continue;
    seen.add(r.pieceId);
    if (r.lengthMm != null && r.lengthMm > 0) continue;
    const a = r.approved;
    const len = a?.lengthMm ?? null;
    const sectionOk = !a?.sectionKey || !r.sectionKey || normKey(a.sectionKey) === normKey(r.sectionKey);
    if (a && len != null && Number.isInteger(len) && len > 0 && len <= 20000 && sectionOk) {
      fills.push({ pieceId: r.pieceId, markNo: r.markNo, lengthMm: len, source: `approved drawing ${a.drawingNo} ${a.revision}`.trim() });
    } else notFound.push(r.markNo);
  }
  return { fills, notFound };
}

export const CUT_LENGTH_REASON = /cut length missing/i;
export const DETAILS_REASON = /hole pattern not captured|drawing details not captured|holes \/ bends \/ welds/i;

/** Which fills the "cannot generate" reasons call for. */
export function fillNeeds(reasons: string[]): { cutLength: boolean; details: boolean } {
  return { cutLength: reasons.some((r) => CUT_LENGTH_REASON.test(r)), details: reasons.some((r) => DETAILS_REASON.test(r)) };
}

/** The drawing read runs at most once per order per IST day on the automatic path. */
export function readDueToday(lastReadAt: Date | null, now: Date = new Date()): boolean {
  if (!lastReadAt) return true;
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return ist(lastReadAt) !== ist(now);
}
