import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { WATCH_ACTION_LABEL, WATCH_ACTIONS, WATCH_LABEL } from '@/lib/orders/poLifecycle';
import { listStatusWatch, STATUS_WATCH_MIGRATION } from '@/modules/orders/server/statusWatch';
import { statusWatchFormAction } from '@/app/actions/statusWatch';

/**
 * PO checks (Puja 06-12-2026): a rejected / cancelled PO, a draft PO copy, the same PO received again, or another
 * PO for the same party + project. Shown on Orders (all) and on the order page (its own). Admin decides.
 */
export async function PoChecksBox({ orderId, canDecide, back, ok, err }: { orderId?: number; canDecide: boolean; back: string; ok?: string | null; err?: string | null }) {
  const rows = await listStatusWatch({ orderId });
  // Only open work moved to this order: what was supplied against the earlier PO stays there and is shown here.
  const earlier = orderId
    ? await prisma.order.findMany({ where: { replacedByOrderId: orderId }, select: { id: true, poNumber: true, dispatches: { select: { wtKg: true } } } }).catch(() => [])
    : [];
  const supplied = earlier.length ? (
    <p className="small" style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: 8 }}>
      {earlier.map((e) => (
        <span key={e.id}>
          Supplied against the earlier PO <Link href={`/orders/${e.id}`}>{e.poNumber}</Link>: {e.dispatches.length} dispatch(es), {(e.dispatches.reduce((s, d) => s + Number(d.wtKg ?? 0), 0) / 1000).toFixed(2)} MT (they stay on that order).{' '}
        </span>
      ))}
    </p>
  ) : null;
  if (rows === null) return canDecide && !orderId ? <p className="small muted" id="po-checks">PO checks (rejected / revised PO) need migration {STATUS_WATCH_MIGRATION} on the server.</p> : null;
  if (!rows.length && !ok && !err && orderId) return supplied;
  return (
    <div id="po-checks" style={{ border: '1px solid #fca5a5', background: '#fef2f2', borderRadius: 10, padding: 12, margin: '12px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong>PO checks – confirm before work continues · {rows.length}</strong>
        {canDecide && !orderId && (
          <form action={statusWatchFormAction}>
            <input type="hidden" name="op" value="scan" />
            <input type="hidden" name="back" value={back} />
            <button type="submit" className="small" style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 8px', background: '#fff' }}>Check mails now</button>
          </form>
        )}
      </div>
      {supplied}
      {ok && <p className="small" style={{ color: '#047857' }}>{ok}</p>}
      {err && <p className="small" style={{ color: '#b91c1c' }}>{err}</p>}
      {!rows.length && <p className="small muted">No open PO checks.</p>}
      {rows.map((w) => (
        <div key={w.id} style={{ borderTop: '1px solid #fecaca', paddingTop: 8, marginTop: 8 }}>
          <div className="small">
            <b>{WATCH_LABEL[w.kind]}</b> · {w.orderId ? <Link href={`/orders/${w.orderId}`}>PO {w.poNumber}</Link> : null}
            {w.relatedOrderId ? <> → <Link href={`/orders/${w.relatedOrderId}`}>PO {w.relatedPoNumber}</Link></> : null}
            {w.party ? ` · ${w.party}` : ''}
          </div>
          <div className="small muted">{w.evidence}{w.threadId ? <> · <a href={`https://mail.google.com/mail/u/0/#all/${w.threadId}`} target="_blank" rel="noreferrer">open mail</a></> : null}</div>
          {canDecide ? (
            <form action={statusWatchFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              <input type="hidden" name="id" value={w.id} />
              <input type="hidden" name="back" value={back} />
              <input name="remark" placeholder="remark (needed to keep open)" style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 6px', minWidth: 220 }} />
              {WATCH_ACTIONS[w.kind].map((a) => (
                <button key={a} type="submit" name="action" value={a} className="small" style={{ border: '1px solid', borderColor: a === 'DISMISS' ? '#cbd5e1' : '#dc2626', color: a === 'DISMISS' ? '#334155' : '#b91c1c', background: '#fff', borderRadius: 6, padding: '2px 8px' }}>
                  {WATCH_ACTION_LABEL[a]}
                </button>
              ))}
            </form>
          ) : (
            <div className="small muted">Waiting for Puja.</div>
          )}
        </div>
      ))}
    </div>
  );
}
