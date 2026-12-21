// Stage entry redesign (backlog 3.4, one job over Puja's four briefs of 08-12-2026 + her 09-12-2026 "entries under their
// own line"): the rules of the bar card → mark-wise line item flow, pure and client-safe. Tests in tests/stageFlow.test.ts.
//
//  - Order-wise proportional booking: pieces of a combined bar card are booked to its order · marks by the card's split
//    (planned pcs per mark), never more than planned per mark (proportionalSplit / piecesFromBars).
//  - "Bar card → orders split" check: pieces booked per order vs the plan, flagged when a mark is over its plan or the
//    pieces of one cut length shared by several orders are not booked by the card's split (cardSplitCheck).
//  - Re-booking of older cutting entries of combined cards (Maintenance STAGE_REBOOK_1012) by the same rule; pieces a
//    later stage already took stay on their line (rebookGroup).
//  - Stage readiness: a stage takes only pieces done at the previous stage of the mark's own route (stageReady); the
//    galvanising OUT list takes only pieces cleared by hold point 4.1 (galvGate).
//  - Completed rows: a row finished today stays in its place marked Done (Puja 09-12-2026, entries under their own line),
//    rows finished on the days before move to the collapsed "Completed – last 7 days" section (stageBuckets).
//  - Undo of the last entry of a line: same day, the maker or Admin, only when no later stage took its pieces (undoCheck).
//  - Stage tests: the QA check lines of the stage (qa_check_lines) as a reading grid on "+ Entry" (stageTests / evaluateTests).

import { boundsOf, OPERATION_STAGE, parsePair, type CheckLine } from '../qa/limits';
import { CUT_STAGES } from '../planning/prodStages';

const r1 = (n: number) => Math.round(n * 10) / 10;
const whole = (n: unknown) => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? v : 0;
};

// ------------------------------------------------------------------ proportional split

export interface SplitLine {
  key: string;
  /** Weight of the split = planned pcs of the mark on the card. */
  weight: number;
  /** Never more than this (planned / balance of the mark). */
  max: number;
  /** Never less than this (pieces a later stage already took). Default 0. */
  min?: number;
}

/**
 * Split `total` whole pieces over lines in proportion to their weight, each between its min and max, by sequential
 * apportionment (Sainte-Laguë: the next piece goes to the line furthest behind its share; ties = larger weight, then
 * input order). A total equal to the weights gives every line exactly its weight. Pieces that fit no line (every line
 * at its max) are `left`; `short` = pieces missing to give every line its min.
 */
export function proportionalSplit(total: number, lines: readonly SplitLine[]): { pcs: Map<string, number>; left: number; short: number } {
  const t = whole(total);
  const mins = lines.map((l) => whole(l.min));
  const maxs = lines.map((l, i) => Math.max(mins[i], whole(l.max)));
  const ws = lines.map((l) => (Number.isFinite(l.weight) && l.weight > 0 ? l.weight : 0));
  const x = [...mins];
  const sumMin = mins.reduce((a, b) => a + b, 0);
  const pcs = () => new Map(lines.map((l, i) => [l.key, x[i]]));
  if (sumMin >= t) return { pcs: pcs(), left: 0, short: sumMin - t };
  let rest = t - sumMin;
  const anyWeight = ws.some((w, i) => w > 0 && maxs[i] > x[i]);
  while (rest > 0) {
    let best = -1;
    let bestQ = Infinity;
    for (let i = 0; i < lines.length; i++) {
      if (x[i] >= maxs[i]) continue;
      const w = anyWeight ? ws[i] : 1;
      if (!(w > 0)) continue;
      const q = (x[i] + 0.5) / w;
      if (q < bestQ - 1e-12 || (Math.abs(q - bestQ) <= 1e-12 && best >= 0 && w > (anyWeight ? ws[best] : 1))) {
        best = i;
        bestQ = q;
      }
    }
    if (best < 0) break;
    x[best]++;
    rest--;
  }
  return { pcs: pcs(), left: rest, short: 0 };
}

export interface CardSplitIn {
  key: string;
  planned: number;
  /** Pieces still open at this stage (planned − made). */
  balance: number;
}

/**
 * Pieces of `bars` bars cut on a bar card, booked to its order · marks by the card's split: total = bars × the card's
 * planned pieces per bar (rounded), split in proportion to the planned pcs, each mark ≤ its balance (never more than
 * planned). Pieces above every mark's balance are `left` (refused by the save).
 */
