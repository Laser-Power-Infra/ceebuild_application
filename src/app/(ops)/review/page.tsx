import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { buildManagement } from '@/modules/management/server/dashboard';
import { cockpitData, istToday } from '@/modules/cockpit/server/cockpit';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { fmtFig, type Fig } from '@/lib/management/kpis';
import type { MisData } from '@/lib/management/mis';
import { dayDate, inrShort, shortDate } from '@/lib/ui/format';
import { stepsDone } from '@/lib/ui/journey';
import { drillHref } from '@/lib/ui/drill';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, SegBar, Sec, RuleTag } from '@/components/hub/ui';

export const metadata = { title: 'Management review · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[review]', e); return fb; });
const pick = (d: MisData | null, key: string, label: string): Fig | null => d?.sections.find((s) => s.key === key)?.figures.find((f) => f.label === label) ?? null;
const txt = (f: Fig | null) => (f ? fmtFig(f) : '–');

/** Management review (App Preview, Admin only): money strip, profit per order, delivery risk, the 9 MIS sections. */
export default async function Page() {
  await pageRequires('management.open');
  const today = istToday();
  const month = today.slice(0, 7);
  const [mis, cp, fin] = await Promise.all([safe(buildManagement(month), null), safe(cockpitData({ money: true, admin: true }), null), safe(getFinanceOverview(), null)]);
  const salesM = pick(mis, 'sales', 'Sales (T01)');
  const salesY = pick(mis, 'sales', 'Sales FY to date');
  const contrib = pick(mis, 'sales', 'Contribution');
  const contribPct = pick(mis, 'sales', 'Contribution %');
  const ebitda = pick(mis, 'sales', 'EBITDA');
  const net = pick(mis, 'sales', 'Net profit (books)');
  const cash = pick(mis, 'workingCapital', 'Cash / bank position');
  const bookMt = pick(mis, 'orderbook', 'Order book balance');
  const bookRs = pick(mis, 'orderbook', 'Order book value (balance)');
  const dispMt = pick(mis, 'operations', 'Dispatched in the month (app)');
  const months = bookMt?.value && dispMt?.value ? Math.round((bookMt.value / dispMt.value) * 10) / 10 : null;
  // Tile rule (Puja 06-12-2026): each strip tile opens the records behind it (/drill/mis, same Tally / order rows).
  const R = '/review';
  const strip: [string, string, string | null | undefined, string][] = [
    ['Sales MTD / YTD', `${txt(salesM)} / ${txt(salesY)}`, salesM?.reason ?? 'Tally sales', drillHref('mis', R, { f: 'sales-mtd' })],
    ['Contribution', `${txt(contrib)}${contribPct?.value != null ? ` · ${contribPct.value}%` : ''}`, contrib?.reason ?? 'Sales − RM − job work − freight', drillHref('mis', R, { f: 'contribution' })],
    ['EBITDA', txt(ebitda), ebitda?.reason ?? 'After overheads', drillHref('mis', R, { f: 'ebitda' })],
    ['Net profit', txt(net), net?.reason ?? 'Books', drillHref('mis', R, { f: 'net' })],
    ['Cash', txt(cash), cash?.reason ?? 'Bank, from Money', drillHref('mis', R, { f: 'cash' })],
    ['Order book', `${txt(bookMt)} / ${txt(bookRs)} / ${months == null ? '–' : `${months} mo`}`, 'Months at this month’s dispatch', drillHref('mis', R, { f: 'orderbook' })],
  ];
  const orders = (fin?.orders ?? []).slice().sort((a, b) => (b.billed ?? 0) - (a.billed ?? 0)).slice(0, 25);
  const risks = (cp?.deliveries ?? []).slice().sort((a, b) => (b.slipDays ?? -999) - (a.slipDays ?? -999)).slice(0, 15);
  const stageBy = new Map((cp?.board ?? []).map((b) => [b.orderId, b.stage]));
  return (
    <Screen>
      <PageHead eyebrow="Management review · Admin / Management" title={`${dayDate(today)} · month to date`} action={<Primary href="/management/mis" icon="review">Monthly MIS</Primary>} />
      <p className="small muted" style={{ marginTop: -6 }}>Each figure comes from one source (Tally or the app). A missing source shows "–" with the reason, never a guess.</p>
      <div className="grid tiles" id="mgmt-strip">
        {strip.map((t) => (
          <Link key={t[0]} href={t[3]} className="tile"><span className="lab">{t[0]}</span><span className="big" style={{ fontSize: 20 }}>{t[1]}</span><span className="small muted">{t[2]}</span></Link>
        ))}
      </div>

      <Card id="profit-centres" title="Profit centre per order" right={<><span className="small muted">Order life to date</span><RuleTag n={45} /></>} style={{ marginTop: 14 }}>
        <Tbl
          head={['Order', 'PO value', 'Billed', 'Collected', 'Actual cost', 'Earned profit', 'VA earned', 'VA quoted']}
          rows={orders.map((o) => [
            <Lnk key="o" href={`/orders/${o.orderId}`}>{o.poNumber}{o.client ? ` · ${o.client}` : ''}</Lnk>,
            inrShort(o.poValue),
            inrShort(o.billed),
            inrShort(o.collected),
            o.incomplete.length ? <Chip key="c" s="grey">cost incomplete</Chip> : inrShort(o.actualCost),
            inrShort(o.earnedProfit),
            o.earnedVaPct == null ? '–' : <Chip key="v" s={o.earnedVaPct < (fin?.minVaPct ?? 8) ? 'red' : o.quotedVaPct != null && o.earnedVaPct < o.quotedVaPct ? 'amber' : 'green'}>{o.earnedVaPct.toFixed(1)}%</Chip>,
            o.quotedVaPct == null ? '–' : `${o.quotedVaPct.toFixed(1)}%`,
          ])}
          empty={fin ? 'No order has Tally sales yet.' : 'Tally sales (T01) not loaded.'}
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>Sales = Tally invoices against the order. Cost = material traced to its PO, galvanising, contractor, freight; overheads shared by MT. A head that is not loaded shows "cost incomplete", never 0. <Link className="lnk" href="/finance">Full profit view →</Link></p>
      </Card>

      <Card id="risk-board" title="Delivery risk" right={<span className="small muted">Forecast from RM, output, galvanising, inspection and dispatch</span>} style={{ marginTop: 14 }}>
        <Tbl
          head={['Order', 'Lot', 'Progress', 'Due', 'Forecast', 'Status']}
          rows={risks.map((r) => [
            <Lnk key="o" href={`/orders/${r.orderId}`}>{r.order}{r.client ? ` · ${r.client}` : ''}</Lnk>,
            r.lot,
            <span key="p" style={{ minWidth: 140, display: 'block' }}><SegBar steps={10} stage={stepsDone(stageBy.get(r.orderId))} late={(r.slipDays ?? 0) > 0} /></span>,
            shortDate(r.due),
            (r.slipDays ?? 0) > 0 ? <Chip key="f" s="red">{shortDate(r.forecast)} (+{r.slipDays} d)</Chip> : shortDate(r.forecast),
            <Chip key="s" s={r.status === 'red' ? 'red' : r.status === 'amber' ? 'amber' : 'green'}>{String(r.status)}</Chip>,
          ])}
          empty="No dated deliveries."
        />
        {(cp?.noDueDate ?? 0) > 0 && <p className="small" style={{ margin: '8px 0 0' }}><Chip s="amber">{cp!.noDueDate} orders lack a contract date</Chip> <span className="muted">LD cannot be worked out until it is entered.</span></p>}
      </Card>

      {(mis?.sections ?? []).map((s, i) => (
        <Sec key={s.key} n={i + 1} title={s.title.replace(/^\d+\.\s*/, '')} open={i === 0}>
          {s.figures.length > 0 && (
            <Tbl head={['', 'Value', 'Basis']} rows={s.figures.map((f) => [f.href ? <Lnk key="l" href={f.href}>{f.label}</Lnk> : f.label, <b key="v">{fmtFig(f)}</b>, <span key="r" className="small muted">{f.reason ?? ''}</span>])} />
          )}
          {s.tables.map((t) => (
            <div key={t.title} style={{ marginTop: 10 }}>
              <h4 style={{ margin: '0 0 6px' }}>{t.title}</h4>
              <Tbl head={t.head} rows={t.rows.map((r) => r.map((c, j) => <span key={j}>{c}</span>))} />
            </div>
          ))}
          {s.notes.map((n, j) => <p key={j} className="small muted" style={{ margin: '6px 0 0' }}>{n}</p>)}
          {!s.figures.length && !s.tables.length && !s.notes.length && <p className="small muted">– No data for this section yet.</p>}
        </Sec>
      ))}
      <p className="src-note"><Link className="lnk" href="/management">Full management page (budget, 13-week cash flow, leakage, working-capital trend) →</Link></p>
    </Screen>
  );
}
