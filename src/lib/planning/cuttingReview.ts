// Daily 6 am cutting-plan review (backlog 3.7, Puja 08-12-2026 "DAILY PRE-CUTTING PLAN REVIEW" + "4b. LENGTH TOLERANCE
// FILL PER PIECE – ONLY AS PER THE APPROVED DRAWING"). Pure rules, unit-tested in tests/cuttingReview.test.ts.
//
//  (a) Remnant fill: the remnant of each planned bar (bar − pieces − kerf per cut − end allowance) takes open pieces of
//      the SAME section (open orders with manufacturing clearance, uncovered BOM balance, not planned from another bar,
//      mark not on hold for drawing). Pieces in Puja's order: higher order priority / earlier due first, then common part
//      codes (a part code already on the card), then the longest piece that fits. Never more than a mark's open balance,
//      never more than the max pieces per bar (0 = no limit); kerf and end allowance kept.
//  (b) Drawing-tolerance fill: what is left of a bar's SCRAP remnant (below the offcut keep limit – an offcut that goes
//      to stock is kept) lengthens pieces within the plus tolerance of the order · mark's APPROVED drawing only; % is
//      converted on the piece's nominal length and rounded DOWN to the machine setting step; marks with the largest
//      allowed plus first; one cut length per mark on a card (so every bar carrying it still fits); never shortened.
//      No tolerance on record / not confirmed / another drawing or revision / drawing not approved = no fill + a flag.
//  Every proposal is an approval request for Puja (never applied by the job). Apply re-checks on the current card.

import { consumedMm } from './lotMapping';
import type { CutTag } from './dailyPlan';
import { waNumber } from '@/lib/whatsappText';

export interface ReviewSettings {
  kerfMm: number;
  endAllowanceMm: number;
  /** Offcut keep limit (plan_settings.min_offcut_mm, 300): a remnant at / above it goes to stock, below = scrap. */
  minOffcutMm: number;
  /** exec_settings CUTTING_REVIEW_MAX_PCS_PER_BAR (0 = no limit). */
  maxPiecesPerBar: number;
  /** exec_settings CUTTING_REVIEW_STEP_MM: machine setting step the tolerance is rounded down to (mm, >= 1). */
  stepMm: number;
}

/** One bar pattern of a card (production_card.cutting_pattern). */
export interface CardPattern {
  cuts: number[];
  tags?: CutTag[] | null;
  bars: number;
  scrapMm?: number;
  scrapPct?: number;
}