export function piecesFromBars(bars: number, card: { plannedBars: number; lines: readonly CardSplitIn[] }): { total: number; perBar: number; pcs: Map<string, number>; left: number } | null {
  const planned = card.lines.reduce((t, l) => t + Math.max(0, l.planned), 0);
  if (!(card.plannedBars > 0) || !(planned > 0) || !(bars > 0)) return null;
  const perBar = planned / card.plannedBars;
  const total = Math.round(bars * perBar);
  const s = proportionalSplit(
    total,
    card.lines.map((l) => ({ key: l.key, weight: Math.max(0, l.planned), max: Math.max(0, l.balance) })),
  );
  return { total, perBar: Math.round(perBar * 1000) / 1000, pcs: s.pcs, left: s.left };
}

// ------------------------------------------------------------------ "Bar card → orders split" check

export interface CardSplitLine {
  key: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  planned: number;
  /** Pieces booked at the cutting stage. */
  booked: number;
}

export type CardSplitStatus = 'OK' | 'OVER PLAN' | 'OFF SPLIT';

export interface CardSplitOrder {
  orderId: number;
  poNumber: string;
  planned: number;
  booked: number;
  /** Pieces this order should hold by the card's split of the pieces booked (same-length groups). */
  bySplit: number;
  overPlan: number;
}

export interface CardSplitResult {
  status: CardSplitStatus;
  orders: CardSplitOrder[];
  lines: (CardSplitLine & { bySplit: number })[];
  flags: string[];
}

/**
 * Pieces booked per order vs the card plan. OVER PLAN = a mark holds more than planned; OFF SPLIT = the pieces of one cut
 * length shared by marks of several orders are not booked by the card's split (more than 1 pc off on a mark). Pieces of
 * different lengths are different pieces – only same-length groups are compared with the split.
 */
export function cardSplitCheck(lines: readonly CardSplitLine[], tolPcs = 1): CardSplitResult {
  const bySplit = new Map<string, number>(lines.map((l) => [l.key, Math.max(0, l.booked)]));
  const flags: string[] = [];
  const groups = new Map<number, CardSplitLine[]>();
  for (const l of lines) groups.set(l.lengthMm, [...(groups.get(l.lengthMm) ?? []), l]);
  let off = false;
  for (const [len, g] of groups) {
    if (g.length < 2 || new Set(g.map((l) => l.orderId)).size < 2) continue;
    // Same rule as the re-booking: split by the plan, pieces above the group's plan stay where they were booked.
    const s = rebookGroup(g.map((l) => ({ key: l.key, planned: l.planned, cut: l.booked, taken: 0 })));
    for (const x of s.lines) bySplit.set(x.key, x.new);
    const wrong = g.filter((l) => Math.abs(Math.max(0, l.booked) - (bySplit.get(l.key) ?? 0)) > tolPcs);
    if (wrong.length) {
      off = true;
      flags.push(`${len} mm: ${wrong.map((l) => `${l.poNumber} ${l.markNo} booked ${l.booked}, by the split ${bySplit.get(l.key)}`).join('; ')}`);
    }
  }
  const over = lines.filter((l) => l.booked > l.planned);
  for (const l of over) flags.unshift(`${l.poNumber} ${l.markNo}: ${l.booked} booked against ${l.planned} planned`);
  const orders = new Map<number, CardSplitOrder>();
  for (const l of lines) {
    const o = orders.get(l.orderId) ?? { orderId: l.orderId, poNumber: l.poNumber, planned: 0, booked: 0, bySplit: 0, overPlan: 0 };
    o.planned += Math.max(0, l.planned);
    o.booked += Math.max(0, l.booked);
    o.bySplit += bySplit.get(l.key) ?? 0;
    o.overPlan += Math.max(0, l.booked - l.planned);
    orders.set(l.orderId, o);
  }
  return {
    status: over.length ? 'OVER PLAN' : off ? 'OFF SPLIT' : 'OK',
    orders: [...orders.values()],
    lines: lines.map((l) => ({ ...l, bySplit: bySplit.get(l.key) ?? 0 })),
    flags,
  };
}

/** Short text of the check for the card row, e.g. "PO-A 320/321 · PO-B 112/112 ✓". */
export function cardSplitText(r: CardSplitResult): string {
  const parts = r.orders.map((o) => `${o.poNumber} ${o.booked}/${o.planned}`);
  return `${parts.join(' · ')}${r.status === 'OK' ? ' ✓' : ` – ${r.status.toLowerCase()}`}`;
}

// ------------------------------------------------------------------ re-booking of older entries

