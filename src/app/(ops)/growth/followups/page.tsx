import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { card, td, th } from '@/modules/costing/ui/shared';
import { followupLists } from '@/modules/growth/server/home';
import { FollowupButton } from '@/modules/growth/ui/forms';
import { GrowthHeader, fmtDate, rs } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Follow-ups · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Quote follow-ups (day 3 / 7 / 15 after the offer was sent) and dormant-client reactivation. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const money = can(role, 'money.view');
  const f = await followupLists();
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Follow-ups" active="/growth/followups">
        Quote follow-up on day {f.days.join(' / ')} after the offer was sent (Growth settings), until PO / Lost / Regret. Dormant = no order for {f.dormantDays} days (Laser clubbed as one client). Each logged follow-up is kept with who, when and what was said.
      </GrowthHeader>
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Quote follow-ups due ({f.quotes.length})</h2>
        <table className="mt-2 w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              {['Party', 'Subject', 'Docket', 'Offer sent', 'Step', 'Due', 'Late', ...(money ? ['Value'] : []), ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!f.quotes.length && (
              <tr>
                <td colSpan={9} className={`${td} py-4 text-center text-slate-700`}>No follow-up due.</td>
              </tr>
            )}
            {f.quotes.map((q) => (
              <tr key={q.refKey} className={q.overdueDays > 2 ? 'bg-amber-50' : ''}>
                <td className={`${td} font-semibold`}>{q.party ?? '–'}</td>
                <td className={`${td} max-w-xs truncate`} title={q.subject ?? ''}>{q.subject ?? '–'}</td>
                <td className={td}>{q.docketId ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${q.docketId}`}>{q.docketNo}</Link> : '–'}</td>
                <td className={td}>{fmtDate(q.sentOn)}</td>
                <td className={td}>Day {q.step}</td>
                <td className={td}>{fmtDate(q.dueOn)}</td>
                <td className={td}>{q.overdueDays ? `${q.overdueDays} d` : 'today'}</td>
                {money && <td className={td}>{rs(q.value)}</td>}
                <td className={td}>{edit && <FollowupButton kind="QUOTE" refKey={q.refKey} step={q.step} label={`Done – day ${q.step}`} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section id="dormant" className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Dormant clients ({f.dormant.length})</h2>
        <table className="mt-2 w-full min-w-[800px] border-collapse">
          <thead>
            <tr>
              {['Client', 'Last order', 'Days since', 'Orders', ...(money ? ['Past value'] : []), 'Last reactivation call', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!f.dormant.length && (
              <tr>
                <td colSpan={7} className={`${td} py-4 text-center text-slate-700`}>No dormant client.</td>
              </tr>
            )}
            {f.dormant.map((d) => (
              <tr key={d.client}>
                <td className={`${td} font-semibold`}>{d.client}</td>
                <td className={td}>{fmtDate(d.lastOrder)}</td>
                <td className={td}>{d.daysSince}</td>
                <td className={td}>{d.orders}</td>
                {money && <td className={td}>{rs(d.value)}</td>}
                <td className={td}>{fmtDate(d.lastFollowup)}</td>
                <td className={td}>{edit && <FollowupButton kind="DORMANT" refKey={`client:${d.client}`} step={0} label="Log reactivation" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Recent follow-ups</h2>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr>
              {['When', 'Kind', 'Reference', 'Step', 'By', 'Note'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {f.recent.map((l, i) => (
              <tr key={i}>
                <td className={td}>{fmtDate(l.doneAt)}</td>
                <td className={td}>{l.kind}</td>
                <td className={td}>{l.refKey}</td>
                <td className={td}>{l.step || '–'}</td>
                <td className={td}>{l.byName ?? '–'}</td>
                <td className={td}>{l.note ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
