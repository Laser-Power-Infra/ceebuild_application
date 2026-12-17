import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { billMatchView } from '@/modules/accounts/server/billMatch';
import { kantaLegacyDocs } from '@/modules/accounts/server/kantaLegacy';
import { KANTA_FLOW_LABEL } from '@/lib/accounts/kantaLegacy';
import { filterHref } from '@/lib/ui/drillFilter';
import { FilterHead } from '@/components/hub/FilterHead';
import { AForm, AccountsHeader, Badge, F, Hidden, Kpi, Section, Sel, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Job-work Bill Check · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/bill-match';
const TONE = { MATCHED: 'green', DIFFERENCE: 'red', NO_RECEIPT: 'amber' } as const;

/** WP5: galvaniser bill three-way match (challan / received / bill) and job-work bills (Puja 01-12-2026). */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const status = get('status') ?? null;
  const kind = get('kind') ?? null;
  const above = get('above') === '1';
  const [v, kanta] = await Promise.all([billMatchView({ status, kind, above }), kantaLegacyDocs()]);
  const show = get('show') ?? null;
  // Tile filters on the bill list (Puja 06-12-2026 tile rule): open = not matched and no action yet; legacy = legacy-receipt state.
  const open = get('open') === '1';
  const legacy = get('legacy') === 'linked' || get('legacy') === 'fix' ? get('legacy') : null;
  const rows = v.rows.filter((r) => (!open || (r.status !== 'MATCHED' && !r.action)) && (!legacy || (legacy === 'linked' ? r.legacy?.state === 'LINKED' : !!r.legacy && (r.legacy.state === 'UNCLEAR' || r.legacy.state === 'NONE'))));
  const tileOf = open
    ? { tile: 'Open (no action yet)', n: v.counts.open, filter: 'not matched and no action taken' }
    : legacy === 'linked'
      ? { tile: 'Legacy receipts – linked', n: v.legacyCounts.linked, filter: 'bills linked to legacy receipts' }
      : legacy === 'fix'
        ? { tile: 'Legacy receipts – to fix', n: v.legacyCounts.toFix, filter: 'bills without an app challan, legacy match unclear / none' }
        : status
          ? { tile: status === 'MATCHED' ? 'Matched' : status === 'DIFFERENCE' ? 'Difference – debit note' : 'No receipt', n: v.counts[status as 'MATCHED' | 'DIFFERENCE' | 'NO_RECEIPT'] ?? null, filter: `result = ${status.toLowerCase().replace('_', ' ')}` }
          : above
            ? { tile: 'Above GI contract – debit note candidate', n: v.aboveContract, filter: 'bill rate above the GI contract' }
            : null;
  const tileHref = (p: Record<string, string>) => filterHref(BACK, p, 'bills');
  const topRise = v.rateUp.overall[0] ?? null;
  const dmy = (d: string) => d.split('-').reverse().join('-');
  const link = (k: string, val: string | null) => {
    const p = new URLSearchParams();
    if (k !== 'status' && status) p.set('status', status);
    if (k !== 'kind' && kind) p.set('kind', kind);
    if (val) p.set(k, val);
    return `${BACK}${p.toString() ? `?${p}` : ''}`;
  };
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally
        title="Job-work Bill Check (galvaniser / job work)"
        sub={`Every Tally T06 bill matched to its challans: galvaniser = challan (black sent) / received (lot links) / bill, on ${v.basis === 'BLACK' ? 'black' : 'galvanised'} weight${v.basisPending ? ' (basis pending from Puja)' : ''}; pick-up above norm and shortages are deducted. Job work = challan out / in (pieces back OK). Tolerance qty ${v.tol.qtyPct} %, rate ${v.tol.ratePct} %.`}
        active={BACK}
        msg={msg}
      />
      <TallyPendingHere flows={['jwbill']} />
      {!v.loaded && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">Tally T06 (job work) not loaded – nothing to match yet.</div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-7">
        <Kpi label="Matched" value={v.counts.MATCHED} tone="green" href={tileHref({ status: 'MATCHED' })} />
        <Kpi label="Difference – debit note" value={v.counts.DIFFERENCE} tone={v.counts.DIFFERENCE ? 'red' : undefined} href={tileHref({ status: 'DIFFERENCE' })} />
        <Kpi label="No receipt" value={v.counts.NO_RECEIPT} tone={v.counts.NO_RECEIPT ? 'amber' : undefined} href={tileHref({ status: 'NO_RECEIPT' })} />
        <Kpi label="Open (no action yet)" value={v.counts.open} tone={v.counts.open ? 'amber' : 'green'} href={tileHref({ open: '1' })} />
        <Kpi label="Rate increased (party + process line)" value={topRise ? `${v.rateUp.overall.length} · max +${topRise.pct} %` : 0} sub={topRise ? `${topRise.party} ${topRise.process}: Rs ${topRise.fromRate} (${dmy(topRise.fromDate)}) → Rs ${topRise.toRate} (${dmy(topRise.toDate)})` : 'no bill rate rise'} tone={topRise ? 'red' : 'green'} href={`${BACK}?show=rates`} />
        <Kpi label="Above GI contract – debit note candidate" value={v.aboveContract} sub={`GI master labour Rs/kg, tolerance ${v.giTol} %`} tone={v.aboveContract ? 'red' : 'green'} href={tileHref({ above: '1' })} />
        <Kpi label="Legacy receipts – linked / to fix" value={`${v.legacyCounts.linked} / ${v.legacyCounts.toFix}`} tone={v.legacyCounts.toFix ? 'amber' : 'green'} href={tileHref({ legacy: v.legacyCounts.toFix ? 'fix' : 'linked' })} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
        <AForm op="bill.legacyRun" back={BACK} canEdit={edit} className="inline">
          <Submit>Re-run legacy match (all bills)</Submit>
        </AForm>
        <span>Bills with no app challan: receipts of the same party {v.windowDays} days before the bill, weight within {v.tol.qtyPct} % – one fit links by itself (Auto - legacy match), the rest go to Fix. Sources: Kanta slip → App → Gate sheet (AD Report) → Server 242 → Tally.</span>
        {v.notLoaded.length > 0 && <span className="text-amber-700">Not loaded: {v.notLoaded.join('; ')}.</span>}
      </div>
      {show === 'rates' && (
        <Section title={`Rate increases between bill dates, same process line only (above ${v.riseTol} %)`}>
          <Tbl head={['Party', 'Process', 'Earlier bill', 'Rate', 'Later bill', 'Rate', '% increase']} empty={v.rateUp.steps.length ? false : 'No bill rate went up.'}>
            {v.rateUp.steps.map((x, i) => (
              <tr key={i}>
                <Td>{x.party}</Td>
                <Td>{x.process}</Td>
                <Td>{x.fromBill} · {dmy(x.fromDate)}</Td>
                <Td r>{x.fromRate}</Td>
                <Td>{x.toBill} · {dmy(x.toDate)}</Td>
                <Td r>{x.toRate}</Td>
                <Td r><Badge tone="red">+{x.pct} %</Badge></Td>
              </tr>
            ))}
          </Tbl>
          {v.rateUp.overall.length > 0 && (
            <div className="mt-2 text-[11px] text-slate-600">
              First → latest bill: {v.rateUp.overall.map((x) => `${x.party} ${x.process} Rs ${x.fromRate} (${dmy(x.fromDate)}) → Rs ${x.toRate} (${dmy(x.toDate)}) +${x.pct} %`).join(' · ')}
            </div>
          )}
          {v.rateUp.noQty.length > 0 && (
            <div className="mt-2 text-[11px] text-slate-600">
              No qty in Tally bill – rate not compared ({v.rateUp.noQty.length}): {v.rateUp.noQty.slice(0, 30).map((x) => `${x.party} ${x.process} bill ${x.billNo} (${dmy(x.date)})`).join(' · ')}{v.rateUp.noQty.length > 30 ? ' …' : ''}
            </div>
          )}
          <Link href={BACK} className="text-[11px] text-blue-700">hide</Link>
        </Section>
      )}
      <nav className="flex gap-2 text-xs">
        <Link href={link('kind', null)} className={`rounded-full border px-2 py-0.5 ${!kind ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>all</Link>
        <Link href={link('kind', 'GALV')} className={`rounded-full border px-2 py-0.5 ${kind === 'GALV' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>galvaniser</Link>
        <Link href={link('kind', 'JOBWORK')} className={`rounded-full border px-2 py-0.5 ${kind === 'JOBWORK' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>job work</Link>
        <Link href={link('kind', 'CONTRACTOR')} className={`rounded-full border px-2 py-0.5 ${kind === 'CONTRACTOR' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>contractor</Link>
        {above && <Link href={BACK} className="rounded-full border border-rose-300 px-2 py-0.5">above contract only – clear</Link>}
        {status && <Link href={link('status', null)} className="rounded-full border border-slate-200 px-2 py-0.5">clear status</Link>}
      </nav>
      {tileOf && <FilterHead id="bills" back={BACK} tile={tileOf.tile} n={rows.length} noun={['bill', 'bills']} filter={`${tileOf.filter}${kind ? ` · ${kind.toLowerCase()} only` : ''}`} check={kind ? null : { tile: tileOf.n, list: rows.length }} why0="no Tally T06 bill in this group." />}
      <Section title={`Bills (${rows.length})`}>
        <Tbl head={['Date', 'Type', 'Party', 'Bill', 'Challans', 'Sent', 'Received', 'Billed kg', 'Bill Rs', 'Rate bill / contract', 'Expected Rs', 'Deductions', 'Debit note', 'Result', 'Action']} empty={rows.length ? false : 'No bill.'}>
          {rows.map((r) => (
            <tr key={r.key} className={r.action ? '' : r.status === 'DIFFERENCE' ? 'bg-rose-50' : r.status === 'NO_RECEIPT' ? 'bg-amber-50' : ''}>
              <Td>{r.date}</Td>
              <Td>{r.kind === 'GALV' ? 'Galvaniser' : r.kind === 'CONTRACTOR' ? 'Contractor' : 'Job work'}</Td>
              <Td><div className="max-w-[10rem] truncate">{r.party}</div></Td>
              <Td><a href={r.href} className="text-blue-700">{r.billNo}</a></Td>
              <Td>
                <div className="max-w-[10rem] whitespace-normal">{r.challans.join(', ') || '–'}</div>
                {r.siteTags.length > 0 && <div className="text-[10px] text-slate-500">site: {r.siteTags.join(', ')}</div>}
                {r.matchedChallans.length > 0 && <div className="text-[10px] text-slate-500">{r.legacy?.state === 'LINKED' ? 'receipts' : 'lots'}: {r.matchedChallans.join(', ')}</div>}
              </Td>
              <Td r>{rs(r.sentQty)}{r.sentSource && <div className="text-[10px] text-slate-400">{r.sentSource}</div>}</Td>
              <Td r>
                {rs(r.receivedQty)}
                <div className="text-[10px] text-slate-400">{r.receivedSource ? `${r.receivedSource} · ` : ''}{r.basis}</div>
                {r.legacy && (
                  <a href={r.legacy.fixHref} className={`text-[10px] font-semibold ${r.legacy.state === 'LINKED' || r.legacy.state === 'NO_RECEIPT_OK' ? 'text-slate-500' : 'text-blue-700'}`} title={r.legacy.why}>
                    {r.legacy.state === 'LINKED' ? `linked${r.legacy.by ? ` · ${r.legacy.by}` : ''}` : r.legacy.state === 'NO_RECEIPT_OK' ? 'no receipt (noted)' : 'Fix'}
                  </a>
                )}
              </Td>
              <Td r>{r.billedKg !== null ? rs(r.billedKg) : <span className="text-[10px] text-amber-700">no qty in Tally bill</span>}</Td>
              <Td r>{rs(r.billedAmount)}</Td>
              <Td r>
                {r.billRate ?? '–'} / {r.contractRate ?? '–'}
                {r.contractCheck && <div className="text-[10px] text-slate-400">{r.contractCheck.source}</div>}
                {r.aboveContract && <div className="text-[10px] font-semibold text-rose-700">above contract – debit note candidate</div>}
              </Td>
              <Td r>{rs(r.expectedAmount)}</Td>
              <Td>
                {r.deductions.map((d, i) => (
                  <div key={i} className="text-[11px]">
                    {d.label}: {d.kg !== null ? `${d.kg} kg` : ''} {d.amount !== null ? `Rs ${rs(d.amount)}` : ''} <span className="text-slate-400">({d.note})</span>
                  </div>
                ))}
                {r.notes.map((n, i) => (
                  <div key={`n${i}`} className="text-[11px] text-slate-500">{n}</div>
                ))}
              </Td>
              <Td r>{rs(r.debitNote)}</Td>
              <Td><Badge tone={TONE[r.status]}>{r.label}</Badge></Td>
              <Td>
                {r.action ? (
                  <div className="text-[11px]">
                    <Badge tone={r.action.action === 'DEBIT_NOTE' ? 'blue' : 'green'}>{r.action.action.replace('_', ' ').toLowerCase()}</Badge>
                    {r.action.amount !== null && ` Rs ${rs(r.action.amount)}`} {r.action.ref ?? ''}
                    <div className="text-slate-400">{r.action.by} {r.action.at}{r.action.remarks ? ` – ${r.action.remarks}` : ''}</div>
                  </div>
                ) : null}
                {r.status !== 'MATCHED' && (
                  <details>
                    <summary className="cursor-pointer text-[11px] font-semibold text-blue-700">{r.action ? 'new action' : 'act'}</summary>
                    <AForm op="bill.action" back={BACK} canEdit={edit} className="mt-1 flex flex-wrap items-end gap-1">
                      <Hidden name="key" value={r.key} />
                      <Hidden name="kind" value={r.kind} />
                      <Hidden name="status" value={r.status} />
                      <Sel label="Action" name="action" options={[['DEBIT_NOTE', 'Debit note'], ['ACCEPTED', 'Accept as billed'], ['EXPLAINED', 'Explained']]} w="w-32" />
                      <F label="DN Rs" name="amount" type="number" def={r.debitNote} w="w-24" />
                      <F label="DN no." name="ref" w="w-24" />
                      <F label="Remarks" name="remarks" w="w-40" />
                      <Submit />
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
      </Section>
      {kanta.length > 0 && (
        <Section title={`Kanta weight vs document (${kanta.length})`}>
          <Tbl head={['Date', 'Movement', 'Party', 'Challan / bill / invoice', 'Document kg', 'Kanta kg', 'Document − kanta', 'Kanta slips', 'Vehicle']} empty={false}>
            {kanta.map((d) => {
              const diff = d.docKg === null ? null : Math.round((d.docKg - d.kg) * 100) / 100;
              const over = diff !== null && Math.round(diff) > 0 && diff > (d.kg * v.tol.qtyPct) / 100;
              return (
                <tr key={d.id} className={over ? 'bg-rose-50' : ''}>
                  <Td>{d.docDate}</Td>
                  <Td>{KANTA_FLOW_LABEL[d.flow]}</Td>
                  <Td>{d.party}</Td>
                  <Td>{d.docNo}</Td>
                  <Td r>{rs(d.docKg)}</Td>
                  <Td r>{rs(d.kg)}</Td>
                  <Td r>{rs(diff)}</Td>
                  <Td>{d.slips.join(', ')}</Td>
                  <Td>{d.vehicles.join(', ') || '–'}</Td>
                </tr>
              );
            })}
          </Tbl>
          <div className="mt-1 text-[11px] text-slate-500">Red = document more than {v.tol.qtyPct} % above the weighbridge. A slip shared by several documents is split on the document kg.</div>
        </Section>
      )}
    </div>
  );
}