export interface RebookLine {
  key: string;
  planned: number;
  /** Pieces booked at the cutting stage now. */
  cut: number;
  /** Pieces the next stage of the line's route already took (they stay on the line). */
  taken: number;
}

export interface RebookResult {
  status: 'OK' | 'REBOOK';
  lines: { key: string; old: number; new: number; delta: number; note: string }[];
  /** Pieces moved between lines (sum of the positive deltas). */
  moved: number;
}

/**
 * Re-book the cutting pieces of one cut length on a combined card by the card's split (same rule as the live entry): the
 * group's pieces are split in proportion to the planned pcs, never more than planned per mark; pieces a later stage
 * already took stay on their line (min); pieces above the whole group's plan stay on the lines that hold them.
 */
export function rebookGroup(lines: readonly RebookLine[]): RebookResult {
  const cut = lines.map((l) => Math.max(0, Math.floor(l.cut)));
  const total = cut.reduce((a, b) => a + b, 0);
  const min = lines.map((l, i) => Math.min(cut[i], Math.max(0, Math.floor(l.taken))));
  const max = lines.map((l, i) => Math.max(min[i], Math.max(0, Math.floor(l.planned))));
  const s = proportionalSplit(total, lines.map((l, i) => ({ key: l.key, weight: Math.max(0, l.planned), min: min[i], max: max[i] })));
  const next = lines.map((l) => s.pcs.get(l.key) ?? 0);
  if (s.left > 0) {
    // Over the group's plan: the surplus stays where it was booked (in proportion to each line's surplus).
    const extra = proportionalSplit(s.left, lines.map((l, i) => ({ key: l.key, weight: Math.max(0, cut[i] - max[i]), max: Math.max(0, cut[i] - max[i]) })));
    lines.forEach((l, i) => (next[i] += extra.pcs.get(l.key) ?? 0));
  }
  const out = lines.map((l, i) => {
    const delta = next[i] - cut[i];
    const notes: string[] = [];
    if (min[i] > 0 && next[i] === min[i] && delta === 0 && cut[i] > 0) notes.push(`kept – ${min[i]} pcs already at the next stage`);
    if (l.taken > cut[i]) notes.push(`next stage has ${l.taken} pcs, more than cut (${cut[i]}) – check the entries`);
    if (next[i] > Math.max(0, l.planned)) notes.push(`over plan by ${next[i] - Math.max(0, l.planned)} pcs (kept)`);
    return { key: l.key, old: cut[i], new: next[i], delta, note: notes.join('; ') };
  });
  const moved = out.reduce((t, x) => t + Math.max(0, x.delta), 0);
  return { status: moved > 0 ? 'REBOOK' : 'OK', lines: out, moved };
}

// ------------------------------------------------------------------ stage readiness / 4.1

/**
 * Pieces a line item may take at a stage of its own route: cutting = planned − made; a later stage = pieces done at the
 * previous stage of the route (pieces of an entry waiting for delete approval held back) − made here, never above plan.
 * A stage not on the route takes nothing (the mark skips it).
 */
export function stageReady(i: { route: readonly string[]; op: string; planned: number; made: Record<string, number>; held?: number }): { ready: number; prevOp: string | null; onRoute: boolean } {
  const idx = i.route.indexOf(i.op);
  if (idx < 0) return { ready: 0, prevOp: null, onRoute: false };
  const here = Math.max(0, i.made[i.op] ?? 0);
  if (idx === 0) return { ready: Math.max(0, i.planned - here), prevOp: null, onRoute: true };
  const prevOp = i.route[idx - 1];
  const prev = Math.max(0, (i.made[prevOp] ?? 0) - Math.max(0, i.held ?? 0));
  return { ready: Math.max(0, Math.min(prev, i.planned) - here), prevOp, onRoute: true };
}

/** Is this operation the cutting stage? */
export const isCutOp = (op: string) => CUT_STAGES.includes(String(op).toUpperCase());

export interface GalvGateIn {
  /** Pieces done at the mark's last in-house stage less pieces already sent OUT. */
  readyOut: number;
  /** The order has a QAP with checkpoint 4.1 (no QAP / QAP not required = no gate). */
  gate: boolean;
  /** Order-level 4.1 release recorded (releases everything). */
  orderReleased: boolean;
  /** Pieces of the mark released at 4.1 (all fab-lot releases) and already sent OUT. */
  released: number;
  sent: number;
}

