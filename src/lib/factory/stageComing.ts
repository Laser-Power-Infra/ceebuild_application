// "Coming to <stage>" (Puja 10-12-2026: "When no job is available for welding at the moment, on that stage add one more
// tab: pending / coming to the welding stage, showing what will come"), part of rule 221. Factory › Stage entry: next to
// the stage's line items, every open card line (order · mark) whose route has this stage while its pieces are still at an
// earlier stage – how many passed each earlier stage, where they are now, how many will come. Read-only. The route is the
// card line's route as saved at card generation (edited route > drawing steps > register PROCESS ROUTE > cutting only,
// + WELD_ROUTE_1012 additions). Pure; tests in tests/stageComing.test.ts.

import { CUT_STAGES } from '../planning/prodStages';

/** Past-tense word of a stage ("cut 40 · holed 25"). */
const DONE_WORD: Record<string, string> = {
  CROPPING: 'cut',
  SHEARING: 'cut',
  PUNCHING: 'holed',
  DRILLING: 'drilled',
  NOTCHING: 'notched',
  BENDING: 'bent',
  WELDING: 'welded',
  ANNEALING: 'annealed',
  THREADING: 'threaded',
  NUMBERING: 'marked',
};
/** Short stage name ("at bending 25"). */
const AT_WORD: Record<string, string> = {
  CROPPING: 'cutting',
  SHEARING: 'cutting',
  PUNCHING: 'holing',
  DRILLING: 'drilling',
  NOTCHING: 'notching',
  BENDING: 'bending',
  WELDING: 'welding',
  ANNEALING: 'annealing',
  THREADING: 'threading (outside)',
  NUMBERING: 'marking',
};
export const doneWord = (op: string) => DONE_WORD[op] ?? op.toLowerCase();
export const atWord = (op: string) => AT_WORD[op] ?? op.toLowerCase();

export interface ComingIn {
  /** The card line's route in order, cutting first. */
  route: readonly { op: string; label?: string | null }[];
  /** Pieces made per operation on this card line. */
  made: Record<string, number>;
  /** Pieces planned on the card line. */
  planned: number;
  /** Operations of the stage (Holing = PUNCHING / DRILLING …). */
  stageOps: readonly string[];
  /** Threaded mark (outside job work after cutting): pieces cleared back with the fit check; null = not outside. */
  outsideCleared?: number | null;
}

export interface ComingOut {
  /** The stage operation on this route. */
  op: string;
  /** Pieces for the stage (= planned on the card line). */
  total: number;
  /** Already made at this stage. */
  madeHere: number;
  /** Ready now (done at the previous stage, not made here) – these are in the main line-item list. */
  ready: number;
  /** Still at an earlier stage – will come. */
  coming: number;
  /** Every earlier stage with the pieces that passed it. */
  passed: { op: string; word: string; done: number }[];
  /** Where the pieces are now: waiting at an earlier stage (latest first); "to cut" = not cut yet. */
  now: { op: string; at: string; pcs: number }[];
  /** "cut 40 · holed 25 · bent 0" */
  passedText: string;
  /** "25 at bending · 15 at holing" */
  nowText: string;
  /** Previous stage (pieces come from there next). */
  prevOp: string;
}

const clamp = (n: number | undefined, max: number) => Math.max(0, Math.min(Number(n ?? 0) || 0, max));

/**
 * Pieces of one card line coming to a stage: null when the stage is not on the route, is the first stage (cutting –
 * nothing comes from an earlier stage), or every piece already passed the previous stage (they are in the main list or
 * done). Earlier stages in route order; a threaded mark's outside job work shows as "threaded" after cutting (pieces
 * cleared back with the fit check), as on the main list (readyQty).
 */
export function comingToStage(i: ComingIn): ComingOut | null {
  const planned = Math.max(0, Math.floor(i.planned));
  const k = i.route.findIndex((r) => i.stageOps.includes(r.op));
  if (k <= 0 || planned <= 0) return null;
  const chain: { op: string; done: number }[] = [];
  for (const [j, r] of i.route.slice(0, k).entries()) {
    chain.push({ op: r.op, done: clamp(i.made[r.op], planned) });
    if (j === 0 && i.outsideCleared !== undefined && i.outsideCleared !== null && CUT_STAGES.includes(r.op)) chain.push({ op: 'THREADING', done: clamp(Math.min(i.outsideCleared, chain[0].done), planned) });
  }
  const op = i.route[k].op;
  const madeHere = clamp(i.made[op], planned);
  const prevDone = chain[chain.length - 1].done;
  const ready = Math.max(0, prevDone - madeHere);
  const coming = Math.max(0, planned - Math.max(prevDone, madeHere));
  if (coming <= 0) return null;
  const passed = chain.map((c) => ({ op: c.op, word: doneWord(c.op), done: c.done }));
  const now: ComingOut['now'] = [];
  for (let j = chain.length - 1; j >= 0; j--) {
    const before = j === 0 ? planned : chain[j - 1].done;
    const pcs = Math.max(0, before - chain[j].done);
    if (pcs > 0) now.push({ op: chain[j].op, at: j === 0 ? (CUT_STAGES.includes(chain[j].op) ? 'to cut' : `at ${atWord(chain[j].op)}`) : `at ${atWord(chain[j].op)}`, pcs });
  }
  return {
    op,
    total: planned,
    madeHere,
    ready,
    coming,
    passed,
    now,
    passedText: passed.map((p) => `${p.word} ${p.done}`).join(' · '),
    nowText: now.map((n) => `${n.pcs} ${n.at}`).join(' · '),
    prevOp: chain[chain.length - 1].op,
  };
}

/** Total pieces coming to the stage over the rows. */
export const comingPcs = (rows: readonly { coming: number }[]) => rows.reduce((t, r) => t + r.coming, 0);

/** Stage entry tab of a later stage: the line items (entry) or "Coming to <stage>" (read-only). */
export type StageView = 'lines' | 'coming';

/**
 * Tab shown: the one in the URL (?view=), else "Coming" when no line item has pieces ready at the stage now (nothing to
 * enter – Puja: "when no job is available"), else the line items. Cutting has no Coming tab (first stage of every route).
 */
export function pickStageView(v: string | null | undefined, a: { stageKey: string; readyLines: number }): StageView {
  if (a.stageKey === 'cut') return 'lines';
  if (v === 'coming' || v === 'lines') return v;
  return a.readyLines > 0 ? 'lines' : 'coming';
}

/** Note on top of the Coming tab when nothing is ready at the stage: "Nothing at welding yet – 40 pcs coming (see below)". */
export function nothingYetNote(stageLabel: string, pcs: number): string {
  return `Nothing at ${stageLabel.toLowerCase()} yet – ${pcs} pcs coming (see below)`;
}
