/**
 * M14 "Fix line" on Approve indent lines (Puja 06-12-2026). Pure rules; the server (src/modules/drawingmap/server/
 * fixLine.ts) loads the inputs, writes the BOM / drawing record and the logs.
 *
 *  - planFix: the new values of a BOM line from the edited fields (mark, drawing no., section, cut length, qty per
 *    set, sets, kg/m override); total qty = qty per set × sets, weights = kg/m × length (× qty). Reason required.
 *  - suggestMarks: a blank / unknown mark is matched to the drawing record by drawing no. + section + cut length
 *    (within the BOM_CHECK length tolerance) + qty per set; marks already used on the BOM are not offered.
 *  - weightCheck: why the weight flag is raised (line kg/m vs the section master standard) and whether the line's
 *    kg/m is really the standard of another section (wrong section typed).
 *  - indentCover: whether the indent still gives the pieces after the fix ("Covered" / "Short by X pcs / Y m").
 *  - similarLines: other lines of the same drawing with the same problem, for "Apply to N similar lines".
 */

export const fixNorm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const key = (s: string | null | undefined) => fixNorm(s).replace(/[^A-Z0-9]/g, '');
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface FixPiece {
  pieceId: number;
  rowNo: number;
  markNo: string | null;
  drawingNo: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  totalWtKg: number | null;
}

export interface FixInput {
  markNo?: string | null;
  drawingNo?: string | null;
  sectionKey?: string | null;
  section?: string | null;
  lengthMm?: number | null;
  qtyPerSet?: number | null;
  sets?: number | null;
  kgPerM?: number | null;
}

export interface FixChange {
  field: keyof FixInput | 'totalQty' | 'unitWtKg' | 'totalWtKg';
  label: string;
  old: string | number | null;
  new: string | number | null;
}

const LABEL: Record<FixChange['field'], string> = {
  markNo: 'Mark',
  drawingNo: 'Drawing no.',
  sectionKey: 'Section',
  section: 'Section name',
  lengthMm: 'Cut length mm',
  qtyPerSet: 'Qty per set',
  sets: 'Sets',
  kgPerM: 'kg/m',
  totalQty: 'Total qty',
  unitWtKg: 'Unit kg',
  totalWtKg: 'Total kg',
};

/** New values of the line; `changes` lists only what differs (weights recomputed when length / qty / kg/m change). */
export function planFix(p: FixPiece, input: FixInput): { next: FixPiece & { unitWtKg: number | null }; changes: FixChange[]; errors: string[] } {
  const errors: string[] = [];
  const pick = <K extends keyof FixInput>(k: K): FixPiece[K] => (input[k] === undefined ? p[k] : (input[k] as FixPiece[K]));
  const next = {
    ...p,
    markNo: input.markNo === undefined ? p.markNo : fixNorm(input.markNo) || null,
    drawingNo: input.drawingNo === undefined ? p.drawingNo : String(input.drawingNo ?? '').trim() || null,
    sectionKey: input.sectionKey === undefined ? p.sectionKey : fixNorm(input.sectionKey) || null,
    section: pick('section'),
    lengthMm: pick('lengthMm'),
    qtyPerSet: pick('qtyPerSet'),
    sets: pick('sets'),
    kgPerM: pick('kgPerM'),
    unitWtKg: null as number | null,
  };
  if (input.sectionKey !== undefined && input.section === undefined && next.sectionKey !== p.sectionKey) next.section = next.sectionKey;
  if (next.lengthMm !== null && (!Number.isInteger(next.lengthMm) || next.lengthMm <= 0 || next.lengthMm > 30000)) errors.push('Cut length must be whole mm (1-30000).');
  if (next.qtyPerSet !== null && !(next.qtyPerSet > 0)) errors.push('Qty per set must be more than 0.');
  if (next.sets !== null && !(next.sets > 0)) errors.push('Sets must be more than 0.');
  if (next.kgPerM !== null && !(next.kgPerM > 0)) errors.push('kg/m must be more than 0.');
  if (next.qtyPerSet !== null && next.sets !== null) {
    const t = r3(next.qtyPerSet * next.sets);
    if (Math.abs(t - Math.round(t)) > 1e-6) errors.push(`Qty per set ${next.qtyPerSet} × ${next.sets} sets = ${t}: total pieces must be a whole number.`);
    next.totalQty = Math.round(t);
  }
  next.unitWtKg = next.kgPerM !== null && next.lengthMm !== null ? r3((next.kgPerM * next.lengthMm) / 1000) : null;
  const weightInputs = next.lengthMm !== p.lengthMm || next.totalQty !== p.totalQty || next.kgPerM !== p.kgPerM;
  if (weightInputs && next.unitWtKg !== null && next.totalQty !== null) next.totalWtKg = r3(next.unitWtKg * next.totalQty);
  const changes: FixChange[] = [];
  for (const f of ['markNo', 'drawingNo', 'sectionKey', 'lengthMm', 'qtyPerSet', 'sets', 'kgPerM', 'totalQty', 'totalWtKg'] as const) {
    const o = p[f] ?? null;
    const n = next[f] ?? null;
    const same = typeof o === 'number' && typeof n === 'number' ? Math.abs(o - n) < 1e-6 : o === n;
    if (!same) changes.push({ field: f, label: LABEL[f], old: o, new: n });
  }
  return { next, changes, errors };
}

