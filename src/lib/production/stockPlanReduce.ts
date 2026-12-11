// Stock first – uncut plan reduced when stock covers an order's mark (Puja 10-12-2026: "Mapping of order to stock and
// uncut production plan also to be removed if stock available"). Pure arithmetic – tests/stockPlanReduce.test.ts; the
// data side is src/modules/production/server/stockPlanReduce.ts (approval hook, daily job stock-first-plan, Maintenance
// job STOCK_FIRST_1012) and the galvanised parts job ABS_PARTS_REUSE_0912 uses the same functions.
//  - Three layers of the plan come down by the pieces taken from stock, each on its own: cutting job lines
//    (production_job_lines), daily-plan card lines (production_card_line + card_operation + production_card.pieces)
//    and Draft RM indent lines. Never below what is already cut / entered on a line; a line at 0 is closed ("covered
//    from stock"), never deleted.
//  - Issued indent lines / lines on a PO are never changed: "indent already issued – excess N pcs / kg" for Puja /
//    Purchase.
//  - Cut pieces / finished / galvanised parts (PIECE) need no cutting: jobs, cards and indent come down. Bars / offcuts
//    reserved to the order (BAR) are still cut from the reserved bar: only plan lines on material to come (NEW_RM jobs)
//    and the Draft indent come down.
import { markKey } from '@/lib/factory/readyParts';
import { barKg, barsToBuy } from '@/lib/rm/stockToIndents';

/** edit_logs field names of the per-cover marker (table stock_allocations / approval_requests, record = its id). */
export const COVER_DONE = 'plan_reduced';
export const COVER_FAILED = 'plan_reduce_failed';
export const COVER_UNDONE = 'plan_reduce_undone';
export const COVER_FIELDS = [COVER_DONE, COVER_FAILED, COVER_UNDONE] as const;
export const STOCK_FIRST_JOB = 'STOCK_FIRST_1012';
export const COVERED_TEXT = 'covered from stock';

/** PIECE = cut piece / finished part / galvanised part (no cutting left); BAR = bars / offcut reserved (cut from it). */
export type CoverKind = 'PIECE' | 'BAR';
export const coverKindOf = (sourceKind: string): CoverKind => (sourceKind === 'CUT_PIECE' ? 'PIECE' : 'BAR');

/** "A12" = stock_allocations #12, "R34" = stock-assign request #34 (bars reserved to the order). */
export const coverRef = (table: 'stock_allocations' | 'approval_requests', id: number) => `${table === 'stock_allocations' ? 'A' : 'R'}${id}`;
export const coverLabel = (table: 'stock_allocations' | 'approval_requests', id: number) => (table === 'stock_allocations' ? `allocation #${id}` : `stock assign #${id}`);

/** Note written on a reduced card / indent line: "[FROM STOCK #A12 B2 −5]" (parsed back by takenFromNote). */
export const coverNote = (ref: string, mark: string, n: number) => `[FROM STOCK #${ref} ${String(mark).trim().replace(/\s+/g, '_')} −${n}]`;
/** edit_logs new value: "7 – covered from stock – allocation #12 (B2 −3)". */
export const coverLogText = (newValue: number | string, label: string, mark: string, n: number) => `${newValue} – ${COVERED_TEXT} – ${label} (${mark} −${n})`;

/**
 * Rule 235 extended (Puja 11-12-2026, OZ26826-003): the BOM qty per mark (markKey) a cover's excess is checked against =
 * BOM less the pieces supplied without a cutting entry (`beyond`, keyed `${orderId}|${MARK}` – suppliedBeyondCut), never
 * below 0; null (BOM qty unknown) stays null. Nothing supplied = the BOM as it is.
 */
export function bomLessSupplied(bom: Map<string, number | null>, beyond: Map<string, number>): Map<string, number | null> {
  const out = new Map(bom);
  for (const [k, n] of beyond) {
    const mk = markKey(k.slice(k.indexOf('|') + 1));
    const q = out.get(mk);
    if (q === undefined || q === null || !(n > 0)) continue;
    out.set(mk, Math.max(0, q - n));
  }
  return out;
}

// ------------------------------------------------------------------ cutting job lines

