// Next step against every bar cut on the printed cards (Puja 10-12-2026: "I want the dia of holes / the next step
// specified against each bar cut"). Pure, tests in tests/cutNextStep.test.ts. Used by the daily production card
// (PDF + Daily Plan screen) and the factory job card (J-<order>-<n>).
//
// Each bar is printed bar by bar ("Bar 1", repeated identical bars "Bars 2–5"), one sub-line per distinct cut:
//   1870 × 2 [WO-29 4P-5 · SC-1] → Punch 2 × Ø18, then Bend → Marking
// = cut length × pieces per bar, works order no. (WO-<order id>, never the client PO – rule 241, Puja 11-12-2026) + mark (Part No. in front when set), next step after cutting from the
// mark's route (edited route > drawing steps > register route > cutting only, src/lib/planning/prodStages.ts) and
// the rest of the route in short form.
//
// Hole data per mark – order of preference (the server reads 1, 2 and 5 in src/modules/production/server/cutHoles.ts;
// 3 / 4 are stored on the job line / card line itself):
//  1. PART_DRAWING – the mark's current part (production) drawing data as validated / revised by Satya
//                    (drawing_validations.data.holes: dia + position per hole) = what the part drawing prints.
//  2. FEATURES     – drawing features of the mark on its approved drawing (drawing_features HOLE rows: dia_mm and
//                    count, else the positions counted), entered from the approved drawing.
//  3. JOB_STEPS    – the job line's stored steps (HOLE_<dia> × per piece), a copy of 2 made when the job was
//                    planned (job card only).
//  4. CARD_ROUTE   – the dia in the production card's stored route label ("Holes Ø18"): dia only, count unknown.
//  5. ROUTING      – piece_routings.holes (holes per piece typed on the mark's routing): count only, no dia.
// The first source with at least one hole wins; a source saying "no holes" is used only when no source has any
// (a part drawing built from count-only features shows no holes, so its "none" is not trusted over the features).
// Not used: the BOM sheet's raw columns (no fixed column name), part-code geometry (built from 1–2) and the standard
// end holes the part-drawing renderer draws when none are captured (a rule, not data). A dia is never made up:
// no dia on record = "dia: see part drawing", no hole data at all = "holes: see part drawing".

import { markLabel } from '../assembly/partNo';
import { worksOrderNo } from '../orders/worksOrder';
import { MAX_PUNCH_DIA } from './jobSteps';
import { CUT_STAGES, STAGE_ORDER } from './prodStages';

export type HoleSource = 'PART_DRAWING' | 'FEATURES' | 'JOB_STEPS' | 'CARD_ROUTE' | 'ROUTING';

/** Holes of one dia per piece. null = not on record. */
export interface HoleGroup {
  diaMm: number | null;
  count: number | null;
  /** Value still to be confirmed (feature row "to confirm" or a standard-rule value). */
  toConfirm?: boolean;
}

export interface MarkHoles {
  source: HoleSource;
  /** [] = the source records no holes for the mark. */
  groups: HoleGroup[];
}

