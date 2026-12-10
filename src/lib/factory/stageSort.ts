// Order of the rows on Stage entry (bar cards in Cutting, order · mark line items in the later stages, galvanising OUT
// readiness). ONE priority rule for every list: this hook only delegates to the stage-wise priority of backlog 3.9
// (src/lib/planning/stagePriority.ts sortStageRows – mark priority at the stage, then all stages, then the order priority
// set by Admin / from the forecast, then the due date, then the list's own order). The tables render rows exactly in the
// order this returns. Pure and client-safe.
import { sortStageRows, type StagePriorityCtx } from '../planning/stagePriority';

export function sortRows<T>(rows: readonly T[], ctx: StagePriorityCtx<T> = {}): T[] {
  return sortStageRows(rows, ctx);
}