/** An open piece that may fill a remnant (uncovered BOM balance of an order · mark). */
export interface ReviewNeed {
  /** BOM piece id. */
  key: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  /** Pieces still open (not cut, not on an open card, not covered by stock / pending proposals). */
  open: number;
  /** 1 High, 2 Normal, 3 Low. */
  priorityRank: number;
  due: string | null;
  partCode: string | null;
  unitWtKg: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Remnant (mm) of a bar after its cuts, kerfs and end allowance; a piece fits when remnant >= piece + kerf. */
export function remnantMm(barMm: number, cuts: number[], s: Pick<ReviewSettings, 'kerfMm' | 'endAllowanceMm'>): number {
  return Math.max(0, barMm - consumedMm(cuts, s.kerfMm) - s.endAllowanceMm);
}

/** A new piece of `lengthMm` fits a bar with these cuts (consumed + kerf + piece <= usable). */
export const pieceFits = (barMm: number, cuts: number[], lengthMm: number, s: Pick<ReviewSettings, 'kerfMm' | 'endAllowanceMm'>) =>
  consumedMm([...cuts, lengthMm], s.kerfMm) <= barMm - s.endAllowanceMm;

/** "OFFCUT" when the remnant goes to stock (>= keep limit), "SCRAP" below it, "NONE" at 0. */
export const remnantKind = (mm: number, minOffcutMm: number): 'OFFCUT' | 'SCRAP' | 'NONE' => (mm <= 0 ? 'NONE' : mm >= minOffcutMm ? 'OFFCUT' : 'SCRAP');

/** Pattern signature = the line keys of its cuts in order (lengths may change by a tolerance fill; keys do not). */
export const patternSig = (p: CardPattern): string => (p.tags ?? []).map((t) => t.key).join('|');

const hasTags = (p: CardPattern) => Array.isArray(p.tags) && p.tags.length === p.cuts.length && p.cuts.length > 0;

/**
 * Candidates in Puja's order for one bar: order priority, due date, common part code (already on the card), longest
 * piece first, then order / key (stable).
 */
export function rankNeeds<T extends ReviewNeed>(needs: T[], commonCodes: Set<string>): T[] {
  const up = (s: string | null) => (s ?? '').trim().toUpperCase();
  return [...needs].sort(
    (a, b) =>
      (a.priorityRank || 2) - (b.priorityRank || 2) ||
      (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') ||
      Number(!(a.partCode && commonCodes.has(up(a.partCode)))) - Number(!(b.partCode && commonCodes.has(up(b.partCode)))) ||
      b.lengthMm - a.lengthMm ||
      a.orderId - b.orderId ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
}

export interface BarFill {
  /** Index of the original pattern on the card. */
  patternIndex: number;
  /** Signature of the original pattern (apply finds it on the current card). */
  sig: string;
  remnantBeforeMm: number;
  remnantAfterMm: number;
  added: CutTag[];
}

/** One change of a card pattern: `bars` bars of the pattern with signature `sig` take the same added pieces. */
export interface PatternAdd {
  sig: string;
  bars: number;
  add: CutTag[];
}

export interface RemnantFillOut {
  patterns: CardPattern[];
  bars: BarFill[];
  /** Grouped per (pattern, added pieces): what the approval applies. */
  changes: PatternAdd[];
  alloc: Map<string, number>;
  pieces: number;
  kg: number;
  remnantBeforeMm: number;
  remnantAfterMm: number;
}

const expandBars = (patterns: CardPattern[]) => patterns.flatMap((p, i) => Array.from({ length: Math.max(0, p.bars) }, () => ({ i, p })));

/** Bars back to patterns (same tags = one pattern), longest cut first, with scrap per bar. */
export function regroup(bars: { cuts: number[]; tags: CutTag[] }[], barMm: number, s: Pick<ReviewSettings, 'kerfMm' | 'endAllowanceMm'>): CardPattern[] {
  const out = new Map<string, CardPattern>();
  for (const b of bars) {
    const order = b.cuts.map((c, k) => ({ c, t: b.tags[k] })).sort((x, y) => y.c - x.c);
    const cuts = order.map((x) => x.c);
    const tags = order.map((x) => x.t);
    const k = tags.map((t, j) => `${cuts[j]}:${t.key}`).join('|');
    const g = out.get(k);
    if (g) g.bars++;
    else {
      const scrap = remnantMm(barMm, cuts, s);
      out.set(k, { cuts, tags, bars: 1, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) });
    }
  }
  return [...out.values()];
}

/**
 * Remnant fill of one card. Bars without order tags (plans before 06-12-2026) are left as they are. `needs` are not
 * changed: the caller takes `alloc` off the open balances before the next card.
 */
export function fillCardRemnants(patterns: CardPattern[], barMm: number, needs: ReviewNeed[], s: ReviewSettings, commonCodes: Set<string> = new Set()): RemnantFillOut {
  const ranked = rankNeeds(needs.filter((n) => n.open > 0 && n.lengthMm > 0), commonCodes);
  const left = new Map(ranked.map((n) => [n.key, n.open]));
  const alloc = new Map<string, number>();
  const fills: BarFill[] = [];
  const out: { cuts: number[]; tags: CutTag[] }[] = [];
  let before = 0;
  let after = 0;
  let kg = 0;
  for (const { i, p } of expandBars(patterns)) {
    const cuts = [...p.cuts];
    const tags = hasTags(p) ? [...(p.tags as CutTag[])] : null;
    const rem0 = remnantMm(barMm, cuts, s);
    before += rem0;
    const added: CutTag[] = [];
    if (tags) {
      for (;;) {
        if (s.maxPiecesPerBar > 0 && cuts.length >= s.maxPiecesPerBar) break;
        const n = ranked.find((x) => (left.get(x.key) ?? 0) > 0 && pieceFits(barMm, cuts, x.lengthMm, s));
        if (!n) break;
        const t: CutTag = { lengthMm: n.lengthMm, orderId: n.orderId, poNumber: n.poNumber, markNo: n.markNo, key: n.key };
        cuts.push(n.lengthMm);
        tags.push(t);
        added.push(t);
        left.set(n.key, left.get(n.key)! - 1);
        alloc.set(n.key, (alloc.get(n.key) ?? 0) + 1);
        kg += n.unitWtKg ?? 0;
      }
    }
    const rem1 = remnantMm(barMm, cuts, s);
    after += rem1;
    if (added.length) fills.push({ patternIndex: i, sig: patternSig(p), remnantBeforeMm: rem0, remnantAfterMm: rem1, added });
    out.push({ cuts, tags: tags ?? (p.tags as CutTag[]) ?? [] });
  }
  // Changes grouped by pattern + added pieces (bars cut alike).
  const ch = new Map<string, PatternAdd>();
  for (const f of fills) {
    const k = `${f.patternIndex}#${f.added.map((t) => `${t.key}:${t.lengthMm}`).join(',')}`;
    const g = ch.get(k);
    if (g) g.bars++;
    else ch.set(k, { sig: f.sig, bars: 1, add: f.added });
  }
  // Untagged patterns are passed through unchanged (regroup needs tags).
  const untagged = patterns.filter((p) => !hasTags(p));
  const tagged = out.filter((b) => b.tags.length === b.cuts.length && b.cuts.length > 0);
  return {
    patterns: [...regroup(tagged, barMm, s), ...untagged],
    bars: fills,
    changes: [...ch.values()],
    alloc,
    pieces: [...alloc.values()].reduce((a, n) => a + n, 0),
    kg: r3(kg),
    remnantBeforeMm: before,
    remnantAfterMm: after,
  };
}

/** Bars used, average scrap per bar (mm) and scrap % of a card's patterns. */
export function cardScrapStats(patterns: CardPattern[], barMm: number, s: Pick<ReviewSettings, 'kerfMm' | 'endAllowanceMm'>) {
  const bars = patterns.reduce((a, p) => a + Math.max(0, p.bars), 0);
  const rem = patterns.reduce((a, p) => a + remnantMm(barMm, p.cuts, s) * Math.max(0, p.bars), 0);
  return { bars, remnantMm: rem, scrapMm: bars ? Math.round(rem / bars) : 0, scrapPct: bars ? r2((rem / (bars * barMm)) * 100) : 0 };
}

/**
 * Apply-time re-check of a remnant fill on the CURRENT card patterns: each change takes `bars` bars of the pattern
 * with the same signature; pieces of a key already on the card are cut at the card line's current length
 * (`lengthOf`). Throws with a plain message when the card changed so that a piece no longer fits.
 */
export function applyPatternAdds(current: CardPattern[], changes: PatternAdd[], barMm: number, s: ReviewSettings, lengthOf: (key: string, proposed: number) => number = (_k, l) => l): CardPattern[] {
  const pats = current.map((p) => ({ ...p, cuts: [...p.cuts], tags: hasTags(p) ? [...(p.tags as CutTag[])] : null }));
  const bars: { cuts: number[]; tags: CutTag[] }[] = [];
  for (const ch of changes) {
    const p = pats.find((x) => x.tags && patternSig(x) === ch.sig && x.bars >= ch.bars);
    if (!p || !p.tags) throw new Error(`the bars of this card changed (pattern ${ch.sig || '–'} not found with ${ch.bars} bar(s)) – review again`);
    p.bars -= ch.bars;
    const cuts = [...p.cuts];
    const tags = [...p.tags];
    for (const t of ch.add) {
      const len = lengthOf(t.key, t.lengthMm);
      if (s.maxPiecesPerBar > 0 && cuts.length >= s.maxPiecesPerBar) throw new Error(`more than ${s.maxPiecesPerBar} pieces on a bar`);
      if (!pieceFits(barMm, cuts, len, s)) throw new Error(`${t.markNo} ${len} mm no longer fits the remnant (${remnantMm(barMm, cuts, s)} mm left) – review again`);
      cuts.push(len);
      tags.push({ ...t, lengthMm: len });
    }
    for (let k = 0; k < ch.bars; k++) bars.push({ cuts: [...cuts], tags: [...tags] });
  }
  for (const p of pats) {
    if (p.bars <= 0) continue;
    if (!p.tags) continue;
    for (let k = 0; k < p.bars; k++) bars.push({ cuts: [...p.cuts], tags: [...p.tags] });
  }
  return [...regroup(bars, barMm, s), ...pats.filter((p) => !p.tags && p.bars > 0).map((p) => ({ cuts: p.cuts, tags: p.tags ?? undefined, bars: p.bars, scrapMm: p.scrapMm, scrapPct: p.scrapPct }))];
}

// ------------------------------------------------------------------ drawing tolerance

/** Tolerance of one order · mark as read from its approved drawing (mark_drawing_tolerances). */
export interface DrawingTolerance {
  /** PCT = % of the nominal length, MM = millimetres. */
  type: 'PCT' | 'MM';
  plus: number;
  minus: number;
  drawingNo: string;
  revision: string | null;
  /** NOTE (general tolerance note) | DIMENSION (the dimension's own tolerance) | TITLE_BLOCK. */
  readFrom: string;
  /** False = holes dimensioned from both ends / fit-up limits: the tolerance does not apply to the overall length. */
  appliesToLength: boolean;
  /** CONFIRMED = usable; TO_CONFIRM = low-confidence read, Satya / Puja to confirm; NONE = drawing checked, no tolerance. */
  status: 'CONFIRMED' | 'TO_CONFIRM' | 'NONE';
}

/** The approved drawing of the mark (library / letter), null = not approved / not linked. */
export interface ApprovedDrawingLite {
  drawingNo: string;
  revision: string | null;
  approved: boolean;
}

export const NO_TOLERANCE = 'tolerance not in drawing';

/** Plus tolerance in mm for a piece: % on the nominal length, rounded DOWN to the machine step; mm as is (step-rounded). */
export function tolerancePlusMm(t: Pick<DrawingTolerance, 'type' | 'plus'>, nominalMm: number, stepMm = 1): number {
  const step = Math.max(1, Math.floor(stepMm) || 1);
  const raw = t.type === 'PCT' ? (nominalMm * Math.max(0, t.plus)) / 100 : Math.max(0, t.plus);
  // Float guard: 1 % of 1800 = 18.000000000000004 must stay 18.
  return Math.floor(Math.round(raw * 1000) / 1000 / step) * step;
}

const dkey = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const rkey = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/^R(EV)?\.?\s*/, '').replace(/^0+(?=\d)/, '');

/**
 * Can the tolerance on record be used for this piece? Only the order · mark's own approved drawing (same drawing no.
 * and revision), confirmed, applying to the overall length. Otherwise plusMm = 0 and the flag says why.
 */
export function toleranceCheck(t: DrawingTolerance | null, approved: ApprovedDrawingLite | null, nominalMm: number, stepMm = 1): { plusMm: number; flag: string | null; text: string } {
  if (!approved || !approved.approved) return { plusMm: 0, flag: `${NO_TOLERANCE} – approved drawing not available / not linked to the mark`, text: '–' };
  if (!t || t.status === 'NONE') return { plusMm: 0, flag: NO_TOLERANCE, text: '–' };
  const text = `${t.type === 'PCT' ? `+${t.plus} % / −${t.minus} %` : `+${t.plus} / −${t.minus} mm`} (${t.drawingNo}${t.revision ? ` rev ${t.revision}` : ''}, ${t.readFrom.toLowerCase().replace('_', ' ')})`;
  if (t.status === 'TO_CONFIRM') return { plusMm: 0, flag: 'tolerance read with low confidence – Satya / Puja to confirm before use', text };
  if (dkey(t.drawingNo) !== dkey(approved.drawingNo)) return { plusMm: 0, flag: `tolerance is from drawing ${t.drawingNo}, not the mark's approved drawing ${approved.drawingNo}`, text };
  if (t.revision && approved.revision && rkey(t.revision) !== rkey(approved.revision)) return { plusMm: 0, flag: `tolerance from rev ${t.revision}, approved drawing is rev ${approved.revision} – confirm`, text };
  if (!t.appliesToLength) return { plusMm: 0, flag: 'holes from both ends / fit-up limit – the tolerance does not apply to the overall length', text };
  return { plusMm: tolerancePlusMm(t, nominalMm, stepMm), flag: null, text };
}

/** A mark (card line key) on the card with its usable plus tolerance. */
export interface TolMark {
  key: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  nominalMm: number;
  plusMm: number;
  kgPerM: number | null;
  flag: string | null;
  text: string;
}

export interface TolFillRow {
  key: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  nominalMm: number;
  cutMm: number;
  extraMm: number;
  pcs: number;
  kgGained: number;
  text: string;
}

/**
 * Drawing-tolerance fill of one card: only the scrap remnant of each pattern (below the offcut keep limit) is spread;
 * marks with the largest allowed plus first; one extra per mark on the card = the least any of its bars allows (same
 * cut length for all pieces of one mark), in machine steps; never above nominal + plus.
 */
export function toleranceFillCard(patterns: CardPattern[], barMm: number, marks: TolMark[], s: ReviewSettings): { rows: TolFillRow[]; patterns: CardPattern[]; kg: number; remnantBeforeMm: number; remnantAfterMm: number } {
  const step = Math.max(1, Math.floor(s.stepMm) || 1);
  const pats = patterns.filter(hasTags).map((p) => ({ ...p, cuts: [...p.cuts], tags: [...(p.tags as CutTag[])] }));
  const budget = pats.map((p) => {
    const rem = remnantMm(barMm, p.cuts, s);
    return rem < s.minOffcutMm ? rem : 0;
  });
  const before = pats.reduce((a, p) => a + remnantMm(barMm, p.cuts, s) * p.bars, 0);
  const rows: TolFillRow[] = [];
  const order = [...marks].filter((m) => m.plusMm > 0 && !m.flag).sort((a, b) => b.plusMm - a.plusMm || a.key.localeCompare(b.key, undefined, { numeric: true }));
  for (const m of order) {
    const on = pats.map((p, i) => ({ i, n: p.tags.filter((t) => t.key === m.key && t.lengthMm === m.nominalMm).length })).filter((x) => x.n > 0);
    if (!on.length) continue;
    let extra = m.plusMm;
    for (const x of on) extra = Math.min(extra, Math.floor(budget[x.i] / x.n / step) * step);
    if (extra <= 0) continue;
    let pcs = 0;
    for (const x of on) {
      budget[x.i] -= extra * x.n;
      const p = pats[x.i];
      p.tags = p.tags.map((t) => (t.key === m.key && t.lengthMm === m.nominalMm ? { ...t, lengthMm: m.nominalMm + extra } : t));
      p.cuts = p.tags.map((t) => t.lengthMm);
      pcs += x.n * p.bars;
    }
    rows.push({ key: m.key, orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, nominalMm: m.nominalMm, cutMm: m.nominalMm + extra, extraMm: extra, pcs, kgGained: m.kgPerM ? r3((extra * pcs * m.kgPerM) / 1000) : 0, text: m.text });
  }
  const out = pats.map((p) => {
    const scrap = remnantMm(barMm, p.cuts, s);
    return { ...p, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) };
  });
  const after = out.reduce((a, p) => a + remnantMm(barMm, p.cuts, s) * p.bars, 0);
  return { rows, patterns: [...out, ...patterns.filter((p) => !hasTags(p))], kg: r3(rows.reduce((a, r) => a + r.kgGained, 0)), remnantBeforeMm: before, remnantAfterMm: after };
}

