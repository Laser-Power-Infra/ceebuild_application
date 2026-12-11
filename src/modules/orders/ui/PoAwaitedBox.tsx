import { PROVISIONAL_LABEL } from '@/lib/orders/poAwaited';
import { poAwaitedView } from '@/modules/orders/server/poAwaited';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const inr = (v: number | null) => (v == null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

/**
 * PO awaited – provisional lines (Puja 08-12-2026 brief PART F, backlog 3.10): on an order booked before the client's
 * PO, its lines are shown "Provisional – PO awaited" with what may run on them and what waits for the PO – each block
 * with the exact reason and what clears it. Renders nothing for an order with a real PO. `factory` (rule 241, Factory / QC
 * login): the order by its works order no., no basis text.
 */
export async function PoAwaitedBox({ orderId, money, factory = false }: { orderId: number; money: boolean; factory?: boolean }) {
  const v = await poAwaitedView(orderId).catch(() => null);
  if (!v) return null;
  const made = v.entries.filter((e) => e.count > 0);
  return (
    <div id="po-awaited" style={{ border: '1px solid #c4b5fd', background: '#f5f3ff', borderRadius: 10, padding: 12, margin: '12px 0' }}>
      <strong>{PROVISIONAL_LABEL}</strong>
      <span className="small muted"> · {factory ? worksOrderNo(orderId) : <>{v.poNumber /* party-ok: office logins only */}{v.facts.basis ? ` · ${v.facts.basis}` : ''}</>}</span>
      <p className="small" style={{ margin: '4px 0' }}>
        The client&apos;s PO has not come yet. The lines below are provisional: the order may be planned, indented and produced on them. When the PO comes, &quot;Apply fresh PO&quot; (box below) turns
        these same lines into the PO lines – every entry stays.
      </p>
      <table className="small" style={{ width: '100%', borderCollapse: 'collapse', marginTop: 4 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: '#64748b' }}>
            <th style={{ padding: '2px 6px' }}>Line</th>
            <th style={{ padding: '2px 6px' }}>Description</th>
            <th style={{ padding: '2px 6px' }}>Qty</th>
            {money && <th style={{ padding: '2px 6px' }}>Rate</th>}
            {money && <th style={{ padding: '2px 6px' }}>Value</th>}
            <th style={{ padding: '2px 6px' }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {v.lines.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ padding: '2px 6px', color: '#b91c1c' }}>No line on the order – add the line (PO details) so the work has something to go against.</td>
            </tr>
          ) : (
            v.lines.map((l) => (
              <tr key={l.id} style={{ borderTop: '1px solid #ddd6fe' }}>
                <td style={{ padding: '2px 6px' }}>{l.lineNo}</td>
                <td style={{ padding: '2px 6px' }}>{l.description}</td>
                <td style={{ padding: '2px 6px' }}>{l.qty ?? '–'} {l.unit?.toLowerCase() ?? ''}</td>
                {money && <td style={{ padding: '2px 6px' }}>{inr(l.rate)}</td>}
                {money && <td style={{ padding: '2px 6px' }}>{inr(l.value)}</td>}
                <td style={{ padding: '2px 6px', color: '#5b21b6', fontWeight: 600 }}>{PROVISIONAL_LABEL}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <p className="small" style={{ margin: '8px 0 2px', fontWeight: 600 }}>What runs now and what waits for the PO</p>
      <table className="small" style={{ width: '100%', borderCollapse: 'collapse' }}>
        <tbody>
          {v.gates.map((g) => (
            <tr key={g.action} style={{ borderTop: '1px solid #ddd6fe', verticalAlign: 'top' }}>
              <td style={{ padding: '2px 6px', whiteSpace: 'nowrap' }}>{g.label}</td>
              <td style={{ padding: '2px 6px', whiteSpace: 'nowrap', fontWeight: 700, color: g.allowed ? '#047857' : '#b91c1c' }}>{g.allowed ? 'Allowed' : 'Blocked'}</td>
              <td style={{ padding: '2px 6px' }}>
                {g.reasons.length === 0 ? <span className="muted">{g.note ?? ''}</span> : null}
                {g.reasons.map((r, i) => (
                  <div key={i}>
                    <span style={{ color: g.allowed ? '#92400e' : '#b91c1c' }}>{r.text}</span> <span className="muted">To clear: {r.clears}</span>
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {made.length > 0 && (
        <p className="small muted" style={{ marginTop: 6 }}>
          Made on the provisional lines so far: {made.map((e) => `${e.label} ${e.count}`).join(' · ')}. Cancelling the revision sends this list to the Admin to decide each entry (nothing is deleted).
        </p>
      )}
    </div>
  );
}
