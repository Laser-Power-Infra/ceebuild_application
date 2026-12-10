import { markPriorityBadge } from '@/lib/planning/markPriority';

/**
 * Small "P1" badge of a mark priority (backlog 3.9) next to the mark wherever a list is sorted by priority (Stage entry,
 * machine plan, galvanising OUT, inspection call, packing / dispatch); nothing when the mark has none. `title` = why
 * (stagePriority().why: stage-only or all stages, then the order priority).
 */
export function PriorityBadge({ p, title }: { p: number | null | undefined; title?: string | null }) {
  const t = markPriorityBadge(p);
  if (!t) return null;
  return (
    <span title={title || 'Mark priority (set by Admin on the order page) – make these first'} style={{ background: p === 1 ? '#b91c1c' : '#c2410c', color: '#fff', borderRadius: 4, padding: '0 5px', fontSize: 11, fontWeight: 700 }}>
      {t}
    </span>
  );
}

/** Marks of a list with their "P1" badge, marks with a priority first (machine plan cells). */
export function MarksWithPriority({ marks, prio }: { marks: string[]; prio?: Record<string, number> | null }) {
  const sorted = [...marks].sort((a, b) => (prio?.[a] ?? Infinity) - (prio?.[b] ?? Infinity) || 0);
  return (
    <>
      {sorted.map((m, i) => (
        <span key={m}>
          {i > 0 ? ', ' : ''}
          {prio?.[m] ? (
            <>
              <PriorityBadge p={prio[m]} />{' '}
            </>
          ) : null}
          {m}
        </span>
      ))}
    </>
  );
}