/** Hold point 4.1 before galvanising: pieces of a mark that may go OUT now (clear) and pieces waiting for the release. */
export function galvGate(i: GalvGateIn): { clear: number; waiting: number; label: string } {
  const ready = Math.max(0, Math.floor(i.readyOut));
  if (!ready) return { clear: 0, waiting: 0, label: 'Nothing ready' };
  if (!i.gate) return { clear: ready, waiting: 0, label: 'No 4.1 hold point (no QAP)' };
  if (i.orderReleased) return { clear: ready, waiting: 0, label: '4.1 released (order)' };
  const left = Math.max(0, Math.floor(i.released) - Math.floor(i.sent));
  const clear = Math.min(ready, left);
  const waiting = ready - clear;
  return { clear, waiting, label: waiting ? `Waiting 4.1 – ${waiting} pcs${clear ? ` (${clear} released)` : ''}` : '4.1 released' };
}

// ------------------------------------------------------------------ completed rows

const dayNo = (ymd: string) => Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000);

/**
 * Active list vs the collapsed "Completed – last N days" section. Open rows (balance > 0) and rows finished TODAY stay in
 * the list in their place (marked Done, their entries under them – Puja 09-12-2026); rows finished on the N days before
 * go to Completed; older finished rows drop out. `doneDay` = IST day of the row's last entry at this stage.
 */
export function stageBuckets<T>(rows: readonly T[], f: (r: T) => { balance: number; doneDay: string | null }, today: string, days = 7): { active: T[]; completed: T[] } {
  const active: T[] = [];
  const completed: T[] = [];
  const t = dayNo(today);
  for (const r of rows) {
    const { balance, doneDay } = f(r);
    if (balance > 0) active.push(r);
    else if (!doneDay || doneDay >= today) active.push(r);
    else if (t - dayNo(doneDay) <= days) completed.push(r);
  }
  return { active, completed };
}

/** IST calendar day of a timestamp. */
export const istDay = (d: Date | string) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

// ------------------------------------------------------------------ undo of the last entry

/** Remark start of the correction entries of the re-booking job (never undone from the screen). */
export const REBOOK_TAG = 'Re-book STAGE_REBOOK_1012';

/**
 * What moved at a stage on one day (Puja 08-12-2026, Stage entry redesign – Factory summary): bar cards cut = cards with
 * an entry, line items moved = order · mark lines with an entry. Reversed entries (0 / minus) and the correction
 * entries of the re-booking job are not work of the day.
 */
export function dayMoved(entries: readonly { cardId: number | null; cardLineId: number | null; qty: number; remark?: string | null }[]): { cards: number; lines: number; pcs: number } {
  const real = entries.filter((e) => e.qty > 0 && !(e.remark ?? '').startsWith(REBOOK_TAG));
  const distinct = (xs: (number | null)[]) => new Set(xs.filter((x) => x != null)).size;
  return { cards: distinct(real.map((e) => e.cardId)), lines: distinct(real.map((e) => e.cardLineId)), pcs: real.reduce((t, e) => t + e.qty, 0) };
}

export interface UndoIn {
  entry: { id: number; qty: number; enteredById: number | null; enteredDay: string; remark?: string | null; deleted?: boolean };
  /** Id of the last (newest) live entry of the same line + stage. */
  lastId: number | null;
  user: { id: number; isAdmin: boolean };
  today: string;
  /** What uses the entry after it – a later stage that took its pieces ("Punching on card … (12 pcs made from it)"), store bars taken, other requests; null = none. */
  laterUse: string | null;
  /** A delete request of the entry is pending. */
  pendingDelete?: number | null;
}

/** Undo of the last entry of a line (brief 08-12-2026: same day, Admin / the same user; nothing later depends on it). */
export function undoCheck(i: UndoIn): { ok: true } | { ok: false; why: string } {
  const e = i.entry;
  if (e.deleted || !(e.qty > 0)) return { ok: false, why: 'This entry is already removed (or is a correction row).' };
  if (String(e.remark ?? '').startsWith(REBOOK_TAG)) return { ok: false, why: 'This row was re-booked by Maintenance – undo that run instead.' };
  if (i.lastId !== e.id) return { ok: false, why: 'Only the last entry of a line can be undone – undo the newer one first.' };
  if (e.enteredDay !== i.today) return { ok: false, why: 'Undo is for entries made today only – for an older entry use Request delete.' };
  if (!i.user.isAdmin && e.enteredById !== i.user.id) return { ok: false, why: 'Only the person who made the entry or Admin can undo it.' };
  if (i.pendingDelete) return { ok: false, why: `A delete request is pending for this entry (#${i.pendingDelete}) – Admin decides it.` };
  if (i.laterUse) return { ok: false, why: `Cannot undo – used after it: ${i.laterUse}. Undo / correct that first.` };
  return { ok: true };
}

