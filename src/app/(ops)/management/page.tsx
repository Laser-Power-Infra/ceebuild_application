import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { buildManagement } from '@/modules/management/server/dashboard';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { MisView } from '@/modules/management/ui/MisView';

export const metadata = { title: 'Management · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Management page (agreed 01-12-2026, admin users only): sales / contribution / EBITDA / profit / cash,
 * order book, working capital days with 6-month trend, profitability, operations, risk, growth, people.
 * Month to date, live; the monthly MIS freezes the same figures.
 */
export default async function Page() {
  await pageRequires('management.open');
  const month = istToday().slice(0, 7);
  const data = await buildManagement(month);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Management</h1>
          <p className="text-xs text-slate-700">
            {month} to date, live from Tally (tl_*) and the app&apos;s orders / production. A figure whose data is not loaded shows &quot;–&quot; with the reason – never an estimate. Admin users only.
          </p>
        </div>
        <Link className="rounded bg-blue-700 px-3 py-1 text-[12px] font-semibold text-white hover:bg-blue-800" href="/management/mis">
          Monthly MIS & review
        </Link>
      </div>
      <MisView data={data} skip={['headline']} />
      {data.sections[0].notes.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          {data.sections[0].notes.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </div>
      )}
    </div>
  );
}
