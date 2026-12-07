// "What comes next" per shop stage (Puja 07-12-2026, /factory/production: "Holing 0 MT, Bending 0 MT … it should show
// next steps – what card to make"). A stage tile showed only pieces READY now (previous stage done), so before any
// cutting entry every stage read 0. This adds the pieces ON CARDS that still have to reach the stage: they wait for an
// earlier stage, and that earlier stage is the card to make next. Pure (tests/stageNext.test.ts).

import { readyQty } from '../planning/prodStages';
import { OPERATION_LABELS, isOperation } from '../planning/machines';

export interface NextLineIn {
  /** Card line route in stage order (cutting first). */
  route: string[];
  planned: number;
  /** Pieces made per operation. */
  made: Record<string, number>;
  unitWtKg: number | null;
}

export interface ComingAtStage {
  kg: number;
  pcs: number;
  /** Labels of the stages these pieces wait for (the card to make first), most kg first. */
  waitingFor: string[];
}

const label = (op: string) => (isOperation(op) ? OPERATION_LABELS[op] : op);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Per stage: pieces of open card lines routed through the stage, not yet made there and not ready for it (the
 * previous operation is not done). `stageOf` maps an operation to its pipeline stage (null = not a pipeline stage).
 * The first operation of a route (cutting) is never "coming".
 */
export function comingByStage<S extends string>(lines: NextLineIn[], stageOf: (op: string) => S | null): Map<S, ComingAtStage> {
  const acc = new Map<S, { kg: number; pcs: number; wait: Map<string, number> }>();
  for (const l of lines) {
    l.route.forEach((op, idx) => {
      if (idx === 0) return;
      const st = stageOf(op);
      if (!st) return;
      const made = l.made[op] ?? 0;
      const pending = Math.max(0, l.planned - made);
      const ready = readyQty({ planned: l.planned, made, isFirst: false, prevMade: l.made[l.route[idx - 1]] ?? 0 });
      const waiting = pending - ready;
      if (waiting <= 0) return;
      const kg = waiting * (l.unitWtKg ?? 0);
      const a = acc.get(st) ?? { kg: 0, pcs: 0, wait: new Map<string, number>() };
      a.kg += kg;
      a.pcs += waiting;
      const w = label(l.route[idx - 1]);
      a.wait.set(w, (a.wait.get(w) ?? 0) + kg);
      acc.set(st, a);
    });
  }
  const out = new Map<S, ComingAtStage>();
  for (const [st, a] of acc) out.set(st, { kg: r3(a.kg), pcs: a.pcs, waitingFor: [...a.wait.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k) });
  return out;
}
