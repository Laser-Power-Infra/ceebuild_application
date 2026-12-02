import Link from 'next/link';

const TABS = [
  { key: 'summary', label: 'Summary', href: '/factory/summary' },
  { key: 'production', label: 'Production', href: '/factory/production' },
  { key: 'qc', label: 'QC', href: '/factory/qc' },
] as const;

/** Top tabs of Satya's app (templates SAT-01/02/04): Summary | Production | QC. The order filter travels with the tabs. */
export function SatyaTabs({ active, orderId, orderLabel }: { active: (typeof TABS)[number]['key'] | 'from-stock'; orderId?: number | null; orderLabel?: string | null }) {
  const current = TABS.find((t) => t.key === active);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={orderId ? `${t.href}?order=${orderId}` : t.href}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${active === t.key ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
        >
          {t.label}
        </Link>
      ))}
      <div className="flex-1" />
      {orderId && current ? (
        <span className="flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
          Order: {orderLabel ?? `#${orderId}`}
          <Link href={current.href} className="text-blue-600 underline">
            clear
          </Link>
        </span>
      ) : null}
      <Link
        href="/factory/from-stock"
        className={`rounded-lg px-3 py-2 text-xs font-semibold ${active === 'from-stock' ? 'bg-emerald-700 text-white' : 'text-emerald-700 hover:bg-emerald-50'}`}
      >
        Can start now from stock
      </Link>
    </div>
  );
}