export interface PlannedLine {
  id: number;
  /** Job / card no. for the report. */
  ref: string;
  planned: number;
  /** Pieces already cut / entered on the line – never gone below. */
  floor: number;
  /** Named by Puja (reduced first). */
  preferred?: boolean;
}

/** Planned quantities reduced by `pcs` in total: Puja's named lines first, then in the order given; never below the floor. */
export function reducePlanned(lines: PlannedLine[], pcs: number): { changes: { id: number; ref: string; oldPlanned: number; newPlanned: number; floor: number }[]; left: number } {
  let left = Math.max(0, Math.floor(pcs));
  const order = [...lines.filter((l) => l.preferred), ...lines.filter((l) => !l.preferred)];
  const changes: { id: number; ref: string; oldPlanned: number; newPlanned: number; floor: number }[] = [];
  for (const l of order) {
    if (left <= 0) break;
    const room = Math.max(0, l.planned - Math.max(0, l.floor));
    const n = Math.min(room, left);
    if (n <= 0) continue;
    left -= n;
    changes.push({ id: l.id, ref: l.ref, oldPlanned: l.planned, newPlanned: l.planned - n, floor: l.floor });
  }
  return { changes, left };
}

/** Job line sources: material still to come first (saves buying), then received lots, then store bars. */
const SOURCE_ORDER: Record<string, number> = { NEW_RM: 0, RECEIPT: 1, STOCK: 2 };
export interface JobLineIn {
  id: number;
  jobNo: string;
  sourceType: string;
  planned: number;
  cut: number;
  createdAt: Date;
}
/**
 * Which job lines a cover may take off: made before the approval (later ones were planned without the pieces); PIECE =
 * any source, BAR = NEW_RM only (the reserved bar is still cut). Order: preferred jobs, NEW_RM → RECEIPT → STOCK, newest first.
 */