export const HOLE_SOURCE_LABEL: Record<HoleSource, string> = {
  PART_DRAWING: 'part drawing (validated)',
  FEATURES: 'drawing features',
  JOB_STEPS: 'job steps',
  CARD_ROUTE: 'card route',
  ROUTING: 'mark routing',
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const pos = (n: unknown): number | null => {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : null;
};

/** Same dia (and same "to confirm") in one group; counts added (unknown when one is unknown). */
export function mergeGroups(groups: HoleGroup[]): HoleGroup[] {
  const out: HoleGroup[] = [];
  for (const g of groups) {
    const dia = g.diaMm === null ? null : r1(g.diaMm);
    const cur = out.find((x) => x.diaMm === dia && !!x.toConfirm === !!g.toConfirm);
    if (!cur) out.push({ diaMm: dia, count: g.count, ...(g.toConfirm ? { toConfirm: true } : {}) });
    else cur.count = cur.count === null || g.count === null ? null : cur.count + g.count;
  }
  return out.sort((a, b) => (a.diaMm ?? Infinity) - (b.diaMm ?? Infinity));
}

/** 1. Holes of the part drawing data (one entry per hole: dia + position). null / undefined = not captured. */
export function holesFromPositions(holes: readonly { diaMm: unknown }[] | null | undefined): MarkHoles | null {
  if (!Array.isArray(holes)) return null;
  const groups = holes.map((h) => pos(h.diaMm)).filter((d): d is number => d !== null).map((d) => ({ diaMm: d, count: 1 }));
  return { source: 'PART_DRAWING', groups: mergeGroups(groups) };
}

export interface FeatureRowLite {
  kind: string;
  diaMm: number | null;
  count: number | null;
  positions: string | null;
  itemBomId?: number | null;
  toConfirm?: boolean | null;
  source?: string | null;
}

/**
 * 2. Holes from the drawing feature rows of one mark (approved drawing + mark). Rows entered on the job plan
 * (no item BOM) win; else the rows of the latest item BOM only (copies on older BOMs are not added twice).
 * Count = the row's count, else its positions counted, else unknown. No rows = null.
 */
export function holesFromFeatures(rows: readonly FeatureRowLite[]): MarkHoles | null {
  if (!rows.length) return null;
  const plan = rows.filter((r) => r.itemBomId === null || r.itemBomId === undefined);
  const latest = Math.max(...rows.map((r) => r.itemBomId ?? -1));
  const use = plan.length ? plan : rows.filter((r) => (r.itemBomId ?? -1) === latest);
  const groups = use
    .filter((r) => String(r.kind).toUpperCase() === 'HOLE')
    .map((r) => {
      const n = String(r.positions ?? '').split(/[,;\s]+/).filter((x) => x.trim() !== '' && Number.isFinite(Number(x))).length;
      return { diaMm: pos(r.diaMm), count: pos(r.count) ?? (n > 0 ? n : null), toConfirm: !!r.toConfirm || String(r.source ?? '').toUpperCase() === 'STANDARD' };
    });
  return { source: 'FEATURES', groups: mergeGroups(groups) };
}

/** 3. Holes from a job line's stored steps (HOLE_<dia> with holes per piece). A held line (drawing missing) = null. */
export function holesFromSteps(steps: readonly { key: string; perPiece: number }[] | null | undefined, hold: string | null = null): MarkHoles | null {
  if (!Array.isArray(steps) || !steps.length || hold) return null;
  const groups = steps.filter((s) => /^HOLE_/.test(String(s.key))).map((s) => ({ diaMm: pos(String(s.key).slice(5)), count: pos(s.perPiece) }));
  return { source: 'JOB_STEPS', groups: mergeGroups(groups) };
}

/** Dia in a stage label ("Holes Ø18", "Holes dia 22"), else null. */
export function holeDiaFromLabel(label: string | null | undefined): number | null {
  const m = /(?:Ø|dia\.?)\s*(\d+(?:\.\d+)?)/i.exec(String(label ?? ''));
  return m ? pos(m[1]) : null;
}

/** 4. Dia from the punching / drilling label of a card's stored route (count unknown). None = null. */
export function holesFromRouteLabels(route: readonly { op: string; label?: string | null }[] | null | undefined): MarkHoles | null {
  const groups = (route ?? []).filter((r) => r.op === 'PUNCHING' || r.op === 'DRILLING').map((r) => holeDiaFromLabel(r.label)).filter((d): d is number => d !== null).map((d) => ({ diaMm: d, count: null }));
  return groups.length ? { source: 'CARD_ROUTE', groups: mergeGroups(groups) } : null;
}

/** 5. Holes per piece typed on the mark's routing (0 = the default, not a record). */
export function holesFromRouting(holes: number | null | undefined): MarkHoles | null {
  const n = pos(holes);
  return n ? { source: 'ROUTING', groups: [{ diaMm: null, count: Math.round(n) }] } : null;
}

/** Hole data the server reads for a mark (sources 1, 2 and 5). */
export interface HoleSources {
  partDrawing?: MarkHoles | null;
  features?: MarkHoles | null;
  routing?: MarkHoles | null;
}

/** First source (in preference order) with a hole; else the first that records "none"; else null. */
export function pickHoles(...sources: (MarkHoles | null | undefined)[]): MarkHoles | null {
  return sources.find((s) => s && s.groups.length > 0) ?? sources.find((s) => !!s) ?? null;
}

// ------------------------------------------------------------------ next step text

export interface NextStepInput {
  /** Operation codes of the mark's route, cutting first (e.g. CROPPING, PUNCHING, BENDING, NUMBERING); null / [] = not known. */
  route: readonly string[] | null | undefined;
  /** EDITED | DRAWING | REGISTER | CUT_ONLY (CUT_ONLY = no route on record, cutting only by default). */
  routeSource?: string | null;
  /** Outside job work straight after cutting (THREADING at G.M. Dalui): the in-house stages wait for its fit check. */
  outsideProcess?: string | null;
  holes?: MarkHoles | null;
}

export interface NextStep {
  /** The first step after cutting, e.g. "Punch 2 × Ø18". */
  next: string;
  /** The rest of the route in short form, e.g. ["Bend", "Marking"]. */
  then: string[];
  /** "Punch 2 × Ø18, then Bend → Marking". */
  text: string;
}

const OUTSIDE = 'OUTSIDE';
const SHORT: Record<string, string> = {
  PUNCHING: 'Punch',
  DRILLING: 'Drill',
  NOTCHING: 'Notch',
  BENDING: 'Bend',
  WELDING: 'Weld',
  ANNEALING: 'Anneal',
  THREADING: 'Threading (outside)',
  NUMBERING: 'Marking',
  [OUTSIDE]: 'Threading (outside)',
};
const HOLE_OPS = ['PUNCHING', 'DRILLING'];

const fmtDia = (d: number) => `Ø${r1(d)}`;
const holesWord = (n: number) => (n === 1 ? 'hole' : 'holes');
const full = (g: HoleGroup) => g.diaMm !== null && g.count !== null;

/** Hole groups done at one hole stage: with punching and drilling both on the route, up to MAX_PUNCH_DIA is punched and larger drilled (job steps rule); a hole without dia goes to the first hole stage. */
function groupsForStage(op: string, holeOps: string[], holes: MarkHoles | null | undefined): HoleGroup[] | null {
  if (!holes) return null;
  if (holeOps.length < 2) return holes.groups;
  return holes.groups.filter((g) => (g.diaMm === null ? op === holeOps[0] : op === 'PUNCHING' ? g.diaMm <= MAX_PUNCH_DIA : g.diaMm > MAX_PUNCH_DIA));
}

/** "Punch 2 × Ø18 + 4 × Ø22", "Punch 2 holes – dia: see part drawing", "Punch – holes: see part drawing". */
export function holeStepText(verb: string, groups: HoleGroup[] | null): string {
  if (groups === null) return `${verb} – holes: see part drawing`;
  if (!groups.length) return `${verb} – see part drawing`;
  const known = groups.filter((g) => g.diaMm !== null || g.count !== null);
  if (!known.length) return `${verb} – holes: see part drawing`;
  const conf = (g: HoleGroup) => (g.toConfirm ? ' (to confirm)' : '');
  if (known.length === 1 && known.length === groups.length) {
    const g = known[0];
    if (g.diaMm === null) return `${verb} ${g.count} ${holesWord(g.count!)} – dia: see part drawing${conf(g)}`;
    if (g.count === null) return `${verb} ${fmtDia(g.diaMm)} holes – count: see part drawing${conf(g)}`;
  }
  const parts = groups.map((g) => {
    if (full(g)) return `${g.count} × ${fmtDia(g.diaMm!)}${conf(g)}`;
    if (g.diaMm !== null) return `${fmtDia(g.diaMm)} (count: see part drawing)${conf(g)}`;
    if (g.count !== null) return `${g.count} ${holesWord(g.count)} (dia: see part drawing)${conf(g)}`;
    return 'holes (see part drawing)';
  });
  return `${verb} ${parts.join(' + ')}`;
}

/** Short form of a later stage: the verb, with the holes only when every dia and count is on record. */
function shortStage(op: string, holeOps: string[], holes: MarkHoles | null | undefined): string {
  if (!HOLE_OPS.includes(op)) return SHORT[op] ?? op;
  const gs = groupsForStage(op, holeOps, holes);
  return gs && gs.length && gs.every(full) ? holeStepText(SHORT[op], gs) : SHORT[op];
}

/**
 * Next step of a cut piece after cutting, from the mark's route (stage order), with the holes per piece and their
 * dia for punching / drilling, and the rest of the route in short form.
 */
export function nextStep(i: NextStepInput): NextStep {
  const route = (i.route ?? []).map((o) => String(o).trim().toUpperCase());
  const set = new Set(route);
  let ops = STAGE_ORDER.filter((o) => set.has(o) && !CUT_STAGES.includes(o) && o !== 'OTHER') as string[];
  if (i.outsideProcess) ops = [OUTSIDE, ...ops.filter((o) => o !== 'THREADING')];
  const holeOps = ops.filter((o) => HOLE_OPS.includes(o));
  const done = (next: string, then: string[] = []): NextStep => ({ next, then, text: then.length ? `${next}, then ${then.join(' → ')}` : next });
  // Marking is on every route since 15-12-2026: a cutting-only route (no route on record) still reads as before.
  if (!ops.length || (ops.length === 1 && ops[0] === 'NUMBERING' && i.routeSource === 'CUT_ONLY')) {
    if (!route.length || i.routeSource === 'CUT_ONLY') {
      const gs = i.holes?.groups.filter(full) ?? [];
      return done(`Route not on record – see part drawing${gs.length ? ` (holes on record: ${gs.map((g) => `${g.count} × ${fmtDia(g.diaMm!)}`).join(' + ')})` : ''}`);
    }
    return done('Cut only – no further step');
  }
  const [first, ...rest] = ops;
  let next: string;
  if (HOLE_OPS.includes(first)) next = holeStepText(SHORT[first], groupsForStage(first, holeOps, i.holes));
  else if (first === OUTSIDE || first === 'THREADING') next = 'Threading – outside job work (G.M. Dalui)';
  else if (first === 'NUMBERING') next = rest.length ? (SHORT[first] ?? 'Marking') : 'Marking only'; // marking before bending (15-12-2026)
  else next = SHORT[first] ?? first;
  return done(next, rest.map((o) => shortStage(o, holeOps, i.holes)));
}

// ------------------------------------------------------------------ bar by bar

/** A cut's mark as printed: works order no. + mark (Part No. in front when set) and its next step (null = not known). */
export interface CutMark {
  /** Order of the cut, printed as its works order no. WO-<id> (rule 241 – the client PO no. is never printed). */
  orderId?: number | null;
  markNo: string;
  partNo?: string | null;
  next?: string | null;
}

export interface BarCutRow {
  lengthMm: number;
  /** Pieces of this cut per bar. */
  qty: number;
  /** "[WO-29 mark]", "[–]" when the cut has no order tag. */
  tag: string;
  next: string | null;
}

export interface BarGroupRow {
  /** "Bar 1 (6000)" / "Bars 2–5 (6000)". */
  head: string;
  firstBar: number;
  bars: number;
  cuts: BarCutRow[];
  scrapMm: number | null;
  scrapPct: number | null;
}

/** "[WO-29 4P-5 · SC-1]", "[–]" without a mark. */
export const cutTagText = (m: CutMark | null | undefined) => (m ? `[${[m.orderId ? worksOrderNo(m.orderId) : null, markLabel(m.markNo, m.partNo)].filter(Boolean).join(' ')}]` : '[–]');

/** "1870 × 2 [WO-29 SC-1] → Punch 2 × Ø18, then Bend → Marking". */
export const barCutText = (c: BarCutRow) => `${c.lengthMm} × ${c.qty} ${c.tag}${c.next ? ` → ${c.next}` : ''}`;

/**
 * Bar-by-bar rows of cutting patterns: one group per pattern (repeated identical bars stay one group, "Bars 2–5"),
 * one row per distinct cut (length + mark + next step) with its pieces per bar. `resolve` gives the mark of a cut
 * from its tag (null when the pattern has no tags); bars are numbered from `startBar` (a combined card numbers on).
 */
export function barGroups<T>(
  patterns: readonly { cuts: number[]; tags?: readonly (T | null | undefined)[] | null; bars: number; scrapMm?: number | null; scrapPct?: number | null }[],
  barMm: number | null,
  resolve: (tag: T | null, lengthMm: number) => { mark: CutMark | null; next: string | null },
  startBar = 1,
): BarGroupRow[] {
  const out: BarGroupRow[] = [];
  let n = startBar;
  for (const p of patterns) {
    if (!(p.bars > 0)) continue;
    const tags = Array.isArray(p.tags) && p.tags.length === p.cuts.length ? p.tags : null;
    const cuts: BarCutRow[] = [];
    p.cuts.forEach((len, k) => {
      const r = resolve(tags?.[k] ?? null, len);
      const tag = cutTagText(r.mark);
      const cur = cuts.find((c) => c.lengthMm === len && c.tag === tag && c.next === r.next);
      if (cur) cur.qty++;
      else cuts.push({ lengthMm: len, qty: 1, tag, next: r.next });
    });
    const size = barMm ? ` (${barMm})` : '';
    out.push({ head: p.bars > 1 ? `Bars ${n}–${n + p.bars - 1}${size}` : `Bar ${n}${size}`, firstBar: n, bars: p.bars, cuts, scrapMm: p.scrapMm ?? null, scrapPct: p.scrapPct ?? null });
    n += p.bars;
  }
  return out;
}

// ------------------------------------------------------------------ daily production card

export interface CardLineLite {
  orderId: number;
  /** Not printed (rule 241): the cut tag shows the works order no. */
  poNumber?: string;
  markNo: string;
  partNo?: string | null;
  bomLineId?: number | null;
  cutLengthMm: number;
  route: readonly { op: string; label?: string | null }[];
  routeSource?: string | null;
  outsideProcess?: string | null;
  /** Hole data read on the server (sources 1, 2, 5); the route label (source 4) is read here. */
  holeSources?: HoleSources | null;
}

export interface CardTagLite {
  lengthMm: number;
  orderId: number;
  poNumber?: string;
  markNo: string;
  key: string;
}

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/** Next step text of a card line: its stored route; holes from part drawing > features > route label > routing. */
export function cardLineNext(l: CardLineLite): string {
  const s = l.holeSources;
  const holes = pickHoles(s?.partDrawing, s?.features, holesFromRouteLabels(l.route), s?.routing);
  return nextStep({ route: l.route.map((r) => r.op), routeSource: l.routeSource, outsideProcess: l.outsideProcess, holes }).text;
}

/**
 * Bar-by-bar rows of a daily production card. A tagged cut finds its card line by BOM line (tag key), else by
 * order + mark (+ length). A plan without tags (before 06-12-2026) keeps "[–]"; its next step is shown only where
 * the mark is known, i.e. one mark only on the card has that cut length.
 */
export function cardBarGroups(c: { barLengthMm: number; pattern: readonly { cuts: number[]; tags?: readonly CardTagLite[] | null; bars: number; scrapMm?: number | null; scrapPct?: number | null }[]; lines: readonly CardLineLite[] }): BarGroupRow[] {
  const nexts = new Map<CardLineLite, string>();
  const nextOf = (l: CardLineLite) => {
    if (!nexts.has(l)) nexts.set(l, cardLineNext(l));
    return nexts.get(l)!;
  };
  return barGroups<CardTagLite>(c.pattern, c.barLengthMm, (tag, len) => {
    if (tag) {
      const same = (l: CardLineLite) => l.orderId === tag.orderId && up(l.markNo) === up(tag.markNo);
      const line = c.lines.find((l) => l.bomLineId != null && String(l.bomLineId) === String(tag.key) && l.orderId === tag.orderId) ?? c.lines.find((l) => same(l) && l.cutLengthMm === len) ?? c.lines.find(same) ?? null;
      return { mark: { orderId: tag.orderId, markNo: tag.markNo, partNo: line?.partNo ?? null }, next: line ? nextOf(line) : null };
    }
    const cands = c.lines.filter((l) => l.cutLengthMm === len);
    const marks = new Set(cands.map((l) => `${l.orderId}|${up(l.markNo)}`));
    return { mark: null, next: marks.size === 1 ? nextOf(cands[0]) : null };
  });
}

// ------------------------------------------------------------------ factory job card

export interface JobLineLite {
  /** Stable key of the job line on the card (e.g. card no. + line id). */
  key: string;
  /** Order of the job line: the cut tag prints its works order no. WO-<id> (rule 241). */
  orderId?: number | null;
  /** Not printed (rule 241). */
  poNumber?: string;
  markNo: string;
  partNo?: string | null;
  lengthMm: number | null;
  /** Pieces this card's bars give. */
  pieces: number;
  /** Next step text (from nextStep). */
  next: string | null;
}

/**
 * Cut slots of a job pattern (lengths of one bar) over `bars` bars, filled with the job lines' pieces of the same
 * length in line order, bar by bar (marks sharing a length get whole bars first). A slot no line covers = null
 * ("[–]"). Bars with the same marks are one pattern repeated.
 */
export function allocateJobBars(pattern: readonly number[], bars: number, lines: readonly Pick<JobLineLite, 'key' | 'lengthMm' | 'pieces'>[]): { cuts: number[]; tags: (string | null)[]; bars: number }[] {
  const left = new Map(lines.map((l) => [l.key, Math.max(0, Math.round(l.pieces))]));
  const out: { cuts: number[]; tags: (string | null)[]; bars: number }[] = [];
  for (let b = 0; b < bars; b++) {
    const tags = pattern.map((len) => {
      const l = lines.find((x) => x.lengthMm === len && (left.get(x.key) ?? 0) > 0);
      if (!l) return null;
      left.set(l.key, left.get(l.key)! - 1);
      return l.key;
    });
    const last = out[out.length - 1];
    if (last && last.tags.join('|') === tags.join('|')) last.bars++;
    else out.push({ cuts: [...pattern], tags, bars: 1 });
  }
  return out;
}

export interface JobCardJobLite {
  jobNo: string;
  barLengthMm: number | null;
  /** Bars of this job on the card (each card of a combined card is its own job portion). */
  bars: number;
  /** Lengths of one bar. */
  pattern: readonly number[];
  lines: readonly JobLineLite[];
}

/**
 * Bar-by-bar rows of a job card. A combined card (several job portions under one no.) prints every job's own
 * pattern with its own bars, numbered on across the card.
 */
export function jobCardBarGroups(jobs: readonly JobCardJobLite[]): { jobNo: string; bars: number; groups: BarGroupRow[] }[] {
  let start = 1;
  return jobs.map((j) => {
    const byKey = new Map(j.lines.map((l) => [l.key, l]));
    const groups = barGroups<string>(allocateJobBars(j.pattern, j.bars, j.lines), j.barLengthMm, (key) => {
      const l = key ? byKey.get(key) : undefined;
      return l ? { mark: { orderId: l.orderId ?? null, markNo: l.markNo, partNo: l.partNo }, next: l.next } : { mark: null, next: null };
    }, start);
    start += Math.max(0, j.bars);
    return { jobNo: j.jobNo, bars: j.bars, groups };
  });
}
