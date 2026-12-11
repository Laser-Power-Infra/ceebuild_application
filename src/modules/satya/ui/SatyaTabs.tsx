import Link from 'next/link';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const TABS = [
  { key: 'summary', label: 'Summary', href: '/factory/summary' },
  { key: 'production', label: 'Production', href: '/factory/production' },
] as const;

/** Top tabs of Satya's app (templates SAT-01/02/04): Summary | Production (QC tab removed 04-12-2026). The order filter travels with the tabs. */
export function SatyaTabs({ active, orderId, orderLabel }: { active: (typeof TABS)[number]['key'] | 'qc' | 'from-stock'; orderId?: number | null; orderLabel?: string | null }) {
  // Puja 06-12-2026: Summary / Production / Start from stock are left-panel items – only the order filter stays here.
  const current = TABS.find((t) => t.key === active);
  if (!(orderId && current)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {orderId && current ? (
        <span className="flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
          {/* Rule 241 (Puja 11-12-2026): the works order no. only. */}
          Order: {orderLabel ?? worksOrderNo(orderId)}
          <Link href={current.href} className="text-blue-600 underline">
            clear
          </Link>
        </span>
      ) : null}
    </div>
  );
}
