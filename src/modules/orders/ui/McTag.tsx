import { dmy, type OrderMcView } from '@/lib/orders/mfgClearance';

/**
 * Manufacturing clearance of an order on the planning screens (Puja 10-12-2026): its MC no(s). + date(s), or a red
 * "MC pending" (amber "MC to confirm" when an MC is named in the records but its no. / date is not clear yet). Shown
 * only – planning is never blocked by it. Plain component (server and client screens); data from orderMcMap /
 * useOrderMc. `orderId` links to the order's MC register.
 */
export function McTag({ mc, orderId, className = '' }: { mc: OrderMcView | null | undefined; orderId?: number | null; className?: string }) {
  if (!mc) return null;
  const href = orderId ? `/orders/${orderId}#mfg-clearance` : undefined;
  const chip = 'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold leading-tight';
  const body =
    mc.state === 'MC' ? (
      <>
        {mc.mcs.slice(0, 2).map((m, i) => (
          <span key={i} className={`${chip} mr-1 bg-emerald-50 text-emerald-800`} title={`Manufacturing clearance${m.lot ? ` · ${m.lot}` : ''}${m.basis === 'MAIL' ? ' · date of the mail that carried it' : ''}`}>
            MC {m.no ?? 'no. –'} · {dmy(m.date) ?? 'date –'}
          </span>
        ))}
        {mc.mcs.length > 2 && <span className={`${chip} mr-1 bg-emerald-50 text-emerald-800`} title={mc.text}>+{mc.mcs.length - 2} MC</span>}
        {mc.toConfirm > 0 && <span className={`${chip} bg-amber-50 text-amber-800`} title="MC named in the records but not clear – confirm on the order page">+{mc.toConfirm} to confirm</span>}
      </>
    ) : mc.state === 'TO_CONFIRM' ? (
      <span className={`${chip} bg-amber-100 text-amber-900`} title="An MC is named (mail / document) but its no. / date is not clear – confirm on the order page">
        MC to confirm
      </span>
    ) : (
      <span className={`${chip} bg-rose-100 text-rose-800`} title="No manufacturing clearance on record for this order">
        MC pending
      </span>
    );
  return href ? (
    <a href={href} className={`inline-block no-underline ${className}`}>
      {body}
    </a>
  ) : (
    <span className={`inline-block ${className}`}>{body}</span>
  );
}
