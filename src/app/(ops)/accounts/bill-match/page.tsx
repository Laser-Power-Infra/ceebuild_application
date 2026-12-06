import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { billMatchView } from '@/modules/accounts/server/billMatch';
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
  const v = await billMatchView({ status, kind });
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
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Kpi label="Matched" value={v.counts.MATCHED} tone="green" href={link('status', 'MATCHED')} />
        <Kpi label="Difference – debit note" value={v.counts.DIFFERENCE} tone={v.counts.DIFFERENCE ? 'red' : undefined} href={link('status', 'DIFFERENCE')} />
        <Kpi label="No receipt" value={v.counts.NO_RECEIPT} tone={v.counts.NO_RECEIPT ? 'amber' : undefined} href={link('status', 'NO_RECEIPT')} />
        <Kpi label="Open (no action yet)" value={v.counts.open} tone={v.counts.open ? 'amber' : 'green'} />
      </div>
      <nav className="flex gap-2 text-xs">
        <Link href={link('kind', null)} className={`rounded-full border px-2 py-0.5 ${!kind ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>all</Link>
        <Link href={link('kind', 'GALV')} className={`rounded-full border px-2 py-0.5 ${kind === 'GALV' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>galvaniser</Link>
        <Link href={link('kind', 'JOBWORK')} className={`rounded-full border px-2 py-0.5 ${kind === 'JOBWORK' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>job work</Link>
        <Link href={link('kind', 'CONTRACTOR')} className={`rounded-full border px-2 py-0.5 ${kind === 'CONTRACTOR' ? 'border-blue-600 font-semibold' : 'border-slate-200'}`}>contractor</Link>
        {status && <Link href={link('status', null)} className="rounded-full border border-slate-200 px-2 py-0.5">clear status</Link>}
      </nav>
      <Section title={`Bills (${v.rows.length})`}>
        <Tbl head={['Date', 'Type', 'Party', 'Bill', 'Challans', 'Sent', 'Received', 'Billed kg', 'Bill Rs', 'Rate bill / contract', 'Expected Rs', 'Deductions', 'Debit note', 'Result', 'Action']} empty={v.rows.length ? false : 'No bill.'}>
          {v.rows.map((r) => (
            <tr key={r.key} className={r.action ? '' : r.status === 'DIFFERENCE' ? 'bg-rose-50' : r.status === 'NO_RECEIPT' ? 'bg-amber-50' : ''}>
              <Td>{r.date}</Td>
              <Td>{r.kind === 'GALV' ? 'Galvaniser' : r.kind === 'CONTRACTOR' ? 'Contractor' : 'Job work'}</Td>
              <Td><div className="max-w-[10rem] truncate">{r.party}</div></Td>
              <Td><a href={r.href} className="text-blue-700">{r.billNo}</a></Td>
              <Td>
                <div className="max-w-[10rem] whitespace-normal">{r.challans.join(', ') || '–'}</div>
                {r.matchedChallans.length > 0 && <div className="text-[10px] text-slate-500">lots: {r.matchedChallans.join(', ')}</div>}
              </Td>
              <Td r>{rs(r.sentQty)}</Td>
              <Td r>{rs(r.receivedQty)}<div className="text-[10px] text-slate-400">{r.basis}</div></Td>
              <Td r>{rs(r.billedKg)}</Td>
              <Td r>{rs(r.billedAmount)}</Td>
              <Td r>{r.billRate ?? '–'} / {r.contractRate ?? '–'}</Td>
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
    </div>
  );
}
