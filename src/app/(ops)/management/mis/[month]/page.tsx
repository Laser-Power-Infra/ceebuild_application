import { notFound } from 'next/navigation';
import { pageRequires } from '@/lib/useCanEdit';
import { MIS_SECTIONS, type MisData } from '@/lib/management/mis';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { misMonth } from '@/modules/management/server/mis';
import { MisView } from '@/modules/management/ui/MisView';
import { EditRecord, MisControls, QuickSet, RecordForm, type FieldDef } from '@/modules/growth/ui/forms';
import { fmtDate, ymd } from '@/modules/growth/ui/parts';

export const metadata = { title: 'MIS review · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Monthly review page: the month's MIS (draft / locked), commentary edited and approved by Puja, action log. */
export default async function Page({ params }: { params: Promise<{ month: string }> }) {
  await pageRequires('management.open');
  const { month } = await params;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) notFound();
  const { snap, actions, placeholder } = await misMonth(month);
  const fields: FieldDef[] = [
    { name: 'month', label: 'Month', required: true },
    { name: 'section', label: 'MIS section', type: 'select', options: MIS_SECTIONS.map((s) => ({ value: s.key, label: s.title })) },
    { name: 'action', label: 'Action', required: true, wide: true },
    { name: 'ownerName', label: 'Owner' },
    { name: 'dueDate', label: 'Due', type: 'date' },
    { name: 'status', label: 'Status', type: 'select', options: ['OPEN', 'DONE', 'DROPPED'].map((x) => ({ value: x, label: x })) },
    { name: 'outcome', label: 'Outcome', type: 'textarea' },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          MIS {month} {snap && <Badge tone={snap.status === 'LOCKED' ? 'green' : 'amber'}>{snap.status}</Badge>}
        </h1>
        <p className="text-xs text-slate-700">
          {snap ? `Generated ${fmtDate(snap.generatedAt)} by ${snap.generatedByName ?? '–'}${snap.lockedAt ? ` · locked ${fmtDate(snap.lockedAt)} by ${snap.lockedByName}` : ''}.` : 'Not generated yet.'} Flow figures are for the month; order book / outstanding / risk are as on the generation date.
        </p>
      </div>
      <section className={card}>
        <MisControls month={month} status={snap?.status ?? null} commentaryStatus={snap?.commentaryStatus ?? null} commentary={snap?.commentary ?? null} placeholder={placeholder} exists={!!snap} />
      </section>
      {snap && <MisView data={snap.data as unknown as MisData} />}
      <section className={`${card} overflow-x-auto`}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Review actions ({actions.length})</h2>
        <details className="mb-3">
          <summary className="cursor-pointer text-[12px] font-semibold text-blue-800">Add action</summary>
          <div className="mt-2">
            <RecordForm kind="misAction" fields={fields} initial={{ month, status: 'OPEN' }} submitLabel="Add" />
          </div>
        </details>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {['Section', 'Action', 'Owner', 'Due', 'Status', 'Outcome', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {actions.map((a) => (
              <tr key={a.id}>
                <td className={td}>{MIS_SECTIONS.find((s) => s.key === a.section)?.title ?? '–'}</td>
                <td className={`${td} font-semibold`}>{a.action}</td>
                <td className={td}>{a.ownerName ?? '–'}</td>
                <td className={td}>{fmtDate(a.dueDate)}</td>
                <td className={td}><Badge tone={a.status === 'DONE' ? 'green' : a.status === 'DROPPED' ? 'slate' : 'amber'}>{a.status}</Badge></td>
                <td className={td}>{a.outcome ?? '–'}</td>
                <td className={td}>
                  <div className="flex flex-col gap-1">
                    {a.status === 'OPEN' && <QuickSet kind="misAction" id={a.id} values={{ status: 'DONE' }} label="Done" />}
                    <EditRecord kind="misAction" id={a.id} fields={fields} initial={{ month: a.month, section: a.section, action: a.action, ownerName: a.ownerName, dueDate: ymd(a.dueDate), status: a.status, outcome: a.outcome }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
