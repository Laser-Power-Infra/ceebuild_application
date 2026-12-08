import type { LineEntry } from '@/modules/production/server/lineEntries';

/** Saved entries listed right under their own order · mark line (never moved to a separate "Completed" list). */
export function LineEntryList({ entries, label }: { entries: LineEntry[] | undefined; label?: string }) {
  if (!entries?.length) return null;
  const total = entries.reduce((t, e) => t + e.qty, 0);
  return (
    <div className="small" style={{ margin: '2px 0 0', color: '#334155' }}>
      {label ? <b>{label} · </b> : null}
      {entries.length} entr{entries.length === 1 ? 'y' : 'ies'} · {total} pcs:{' '}
      {entries.map((e, i) => (
        <span key={e.id}>
          {i ? ' · ' : ''}
          <span style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 4, padding: '0 4px', whiteSpace: 'nowrap' }}>
            {e.date}
            {e.shift ? ` ${e.shift}` : ''} · <b>{e.qty}</b> pcs · {e.machine}
            {e.by ? ` · ${e.by}` : ''}
          </span>
        </span>
      ))}
    </div>
  );
}
