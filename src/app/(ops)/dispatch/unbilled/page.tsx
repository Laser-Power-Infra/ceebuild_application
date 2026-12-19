import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { FixButton } from '@/components/fix/FixCell';
import { BackButton } from '@/components/hub/BackButton';
import { OUT_KIND_LABEL, OUT_SOURCE_LABEL, OUT_STATE_LABEL, unbilledSummary, type OutResult, type OutSource } from '@/lib/dispatch/unbilled';
import { UNBILLED_HREF, UNBILLED_LIST, unbilledData } from '@/modules/dispatch/server/unbilled';
import { AForm, AccountsHeader, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Unbilled dispatch · Dispatch' };
export const dynamic = 'force-dynamic';

type View = 'OPEN' | 'RED' | 'AMBER' | 'DONE';
const VIEWS: View[] = ['OPEN', 'RED', 'AMBER', 'DONE'];
const VIEW_LABEL: Record<View, string> = { OPEN: 'All unbilled', RED: 'Unbilled – check (red)', AMBER: 'Awaiting bill (amber)', DONE: 'Billed / returned / marked' };
const inView = (v: View, r: OutResult) =>
  v === 'OPEN' ? r.state === 'AWAITING' || r.state === 'UNBILLED' : v === 'RED' ? r.state === 'UNBILLED' : v === 'AMBER' ? r.state === 'AWAITING' : !(r.state === 'AWAITING' || r.state === 'UNBILLED');
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const kg = (n: number) => Math.round(n).toLocaleString('en-IN');
const TONE: Record<OutResult['tone'], string> = { red: 'bg-rose-100 text-rose-800', amber: 'bg-amber-100 text-amber-800', green: 'bg-emerald-100 text-emerald-800', grey: 'bg-slate-100 text-slate-700' };

/** Unbilled dispatch (Puja 06-12-2026): every material OUT checked against a Tally invoice or a return; the Home tile opens this list. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const money = can(role, 'money.view');
  const edit = can(role, 'accounts.edit');
  const v = (VIEWS as string[]).includes(get('v') ?? '') ? (get('v') as View) : 'OPEN';
  const src = (['APP', 'GATE', 'TALLY', 'SERVER'] as string[]).includes(get('src') ?? '') ? (get('src') as OutSource) : null;
  const d = await unbilledData();
  const s = d.settings;
  const sum = unbilledSummary(d.rows);
  const rows = d.rows.filter((r) => inView(v, r) && (!src || r.out.source === src)).sort((a, b) => b.ageDays - a.ageDays || b.out.kg - a.out.kg);
  const q = (p: { v?: View; src?: string | null }) => {
    const u = new URLSearchParams();
    u.set('v', p.v ?? v);
    const x = p.src === undefined ? src : p.src;
    if (x) u.set('src', x);
    return `${UNBILLED_HREF}?${u}`;
  };
  const back = q({});
  const bySource = (x: OutSource) => d.rows.filter((r) => r.out.source === x && (r.state === 'AWAITING' || r.state === 'UNBILLED')).length;
  return (
    <div className="flex flex-col gap-4">
      <BackButton fallback="/home" />
      <AccountsHeader
        tally
        title="Unbilled dispatch"
        sub={`Every lot that left the factory (app dispatches and challans, gate sheet OUT, Tally delivery notes / job-work OUT) is checked against a Tally sales invoice dated up to ${s.invoiceDays} days after it, or a return / job-work receipt (galvaniser, job worker, inter-company) up to ${s.returnDays} days after it – same party, same item / size, weight within ±${s.tolPct} %${s.galvGainPct ? ` (galvanised return up to +${s.galvGainPct} % for zinc)` : ''}. One fit = linked by the rules and recorded; unmatched up to ${s.awaitDays} days = "Awaiting bill" (amber), older = "Unbilled dispatch – check" (red, owner Accounts + Dispatch).`}
        msg={msg}
      />
      {d.notLoaded.length > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Not loaded: {d.notLoaded.join(' · ')}.</p>}
      {d.tallyFrom && (
        <p className="text-xs text-slate-500">
          Checked from {dmy(d.tallyFrom)} (first Tally sales voucher loaded); {d.beforeTally.toLocaleString('en-IN')} OUT(s) before that date are not checked. {d.duplicates.toLocaleString('en-IN')} OUT(s) were the same lot in two records and are counted once (App &gt; Gate sheet &gt; Server &gt; Tally). {d.jobWorkOuts.toLocaleString('en-IN')} send(s) to galvanisers / job workers are listed with their return, or a customer invoice as a &quot;Direct to site – to confirm&quot; option on Fix (accept it or not); they are not counted in the unbilled total – only extra load from the factory is (Puja 19-12-2026).
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Unbilled lots" value={d.tallyFrom ? sum.lots : '–'} sub={d.tallyFrom ? `${(sum.kg / 1000).toFixed(1)} MT${money ? ` · ₹${rs(sum.value)}` : ''}` : 'Tally sales not loaded'} tone={sum.red ? 'red' : sum.lots ? 'amber' : 'green'} href={q({ v: 'OPEN' })} />
        <Kpi label="Unbilled – check" value={sum.red} sub={`over ${s.awaitDays} days`} tone={sum.red ? 'red' : 'green'} href={q({ v: 'RED' })} />
        <Kpi label="Awaiting bill" value={sum.amber} sub={`0–${s.awaitDays} days`} tone={sum.amber ? 'amber' : 'green'} href={q({ v: 'AMBER' })} />
        <Kpi label="Billed / returned / marked" value={d.rows.length - sum.lots} sub={sum.autoNew ? `${sum.autoNew} matched by the rules, recorded on the next run` : undefined} href={q({ v: 'DONE' })} />
        <Kpi label="Without value" value={sum.noValue} sub="no order / party rate" />
      </div>

      <Section
        title={`${VIEW_LABEL[v]} – ${rows.length} lot(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {VIEWS.map((x) => (
              <Link key={x} href={q({ v: x })} className={`rounded-full px-3 py-1 text-xs font-semibold ${x === v ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {VIEW_LABEL[x]}
              </Link>
            ))}
            <span className="text-xs text-slate-400">|</span>
            <Link href={q({ src: null })} className={`rounded-full px-3 py-1 text-xs font-semibold ${!src ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-700'}`}>All sources</Link>
            {(['APP', 'GATE', 'TALLY'] as OutSource[]).map((x) => (
              <Link key={x} href={q({ src: x })} className={`rounded-full px-3 py-1 text-xs font-semibold ${src === x ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {OUT_SOURCE_LABEL[x]} ({bySource(x)})
              </Link>
            ))}
            <span className="rounded-full bg-slate-50 px-3 py-1 text-xs text-slate-400" title="Server 242 challans are not loaded in the app yet">Server – not loaded</span>
            <AForm op="unbilled.run" back={back} canEdit={edit} className="flex">
              <Submit>Run check now</Submit>
            </AForm>
          </div>
        }
      >
        <Tbl head={['Date out', 'Source', 'Type', 'Party', 'Vehicle', 'Weight kg', 'Challan / inv. no.', ...(money ? ['Value ₹'] : []), 'Days', 'Status', 'Bill / return', 'Action']} empty={rows.length ? false : 'Nothing here.'}>
          {await Promise.all(
            rows.slice(0, 500).map(async (r) => (
              <tr key={r.out.id}>
                <Td>{dmy(r.out.date)}</Td>
                <Td>{OUT_SOURCE_LABEL[r.out.source]}</Td>
                <Td>{OUT_KIND_LABEL[r.out.kind ?? 'NONE']}</Td>
                <Td cls="max-w-[220px] truncate">
                  {r.out.orderId ? <Link className="text-blue-700 underline" href={`/orders/${r.out.orderId}`}>{r.out.party ?? '–'}</Link> : (r.out.party ?? '–')}
                </Td>
                <Td>{r.out.vehicle ?? '–'}</Td>
                <Td r>{kg(r.out.kg)}</Td>
                <Td cls="max-w-[160px] truncate">{[r.out.challanNo, r.out.invoiceNo].filter(Boolean).join(' / ') || '–'}</Td>
                {money && <Td r>{r.value != null ? <span title={r.out.rateBasis ?? ''}>{rs(r.value)}</span> : '–'}</Td>}
                <Td r>{r.ageDays}</Td>
                <Td><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[r.tone]}`}>{OUT_STATE_LABEL[r.state]}</span></Td>
                <Td cls="max-w-[320px] whitespace-normal text-xs">
                  {r.match ? r.match.docs.map((x) => `${x.type === 'INVOICE' ? 'Inv.' : 'Return'} ${x.docNo ?? '–'} (${dmy(x.date)}, ${kg(x.kg)} kg)`).join(' + ') : null}
                  <div className="text-slate-500">{r.why}</div>
                </Td>
                <Td><FixButton list={UNBILLED_LIST} k={r.out.id} back={back} /></Td>
              </tr>
            )),
          )}
        </Tbl>
        {rows.length > 500 && <p className="mt-2 text-xs text-slate-500">First 500 of {rows.length} shown (oldest first) – use the filters.</p>}
      </Section>
    </div>
  );
}
