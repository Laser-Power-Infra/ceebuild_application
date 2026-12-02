import Link from 'next/link';
import type { enquiryPipeline } from '@/modules/growth/server/pipeline';
import { stageOf } from '@/lib/growth/pipeline';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { fmtDate, pctTxt, rs } from './parts';

type Data = Awaited<ReturnType<typeof enquiryPipeline>>;

/** Enquiries page top (Puja 01-12-2026 23:25): pipeline, party-wise conversion (Laser clubbed), party click → its enquiries with state. */
export function EnquiryPipelinePanel({ data, party, money }: { data: Data; party: string | null; money: boolean }) {
  const f = data.funnel;
  const st = data.stages;
  return (
    <div className="flex flex-col gap-3">
      <section className={card}>
        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <span className="font-semibold text-slate-900">Pipeline</span>
          <span>Open enquiry {st.ENQUIRY}</span>
          <span>→ Quoted (open) {st.QUOTED}</span>
          <span>→ Converted {st.CONVERTED}</span>
          <span className="text-rose-800">Lost {st.LOST}</span>
          <span className="text-slate-600">Regret {st.REGRET}</span>
          <span className="text-slate-600">
            | Laser {f.laser.enquiries}/{f.laser.quoted}/{f.laser.converted} · outside {f.outside.enquiries}/{f.outside.quoted}/{f.outside.converted} (enq / quoted / PO) · prospects {f.outside.prospects}
          </span>
          <Link className="text-blue-800 hover:underline" href="/growth">Growth →</Link>
        </div>
      </section>
      <details className={`${card} overflow-x-auto p-0`} open={!!party}>
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-900">Party-wise conversion ({data.conversion.length} parties) – click a party for its enquiries</summary>
        <table className="w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Party', 'States', 'Enquiries', 'Quoted', 'Converted', 'Lost', 'Conv. % (no.)', 'Qty quoted MT', 'Conv. % (qty)', ...(money ? ['Value quoted', 'Conv. % (value)'] : [])].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.conversion.map((c) => (
              <tr key={c.party} className={c.party === party ? 'bg-blue-50' : ''}>
                <td className={`${td} font-semibold`}>
                  <Link className="text-blue-800 hover:underline" href={`/costing/enquiries?party=${encodeURIComponent(c.party)}`}>{c.party}</Link>
                </td>
                <td className={`${td} text-[12px]`}>{c.states.join(', ') || '–'}</td>
                <td className={td}>{c.enquiries}</td>
                <td className={td}>{c.quoted}</td>
                <td className={td}>{c.converted}</td>
                <td className={td}>{c.lost}</td>
                <td className={td}>{pctTxt(c.convPctNo)}</td>
                <td className={td}>{Math.round(c.qtyQuoted * 10) / 10}</td>
                <td className={td}>{pctTxt(c.convPctQty)}</td>
                {money && <td className={td}>{rs(c.valueQuoted)}</td>}
                {money && <td className={td}>{pctTxt(c.convPctValue)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {party && (
        <section className={`${card} overflow-x-auto p-0`}>
          <div className="flex items-center justify-between px-3 pt-3">
            <h2 className="text-sm font-semibold text-slate-900">Enquiries of {party} ({data.partyRows.length})</h2>
            <Link className="text-[12px] text-blue-800 hover:underline" href="/costing/enquiries">Close</Link>
          </div>
          <table className="mt-2 w-full border-collapse">
            <thead>
              <tr>
                {['Received', 'Party', 'State', 'Subject', 'Docket', 'Qty MT', ...(money ? ['Value'] : []), 'Stage'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.partyRows.map((r) => {
                const s = stageOf(r);
                return (
                  <tr key={r.id}>
                    <td className={td}>{fmtDate(r.mailDate)}</td>
                    <td className={td}>{r.party ?? '–'}</td>
                    <td className={`${td} font-semibold`}>{r.state ?? <span className="text-amber-800">state missing</span>}</td>
                    <td className={`${td} max-w-sm truncate`} title={r.row.subject ?? ''}>{r.row.subject ?? '–'}</td>
                    <td className={td}>{r.row.docketId ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.row.docketId}`}>{r.row.docketNo}</Link> : '–'}</td>
                    <td className={td}>{r.qtyMt ?? '–'}</td>
                    {money && <td className={td}>{rs(r.value)}</td>}
                    <td className={td}>
                      <Badge tone={s === 'CONVERTED' ? 'green' : s === 'LOST' ? 'red' : s === 'QUOTED' ? 'blue' : 'amber'}>{r.row.stage}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
