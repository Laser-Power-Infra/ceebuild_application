import { pageRequires } from '@/lib/useCanEdit';
import type { WinLoss } from '@/lib/growth/pricing';
import { card, td, th } from '@/modules/costing/ui/shared';
import { pricingIntel } from '@/modules/growth/server/intel';
import { GrowthHeader, fmtDate } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Pricing intelligence · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

function WinLossTable({ title, rows }: { title: string; rows: WinLoss[] }) {
  return (
    <section className={`${card} overflow-x-auto p-0`}>
      <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">{title}</h2>
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr>
            {['', 'Won', 'Lost', 'Open', 'Win %'].map((h) => (
              <th key={h} className={th}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!rows.length && (
            <tr>
              <td colSpan={5} className={`${td} text-center text-slate-700`}>No data.</td>
            </tr>
          )}
          {rows.slice(0, 25).map((r) => (
            <tr key={r.key}>
              <td className={`${td} font-semibold`}>{r.key}</td>
              <td className={td}>{r.won}</td>
              <td className={td}>{r.lost}</td>
              <td className={td}>{r.open}</td>
              <td className={td}>{r.winPct ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Realised price vs RM spread, competitor rates from lost enquiries, win / loss by band / client / state / item. */
export default async function Page() {
  await pageRequires('money.view');
  const p = await pricingIntel();
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Pricing intelligence" active="/growth/pricing">
        Guidance only – never applied to a price. Quote lines come from approved / sent quotation snapshots (Rs/kg from the costing, else rate ÷ unit weight); competitor / L1 rates from enquiries marked Lost. The offer screen shows the last 3 similar quotes + latest L1 per item.
      </GrowthHeader>
      {p.notes.map((n) => (
        <div key={n} className="rounded border border-amber-300 bg-amber-50 px-3 py-1 text-[12px] text-amber-900">{n}</div>
      ))}
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Realised price vs RM cost (Rs/kg, Tally)</h2>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr>
              {['Month', 'Realised Rs/kg (T01)', 'RM Rs/kg (T05)', 'Spread Rs/kg'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.spread.map((s) => (
              <tr key={s.month}>
                <td className={td}>{s.month}</td>
                <td className={td}>{s.realisedPerKg ?? '–'}</td>
                <td className={td}>{s.rmPerKg ?? '–'}</td>
                <td className={`${td} font-semibold`}>{s.spreadPerKg ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Competitor rates from lost enquiries</h2>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr>
              {['Date', 'Party', 'Item', 'Competitor', 'L1 Rs/kg', 'Our Rs/kg', 'Gap %'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!p.competitorRates.length && (
              <tr>
                <td colSpan={7} className={`${td} text-center text-slate-700`}>No competitor rate recorded yet (enter it when marking an enquiry Lost).</td>
              </tr>
            )}
            {p.competitorRates.map((c, i) => (
              <tr key={i}>
                <td className={td}>{fmtDate(c.date)}</td>
                <td className={td}>{c.party ?? '–'}</td>
                <td className={`${td} max-w-xs truncate`}>{c.item ?? '–'}</td>
                <td className={td}>{c.competitor ?? '–'}</td>
                <td className={td}>{c.l1RatePerKg ?? '–'}</td>
                <td className={td}>{c.ourRatePerKg ?? '–'}</td>
                <td className={td}>{c.l1RatePerKg && c.ourRatePerKg ? Math.round(((c.ourRatePerKg - c.l1RatePerKg) / c.l1RatePerKg) * 1000) / 10 : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <WinLossTable title="Win / loss by price band (Rs/kg)" rows={p.winLoss.band} />
        <WinLossTable title="Win / loss by client" rows={p.winLoss.client} />
        <WinLossTable title="Win / loss by state" rows={p.winLoss.state} />
        <WinLossTable title="Win / loss by item" rows={p.winLoss.item} />
      </div>
    </div>
  );
}
