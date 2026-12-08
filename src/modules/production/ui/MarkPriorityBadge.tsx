import { markPriorityBadge } from '@/lib/planning/markPriority';

/** Small "P1" badge of a mark priority (backlog 3.9); nothing when the mark has none. */
export function PriorityBadge({ p }: { p: number | null | undefined }) {
  const t = markPriorityBadge(p);
  if (!t) return null;
  return (
    <span title="Mark priority (set by Admin on the order page) – make these first" style={{ background: p === 1 ? '#b91c1c' : '#c2410c', color: '#fff', borderRadius: 4, padding: '0 5px', fontSize: 11, fontWeight: 700 }}>
      {t}
    </span>
  );
}
