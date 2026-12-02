import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { previousMonth } from '@/lib/management/kpis';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { misList } from '@/modules/management/server/mis';
import { getGrowthSettings } from '@/modules/growth/server/settings';
import { fmtDate } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Monthly MIS · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Monthly MIS list: each month's snapshot (draft / locked), commentary status, review page. */
export default async function Page() {
  await pageRequires('management.open');
  const [rows, s] = await Promise.all([misList(), getGrowthSettings()]);
  const prev = previousMonth(istToday());
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Monthly MIS</h1>
        <p className="text-xs text-slate-700">
          n8n calls /api/n8n/mis-monthly on day {s.misDayOfMonth} of each month after the Tally sync: the previous month is generated, Puja edits / approves the commentary, the month is locked as a snapshot and n8n mails the PDF to admin users with a WhatsApp headline (the app sends nothing itself). 9 sections. Open: confirm the date; follow Laser&apos;s MIS format if one exists.
        </p>
      </div>
      <div>
        <Link className="rounded bg-blue-700 px-3 py-1 text-[12px] font-semibold text-white hover:bg-blue-800" href={`/management/mis/${prev}`}>
          Open {prev}
        </Link>
      </div>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {['Month', 'Status', 'Commentary', 'Generated', 'Locked', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={6} className={`${td} py-4 text-center text-slate-700`}>No MIS generated yet.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.month}>
                <td className={`${td} font-semibold`}>{r.month}</td>
                <td className={td}><Badge tone={r.status === 'LOCKED' ? 'green' : 'amber'}>{r.status}</Badge></td>
                <td className={td}>{r.commentaryStatus}{r.approvedByName ? ` (${r.approvedByName})` : ''}</td>
                <td className={td}>{fmtDate(r.generatedAt)} · {r.generatedByName ?? '–'}</td>
                <td className={td}>{fmtDate(r.lockedAt)}</td>
                <td className={td}>
                  <Link className="text-blue-800 hover:underline" href={`/management/mis/${r.month}`}>Review</Link>
                  {' · '}
                  <a className="text-blue-800 hover:underline" href={`/api/management/mis/${r.month}/pdf`} target="_blank" rel="noreferrer">PDF</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
