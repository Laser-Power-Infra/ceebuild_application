import Link from 'next/link';
import { STOCK_GROUP_LABEL, PHYSICAL_GROUPS, verifiedText, type StockGroup } from '@/lib/satya/stockCheck';
import { stockCheckView } from '@/modules/satya/server/stockCheck';

// Management Review "Steel stock now" (Puja 06-12-2026): total MT, physically verified X MT (Y %) · last count, and the
// split by group. Unverified rows older than 30 days show amber. Same figures as Factory entry > Stock > Stock check.

const mt = (kg: number) => (kg / 1000).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : 'no count yet');

export async function StockNowPanel() {
  let v: Awaited<ReturnType<typeof stockCheckView>>;
  try {
    v = await stockCheckView();
  } catch (e) {
    return <div className="rounded bg-red-50 p-2 text-sm text-red-800">Steel stock could not be read: {(e as Error).message}</div>;
  }
  const s = v.summary;
  return (
    <div className="rounded border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div className="text-2xl font-bold">{mt(s.totalKg)} MT</div>
        <div className="text-sm">
          {s.checkedRows ? (
            <>
              physically verified <b>{mt(s.verifiedKg)} MT ({verifiedText(s).text})</b> of {mt(s.physicalKg)} MT countable · last count {dmy(s.lastCount)}
            </>
          ) : (
            <>
              <b className="text-amber-700">No physical check yet</b> ({mt(s.physicalKg)} MT countable{s.stockFrom ? `, counts from ${dmy(s.stockFrom)}` : ''})
            </>
          )}
          {s.staleRows > 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">{s.staleRows} row(s) not counted for over 30 days</span>}
        </div>
        <Link href="/receive?home=stock" className="ml-auto text-xs text-blue-700 underline">Stock check</Link>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-6">
        {(Object.keys(STOCK_GROUP_LABEL) as StockGroup[]).map((g) => {
          const x = s.groups[g];
          const phys = PHYSICAL_GROUPS.includes(g);
          return (
            <div key={g} className={`rounded border p-2 ${x.staleRows ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
              <div className="text-[11px] text-slate-500">{STOCK_GROUP_LABEL[g]}</div>
              <div className="font-semibold">{mt(x.kg)} MT</div>
              <div className="text-[11px] text-slate-500">{phys ? `verified ${mt(x.verifiedKg)} MT${x.staleRows ? ` · ${x.staleRows} old uncounted` : ''}` : g === 'AT_PARTY' ? 'challan balance' : 'from entries (book)'}</div>
            </div>
          );
        })}
      </div>
      <p className="mt-1 text-[11px] text-slate-500">Tally books only purchases, sales and scrap sales, so all of this is steel stock in Tally until sold. Countable = store, received uncut, loose cut pieces.</p>
    </div>
  );
}