/**
 * Apply-time tolerance fill on the CURRENT patterns: pieces of `key` at `nominalMm` become `cutMm`; throws when a bar no
 * longer fits (the card changed – review again).
 */
export function applyToleranceToPatterns(
  current: CardPattern[],
  changes: { key: string; nominalMm: number; cutMm: number; markNo: string }[],
  barMm: number,
  s: Pick<ReviewSettings, 'kerfMm' | 'endAllowanceMm'>,
  /** Offcut keep limit: a bar whose remnant goes to stock must not turn into scrap by the lengthening. */
  minOffcutMm: number | null = null,
): CardPattern[] {
  const out = current.map((p) => {
    if (!hasTags(p)) return p;
    const tags = (p.tags as CutTag[]).map((t) => {
      const c = changes.find((x) => x.key === t.key && x.nominalMm === t.lengthMm);
      return c ? { ...t, lengthMm: c.cutMm } : t;
    });
    const cuts = tags.map((t) => t.lengthMm);
    const m = changes.find((c) => tags.some((t) => t.key === c.key))?.markNo ?? '';
    if (consumedMm(cuts, s.kerfMm) > barMm - s.endAllowanceMm) throw new Error(`${m}: the lengthened pieces no longer fit a ${barMm} mm bar – review again`);
    if (minOffcutMm !== null && remnantMm(barMm, p.cuts, s) >= minOffcutMm && remnantMm(barMm, cuts, s) < minOffcutMm)
      throw new Error(`${m}: lengthening would turn a stock offcut (${remnantMm(barMm, p.cuts, s)} mm) into scrap – review again`);
    const scrap = remnantMm(barMm, cuts, s);
    return { ...p, cuts, tags, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) };
  });
  return out;
}

