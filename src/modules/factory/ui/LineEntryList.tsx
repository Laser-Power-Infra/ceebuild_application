import type { LineEntry } from '@/modules/production/server/lineEntries';
import { lastEntryId, mayShowUndo } from '@/lib/factory/stageFlow';
import { undoStageEntryForm } from '@/app/actions/stores';

/** Who may see Undo on the screen (the action checks everything again). */
export interface UndoCtx {
  user: { id: number; isAdmin: boolean };
  today: string;
  back: string;
}

/**
 * Saved entries listed right under their own order · mark line (Puja 09-12-2026: never moved away from their line). The
 * newest entry carries "Undo" when it was made today by this login (or Admin) – backlog 3.4; the server refuses it when a
 * later stage already took its pieces.
 */
export function LineEntryList({ entries, label, undo }: { entries: LineEntry[] | undefined; label?: string; undo?: UndoCtx | null }) {
  if (!entries?.length) return null;
  const total = entries.reduce((t, e) => t + e.qty, 0);
  const last = lastEntryId(entries);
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
            {e.kanta ? ` · Kanta ${e.kanta}` : ''}
            {undo && mayShowUndo(e, last, undo.user, undo.today) ? (
              <form action={undoStageEntryForm} style={{ display: 'inline', marginLeft: 4 }}>
                <input type="hidden" name="_back" value={undo.back} />
                <input type="hidden" name="entryId" value={e.id} />
                <button title="Undo this entry (made today; refused when the next stage already took its pieces)" style={{ border: '1px solid #b91c1c', color: '#b91c1c', borderRadius: 4, padding: '0 4px', background: '#fff', fontSize: 11, cursor: 'pointer' }}>
                  Undo
                </button>
              </form>
            ) : null}
          </span>
        </span>
      ))}
      {undo && entries.some((e) => mayShowUndo(e, last, undo.user, undo.today)) ? <span className="muted"> · Undo works only while the next stage has not taken these pieces – else undo that stage first.</span> : null}
    </div>
  );
}
