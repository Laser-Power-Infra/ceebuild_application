import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { buildManagement } from '@/modules/management/server/dashboard';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { MisView } from '@/modules/management/ui/MisView';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { fmtFig, type Fig } from '@/lib/management/kpis';
import type { MisData } from '@/lib/management/mis';
import type { TileDef } from '@/lib/ui/template';

export const metadata = { title: 'Management · Ceebuild' };
export const dynamic = 'force-dynamic';

const pick = (d: MisData, key: string, label: string): Fig | null => d.sections.find((s) => s.key === key)?.figures.find((f) => f.label === label) ?? null;
const txt = (f: Fig | null) => (f ? fmtFig(f) : '–');

/**
 * MGT-01 Management page (UI templates rev 1; agreed 01-12-2026, admin users only).
 * Strip: Sales MTD/YTD, Contribution, EBITDA, Net profit, Cash, Order book MT/Rs/months; then the
 * sections (working capital days with 6-month trend, profitability, operations KPIs, risk, growth,
 * people / usage, budget vs actual, 13-week cash flow, leakage flags). Month to date, live; the monthly
 * MIS (auto PDF on the 5th after the Tally sync, month locked) freezes the same figures.
 */
export default async function Page() {
  await pageRequires('management.open');
  const month = istToday().slice(0, 7);
  const data = await buildManagement(month);
  const salesM = pick(data, 'sales', 'Sales (T01)');
  const salesY = pick(data, 'sales', 'Sales FY to date');
  const contrib = pick(data, 'sales', 'Contribution');
  const contribPct = pick(data, 'sales', 'Contribution %');
  const ebitda = pick(data, 'sales', 'EBITDA');
  const net = pick(data, 'sales', 'Net profit (books)');
  const cash = pick(data, 'workingCapital', 'Cash / bank position');
  const bookMt = pick(data, 'orderbook', 'Order book balance');
  const bookRs = pick(data, 'orderbook', 'Order book value (balance)');
  const dispMt = pick(data, 'operations', 'Dispatched in the month (app)');
  const months = bookMt?.value && dispMt?.value ? Math.round((bookMt.value / dispMt.value) * 10) / 10 : null;
  const tone = (f: Fig | null): TileDef['tone'] => (f?.value === null || !f ? 'grey' : f.value < 0 ? 'red' : 'green');
  const strip: TileDef[] = [
    { key: 'sales', label: 'Sales MTD/YTD', value: `${txt(salesM)} / ${txt(salesY)}`, sub: salesM?.reason ?? null, tone: tone(salesM), href: '/finance/tally?table=tl_sales' },
    { key: 'contrib', label: 'Contribution', value: txt(contrib), sub: contribPct?.value !== null && contribPct ? `${contribPct.value} % of sales` : (contrib?.reason ?? null), tone: tone(contrib) },
    { key: 'ebitda', label: 'EBITDA', value: txt(ebitda), sub: ebitda?.reason ?? null, tone: tone(ebitda) },
    { key: 'net', label: 'Net profit', value: txt(net), sub: net?.reason ?? null, tone: tone(net) },
    { key: 'cash', label: 'Cash', value: txt(cash), sub: cash?.reason ?? null, tone: tone(cash), href: '/accounts/banking' },
    {
      key: 'book',
      label: 'Order book MT/Rs/months',
      value: `${txt(bookMt)} / ${txt(bookRs)} / ${months === null ? '–' : `${months} months`}`,
      sub: months === null ? 'months = balance MT ÷ this month’s dispatch MT (no dispatch yet)' : 'months at this month’s dispatch rate',
      tone: 'blue',
      href: '/home/pending-orders',
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Management page</h1>
          <p className="text-xs text-slate-700">
            Admin users only. {month} to date, live from Tally (tl_*) and the app&apos;s orders / production. A figure whose data is not loaded shows &quot;–&quot; with the reason – never an estimate.
            MIS: auto PDF on the 5th after the Tally sync; the month is then locked.
          </p>
        </div>
        <Link className="rounded bg-blue-700 px-3 py-1 text-[12px] font-semibold text-white hover:bg-blue-800" href="/management/mis">
          Monthly MIS & review
        </Link>
      </div>
      <TemplateTiles tiles={strip} money />
      <MisView data={data} skip={['headline']} />
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Budget vs actual · 13-week cash flow · Leakage flags</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-blue-700 hover:bg-slate-50" href="/accounts/budget">
            Budget vs actual
          </Link>
          <Link className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-blue-700 hover:bg-slate-50" href="/accounts/cashflow">
            13-week cash flow
          </Link>
          <Link className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-blue-700 hover:bg-slate-50" href="/admin/leakage">
            Leakage flags
          </Link>
          <Link className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-blue-700 hover:bg-slate-50" href="/admin/usage">
            People / usage
          </Link>
        </div>
      </section>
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
