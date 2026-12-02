import { pageRequires } from '@/lib/useCanEdit';
import { nominationForPrint } from '@/modules/inspection/server/nominations';
import { SOURCE_LABEL, type NominationSource } from '@/lib/inspection/nomination';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Inspection nomination · Ceebuild' };

// Print of one inspection nomination (GAPS WP9): agency, inspector, letter, inspection dates and the
// call it belongs to – for the QC file / gate pass. Brand: "Ceebuild Company (P) Ltd." only.
// /nomination-print?id=<inspection_nominations.id>  → browser "Save as PDF".

const cell = 'border border-black px-2 py-1 align-top';
const dmy = (d: Date | string | null | undefined) => {
  if (!d) return '';
  const s = typeof d === 'string' ? d : d.toISOString();
  return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`;
};

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  await pageRequires('registers.view');
  const id = Number((await searchParams).id) || 0;
  const d = id ? await nominationForPrint(id) : null;
  if (!d) return <main className="p-6 text-sm">Nomination not found.</main>;
  const { r, order, call, insp } = d;
  const rows: [string, string][] = [
    ['PO no.', order?.poNumber ?? ''],
    ['Client', order?.client ?? ''],
    ['Project', order?.project ?? ''],
    ['Inspection call', call ? `${call.callNo ?? 'draft'}${call.callDate ? ` dated ${dmy(call.callDate)}` : ''}` : '–'],
    ['Inspecting agency', r.agency],
    ['Inspector', r.inspectorName],
    ['Designation', insp?.designation ?? ''],
    ['Mobile / e-mail', [insp?.mobile, insp?.email].filter(Boolean).join(' / ')],
    ['ID no.', insp?.idNo ?? ''],
    ['Nomination letter', `${r.letterNo ?? ''}${r.letterDate ? ` dated ${dmy(r.letterDate)}` : ''}`],
    ['Inspection dates', `${dmy(r.inspectionFrom)}${r.inspectionTo ? ` to ${dmy(r.inspectionTo)}` : ''}`],
    ['Place of inspection', r.place ?? call?.place ?? ''],
    ['Source of details', SOURCE_LABEL[r.source as NominationSource] ?? r.source],
    ['Remarks', r.remarks ?? ''],
  ];
  return (
    <main className="mx-auto max-w-[800px] bg-white p-6 text-[12px] text-black print:p-0">
      <style>{'@page { size: A4; margin: 12mm } @media print { .no-print { display: none } }'}</style>
      <div className="no-print mb-2 flex justify-end gap-2">
        <span className="self-center text-[11px] text-slate-500">Print → Save as PDF</span>
        <PrintButton />
      </div>
      <div className="flex items-center justify-between gap-4 border-b-2 border-black pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" className="h-10" />
        <div className="text-center">
          <div className="text-base font-bold">Ceebuild Company (P) Ltd.</div>
          <div className="text-sm font-bold">Inspection nomination</div>
        </div>
        <div className="text-right">Ref. N-{r.id}</div>
      </div>
      <table className="mt-4 w-full border-collapse">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td className={`${cell} w-48 font-bold`}>{k}</td>
              <td className={cell}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-16 flex justify-between">
        <div>Recorded by: {r.createdByName ?? ''}</div>
        <div className="text-center">
          <div className="h-10" />
          QC – Ceebuild Company (P) Ltd.
        </div>
      </div>
    </main>
  );
}
