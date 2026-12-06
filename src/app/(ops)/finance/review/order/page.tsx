import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { backwardProfit } from '@/modules/finance/server/backwardProfit';
import { COST_HEADS, COST_HEAD_LABELS } from '@/lib/finance/backwardProfit';
import { FilterHead } from '@/components/hub/FilterHead';
import { DataTable, KpiTile, Notice, PageShell, Panel, Pill, ds } from '@/components/ui/ds';

export const metadata = { title: 'Order Cost Ledger · Ceebuild' };
export const dynamic = 'force-dynamic';

// Order cost-centre ledger (Puja 05-12-2026: "accounts will show a detailed view of all transactions and effect on the
// respective order cost, order wise cost centers"; "entry yha kuch ni hoga only gaps highlight honge"). Every Tally
// sale / purchase / job-work bill and contractor bill that reaches the order, with its share and why (direct by our PO
// no. / challan, or lot-wise: the month's cost over the lots that went out). Read-only – same figures as Management Review.

const rs = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const lakh = (n: number) => (n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

export default async function Page({ searchParams }: { searchParams: Promise<{ key?: string; from?: string; to?: string; show?: string }> }) {
  await pageRequires('money.view');
  const sp = await searchParams;
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const now = new Date();
  const fyStart = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const from = ok(sp.from) ?? `${fyStart - 1}-04-01`;
  const to = ok(sp.to) ?? now.toISOString().slice(0, 10);
  const key = /^[AL]\d+$/.test(sp.key ?? '') ? sp.key! : null;
  const back = `/finance/review?from=${from}&to=${to}`;
  const crumbs = [{ label: 'Management' }, { label: 'Management Review', href: back }, { label: 'Order cost ledger' }];
  if (!key) {
    // Pick an order: every order with Tally sales or cost in the period (same list as Management Review).
    const all = await backwardProfit(from, to).catch(() => null);
    return (
      <PageShell
        crumbs={crumbs}
        title="Order cost ledger"
        sub="Pick an order to see every Tally transaction that reaches it and the gaps."
        actions={
          <form className="flex flex-wrap items-end gap-2">
            <label className={ds.label}>From<input type="date" name="from" defaultValue={from} className={ds.field} /></label>
            <label className={ds.label}>To<input type="date" name="to" defaultValue={to} className={ds.field} /></label>
            <button className={ds.btnSecondary}>Show</button>
          </form>
        }
      >
        {!all ? (
          <Notice tone="red">Tally data could not be read.</Notice>
        ) : (
          <DataTable head={['PO / order', 'Client', 'Project / state', 'Out MT', 'Sales ₹', 'Cost ₹', 'Profit ₹', 'Direct %', '']} num={[3, 4, 5, 6, 7]} empty="No order has Tally sales or cost in the period.">
            {all.rows.map((o) => (
              <tr key={o.key} className={ds.trHover}>
                <td className={ds.tdStrong}>{o.info.poNo}</td>
                <td className={ds.td}>{o.info.client ?? '–'}</td>
                <td className={ds.td}>{[o.info.project, o.info.state].filter(Boolean).join(' · ') || '–'}</td>
                <td className={ds.tdNum}>{(o.outKg / 1000).toFixed(1)}</td>
                <td className={ds.tdNum}>{rs(o.sales)}</td>
                <td className={ds.tdNum}>{rs(o.totalCost)}</td>
                <td className={`${ds.tdNum} ${o.profit < 0 ? 'text-rose-700' : ''}`}>{rs(o.profit)}</td>
                <td className={ds.tdNum}>{o.directPct == null ? '–' : `${o.directPct}%`}</td>
                <td className={ds.td}>
                  <Link className={ds.link} href={`/finance/review/order?key=${o.key}&from=${from}&to=${to}`}>Ledger →</Link>
                  {!o.sales && <> <Pill tone="red">no sale mapped</Pill></>}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </PageShell>
    );
  }
  let r: Awaited<ReturnType<typeof backwardProfit>>;
  try {
    r = await backwardProfit(from, to, key);
  } catch (e) {
    return (
      <PageShell crumbs={crumbs} title="Order cost ledger">
        <Notice tone="red">Could not build the ledger: {(e as Error).message}</Notice>
      </PageShell>
    );
  }
  const row = r.rows.find((x) => x.key === key);
  const ledger = r.ledger ?? [];
  const gaps = r.gaps ?? [];
  const saleSum = ledger.filter((l) => l.kind === 'SALE').reduce((a, l) => a + l.amount, 0);
  const costSum = ledger.filter((l) => l.kind === 'COST').reduce((a, l) => a + l.amount, 0);
  const directSum = ledger.filter((l) => l.kind === 'COST' && l.how === 'DIRECT').reduce((a, l) => a + l.amount, 0);
  const diff = row ? Math.abs(costSum - row.totalCost) + Math.abs(saleSum - row.sales) : 0;
  const title = row?.info.poNo ?? key;
  // Tile filters (Puja 06-12-2026 tile rule): each tile opens the ledger lines behind it; profit / VA open all lines (sales + / cost −).
  const show = ['SALE', 'COST', 'DIRECT', 'ALL'].includes(sp.show ?? '') ? sp.show! : null;
  const shown = show === 'SALE' ? ledger.filter((l) => l.kind === 'SALE') : show === 'COST' ? ledger.filter((l) => l.kind === 'COST') : show === 'DIRECT' ? ledger.filter((l) => l.kind === 'COST' && l.how === 'DIRECT') : ledger;
  const shownSum = shown.reduce((a, l) => a + (show === 'ALL' && l.kind === 'COST' ? -l.amount : l.amount), 0);
  const tileFig = show === 'SALE' ? (row?.sales ?? 0) : show === 'COST' ? (row?.totalCost ?? 0) : show === 'DIRECT' ? directSum : (row?.profit ?? 0);
  const here = `/finance/review/order?key=${key}&from=${from}&to=${to}`;
  const tileLink = (x: string) => `${here}&show=${x}#ledger`;
  const byHead = COST_HEADS.filter((h) => h !== 'OVERHEAD').map((h) => ({ h, v: ledger.filter((l) => l.kind === 'COST' && l.head === h).reduce((a, l) => a + l.amount, 0) }));

  return (
    <PageShell
      crumbs={crumbs}
      title={`Order cost ledger – ${title}`}
      sub={
        <>
          {[row?.info.client, row?.info.project, row?.info.state].filter(Boolean).join(' · ') || '–'} · Tally {dmy(from)} to {dmy(to)}
          {row?.info.orderId ? (
            <>
              {' · '}
              <Link className={ds.link} href={`/orders/${row.info.orderId}`}>Open order</Link>
            </>
          ) : null}
        </>
      }
      actions={
        <form className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="key" value={key} />
          <label className={ds.label}>From<input type="date" name="from" defaultValue={from} className={ds.field} /></label>
          <label className={ds.label}>To<input type="date" name="to" defaultValue={to} className={ds.field} /></label>
          <button className={ds.btnSecondary}>Show</button>
        </form>
      }
    >
      <div className={ds.tiles}>
        <KpiTile label="Sales" value={`₹${lakh(row?.sales ?? 0)} L`} href={tileLink('SALE')} />
        <KpiTile label="Cost" value={`₹${lakh(row?.totalCost ?? 0)} L`} href={tileLink('COST')} />
        <KpiTile label="Profit" value={`₹${lakh(row?.profit ?? 0)} L`} tone={(row?.profit ?? 0) < 0 ? 'red' : 'green'} href={tileLink('ALL')} />
        <KpiTile label="VA %" value={row?.vaPct == null ? '–' : `${row.vaPct.toFixed(1)}%`} href={tileLink('ALL')} title="VA % = profit ÷ cost – opens its parts: every ledger line (sales +, cost −)" />
        <KpiTile label="Direct cost" value={row?.directPct == null ? '–' : `${row.directPct}%`} title="Cost tied by our PO no. / challan; the rest is the order's share of month costs" href={tileLink('DIRECT')} />
        <KpiTile label="Out" value={`${((row?.outKg ?? 0) / 1000).toFixed(1)} MT`} />
        <KpiTile label="Gaps" value={gaps.length} tone={gaps.length ? 'red' : 'green'} href={`${here}#gaps`} />
      </div>

      {gaps.length > 0 && (
        <div id="gaps" className="scroll-mt-20">
        <Panel title="Gaps – data that does not match (fix at the source: Tally or the app entry)">
          <ul className="list-disc space-y-1 pl-5 text-sm text-rose-800">
            {gaps.map((g, i) => <li key={i}>{g}</li>)}
          </ul>
        </Panel>
        </div>
      )}

      <Panel title="Cost by head" pad={false}>
        <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-sm">
          {byHead.map(({ h, v }) => (
            <span key={h}>
              <span className={ds.muted}>{COST_HEAD_LABELS[h]}</span> <b className="tabular-nums">₹{rs(v)}</b>
            </span>
          ))}
          <span>
            <span className={ds.muted}>Direct</span> <b className="tabular-nums">₹{rs(directSum)}</b> · <span className={ds.muted}>Lot-wise</span> <b className="tabular-nums">₹{rs(costSum - directSum)}</b>
          </span>
        </div>
      </Panel>

      {show && (
        <FilterHead
          id="ledger"
          back={here}
          tile={show === 'SALE' ? 'Sales' : show === 'COST' ? 'Cost' : show === 'DIRECT' ? 'Direct cost' : 'Profit / VA %'}
          figure={`₹${rs(shownSum)}`}
          n={shown.length}
          noun={['ledger line', 'ledger lines']}
          filter={show === 'SALE' ? 'sales reaching this order' : show === 'COST' ? 'cost lines (direct + lot-wise)' : show === 'DIRECT' ? 'cost tied by our PO no. / challan' : `all lines: sales − cost${row?.vaPct != null ? ` · VA ${row.vaPct.toFixed(1)}% = profit ÷ cost` : ''}`}
          check={{ tile: tileFig, list: shownSum, tol: 5, fmt: (n) => `₹${rs(n)}` }}
          why0="no Tally transaction of this kind reaches this order in the period."
        />
      )}
      <DataTable
        head={['Date', 'Type', 'Source', 'Voucher', 'Party', 'Item / process', 'Ref', 'Voucher ₹', 'Share', 'On this order ₹', 'Basis']}
        num={[7, 8, 9]}
        minWidth={1300}
        empty="No Tally transaction reaches this order in the period."
      >
        {shown.map((l, i) => (
          <tr key={i} className={ds.trHover}>
            <td className={ds.td}>{dmy(l.date)}</td>
            <td className={ds.td}>{l.kind === 'SALE' ? <Pill tone="green">Sale</Pill> : <Pill tone="neutral">{l.head ? COST_HEAD_LABELS[l.head] : 'Cost'}</Pill>}</td>
            <td className={ds.td}>{l.source}</td>
            <td className={ds.td}>{l.voucher ?? '–'}</td>
            <td className={ds.td}>{l.party ?? '–'}</td>
            <td className={ds.td}>{l.item ?? '–'}</td>
            <td className={ds.td}>{l.ref ?? '–'}</td>
            <td className={ds.tdNum}>{rs(l.voucherAmount)}</td>
            <td className={ds.tdNum}>{(l.share * 100).toFixed(l.share < 0.1 ? 1 : 0)}%</td>
            <td className={`${ds.tdNum} font-semibold ${l.kind === 'SALE' ? 'text-emerald-700' : 'text-slate-900'}`}>{rs(l.amount)}</td>
            <td className={ds.td}>
              <Pill tone={l.how === 'DIRECT' ? 'blue' : 'amber'}>{l.how === 'DIRECT' ? 'Direct' : 'Lot-wise'}</Pill> <span className={ds.muted}>{l.basis}</span>
            </td>
          </tr>
        ))}
      </DataTable>

      <Notice tone={diff > 5 ? 'red' : 'grey'}>
        Ledger total: sales ₹{rs(saleSum)}, cost ₹{rs(costSum)} ({ledger.length} line(s)).{' '}
        {row ? (diff > 5 ? `Differs from the order profit row by ₹${rs(diff)} – report this.` : 'Same as the order-wise profit on Management Review.') : 'This order has no sales or cost in the period.'}
      </Notice>
      <p className={ds.muted}>
        Direct = tied by our PO no. on the Tally purchase (split by that PO&apos;s indent kg), by the GI challan on the job-work bill (split by challan kg) or by the order ref on the sale. Lot-wise = a month&apos;s untied cost (zinc,
        consumables, labour, steel without our PO no.) over the orders whose lots went out that month, by kg; a month with no lot out is carried to the next. Fixed overheads are not in the loaded Tally reports and are not included.
        {r.notes.length ? ` Data notes: ${r.notes.join(' ')}` : ''}
      </p>
    </PageShell>
  );
}
