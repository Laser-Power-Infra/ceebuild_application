import { SteelReconPanel } from '@/modules/finance/ui/SteelReconPanel';
import { StockNowPanel } from '@/modules/finance/ui/StockNowPanel';
import { pageRequires } from '@/lib/useCanEdit';
import { TallyFreshLine } from '@/modules/finance/ui/TallyFreshLine';
import { backwardProfit } from '@/modules/finance/server/backwardProfit';
import { salesMapCounts } from '@/modules/finance/server/salesOrderMap';
import { allRates } from '@/modules/costing/server/master';
import { pickRate } from '@/lib/costing/calc';
import { COST_HEADS, COST_HEAD_LABELS } from '@/lib/finance/backwardProfit';

export const metadata = { title: 'Management Review · Ceebuild' };
export const dynamic = 'force-dynamic';

// Management review (Puja 05-12-2026): Tally history of the last 2 years mapped backward – FY / monthly revenue,
// EBITDA (operating, before fixed overheads), steel stock movement, and order-wise profit (direct by PO / challan,
// rest lot-wise by the month the order's lot went out). Read-only.

const th = 'border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-right text-xs font-bold text-slate-700 first:text-left';
const td = 'border-b border-slate-200 px-2 py-1 text-right align-top text-[13px] tabular-nums first:text-left';
const field = 'h-8 rounded border border-slate-300 bg-white px-2 text-sm';
const lakh = (n: number | null | undefined) => (n == null ? '–' : (n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
const mt = (n: number | null | undefined) => (n == null ? '–' : (n / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 }));
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n.toFixed(1)}%`);
const rs = (n: number | null | undefined) => (n == null ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
const neg = (n: number | null | undefined) => (n != null && n < 0 ? 'text-red-700' : '');

function defaults() {
  const now = new Date();
  const fyStart = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return { from: `${fyStart - 1}-04-01`, to: now.toISOString().slice(0, 10) };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; q?: string }> }) {
  await pageRequires('money.view');
  const sp = await searchParams;
  const d = defaults();
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const from = ok(sp.from) ?? d.from;
  const to = ok(sp.to) ?? d.to;
  const q = (sp.q ?? '').trim().toLowerCase();
  let body: React.ReactNode;
  try {
    const [r, rates, sm] = await Promise.all([backwardProfit(from, to), allRates(), salesMapCounts(from, to)]);
    const minVa = pickRate(rates, 'MIN_VA_PCT', null, to)?.value ?? null;
    const rows = q ? r.rows.filter((x) => `${x.info.poNo} ${x.info.client ?? ''} ${x.info.project ?? ''} ${x.info.state ?? ''}`.toLowerCase().includes(q)) : r.rows;
    const tot = r.fy.reduce(
      (a, f) => ({ revenue: a.revenue + f.revenueRs, ebitda: a.ebitda + f.ebitdaRs, out: a.out + f.outKg, buy: a.buy + f.steelBuyKg }),
      { revenue: 0, ebitda: 0, out: 0, buy: 0 },
    );
    const last = r.mgmt[r.mgmt.length - 1];
    const tile = (label: string, value: string, sub?: string, cls = '') => (
      <div className="rounded border border-slate-200 bg-white p-2">
        <div className="text-xs text-slate-500">{label}</div>
        <div className={`text-lg font-bold ${cls}`}>{value}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </div>
    );
    body = (
      <>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          {tile('Revenue (sales + scrap)', `₹${lakh(tot.revenue)} L`)}
          {tile('EBITDA (operating)', `₹${lakh(tot.ebitda)} L`, tot.revenue > 0 ? `${((tot.ebitda / tot.revenue) * 100).toFixed(1)}% of revenue` : undefined, neg(tot.ebitda))}
          {tile('Output (GI-out / dispatch)', `${mt(tot.out)} MT`)}
          {/* Sales <-> order mapping (Puja 06-12-2026): vouchers mapped / auto-linked / pending fix / no order (genuine). */}
          <a href="/accounts/sales-map" className="block">
            {tile('Tally sales ↔ orders (vouchers)', `${sm.pending} pending fix`, `mapped ${sm.mapped} · auto-linked ${sm.auto}${sm.aiAuto ? ` (AI ${sm.aiAuto} in review)` : ''} · no order ${sm.noOrder} · pending ₹${lakh(sm.pendingAmount)} L`, sm.pending ? 'text-amber-700' : '')}
          </a>
        </div>
        {/* Puja 06-12-2026: Tally is the book figure; the difference from the factory stock is shown as gap lines. */}
        <h2 className="mt-2 text-base font-bold">Steel stock now</h2>
        <StockNowPanel />
        <h2 className="mt-2 text-base font-bold">Tally (book) vs factory – steel stock and steel bought</h2>
        <SteelReconPanel limit={30} back="/finance/review" />
        <div className="rounded bg-amber-50 p-2 text-xs text-amber-900">
          EBITDA (operating) = revenue − material consumed − galvanising / zinc − job work − consumables − contractor labour. <b>Before fixed overheads</b> (salaries, power, rent, admin, interest) – the Tally P&amp;L is not loaded into the app. ₹ in lakh, kg in MT.
          {r.notes.length > 0 && <div className="mt-1">{r.notes.join(' · ')}</div>}
        </div>

        <h2 className="mt-2 text-base font-bold">Financial year summary</h2>
        <div className="overflow-x-auto">
          <table className="min-w-[1100px] border-collapse">
            <thead><tr>{['FY', 'Months', 'Sales', 'Scrap', 'Material', 'Galv / zinc', 'Job work', 'Gross margin', 'Consumables', 'Labour', 'EBITDA', 'EBITDA %', 'Steel bought MT', 'Consumed MT', 'Output MT', 'Opening stock MT', 'Closing stock MT'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {r.fy.map((f) => (
                <tr key={f.fy}>
                  <td className={td}><b>{f.fy}</b></td><td className={td}>{f.months}</td><td className={td}>{lakh(f.salesRs)}</td><td className={td}>{lakh(f.scrapRs)}</td><td className={td}>{lakh(f.materialRs)}</td><td className={td}>{lakh(f.zincGalvRs)}</td><td className={td}>{lakh(f.jobWorkRs)}</td>
                  <td className={`${td} ${neg(f.grossRs)}`}>{lakh(f.grossRs)}</td><td className={td}>{lakh(f.consumableRs)}</td><td className={td}>{lakh(f.labourRs)}</td>
                  <td className={`${td} font-bold ${neg(f.ebitdaRs)}`}>{lakh(f.ebitdaRs)}</td><td className={`${td} ${neg(f.ebitdaPct)}`}>{pct(f.ebitdaPct)}</td>
                  <td className={td}>{mt(f.steelBuyKg)}</td><td className={td}>{mt(f.consumedKg)}</td><td className={td}>{mt(f.outKg)}</td><td className={td}>{mt(f.openingKg)}</td><td className={td}>{mt(f.closingKg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="mt-2 text-base font-bold">Month by month – EBITDA and steel stock movement</h2>
        <div className="overflow-x-auto">
          <table className="min-w-[1400px] border-collapse">
            <thead><tr>{['Month', 'Sales', 'Scrap', 'Opening MT', '+ Bought MT', '− Scrap MT', '− Closing MT', '= Consumed MT', 'Avg ₹/kg', 'Stock change', 'Material', 'Galv / zinc', 'Job work', 'Consumables', 'Labour', 'EBITDA', 'EBITDA %', 'Output MT', 'Sales ₹/kg', 'Cost ₹/kg', 'Note'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {r.mgmt.map((m) => (
                <tr key={m.month}>
                  <td className={td}>{m.month}</td><td className={td}>{lakh(m.salesRs)}</td><td className={td}>{lakh(m.scrapRs)}</td>
                  <td className={td}>{mt(m.openingKg)}</td><td className={td}>{mt(m.steelBuyKg)}</td><td className={td}>{mt(m.scrapKg)}</td><td className={td}>{mt(m.closingKg)}</td><td className={`${td} font-semibold`}>{mt(m.consumedKg)}</td>
                  <td className={td}>{rs(m.rate)}</td><td className={td}>{lakh(m.stockChangeRs)}</td><td className={td}>{lakh(m.materialRs)}</td><td className={td}>{lakh(m.zincGalvRs)}</td><td className={td}>{lakh(m.jobWorkRs)}</td><td className={td}>{lakh(m.consumableRs)}</td><td className={td}>{lakh(m.labourRs)}</td>
                  <td className={`${td} font-bold ${neg(m.ebitdaRs)}`}>{lakh(m.ebitdaRs)}</td><td className={`${td} ${neg(m.ebitdaPct)}`}>{pct(m.ebitdaPct)}</td>
                  <td className={td}>{mt(m.outKg)}</td><td className={td}>{rs(m.salesPerKg)}</td><td className={td}>{rs(m.costPerKg)}</td><td className={`${td} text-left text-xs text-slate-500`}>{m.flags.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-600">Consumed = opening + bought − scrap sold − closing (Tally T13 month-end steel stock, T05 steel purchases, scrap sales). Stock change valued at the month&apos;s average steel purchase rate (last known rate when nothing was bought). Material = steel purchases + stock decrease.</p>

        <h2 className="mt-2 text-base font-bold">Order-wise profit (backward mapped)</h2>
        <form className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} />
          <input name="q" defaultValue={sp.q ?? ''} placeholder="Search PO / client / project / state" className={`${field} w-72`} />
          <button className="h-8 rounded bg-slate-700 px-3 text-sm font-semibold text-white">Search</button>
          <span className="text-xs text-slate-600">{rows.length} order(s). Direct % = cost tied by our PO no. / challan; the rest is lot-wise (the month&apos;s cost over the orders whose lots went out that month, by kg).{minVa != null ? ` VA % red below ${minVa}% (Costing Master MIN_VA_PCT).` : ''}</span>
        </form>
        <div className="overflow-x-auto">
          <table className="min-w-[1400px] border-collapse">
            <thead><tr>{['PO / order', 'Client', 'Project / state', 'Out MT', 'Sales', ...COST_HEADS.filter((h) => h !== 'OVERHEAD').map((h) => COST_HEAD_LABELS[h]), 'Total cost', 'Profit', 'VA %', 'Direct %'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.key}>
                  <td className={td}>{o.info.orderId ? <a className="text-blue-700 underline" href={`/orders/${o.info.orderId}`}>{o.info.poNo}</a> : o.info.poNo}{' '}<a className="text-xs font-semibold text-blue-700 underline" href={`/finance/review/order?key=${o.key}&from=${from}&to=${to}`}>Ledger</a>{o.info.poDate ? <div className="text-xs text-slate-500">{o.info.poDate.split('-').reverse().join('-')}</div> : null}</td>
                  <td className={`${td} text-left`}>{o.info.client ?? '–'}</td>
                  <td className={`${td} text-left`}>{[o.info.project, o.info.state].filter(Boolean).join(' · ') || '–'}</td>
                  <td className={td}>{mt(o.outKg)}</td>
                  <td className={td}>{lakh(o.sales)}</td>
                  {COST_HEADS.filter((h) => h !== 'OVERHEAD').map((h) => <td key={h} className={td}>{lakh(o.costByHead[h] ?? 0)}</td>)}
                  <td className={td}>{lakh(o.totalCost)}</td>
                  <td className={`${td} font-bold ${neg(o.profit)}`}>{lakh(o.profit)}</td>
                  <td className={`${td} ${o.vaPct != null && minVa != null && o.vaPct < minVa ? 'font-bold text-red-700' : ''}`}>{o.sales ? pct(o.vaPct) : <span className="text-xs text-amber-700">no sale mapped</span>}</td>
                  <td className={td}>{o.directPct == null ? '–' : `${o.directPct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(r.carried.length > 0 || Object.keys(r.unallocated).length > 0) && (
          <div className="rounded border border-slate-200 bg-white p-2 text-xs text-slate-700">
            <b>Carried forward</b> (cost of a month with no lot out goes to the next month with output): {r.carried.map((c) => `${c.from} → ${c.to} ₹${lakh(c.amount)} L`).join(' · ') || 'none'}.{' '}
            <b>Not allocated</b> (after the last output): {Object.entries(r.unallocated).map(([h, v]) => `${COST_HEAD_LABELS[h as keyof typeof COST_HEAD_LABELS]} ₹${lakh(v)} L`).join(' · ') || 'none'}.
          </div>
        )}
        {r.unmatchedSales.count > 0 && (
          <details className="rounded border border-amber-200 bg-amber-50 p-2">
            <summary className="cursor-pointer text-sm font-semibold text-amber-900">Sales not mapped to an order – {r.unmatchedSales.count} line(s), ₹{lakh(r.unmatchedSales.amount)} L (map them on <a className="underline" href="/accounts/sales-map">Accounts → Tally sales ↔ orders</a>)</summary>
            <table className="mt-2 border-collapse">
              <thead><tr>{['Voucher', 'Date', 'Party', 'Ref in Tally', '₹'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{r.unmatchedSales.sample.map((s, i) => <tr key={i}><td className={td}>{s.voucher ?? '–'}</td><td className={td}>{s.date ?? '–'}</td><td className={`${td} text-left`}>{s.party ?? '–'}</td><td className={`${td} text-left`}>{s.ref ?? '–'}</td><td className={td}>{rs(s.amount)}</td></tr>)}</tbody>
            </table>
          </details>
        )}
      </>
    );
  } catch (e) {
    body = <div className="rounded bg-red-50 p-2 text-sm text-red-800">{(e as Error).message}</div>;
  }
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="text-lg font-bold">Management Review – EBITDA, stock movement, order profit</h1>
        <TallyFreshLine />
        <form className="flex items-end gap-2 text-xs">
          <label>From<br /><input type="date" name="from" defaultValue={from} className={field} /></label>
          <label>To<br /><input type="date" name="to" defaultValue={to} className={field} /></label>
          <button className="h-8 rounded bg-blue-600 px-3 text-sm font-semibold text-white">Show</button>
        </form>
      </div>
      {body}
    </div>
  );
}