// ------------------------------------------------------------------ blank-mark suggestion

export interface DrawingLineRef {
  drawingNo: string;
  markNo: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
}
export interface MarkSuggestion extends DrawingLineRef {
  score: number;
  /** What matched, e.g. "drawing · section · length · qty/set". */
  why: string;
}

/**
 * Drawing-record lines that fit the BOM line: section and cut length (± `lenTolMm`) must match; the same drawing no.
 * and the same qty per set rank higher. Marks already on another BOM line are left out. Best first.
 */
export function suggestMarks(p: Pick<FixPiece, 'drawingNo' | 'sectionKey' | 'lengthMm' | 'qtyPerSet'>, lines: DrawingLineRef[], usedMarks: Set<string>, lenTolMm: number): MarkSuggestion[] {
  if (!p.sectionKey || !p.lengthMm) return [];
  const out: MarkSuggestion[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const mark = fixNorm(l.markNo);
    if (!mark || usedMarks.has(mark) || !l.sectionKey || l.lengthMm === null) continue;
    if (key(l.sectionKey) !== key(p.sectionKey)) continue;
    const dl = Math.abs(l.lengthMm - p.lengthMm);
    if (dl > lenTolMm) continue;
    const sameDwg = !!p.drawingNo && key(l.drawingNo) === key(p.drawingNo);
    const sameQty = p.qtyPerSet !== null && l.qtyPerSet !== null && Math.abs(p.qtyPerSet - l.qtyPerSet) < 1e-6;
    const k = `${key(l.drawingNo)}|${mark}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const why = [sameDwg ? 'drawing' : null, 'section', dl === 0 ? 'length' : `length ±${dl} mm`, sameQty ? 'qty/set' : null].filter(Boolean).join(' · ');
    out.push({ ...l, markNo: mark, score: (sameDwg ? 4 : 0) + 3 + (dl === 0 ? 2 : 1) + (sameQty ? 2 : 0), why });
  }
  return out.sort((a, b) => b.score - a.score || fixNorm(a.markNo).localeCompare(fixNorm(b.markNo), undefined, { numeric: true }));
}

/** The one suggestion to pre-fill: the top one when it beats the next (else the user picks). */
export function clearSuggestion(s: MarkSuggestion[]): MarkSuggestion | null {
  if (!s.length) return null;
  return s.length === 1 || s[0].score > s[1].score ? s[0] : null;
}

// ------------------------------------------------------------------ weight flag

export interface SectionKgm {
  sectionKey: string;
  label: string;
  kgPerM: number;
}
export interface WeightCheck {
  /** kg/m the line weight works out to (total kg ÷ length ÷ qty), else the line's kg/m column. */
  lineKgm: number | null;
  masterKgm: number | null;
  diffPct: number | null;
  /** Plain explanation of the weight flag. */
  text: string;
  /** Another section whose standard kg/m equals the line's (within 1 %): probably the wrong section on the line. */
  likeSection: SectionKgm | null;
}

export function weightCheck(p: Pick<FixPiece, 'sectionKey' | 'section' | 'lengthMm' | 'totalQty' | 'totalWtKg' | 'kgPerM'>, master: { kgPerM: number; locked: boolean } | null, sections: SectionKgm[], tolPct: number | null): WeightCheck {
  const lineKgm = p.totalWtKg && p.lengthMm && p.totalQty ? r3((p.totalWtKg * 1000) / (p.lengthMm * p.totalQty)) : p.kgPerM;
  const name = p.section ?? p.sectionKey ?? 'the section';
  if (!master) return { lineKgm, masterKgm: null, diffPct: null, text: `${name} is not in the section master – add it with its standard kg/m first.`, likeSection: null };
  const diffPct = lineKgm ? r2(((lineKgm - master.kgPerM) / master.kgPerM) * 100) : null;
  const like = lineKgm ? (sections.find((s) => key(s.sectionKey) !== key(p.sectionKey) && s.kgPerM > 0 && Math.abs(s.kgPerM - lineKgm) / s.kgPerM <= 0.01) ?? null) : null;
  const parts: string[] = [];
  if (lineKgm === null) parts.push('The line has no weight / kg/m to compare.');
  else
    parts.push(
      `Line works out to ${lineKgm} kg/m; standard for ${name} is ${master.kgPerM} kg/m${master.locked ? '' : ' (not locked as standard)'}` +
        (diffPct !== null ? `; difference ${diffPct > 0 ? '+' : ''}${diffPct}%${tolPct !== null ? ` (limit ±${tolPct}%)` : ''}.` : '.'),
    );
  if (like) parts.push(`${lineKgm} kg/m is the standard of ${like.label} – check whether the section on the line is wrong.`);
  return { lineKgm, masterKgm: master.kgPerM, diffPct, text: parts.join(' '), likeSection: like };
}

// ------------------------------------------------------------------ indent cover

export interface IndentCover {
  state: 'COVERED' | 'SHORT' | 'NO_INDENT';
  have: number;
  need: number;
  shortPcs: number;
  shortM: number;
  text: string;
}

/** Pieces the indent gives the mark (same section, length within +0 / +plusMm) vs the line's total qty. */
export function indentCover(need: number | null, cuts: { sectionKey: string; lengthMm: number; pcs: number }[] | null, line: { sectionKey: string | null; lengthMm: number | null }, plusMm: number): IndentCover {
  const n = need ?? 0;
  if (cuts === null) return { state: 'NO_INDENT', have: 0, need: n, shortPcs: 0, shortM: 0, text: 'No draft indent yet – the indent is made from the BOM.' };
  const have = cuts.filter((c) => (!line.sectionKey || key(c.sectionKey) === key(line.sectionKey)) && (!line.lengthMm || (c.lengthMm >= line.lengthMm && c.lengthMm <= line.lengthMm + plusMm))).reduce((t, c) => t + c.pcs, 0);
  const shortPcs = Math.max(0, n - have);
  const shortM = r2((shortPcs * (line.lengthMm ?? 0)) / 1000);
  if (!shortPcs) return { state: 'COVERED', have, need: n, shortPcs: 0, shortM: 0, text: `Covered – indent gives ${have} pcs for ${n} needed.` };
  return { state: 'SHORT', have, need: n, shortPcs, shortM, text: `Short by ${shortPcs} pcs / ${shortM} m (indent gives ${have}, line needs ${n}).` };
}

// ------------------------------------------------------------------ similar lines

export interface SimRow {
  pieceId: number;
  markNo: string;
  drawingNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  kgPerM: number | null;
  /** The drawing record's values for the line (null = not on the drawing). */
  drawing: { sectionKey: string | null; lengthMm: number | null; qtyPerSet: number | null } | null;
  open: boolean;
}

type CmpField = 'sectionKey' | 'lengthMm' | 'qtyPerSet';
const CMP: CmpField[] = ['sectionKey', 'lengthMm', 'qtyPerSet'];
const eq = (a: unknown, b: unknown) => (typeof a === 'string' || typeof b === 'string' ? key(a as string) === key(b as string) : a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6));

/** BOM vs drawing differences of a line (fields where both sides have a value and they differ). */
export function mismatchOf(r: SimRow): CmpField[] {
  if (!r.drawing) return [];
  return CMP.filter((f) => r[f] !== null && r.drawing![f] !== null && !eq(r[f], r.drawing![f]));
}

/**
 * Lines like `target` (same drawing no.):
 *  - mode BOM_RIGHT / DRAWING_RIGHT: the same BOM vs drawing difference (same values on both sides);
 *  - mode FIX: the same old value in every field being changed (marks are never copied to other lines).
 * Only open lines (not yet accepted) are offered.
 */
export function similarLines(rows: SimRow[], target: SimRow, mode: 'FIX' | 'BOM_RIGHT' | 'DRAWING_RIGHT', changed: (keyof FixInput)[] = []): SimRow[] {
  const dk = key(target.drawingNo);
  const pool = rows.filter((r) => r.pieceId !== target.pieceId && r.open && !!dk && key(r.drawingNo) === dk);
  if (mode !== 'FIX') {
    const mm = mismatchOf(target);
    if (!mm.length) return [];
    return pool.filter((r) => {
      const m = mismatchOf(r);
      return m.length === mm.length && mm.every((f) => m.includes(f) && eq(r[f], target[f]) && eq(r.drawing![f], target.drawing![f]));
    });
  }
  const fields = changed.filter((f) => f !== 'markNo' && f !== 'drawingNo' && f !== 'section') as (keyof SimRow)[];
  if (!fields.length) return [];
  return pool.filter((r) => fields.every((f) => eq(r[f], target[f])));
}
