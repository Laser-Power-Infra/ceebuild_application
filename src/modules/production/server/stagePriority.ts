import 'server-only';
import type { StagePriorityCtx } from '@/lib/planning/stagePriority';
import { markPriorityMap } from './markPriority';
import { orderPriorities } from './priority';

// Context for stagePriority / sortStageRows (src/lib/planning/stagePriority.ts, backlog 3.9): the mark priorities
// (mark_stage_priority) and the order priorities (Admin's production_priority, else the delivery forecast) of these
// orders. Never throws: a part that cannot be read is left out (the list keeps its own order for it).

export async function stagePriorityCtx<T = unknown>(
  orderIds: Iterable<number>,
  stage: string | null,
  opts: { orders?: boolean; key?: StagePriorityCtx<T>['key'] } = {},
): Promise<StagePriorityCtx<T>> {
  const ids = [...new Set([...orderIds].filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return { stage, marks: null, orders: null, key: opts.key };
  const [marks, orders] = await Promise.all([
    markPriorityMap(ids).catch(() => null),
    opts.orders === false
      ? Promise.resolve(null)
      : orderPriorities(ids)
          .then((m) => new Map([...m].map(([id, p]) => [id, { priority: p.priority, source: p.source }] as const)))
          .catch((e) => {
            console.error('[stage priority] order priorities', e);
            return null;
          }),
  ]);
  return { stage, marks, orders, key: opts.key };
}
