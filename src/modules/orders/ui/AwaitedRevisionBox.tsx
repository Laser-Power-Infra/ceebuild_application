import { counterOfferText, revisionValue } from '@/lib/orders/awaitedRevision';
import { listAwaitedRevisions } from '@/modules/orders/server/awaitedRevision';
import { awaitedRevisionFormAction } from '@/app/actions/awaitedRevision';
import { isPoAwaitedNo } from '@/lib/orders/poAwaited';
import { prisma } from '@/lib/prisma';

const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const field = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 6px' } as const;

/**
 * Revision awaited – fresh PO / MC (Puja 08-12-2026, Laser DTR fencing Badarpur balance 33 sets): the order's balance is
 * processed on the confirmed revision before the fresh PO arrives; "Apply fresh PO" then edits this order (never a new one).
 */
export async function AwaitedRevisionBox({ orderId, canDecide, money, ok, err }: { orderId: number; canDecide: boolean; money: boolean; ok?: string | null; err?: string | null }) {
  const rows = await listAwaitedRevisions(orderId).catch(() => null);
  if (!rows) return null;
  // Backlog 3.10: on a PO-awaited order the fresh PO converts the provisional lines (same lines) instead of adding one.
  const provisional = isPoAwaitedNo((await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }).catch(() => null))?.poNumber);
  // Puja 18-12-2026 (order 30): a PO-awaited order with no awaited revision still gets the Apply box – the fresh PO
  // is entered with its line here (several PO nos. of one supply allowed).
  const direct = provisional && canDecide && !rows.some((r) => r.status === 'AWAITED');
  if (!rows.length && !ok && !err && !direct) return null;
  return (
    <div id="awaited-revision" style={{ border: '1px solid #fcd34d', background: '#fffbeb', borderRadius: 10, padding: 12, margin: '12px 0' }}>
      <strong>{direct ? 'Fresh PO – apply to this order' : `Revision awaited – fresh PO / MC · ${rows.filter((r) => r.status === 'AWAITED').length} open`}</strong>
      {ok && <p className="small" style={{ color: '#047857' }}>{ok}</p>}
      {err && <p className="small" style={{ color: '#b91c1c' }}>{err}</p>}
      {direct && (
        <div style={{ borderTop: '1px solid #fde68a', paddingTop: 8, marginTop: 8 }}>
          <div className="small"><b>Order yet to come – fresh PO received?</b> Enter it here: the provisional lines become the PO line and the PO no. replaces the PO AWAITED placeholder (the old no. still finds the order).</div>
          <form action={awaitedRevisionFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input type="hidden" name="orderId" value={orderId} />
            <input type="hidden" name="op" value="direct" />
            <input name="poNos" placeholder="PO no. as printed (several: BA26Y-00022, BB26Y-00022)" required style={{ ...field, minWidth: 320 }} />
            <input name="poDate" type="date" required style={field} />
            <input name="mcNo" placeholder="MC no." style={{ ...field, width: 120 }} />
            <input name="description" placeholder="item as on the PO" required style={{ ...field, minWidth: 260 }} />
            <input name="qty" placeholder="qty" required style={{ ...field, width: 80 }} />
            <input name="unit" placeholder="unit (NOS)" required style={{ ...field, width: 90 }} />
            {money && <input name="rate" placeholder="rate (Rs)" required style={{ ...field, width: 110 }} />}
            <button type="submit" className="small" style={{ border: '1px solid #047857', color: '#047857', background: '#fff', borderRadius: 6, padding: '2px 8px' }}>
              Apply fresh PO to this order
            </button>
          </form>
          <p className="small muted" style={{ marginTop: 4 }}>Several POs for one supply: the first is the order&apos;s PO no., the others are saved on this order so Tally / mails map here. Qty and rate = the total of the POs. Attach the PO copies under Documents.</p>
        </div>
      )}
      {rows.map((r) => (
        <div key={r.id} style={{ borderTop: '1px solid #fde68a', paddingTop: 8, marginTop: 8 }}>
          <div className="small">
            <b>{r.status === 'AWAITED' ? 'Order yet to come – advance processing' : r.status === 'APPLIED' ? 'Fresh PO applied' : 'Cancelled'}</b> · {r.qty} {r.unit.toLowerCase()}
            {money ? ` @ Rs ${inr(r.rate)} = Rs ${inr(revisionValue(r.qty, r.rate))} + GST` : ''}
          </div>
          <div className="small">{r.description}</div>
          <div className="small muted">Basis: {r.basis}{r.note ? ` · ${r.note}` : ''}</div>
          {money && r.counterOffers.map((c, i) => (
            <div key={i} className="small" style={{ color: c.decision === 'REJECTED' ? '#b91c1c' : '#334155' }}>Counter-offer: {counterOfferText(c)}</div>
          ))}
          {r.status === 'APPLIED' && (
            <div className="small" style={{ color: '#047857' }}>
              PO {r.freshPoNo} dt {dmy(r.freshPoDate)}{r.freshMcNo ? ` · MC ${r.freshMcNo}` : ''}{money && r.appliedRate != null ? ` · Rs ${inr(r.appliedRate)}` : ''} · by {r.appliedByName} {dmy(r.appliedAt)}
            </div>
          )}
          {r.status === 'AWAITED' && canDecide && (
            <>
              <form action={awaitedRevisionFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6, alignItems: 'center' }}>
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="orderId" value={orderId} />
                <span className="small">Fresh PO received:</span>
                <input name="poNo" placeholder="PO no. as printed" required style={{ ...field, minWidth: 160 }} />
                <input name="poDate" type="date" required style={field} />
                <input name="mcNo" placeholder="MC no." style={{ ...field, width: 120 }} />
                <input name="qty" placeholder={`qty (${r.qty})`} style={{ ...field, width: 90 }} />
                {money && <input name="rate" placeholder={`rate (${r.rate})`} style={{ ...field, width: 110 }} />}
                <button type="submit" className="small" style={{ border: '1px solid #047857', color: '#047857', background: '#fff', borderRadius: 6, padding: '2px 8px' }}>
                  Apply fresh PO to this order
                </button>
              </form>
              <p className="small muted" style={{ marginTop: 4 }}>{provisional ? 'The provisional lines become the PO lines (same lines, every entry kept) and the fresh PO no. replaces the PO AWAITED placeholder (the old no. still finds the order). Attach the PO copy / MC under Documents.' : 'Same PO no. = amendment on this order; another PO no. is saved on this order (Tally / mails map here). The revised line is added to the PO lines. Attach the PO copy / MC under Documents.'}</p>
              <form action={awaitedRevisionFormAction} style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="orderId" value={orderId} />
                <input type="hidden" name="op" value="cancel" />
                <input name="reason" placeholder="reason to cancel the revision" style={{ ...field, minWidth: 220 }} />
                <button type="submit" className="small" style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6, padding: '2px 8px' }}>Cancel revision</button>
                {provisional && <span className="small muted">Cancelling lists every entry made on the provisional lines for the Admin to decide (My tasks › To do).</span>}
              </form>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
