import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { card, td, th } from '@/modules/costing/ui/shared';
import { lostSummary } from '@/modules/growth/server/home';
import { GrowthHeader } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Lost enquiries · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Lost enquiries by reason code – monthly summary (reason code mandatory when marking Lost). */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const money = can(role, 'money.view');
  const l = await lostSummary();
  const codes = [...l.codes.map((c) => c.code), 'UNCODED'];
  const label = (c: string) => l.codes.find((x) => x.code === c)?.label ?? (c === 'UNCODED' ? 'No code (before 02-12-2026)' : c);
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Lost enquiries by reason" active="/growth/lost">
        Mark Lost on the Enquiries page (Admin): reason code is mandatory; competitor and L1 rate feed pricing intelligence. Reason codes are a master (lost_reason_codes).
      </GrowthHeader>
      <section className={`${card} overflow-x-auto p-0`}>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Month</th>
              {codes.map((c) => (
                <th key={c} className={`${th} text-right`} title={label(c)}>{c}</th>
              ))}
              <th className={`${th} text-right`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {!l.months.length && (
              <tr>
                <td colSpan={codes.length + 2} className={`${td} py-4 text-center text-slate-700`}>No lost enquiry yet.</td>
              </tr>
            )}
            {l.months.map((m) => (
              <tr key={m.month}>
                <td className={`${td} font-semibold`}>{m.month}</td>
                {codes.map((c) => (
                  <td key={c} className={`${td} text-right`}>{m.counts[c] ?? ''}</td>
                ))}
                <td className={`${td} text-right font-semibold`}>{m.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              {['Month', 'Party', 'Subject', 'Reason', 'Competitor', ...(money ? ['L1 Rs/kg'] : []), 'Note'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {l.rows.map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.month}</td>
                <td className={`${td} font-semibold`}>{r.partyName ?? '–'}</td>
                <td className={`${td} max-w-xs truncate`} title={r.subject ?? ''}>{r.subject ?? '–'}</td>
                <td className={td}>{r.reasonCode ? label(r.reasonCode) : <span className="text-amber-800">no code</span>}</td>
                <td className={td}>{r.competitor ?? '–'}</td>
                {money && <td className={td}>{r.l1RatePerKg ?? '–'}</td>}
                <td className={`${td} max-w-sm truncate`} title={r.outcomeNote ?? ''}>{r.outcomeNote ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
