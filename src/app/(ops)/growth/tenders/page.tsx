import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { tendersData } from '@/modules/growth/server/intel';
import { EditRecord, RecordForm, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader, fmtDate, rs, ymd } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Tenders · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const BID_FIELDS: FieldDef[] = [
  { name: 'tenderNo', label: 'Tender no.', required: true },
  { name: 'utility', label: 'Utility' },
  { name: 'title', label: 'Title', wide: true },
  { name: 'dueDate', label: 'Bid due', type: 'date' },
  { name: 'emdRs', label: 'EMD Rs', type: 'number' },
  { name: 'emdMode', label: 'EMD mode (BG / DD / online)' },
  { name: 'emdRef', label: 'EMD ref.' },
  { name: 'emdPaidOn', label: 'EMD paid on', type: 'date' },
  { name: 'emdReturnedOn', label: 'EMD returned on', type: 'date' },
  { name: 'status', label: 'Status', type: 'select', options: ['PLANNED', 'SUBMITTED', 'WON', 'LOST', 'WITHDRAWN'].map((x) => ({ value: x, label: x })) },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

/** Tender awards from the n8n AI scan (→ EPC prospects) and the tender bid / EMD register (off until direct bidding). */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const money = can(role, 'money.view');
  const d = await tendersData();
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Tenders" active="/growth/tenders">
        Ceebuild quotes only to EPCs (and Laser) – no direct tendering now. n8n scans utility tenders / awards with AI and posts winners to /api/n8n/tender-awards; structure-heavy awards (keywords: {d.keywords.join(', ')}) make the winning EPC a prospect (source TENDER).
      </GrowthHeader>
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Tender awards ({d.awards.length})</h2>
        <table className="mt-2 w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Award date', 'Utility', 'State', 'Tender no.', 'Work', 'Awarded to', ...(money ? ['Value'] : []), 'Structure-heavy', 'Prospect', 'Source'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!d.awards.length && (
              <tr>
                <td colSpan={10} className={`${td} py-4 text-center text-slate-700`}>No award received yet (n8n tender-scan workflow not set up / not active).</td>
              </tr>
            )}
            {d.awards.map((a) => (
              <tr key={a.id}>
                <td className={td}>{fmtDate(a.awardDate)}</td>
                <td className={td}>{a.utility ?? '–'}</td>
                <td className={td}>{a.state ?? '–'}</td>
                <td className={td}>{a.url ? <a className="text-blue-800 hover:underline" href={a.url} target="_blank" rel="noreferrer">{a.tenderNo}</a> : a.tenderNo}</td>
                <td className={`${td} max-w-sm truncate`} title={a.title}>{a.title}</td>
                <td className={`${td} font-semibold`}>{a.awardedTo}</td>
                {money && <td className={td}>{rs(a.valueRs?.toNumber())}</td>}
                <td className={td}>{a.structureHeavy ? <Badge tone="green">Yes</Badge> : 'No'}</td>
                <td className={td}>{a.prospectId ? <a className="text-blue-800 hover:underline" href="/growth/prospects?source=TENDER">#{a.prospectId}</a> : '–'}</td>
                <td className={td}>{a.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-sm font-semibold text-slate-900">Tender bid / EMD register</h2>
        {!d.registerEnabled ? (
          <p className="mt-1 text-xs text-amber-900">Built but switched off (Growth settings → tender register) until direct bidding starts.</p>
        ) : (
          <>
            {edit && (
              <details className="my-2">
                <summary className="cursor-pointer text-[12px] font-semibold text-blue-800">Add bid</summary>
                <div className="mt-2">
                  <RecordForm kind="tenderBid" fields={BID_FIELDS} initial={{ status: 'PLANNED' }} submitLabel="Add" />
                </div>
              </details>
            )}
            <table className="mt-2 w-full border-collapse">
              <thead>
                <tr>
                  {['Tender', 'Utility', 'Due', ...(money ? ['EMD'] : []), 'EMD ref.', 'Paid', 'Returned', 'Status', ''].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.bids.map((b) => (
                  <tr key={b.id}>
                    <td className={`${td} font-semibold`}>{b.tenderNo}</td>
                    <td className={td}>{b.utility ?? '–'}</td>
                    <td className={td}>{fmtDate(b.dueDate)}</td>
                    {money && <td className={td}>{rs(b.emdRs?.toNumber())}</td>}
                    <td className={td}>{b.emdRef ?? '–'}</td>
                    <td className={td}>{fmtDate(b.emdPaidOn)}</td>
                    <td className={td}>{fmtDate(b.emdReturnedOn)}</td>
                    <td className={td}>{b.status}</td>
                    <td className={td}>
                      {edit && (
                        <EditRecord
                          kind="tenderBid"
                          id={b.id}
                          fields={BID_FIELDS}
                          initial={{ tenderNo: b.tenderNo, utility: b.utility, title: b.title, dueDate: ymd(b.dueDate), emdRs: b.emdRs ? String(b.emdRs.toNumber()) : '', emdMode: b.emdMode, emdRef: b.emdRef, emdPaidOn: ymd(b.emdPaidOn), emdReturnedOn: ymd(b.emdReturnedOn), status: b.status, notes: b.notes }}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}