export function jobCandidates(lines: JobLineIn[], kind: CoverKind, before: Date, preferredJobs: string[] = []): PlannedLine[] {
  const pref = new Set(preferredJobs.map((j) => j.trim().toUpperCase()));
  return lines
    .filter((l) => l.createdAt.getTime() < before.getTime() && (kind === 'PIECE' || l.sourceType === 'NEW_RM'))
    .sort((a, b) => (SOURCE_ORDER[a.sourceType] ?? 3) - (SOURCE_ORDER[b.sourceType] ?? 3) || b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
    .map((l) => ({ id: l.id, ref: l.jobNo, planned: l.planned, floor: l.cut, preferred: pref.has(l.jobNo.trim().toUpperCase()) }));
}

/**
 * A reduced job line is never put on hold (Puja 10-12-2026): the galvanised parts job used to write its note
 * "[ABS_PARTS_REUSE_0912 #req −n] galvanised parts from store" into production_job_lines.hold_reason, which blocks
 * booking. Returns the hold without those notes (null = no hold left), the notes taken out and their request nos.
 */
export function stripAbsHoldNote(hold: string | null | undefined): { hold: string | null; notes: string[]; reqs: number[] } {
  const re = /\[ABS_PARTS_REUSE_0912 #(\d+) [−-]\d+\] galvanised parts from store( covered from stock)?/g;
  const t = String(hold ?? '');
  const notes = [...t.matchAll(re)].map((m) => m[0]);
  const reqs = [...new Set([...t.matchAll(re)].map((m) => Number(m[1])))];
  const rest = t
    .replace(re, '')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' | ');
  return { hold: rest || null, notes, reqs };
}

// ------------------------------------------------------------------ daily-plan cards

export interface CardLineIn {
  id: number;
  cardId: number;
  cardNo: string;
  planned: number;
  /** Most pieces entered at any operation of the line (never gone below). */
  made: number;
  /** Operations of the line's route (process_route op); empty = the card's first operation. */
  ops: string[];
  unitKg: number | null;
}
export interface CardOpIn {
  id: number;
  cardId: number;
  operation: string;
  sequence: number;
  planned: number;
  plannedKg: number | null;
  /** Pieces entered at this operation on the card (all its lines / orders). */
  done: number;
}
export interface CardReduction {
  lines: { id: number; cardId: number; cardNo: string; oldPlanned: number; newPlanned: number; made: number; closed: boolean }[];
  ops: { id: number; cardId: number; operation: string; oldPlanned: number; newPlanned: number; oldKg: number | null; newKg: number | null }[];
  cards: { cardId: number; cardNo: string; minus: number }[];
  left: number;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Card lines of ONE order + mark reduced by `pcs` (lines in the order given, never below made). A card may carry other
 * orders' lines (combined card): only this line comes down, and the card's operations at the line's route by the same
 * pieces – never below what was entered at that operation on the card; card pieces by the same total.
 */
export function planCardReduction(lines: CardLineIn[], ops: CardOpIn[], pcs: number): CardReduction {
  const r = reducePlanned(
    lines.map((l) => ({ id: l.id, ref: l.cardNo, planned: l.planned, floor: Math.max(0, l.made) })),
    pcs,
  );
  const cur = new Map(ops.map((o) => [o.id, { planned: o.planned, kg: o.plannedKg }]));
  const opOut = new Map<number, CardReduction['ops'][number]>();
  const cardMinus = new Map<number, { cardNo: string; minus: number }>();
  const lineOut: CardReduction['lines'] = [];
  for (const c of r.changes) {
    const l = lines.find((x) => x.id === c.id)!;
    const n = c.oldPlanned - c.newPlanned;
    lineOut.push({ id: l.id, cardId: l.cardId, cardNo: l.cardNo, oldPlanned: c.oldPlanned, newPlanned: c.newPlanned, made: l.made, closed: c.newPlanned === 0 });
    const cm = cardMinus.get(l.cardId) ?? { cardNo: l.cardNo, minus: 0 };
    cm.minus += n;
    cardMinus.set(l.cardId, cm);
    const mine = ops.filter((o) => o.cardId === l.cardId);
    const want = new Set(l.ops.map((o) => o.toUpperCase()));
    const first = [...mine].sort((a, b) => a.sequence - b.sequence)[0];
    const hit = want.size ? mine.filter((o) => want.has(o.operation.toUpperCase())) : first ? [first] : [];
    for (const o of hit) {
      const now = cur.get(o.id)!;
      const np = Math.max(Math.max(0, o.done), now.planned - n);
      const cut = now.planned - np;
      if (cut <= 0) continue;
      const nk = now.kg === null || !(l.unitKg && l.unitKg > 0) ? now.kg : Math.max(0, r3(now.kg - l.unitKg * cut));
      const prev = opOut.get(o.id);
      opOut.set(o.id, { id: o.id, cardId: o.cardId, operation: o.operation, oldPlanned: prev?.oldPlanned ?? o.planned, newPlanned: np, oldKg: prev ? prev.oldKg : o.plannedKg, newKg: nk });
      cur.set(o.id, { planned: np, kg: nk });
    }
  }
  return { lines: lineOut, ops: [...opOut.values()], cards: [...cardMinus.entries()].map(([cardId, v]) => ({ cardId, cardNo: v.cardNo, minus: v.minus })), left: r.left };
}

// ------------------------------------------------------------------ RM indent lines

export interface IndentLineIn {
  id: number;
  indentNo: string;
  /** DRAFT | ISSUED */
  status: string;
  orderedToKind: string;
  /** PO / receipt basis when (part of) the line is on a PO or received; null = not ordered. */
  onPo: string | null;
  bars: number;
  bufferBars: number;
  barLengthMm: number;
  kgPerM: number | null;
  wtKg: number;
  pieces: { markNo: string; lengthMm: number; pcs: number }[];
  /** Pieces already taken off this line for stock (any mark), from its notes (takenFromNote). */
  taken: Map<string, number>;
}
export interface CutSet {
  kerfMm: number;
  endAllowanceMm: number;
  nestPlusMm?: number;
}
export interface IndentReduction {
  /** Draft lines: bars / kg after the take (bars may stay the same – the note still records the take). */
  changes: { id: number; indentNo: string; take: number; oldBars: number; newBars: number; oldKg: number; newKg: number; toStock: boolean }[];
  /** Issued / on a PO: not changed – excess for Puja / Purchase. */
  excess: { id: number; indentNo: string; take: number; kg: number | null; why: string }[];
  /** Already From stock: nothing to change. */
  same: { id: number; indentNo: string; take: number; why: string }[];
  left: number;
}

/** Pieces of `mark` taken off the line before, from "[FROM STOCK #A12 B2 −5]" and the galvanised-parts job's notes. */
export function takenFromNote(note: string | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  const add = (mark: string, n: number) => out.set(markKey(mark), (out.get(markKey(mark)) ?? 0) + (Number(n) || 0));
  const t = String(note ?? '');
  for (const m of t.matchAll(/\[FROM STOCK #[AR]\d+ (\S+) [−-](\d+)\]/g)) add(m[1].replace(/_/g, ' '), Number(m[2]));
  for (const m of t.matchAll(/\[ABS_PARTS_REUSE_0912 #\d+ [−-](\d+)\] galvanised parts from store \(([^)]+)\)/g)) add(m[2], Number(m[1]));
  return out;
}

/** Bars / kg of a Draft line after taking `take` pcs of `mark` (on top of what its notes already took). */
export function indentLineAfterTake(l: IndentLineIn, mark: string, take: number, cut: CutSet): { newBars: number; newKg: number; toStock: boolean } {
  const left = new Map(l.taken);
  left.set(markKey(mark), (left.get(markKey(mark)) ?? 0) + Math.max(0, take));
  const bal = l.pieces.map((p) => {
    const k = markKey(p.markNo);
    const n = Math.min(p.pcs, left.get(k) ?? 0);
    left.set(k, (left.get(k) ?? 0) - n);
    return { markNo: p.markNo, lengthMm: p.lengthMm, qty: p.pcs - n };
  });
  const newBars = Math.min(l.bars, barsToBuy(bal, l.barLengthMm, cut));
  const newKg = newBars === l.bars ? l.wtKg : newBars === 0 ? 0 : (barKg(newBars + l.bufferBars, l.barLengthMm, l.kgPerM) ?? l.wtKg);
  return { newBars, newKg, toStock: newBars === 0 };
}

/** Open pieces of `mark` still on the line (its pieces less what was taken before). */
export const indentMarkOpen = (l: IndentLineIn, mark: string) => Math.max(0, l.pieces.filter((p) => markKey(p.markNo) === markKey(mark)).reduce((a, p) => a + p.pcs, 0) - (l.taken.get(markKey(mark)) ?? 0));

/**
 * `pcs` of `mark` taken off the order's indent lines: Draft lines not on a PO first (bars re-nested on the pieces left),
 * then issued / PO lines (excess listed, never changed); a line already From stock is left alone.
 */
export function planIndentReduction(lines: IndentLineIn[], mark: string, pcs: number, cut: CutSet): IndentReduction {
  const out: IndentReduction = { changes: [], excess: [], same: [], left: Math.max(0, Math.floor(pcs)) };
  const reducible = (l: IndentLineIn) => l.status === 'DRAFT' && !l.onPo && l.orderedToKind !== 'STOCK';
  const ordered = [...lines].sort((a, b) => Number(reducible(b)) - Number(reducible(a)) || a.id - b.id);
  for (const l of ordered) {
    if (out.left <= 0) break;
    const take = Math.min(out.left, indentMarkOpen(l, mark));
    if (take <= 0) continue;
    out.left -= take;
    if (reducible(l)) {
      const a = indentLineAfterTake(l, mark, take, cut);
      out.changes.push({ id: l.id, indentNo: l.indentNo, take, oldBars: l.bars, newBars: a.newBars, oldKg: l.wtKg, newKg: a.newKg, toStock: a.toStock });
      continue;
    }
    if (l.orderedToKind === 'STOCK' && l.status === 'DRAFT' && !l.onPo) {
      out.same.push({ id: l.id, indentNo: l.indentNo, take, why: 'line already From stock – nothing to change' });
      continue;
    }
    const len = l.pieces.find((p) => markKey(p.markNo) === markKey(mark))?.lengthMm ?? 0;
    const kg = l.kgPerM && len ? r3((l.kgPerM * len * take) / 1000) : null;
    out.excess.push({ id: l.id, indentNo: l.indentNo, take, kg, why: l.status === 'ISSUED' ? 'indent already issued' : `on a PO (${l.onPo})` });
  }
  return out;
}

/** "indent already issued – excess 4 pcs / 12.5 kg" */
export const excessText = (e: { take: number; kg: number | null; why: string }) => `${e.why} – excess ${e.take} pcs${e.kg !== null ? ` / ${e.kg} kg` : ''}`;

// ------------------------------------------------------------------ visibility (order page production tab, stock pages)

export interface MarkCoverView {
  mark: string;
  fromStockPcs: number;
  items: { ref: string; source: string; pcs: number; status: string; approvedBy: string | null; approvedOn: string | null; plan: string }[];
  /** Uncut on cutting jobs (planned − cut) and on open cards (planned − entered). */
  jobsLeft: number;
  cardsLeft: number;
}
export interface OrderCoverView {
  orderId: number;
  marks: MarkCoverView[];
  excess: { indent: string; text: string; at: string | null }[];
}

// ------------------------------------------------------------------ Maintenance job STOCK_FIRST_1012 – proposal sheets

/** Scrap of one proposed allocation: leftover per bar (bars / offcuts) or per piece (cut pieces), kg and % of the source. */
export function proposalScrap(a: { sourceKind: string; sourceLengthMm: number; cutLengthMm: number; bars: number; pcs: number; leftoverMm: number; kg: number | null }): { scrapMm: number; scrapKg: number | null; scrapPct: number } {
  const per = Math.max(0, a.leftoverMm);
  const units = a.sourceKind === 'CUT_PIECE' ? a.pcs : a.bars;
  const scrapMm = per * units;
  const kgpm = a.kg !== null && a.pcs > 0 && a.cutLengthMm > 0 ? a.kg / a.pcs / (a.cutLengthMm / 1000) : null;
  const scrapKg = kgpm !== null ? r3((kgpm * scrapMm) / 1000) : null;
  const scrapPct = a.sourceLengthMm > 0 ? Math.round((per / a.sourceLengthMm) * 1000) / 10 : 0;
  return { scrapMm, scrapKg, scrapPct };
}

export interface NeedIn {
  orderId: number;
  poNumber: string;
  markNo: string;
  sectionKey: string;
  grade: string | null;
  cutLengthMm: number;
  openPcs: number;
}
export interface SourceIn {
  kind: string;
  sectionKey: string;
  grade: string | null;
  lengthMm: number;
  nos: number;
  markNo?: string | null;
  use?: string;
}

/** Why an open mark got no (or not all) stock – plain words for the "Not matched" sheet. */
export function whyNotMatched(need: NeedIn, got: number, sources: SourceIn[], s: { allowanceMm: number; sameGrade: boolean }, takenBy: string[]): string {
  if (got >= need.openPcs) return 'covered';
  const part = got > 0 ? `${got} of ${need.openPcs} pcs from stock; rest: ` : '';
  const sec = sources.filter((x) => x.sectionKey === need.sectionKey && x.use !== 'HOLD' && x.nos > 0);
  if (!sec.length) return `${part}no free stock of this section`;
  const usable = sec.filter((x) => x.use !== 'SAME_MARK' || (markKey(x.markNo) === markKey(need.markNo) && x.lengthMm === need.cutLengthMm));
  if (!usable.length) return `${part}only finished / galvanised parts of other marks in stock (never re-cut)`;
  const grade = s.sameGrade && need.grade ? usable.filter((x) => !x.grade || x.grade.trim().toUpperCase() === need.grade!.trim().toUpperCase()) : usable;
  if (!grade.length) return `${part}free stock of the section is of another grade (${[...new Set(usable.map((x) => x.grade).filter(Boolean))].join(', ')})`;
  const longest = Math.max(...grade.map((x) => x.lengthMm));
  if (longest < need.cutLengthMm + s.allowanceMm && !grade.some((x) => x.lengthMm === need.cutLengthMm)) return `${part}free stock too short (longest ${longest} mm < cut ${need.cutLengthMm} mm + ${s.allowanceMm} mm allowance)`;
  return `${part}matching stock taken by orders of higher priority / earlier due${takenBy.length ? ` (${[...new Set(takenBy)].join(', ')})` : ''}`;
}
