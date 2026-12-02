import Link from 'next/link';
import type { enquiryPipeline } from '@/modules/growth/server/pipeline';
import { LASER_GROUP } from '@/lib/growth/pipeline';
import { PIPE_LABEL, PIPE_STAGES } from '@/lib/enquiry/summary';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { EnquiryDriveButton, EnquiryPlaceEdit } from '@/modules/itemMaster/ui/forms';
import { fmtDate, pctTxt, rs } from './parts';

type Data = Awaited<ReturnType<typeof enquiryPipeline>>;

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Enquiries page top (Puja 01-12-2026 23:25 + enquiries/admin mail §1): period filter, Include / Exclude
 * Laser, stage tiles, party-wise summary (Laser clubbed, expandable to its enquiries with end client),
 * state-wise view, party click → its enquiries with a state-wise summary and the editable state.
 */
export function EnquiryPipelinePanel({ data, party, money, canEdit = false, expandLaser = false }: { data: Data; party: string | null; money: boolean; canEdit?: boolean; expandLaser?: boolean }) {
  const f = data.funnel;
  const flt = data.filter;
  const qs = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const all = { from: flt.from, to: flt.to, laser: flt.laser === 'exclude' ? 'exclude' : null, party, ...extra };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    const s = p.toString();
    return `/costing/enquiries${s ? `?${s}` : ''}`;
  };
  return (
    <div className="flex flex-col gap-3">
      <form className={`${card} flex flex-wrap items-end gap-3 text-[12px]`} action="/costing/enquiries">
        <label className="flex flex-col">
          From
          <input type="date" name="from" defaultValue={flt.from ?? ''} className="h-8 rounded border border-slate-300 px-2" />
        </label>
        <label className="flex flex-col">
          To
          <input type="date" name="to" defaultValue={flt.to ?? ''} className="h-8 rounded border border-slate-300 px-2" />
        </label>
        <label className="flex flex-col">
          Laser
          <select name="laser" defaultValue={flt.laser} className="h-8 rounded border border-slate-300 px-2">
            <option value="include">Include Laser</option>
            <option value="exclude">Exclude Laser</option>
          </select>
        </label>
        {party && <input type="hidden" name="party" value={party} />}
        <button className="h-8 rounded border border-slate-300 bg-white px-3 font-semibold">Apply</button>
        <Link className="text-blue-800 hover:underline" href="/costing/enquiries">Clear</Link>
        <span className="text-slate-600">
          Laser {f.laser.enquiries}/{f.laser.quoted}/{f.laser.converted} · outside {f.outside.enquiries}/{f.outside.quoted}/{f.outside.converted} (enq / quoted / PO) · prospects {f.outside.prospects} ·{' '}
          <Link className="text-blue-800 hover:underline" href="/growth">Growth →</Link>
        </span>
      </form>
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        {PIPE_STAGES.map((s, i) => (
          <div key={s} className={`rounded-lg border px-3 py-2 ${s === 'WON' ? 'border-emerald-300 bg-emerald-50' : s === 'LOST' ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-white'}`}>
            <div className="text-[11px] font-semibold uppercase text-slate-600">
              {i > 0 && s !== 'LOST' ? '→ ' : ''}
              {PIPE_LABEL[s]}
            </div>
            <div className="text-xl font-semibold text-slate-900">{data.pipeTiles[s]}</div>
          </div>
        ))}
      </section>
      <details className={`${card} overflow-x-auto p-0`} open={!!party || expandLaser}>
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-900">Party-wise summary ({data.summary.length} parties) – click a party for its enquiries</summary>
        <table className="w-full min-w-[1300px] border-collapse">
          <thead>
            <tr>
              {['Party', 'States', 'Enquiries', 'Offers', 'Won', 'Lost', 'MT enq. → conv.', 'Conv. % (no.)', 'Conv. % (qty)', ...(money ? ['Value enq. → conv.', 'Conv. % (value)'] : []), 'Avg VA %', 'Main lost reason'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.summary.map((c) => (
              <tr key={c.party} className={c.party === party ? 'bg-blue-50' : ''}>
                <td className={`${td} font-semibold`}>
                  <Link className="text-blue-800 hover:underline" href={qs({ party: c.party, expand: null })}>{c.party}</Link>
                  {c.laser && (
                    <Link className="ml-2 text-[11px] font-normal text-blue-800 hover:underline" href={qs({ expand: expandLaser ? null : 'laser' })}>
                      {expandLaser ? 'collapse' : 'expand'}
                    </Link>
                  )}
                </td>
                <td className={`${td} text-[12px]`}>{c.states.join(', ') || '–'}</td>
                <td className={td}>{c.enquiries}</td>
                <td className={td}>{c.offers}</td>
                <td className={td}>{c.won}</td>
                <td className={td}>{c.lost}</td>
                <td className={td}>
                  {r1(c.qtyEnquired)} → {r1(c.qtyConverted)}
                </td>
                <td className={td}>{pctTxt(c.convPctNo)}</td>
                <td className={td}>{pctTxt(c.convPctQty)}</td>
                {money && (
                  <td className={td}>
                    {rs(c.valueEnquired)} → {rs(c.valueConverted)}
                  </td>
                )}
                {money && <td className={td}>{pctTxt(c.convPctValue)}</td>}
                <td className={`${td} ${c.avgVaPct !== null && c.avgVaPct < 8 ? 'font-semibold text-rose-700' : ''}`}>{pctTxt(c.avgVaPct)}</td>
                <td className={td}>{c.mainLostReason ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {expandLaser && (
          <div className="border-t border-slate-200 px-3 py-2">
            <h3 className="text-[13px] font-semibold text-slate-900">{LASER_GROUP} – underlying enquiries ({data.laserRows.length})</h3>
            <table className="mt-1 w-full border-collapse">
              <thead>
                <tr>
                  {['Received', 'Party', 'End client / utility', 'State', 'Subject', 'Docket', 'Qty MT', ...(money ? ['Value'] : []), 'Stage'].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.laserRows.map((r) => (
                  <tr key={r.id}>
                    <td className={td}>{fmtDate(r.mailDate)}</td>
                    <td className={td}>{r.party ?? '–'}</td>
                    <td className={`${td} font-semibold`}>{r.endClient ?? '–'}</td>
                    <td className={td}>{r.state ?? '–'}</td>
                    <td className={`${td} max-w-sm truncate`} title={r.row.subject ?? ''}>{r.row.subject ?? '–'}</td>
                    <td className={td}>{r.row.docketId ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.row.docketId}`}>{r.row.docketNo}</Link> : '–'}</td>
                    <td className={td}>{r.qtyMt ?? '–'}</td>
                    {money && <td className={td}>{rs(r.value)}</td>}
                    <td className={td}>{PIPE_LABEL[r.pipe]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
      <details className={`${card} overflow-x-auto p-0`}>
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-900">State-wise view ({data.byState.length} states)</summary>
        <StateTable rows={data.byState} money={money} />
      </details>
      {party && (
        <section className={`${card} overflow-x-auto p-0`}>
          <div className="flex items-center justify-between px-3 pt-3">
            <h2 className="text-sm font-semibold text-slate-900">Enquiries of {party} ({data.partyRows.length})</h2>
            <Link className="text-[12px] text-blue-800 hover:underline" href={qs({ party: null })}>Close</Link>
          </div>
          <div className="px-3 pt-2 text-[12px] font-semibold text-slate-700">State-wise summary</div>
          <StateTable rows={data.partyStates} money={money} />
          <table className="mt-3 w-full min-w-[1300px] border-collapse">
            <thead>
              <tr>
                {['Docket', 'Date', 'State (district / site)', 'Utility / end client', 'Item', 'Finish', 'Qty MT', ...(money ? ['Value'] : []), 'Stage', 'Offer date', 'VA %', 'Result', 'Drive'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.partyRows.map((r) => (
                <tr key={r.id}>
                  <td className={td}>{r.row.docketId ? <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.row.docketId}`}>{r.row.docketNo}</Link> : '–'}</td>
                  <td className={td}>{fmtDate(r.mailDate)}</td>
                  <td className={`${td} font-semibold`}>
                    {r.state ?? <span className="text-amber-800">state missing</span>}
                    {r.district ? <span className="font-normal"> · {r.district}</span> : ''}
                    {r.stateEdited && <span className="ml-1 text-[10px] font-normal text-slate-500">(edited)</span>}
                    {canEdit && <EnquiryPlaceEdit intakeId={r.id} state={r.state} district={r.district} endClient={r.endClient} />}
                  </td>
                  <td className={td}>{r.endClient ?? '–'}</td>
                  <td className={`${td} max-w-xs truncate`} title={r.row.subject ?? ''}>{r.row.subject ?? '–'}</td>
                  <td className={td}>{r.finishes.length ? r.finishes.join(', ') : <span className="text-rose-700">not specified</span>}</td>
                  <td className={td}>{r.qtyMt ?? '–'}</td>
                  {money && <td className={td}>{rs(r.value)}</td>}
                  <td className={td}>
                    <Badge tone={r.pipe === 'WON' ? 'green' : r.pipe === 'LOST' ? 'red' : r.pipe === 'OFFER_SENT' || r.pipe === 'FOLLOW_UP' ? 'blue' : 'amber'}>{PIPE_LABEL[r.pipe]}</Badge>
                  </td>
                  <td className={td}>{fmtDate(r.row.sentOn ?? r.row.quoted)}</td>
                  <td className={`${td} ${r.vaPct !== null && r.vaPct < 8 ? 'font-semibold text-rose-700' : ''}`}>{pctTxt(r.vaPct)}</td>
                  <td className={td}>{r.pipe === 'WON' ? 'Won' : r.pipe === 'LOST' ? `${r.outcome === 'REGRET' ? 'Regret' : 'Lost'}${r.lostReason && r.lostReason !== 'REGRET' ? ` – ${r.lostReason}` : ''}` : 'Open'}</td>
                  <td className={td}>{canEdit ? <EnquiryDriveButton intakeId={r.id} status={r.driveStatus} url={r.driveUrl} won={r.pipe === 'WON'} /> : r.driveUrl ? <a className="text-blue-800 hover:underline" href={r.driveUrl} target="_blank" rel="noreferrer">Drive</a> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function StateTable({ rows, money }: { rows: Data['byState']; money: boolean }) {
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr>
          {['State', 'Enquiries', 'Won', 'MT enq. → conv.', ...(money ? ['Value enq. → conv.'] : []), 'Conv. % (no.)'].map((h) => (
            <th key={h} className={th}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s.state}>
            <td className={`${td} font-semibold ${s.state === 'State missing' ? 'text-amber-800' : ''}`}>{s.state}</td>
            <td className={td}>{s.enquiries}</td>
            <td className={td}>{s.won}</td>
            <td className={td}>
              {r1(s.qtyEnquired)} → {r1(s.qtyConverted)}
            </td>
            {money && (
              <td className={td}>
                {rs(s.valueEnquired)} → {rs(s.valueConverted)}
              </td>
            )}
            <td className={td}>{pctTxt(s.convPctNo)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
