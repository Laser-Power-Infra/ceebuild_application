import Link from 'next/link';
import type { offerGuidance } from '@/modules/growth/server/intel';
import { card, td, th } from '@/modules/costing/ui/shared';
import { fmtDate } from './parts';

type Rows = Awaited<ReturnType<typeof offerGuidance>>;

/** Offer screen: last 3 similar quotes + latest L1 per item (guidance only, never applied). */
export function OfferGuidancePanel({ rows }: { rows: Rows }) {
  if (!rows.length) return null;
  return (
    <section className={`${card} overflow-x-auto p-0`}>
      <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Price guidance – last 3 similar quotes + latest L1 (guidance only)</h2>
      <table className="mt-2 w-full min-w-[900px] border-collapse">
        <thead>
          <tr>
            {['Item', 'Similar quotes (date · docket · party · Rs/kg · outcome)', 'Latest L1'].map((h) => (
              <th key={h} className={th}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className={`${td} max-w-xs font-semibold`}>{r.item}</td>
              <td className={`${td} text-[12px]`}>
                {r.similar.length
                  ? r.similar.map((q, k) => (
                      <div key={k}>
                        {fmtDate(q.quotedOn)} · <Link className="text-blue-800 hover:underline" href={`/costing/docket/${q.docketId}`}>{q.docketNo ?? q.docketId}</Link> · {q.party ?? '–'} · {q.ratePerKg ?? '–'} · {q.outcome}
                      </div>
                    ))
                  : 'No similar quote.'}
              </td>
              <td className={`${td} text-[12px]`}>{r.l1 ? `${r.l1.l1RatePerKg} Rs/kg (${r.l1.competitor ?? 'competitor ?'}, ${fmtDate(r.l1.date)})` : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
