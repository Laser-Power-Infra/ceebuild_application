import { isPoAwaitedNo, PROVISIONAL_LABEL } from '@/lib/orders/poAwaited';

/**
 * "Provisional – PO awaited" tag next to an order's PO no. wherever its lines are listed (order page, plans, indents –
 * backlog 3.10, Puja 08-12-2026). Renders nothing for an order with a real PO. Server- and client-safe.
 */
export function ProvisionalTag({ po, className = '' }: { po: string | null | undefined; className?: string }) {
  if (!isPoAwaitedNo(po)) return null;
  return (
    <span
      className={`ml-1 inline-block rounded bg-violet-50 px-1 text-[11px] font-semibold text-violet-800 ${className}`}
      title="Order booked before the client's PO: planned, indented, produced, galvanised, inspected and packed on its provisional lines; dispatch and invoice after the fresh PO is applied on the order page."
    >
      {PROVISIONAL_LABEL}
    </span>
  );
}
