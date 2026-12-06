import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { buildManagement } from '@/modules/management/server/dashboard';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { MisView } from '@/modules/management/ui/MisView';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { fmtFig, type Fig } from '@/lib/management/kpis';
import type { MisData } from '@/lib/management/mis';
import type { TileDef } from '@/lib/ui/template';
import { drillHref } from '@/lib/ui/drill';
import { WcTrendChart, wcPointsFromTable } from '@/modules/tmpl/ui/WcTrendChart';
import { managementEmbeds, type MgmtEmbeds } from '@/modules/tmpl/server/mgmtEmbed';
import { captureWcSnapshotForm } from '@/app/actions/tmpl';

export const metadata = { title: 'MIS Dashboard · Ceebuild' };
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
  const [data, embeds] = await Promise.all([buildManagement(month), managementEmbeds(month)]);
  const wcTable = data.sections.find((x) => x.key === 'workingCapital')?.tables.find((x) => x.title.startsWith('Working capital days'));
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
  // Tile rule (Puja 06-12-2026): each strip tile opens the records behind it (/drill/mis, same Tally / order rows).
  const M = '/management';
  const strip: TileDef[] = [
    { key: 'sales', label: 'Sales MTD/YTD', value: `${txt(salesM)} / ${txt(salesY)}`, sub: salesM?.reason ?? null, tone: tone(salesM), href: drillHref('mis', M, { f: 'sales-mtd' }) },
    { key: 'contrib', label: 'Contribution', value: txt(contrib), sub: contribPct?.value !== null && contribPct ? `${contribPct.value} % of sales` : (contrib?.reason ?? null), tone: tone(contrib), href: drillHref('mis', M, { f: 'contribution' }) },
    { key: 'ebitda', label: 'EBITDA', value: txt(ebitda), sub: ebitda?.reason ?? null, tone: tone(ebitda), href: drillHref('mis', M, { f: 'ebitda' }) },
    { key: 'net', label: 'Net profit', value: txt(net), sub: net?.reason ?? null, tone: tone(net), href: drillHref('mis', M, { f: 'net' }) },
    { key: 'cash', label: 'Cash', value: txt(cash), sub: cash?.reason ?? null, tone: tone(cash), href: drillHref('mis', M, { f: 'cash' }) },
    {
      key: 'book',
      label: 'Order book MT/Rs/months',
      value: `${txt(bookMt)} / ${txt(bookRs)} / ${months === null ? '–' : `${months} months`}`,
      sub: months === null ? 'months = balance MT ÷ this month’s dispatch MT (no dispatch yet)' : 'months at this month’s dispatch rate',
      tone: 'blue',
      href: drillHref('mis', M, { f: 'orderbook' }),
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">MIS Dashboard</h1>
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
      <WcTrendChart points={wcPointsFromTable(wcTable?.rows ?? [])} />
      <form action={captureWcSnapshotForm} className="-mt-3 text-right">
        <button className="text-[11px] font-semibold text-blue-700 underline" title="Store the latest Tally T10 / T11 totals as this month's snapshot now (the daily job does it at 23:30)">
          Store this month&apos;s receivable / payable snapshot now
        </button>
      </form>
      <MisView data={data} skip={['headline']} />
      <Embeds e={embeds} />
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Open the full pages</h2>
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

const rs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `Rs ${(n / 100000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L`);

/** MGT-01 sections embedded (were links): budget vs actual, 13-week cash flow, leakage flags. */
function Embeds({ e }: { e: MgmtEmbeds }) {
  const card = 'rounded-xl border border-slate-200 bg-white p-4';
  const errOf = (x: object) => ('error' in x ? (x as { error: string }).error : null);
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900"><Link className="hover:underline" href="/accounts/budget">Budget vs actual</Link></h2>
        {'error' in e.budget ? (
          <p className="text-xs text-slate-600">– {errOf(e.budget)}</p>
        ) : (
          <>
            <p className="mb-1 text-[11px] text-slate-600">FY {e.budget.fy} · {e.budget.status} · {e.budget.flagged} month(s) outside the variance band</p>
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th>Head</th><th className="text-right">Budget</th><th className="text-right">Actual</th></tr></thead>
              <tbody>
                {e.budget.heads.map((h) => (
                  <tr key={h.head} className="border-t border-slate-100" title={h.source}><td>{h.head}</td><td className="text-right">{rs(h.budget)}</td><td className="text-right">{rs(h.actual)}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900"><Link className="hover:underline" href="/accounts/cashflow">13-week cash flow</Link></h2>
        {'error' in e.cash ? (
          <p className="text-xs text-slate-600">– {errOf(e.cash)}</p>
        ) : (
          <>
            <p className="mb-1 text-[11px] text-slate-600">Opening {rs(e.cash.opening)} · minimum cash {rs(e.cash.minCash)} · lowest {e.cash.lowest ? `week ${e.cash.lowest.week}: ${rs(e.cash.lowest.closing)}` : '–'}</p>
            {e.cash.alert && <p className="mb-1 rounded bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800">{e.cash.alert}</p>}
            <div className="flex flex-wrap gap-1">
              {e.cash.weeks.map((w) => (
                <span key={w.index} title={`Week ${w.index} from ${w.start}: closing ${rs(w.closing)}`} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${w.red ? 'bg-rose-100 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
                  W{w.index} {rs(w.closing)}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900"><Link className="hover:underline" href="/admin/leakage">Leakage flags</Link></h2>
        {'error' in e.leakage ? (
          <p className="text-xs text-slate-600">– {errOf(e.leakage)}</p>
        ) : (
          <>
            <p className="mb-1 text-[11px] text-slate-600">{e.leakage.period}: {e.leakage.total} flag(s) · {e.leakage.open} open · <span className={e.leakage.overdue ? 'font-semibold text-rose-700' : ''}>{e.leakage.overdue} overdue</span> · {e.leakage.escalated} escalated</p>
            <ul className="text-xs">
              {e.leakage.top.map((t) => (
                <li key={t.code} className="flex justify-between border-t border-slate-100 py-0.5"><span>{t.code}</span><span>{t.count} ({t.open} open)</span></li>
              ))}
              {!e.leakage.top.length && <li className="text-slate-500">No flags this month.</li>}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