/** Newest entry of a line (highest id) – the only one Undo may take back. */
export const lastEntryId = (entries: readonly { id: number }[] | undefined | null) => (entries?.length ? Math.max(...entries.map((e) => e.id)) : null);

/** Undo button shown on the screen (cheap part of undoCheck; the action checks everything again). */
export const mayShowUndo = (e: { id: number; qty: number; enteredById: number | null; enteredDay: string; remark?: string | null }, lastId: number | null, user: { id: number; isAdmin: boolean }, today: string) =>
  e.qty > 0 && lastId === e.id && e.enteredDay === today && (user.isAdmin || e.enteredById === user.id) && !String(e.remark ?? '').startsWith(REBOOK_TAG);

// ------------------------------------------------------------------ stage tests (QA check lines)

/** Reading columns covered by the sample length of every entry (not asked twice). */
const SAMPLE_KEYS = new Set(['actLength']);

/** QA check lines of an operation's stage (form STAGE, active) shown as the test grid on "+ Entry". */
export function stageTests(lines: readonly CheckLine[], operation: string): CheckLine[] {
  const stage = OPERATION_STAGE[String(operation).toUpperCase()];
  if (!stage) return [];
  return lines.filter((l) => l.active && l.form === 'STAGE' && l.stage === stage && !l.readingKeys.every((k) => SAMPLE_KEYS.has(k)));
}

/** Spec of a check line as printed on the grid, e.g. "req −0 / +1 mm", "min 70 µm", "±2 mm". */
export function testSpec(l: CheckLine): string {
  const u = l.unit ? ` ${l.unit}` : '';
  const pct = l.tolPct ? ' %' : '';
  const parts: string[] = [];
  if (l.tolMinus !== null || l.tolPlus !== null) {
    if (l.tolMinus !== null && l.tolPlus !== null && l.tolMinus === l.tolPlus) parts.push(`±${l.tolMinus}${pct || u} of required`);
    else parts.push(`required ${l.tolMinus !== null ? `−${l.tolMinus}` : ''}${l.tolMinus !== null && l.tolPlus !== null ? ' / ' : ''}${l.tolPlus !== null ? `+${l.tolPlus}` : ' / no upper limit'}${pct || u}`);
  }
  if (l.minValue !== null) parts.push(`min ${l.minValue}${u}`);
  if (l.maxValue !== null) parts.push(`max ${l.maxValue}${u}`);
  return parts.join(', ') || 'no limit';
}

export interface TestRow {
  code: string;
  label: string;
  reading: string;
  value: number | null;
  ref: number | null;
  lo: number | null;
  hi: number | null;
  unit: string | null;
  ok: boolean | null;
}

/**
 * Readings typed on the grid (per check line code; "req / act" or the actual value) against the line's limits: out of
 * limits = Not OK (NCR as a failed sample). A reading without a limit to check (no required value typed) = "–".
 */
export function evaluateTests(lines: readonly CheckLine[], readings: Record<string, unknown>): { rows: TestRow[]; fail: boolean; text: string } {
  const rows: TestRow[] = [];
  for (const l of lines) {
    const reading = String(readings[l.code] ?? '').trim();
    if (!reading) continue;
    const pair = parsePair(reading);
    const n = Number(reading.replace(/,/g, ''));
    const value = pair ? pair.act : Number.isFinite(n) ? n : null;
    const ref = pair ? pair.req : null;
    if (value === null) {
      rows.push({ code: l.code, label: l.label, reading, value: null, ref: null, lo: null, hi: null, unit: l.unit, ok: null });
      continue;
    }
    const { lo, hi } = boundsOf(l, ref);
    const ok = lo === null && hi === null ? null : !((lo !== null && value < lo) || (hi !== null && value > hi));
    rows.push({ code: l.code, label: l.label, reading, value, ref, lo, hi, unit: l.unit, ok });
  }
  const fail = rows.some((r) => r.ok === false);
  const text = rows.length
    ? `Tests: ${rows
        .map((r) => `${r.label} ${r.reading}${r.unit ? ` ${r.unit}` : ''}${r.lo !== null || r.hi !== null ? ` (${r.lo !== null ? r1(r.lo) : '…'}–${r.hi !== null ? r1(r.hi) : '…'})` : ''} ${r.ok === null ? '–' : r.ok ? 'OK' : 'NOT OK'}`)
        .join('; ')}`
    : '';
  return { rows, fail, text };
}
