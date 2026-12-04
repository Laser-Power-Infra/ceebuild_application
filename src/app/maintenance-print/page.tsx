import { getJobCard } from '@/modules/factory/server/maintenance';

export const metadata = { title: 'Maintenance job card · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Printed day maintenance job card (user 04-12-2026; Puja R85): the jobs from 09:00 to 18:00 with blank Start / End /
 * Sign boxes for writing by hand – standard time is never printed. Ceebuild logo only.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const v = await getJobCard(sp.date);
  const cell = 'border border-black px-2 py-1 text-[12px] align-top';
  return (
    <main className="mx-auto max-w-[190mm] bg-white p-4 text-black print:p-0">
      <div className="mb-3 flex items-center justify-between">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" style={{ height: 34 }} />
        <div className="text-right">
          <div className="text-base font-bold">MAINTENANCE JOB CARD</div>
          <div className="text-xs">Ceebuild Company (P) Ltd. · Date {v.date.split('-').reverse().join('-')} · 09:00 – 18:00</div>
        </div>
      </div>
      <div className="mb-2 text-sm">Maintenance person: <b>{v.card?.assignee ?? v.maintenancePerson ?? '________________'}</b></div>
      {!v.card ? (
        <p className="text-sm">No job card for this date yet – make it on Factory entry → Maintenance.</p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {['#', 'Machine', 'Job', 'Start (HH:MM)', 'End (HH:MM)', 'Done / Not done', 'Remark', 'Sign'].map((h) => (
                <th key={h} className={`${cell} bg-slate-100 text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {v.card.lines.map((l, n) => (
              <tr key={l.id} style={{ height: 34 }}>
                <td className={cell}>{n + 1}</td>
                <td className={cell}>{l.machine}</td>
                <td className={cell}>{l.task}{l.kind === 'BREAKDOWN' ? ' (breakdown)' : ''}</td>
                <td className={cell} />
                <td className={cell} />
                <td className={cell} />
                <td className={cell} />
                <td className={cell} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-6 flex justify-between text-sm">
        <div>Maintenance person: ____________</div>
        <div>Checked by (supervisor): ____________</div>
      </div>
    </main>
  );
}
