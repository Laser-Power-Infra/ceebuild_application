import Link from 'next/link';
import type { GalvReadyLine } from '@/modules/factory/server/stageFlow';
import { releaseFabLotForm } from '@/app/actions/stores';
import { sortRows } from '@/lib/factory/stageSort';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Stage entry › Ready for galvanising (4.1) (backlog 3.4, Puja 08-12-2026): order · mark line items done at the last
 * in-house stage of their route and not yet sent OUT, with hold point 4.1 inline – "No 4.1 hold point (no QAP)",
 * "4.1 released", or "Waiting 4.1" until the fab lot / order is released. Admin releases 4.1 here for the waiting pieces
 * (same record as the order's QA tab); the OUT challan is made on Factory › Galvanising (its save checks 4.1 again).
 */
export function GalvReadyTable({ rows, atGalvaniser, isAdmin, today, back }: { rows: GalvReadyLine[]; atGalvaniser: number; isAdmin: boolean; today: string; back: string }) {
  const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb', verticalAlign: 'top' } as const;
  const box = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 13 } as const;
  const shown = sortRows(rows);
  const clear = rows.reduce((t, r) => t + r.clear, 0);
  const waiting = rows.reduce((t, r) => t + r.waiting, 0);
  const kg = (r: GalvReadyLine, n: number) => (r.unitWtKg ? ` · ${Math.round(r.unitWtKg * n).toLocaleString('en-IN')} kg` : '');
  return (
    <div>
      <p className="small" style={{ margin: '0 0 6px' }}>
        <b>{rows.length}</b> line item(s) · <b>{clear}</b> pcs clear to send OUT · <b style={{ color: waiting ? '#b45309' : undefined }}>{waiting}</b> pcs waiting for 4.1 · {atGalvaniser} pcs at the galvaniser
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              {['Order · mark', 'Section', 'Ready for OUT', 'Hold point 4.1', 'Next'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!shown.length && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 18 }}>
                  Nothing ready – pieces come here when the last in-house stage of their route is entered.
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={`${r.orderId}|${r.markNo}`} style={r.waiting ? { background: '#fffbeb' } : undefined}>
                <td style={cell}>
                  <PriorityBadge p={r.markPriority} /> {worksOrderNo(r.orderId)} · <b>{r.markNo}</b>
                  {r.with ? <div className="small muted">earlier OUT to {r.with}</div> : null}
                </td>
                <td style={cell}>{r.section ?? '–'}</td>
                <td style={cell}>
                  <b>{r.readyOut}</b> pcs{kg(r, r.readyOut)}
                </td>
                <td style={cell}>
                  <span style={{ color: r.waiting ? '#b45309' : '#15803d', fontWeight: 600 }}>{r.gateLabel}</span>
                  {r.hasGate && !r.orderReleased ? (
                    <div className="small muted">
                      released {r.released} · sent {r.sent}
                    </div>
                  ) : null}
                </td>
                <td style={cell}>
                  {r.clear > 0 ? (
                    <Link className="lnk small" href="/factory/galvanising">
                      Send OUT {r.clear} pcs → Galvanising
                    </Link>
                  ) : null}
                  {r.waiting > 0 ? (
                    isAdmin ? (
                      <form action={releaseFabLotForm} className="flex flex-wrap gap-1" style={{ marginTop: r.clear ? 4 : 0 }}>
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="orderId" value={r.orderId} />
                        <input type="hidden" name="markNo" value={r.markNo} />
                        <input name="pieces" type="number" min={1} max={r.waiting} defaultValue={r.waiting} required style={{ ...box, width: 80 }} />
                        <input name="releasedDate" type="date" defaultValue={today} max={today} required style={box} />
                        <input name="recordsNote" placeholder="records checked (F-02 … F-05)" style={{ ...box, width: 190 }} />
                        <button className="btn">Release 4.1</button>
                      </form>
                    ) : (
                      <Link className="lnk small" href={`/orders/${r.orderId}?tab=qa`}>
                        4.1 release – order QA tab (Admin) →
                      </Link>
                    )
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        A mark comes here after the last in-house stage of its own route (marks without holes skip punching). Galvanising OUT takes only pieces cleared by hold point 4.1 – released for the fab lot (mark + pcs) or for the whole order; orders without a QAP have no 4.1 hold. The OUT challan (galvaniser, kanta slips) is made on Factory › Galvanising and checks 4.1 again.
      </p>
    </div>
  );
}