// ------------------------------------------------------------------ schedule, summary, WhatsApp

/** Review runs on working days: not Sunday, not a company holiday (exec_settings CUTTING_REVIEW_HOLIDAYS). */
export function isReviewDay(date: string, holidays: string): { ok: boolean; why: string | null } {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { ok: false, why: 'invalid date' };
  if (d.getUTCDay() === 0) return { ok: false, why: 'Sunday' };
  const list = String(holidays ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
  if (list.includes(date)) return { ok: false, why: 'company holiday' };
  return { ok: true, why: null };
}

/** WhatsApp recipients: valid mobiles, once each, never the sending number ("never message yourself"). */
export function waRecipients(list: string[], fromNumber: string | null | undefined): string[] {
  const from = fromNumber ? waNumber(fromNumber) : null;
  const out: string[] = [];
  for (const x of list) {
    const n = waNumber(x);
    if (!n || n === from || out.includes(n)) continue;
    out.push(n);
  }
  return out;
}

export interface ReviewTotals {
  date: string;
  cards: number;
  bars: number;
  beingCut: number;
  remnant: { cards: number; bars: number; pieces: number; kg: number; /** Rule 295: remnant fills applied automatically. */ applied?: number };
  tolerance: { cards: number; marks: number; kg: number; /** Rule 294: tolerance fills applied automatically. */ applied?: number };
  offcut: { orders: number; pieces: number; kg: number };
  missingTolerance: number;
  requests: number;
  skipped: string[];
}

const dmy = (d: string) => d.split('-').reverse().join('-');
const kgText = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('en-IN')} kg`;

/** WhatsApp / Home summary of a review (kg saved, bars changed, proposals waiting). */
export function reviewSummaryText(t: ReviewTotals, link?: string | null): string {
  const lines = [
    `Ceebuild – 6 am cutting review ${dmy(t.date)}`,
    `Cards reviewed ${t.cards} (${t.bars} bars)${t.beingCut ? `; being cut, left as is: ${t.beingCut}` : ''}`,
    `Remnant fill: ${t.remnant.bars} bar(s) on ${t.remnant.cards} card(s), ${t.remnant.pieces} pcs, ${kgText(t.remnant.kg)} saved${t.remnant.applied ? ` (applied automatically on ${t.remnant.applied} card(s))` : ''}`,
    `Drawing tolerance: ${t.tolerance.marks} mark(s) on ${t.tolerance.cards} card(s), ${kgText(t.tolerance.kg)} billable gained${t.tolerance.applied ? ` (applied automatically on ${t.tolerance.applied} card(s))` : ''}`,
    `Free offcuts: ${t.offcut.pieces} pcs for ${t.offcut.orders} order(s), ${kgText(t.offcut.kg)}`,
  ];
  if (t.missingTolerance) lines.push(`Marks without drawing tolerance: ${t.missingTolerance}`);
  lines.push(t.requests ? `Approvals waiting for Puja: ${t.requests}${link ? ` – ${link}` : ''}` : 'Nothing to approve.');
  if (t.skipped.length) lines.push(`Not raised: ${t.skipped.slice(0, 3).join('; ')}${t.skipped.length > 3 ? ' …' : ''}`);
  return lines.join('\n');
}

/** Card line note shown on the job card / cutting sheet for pieces added by the review. */
export const addedNote = (requestId: number | string) => `Added by 6 am cutting review (request #${requestId})`;
/** Card line note for a tolerance fill: nominal -> cut, tolerance used and its drawing. */
export const toleranceNote = (r: { nominalMm: number; cutMm: number; extraMm: number; text: string }, requestId: number | string) =>
  `Drawing tolerance fill: nominal ${r.nominalMm} → cut ${r.cutMm} mm (+${r.extraMm} mm, ${r.text}) – 6 am review #${requestId}`;
