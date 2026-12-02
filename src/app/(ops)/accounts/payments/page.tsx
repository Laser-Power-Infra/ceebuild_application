import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { addDays } from '@/lib/accounts/dates';
import { PAYABLE_STATUSES, THREE_WAY_LABEL, type ThreeWayStatus } from '@/lib/accounts/matching';
import { paymentPlanView, threeWayMatch } from '@/modules/accounts/server/payments';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';
import { PayablesDetail } from '@/modules/accounts/ui/PayablesDetail';

export const metadata = { title: 'Payables & payment plan · Accounts' };
export const dynamic = 'force-dynamic';

const twTone = (s: string | null) => (!s ? 'grey' : PAYABLE_STATUSES.has(s as ThreeWayStatus) ? 'green' : 'red');

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const admin = can(role, 'accounts.approve');
  const [v, tw] = await Promise.all([paymentPlanView(get('week')), threeWayMatch()]);
  const back = `/accounts/payments?week=${v.weekStart}`;
  const p = v.plan;
  const editable = edit && (!p || p.status === 'DRAFT' || p.status === 'REJECTED');
  const total = p?.lines.reduce((a, l) => a + l.proposed, 0) ?? 0;
  const mismatches = tw.rows.filter((r) => !PAYABLE_STATUSES.has(r.status));
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="Payables & weekly payment plan" sub={`Three-way match PO ↔ GRN ↔ bill, then the week's payments – prepared by Accounts, approved by ${v.approver} (maker-checker: the preparer cannot approve).`} active="/accounts/payments" msg={msg} />

      <Section
        title={`Payment plan – week ${v.weekStart} to ${v.weekEnd}`}
        actions={
          <div className="flex items-center gap-2 text-xs">
            <Link className="text-blue-700 underline" href={`/accounts/payments?week=${addDays(v.weekStart, -7)}`}>← previous</Link>
            <Link className="text-blue-700 underline" href={`/accounts/payments?week=${addDays(v.weekStart, 7)}`}>next →</Link>
            <Badge tone={p?.status === 'APPROVED' ? 'green' : p?.status === 'REJECTED' ? 'red' : p?.status === 'SUBMITTED' ? 'amber' : 'grey'}>{p?.status ?? 'NOT STARTED'}</Badge>
          </div>
        }
        tone={p?.status === 'REJECTED' ? 'red' : undefined}
      >
        {p && (
          <p className="mb-2 text-[11px] text-slate-500">
            Prepared by {p.preparedByName ?? '–'}{p.submittedAt ? `, submitted ${p.submittedAt.slice(0, 16).replace('T', ' ')}` : ''}
            {p.approvedByName ? ` · ${p.status === 'APPROVED' ? 'approved' : 'decided'} by ${p.approvedByName} ${p.approvedAt?.slice(0, 16).replace('T', ' ')}` : ''}
            {p.decisionRemark ? ` · “${p.decisionRemark}”` : ''}
          </p>
        )}
        <Tbl head={['Pri.', 'Party', 'Bill', 'Due', 'Category', '3-way', 'Due amt', 'Proposed', 'Approved', 'Paid', '']} empty={p?.lines.length ? false : 'No lines yet – add from the payables below or by hand.'}>
          {p?.lines.map((l) => (
            <tr key={l.id}>
              <Td><Badge tone={l.priority === 'HIGH' ? 'red' : l.priority === 'LOW' ? 'grey' : 'blue'}>{l.priority}</Badge></Td>
              <Td>{l.party}</Td>
              <Td>{l.billRef ?? '–'}</Td>
              <Td>{l.dueDate ?? '–'}</Td>
              <Td>{l.category}</Td>
              <Td>{l.threeWay ? <Badge tone={twTone(l.threeWay)}>{THREE_WAY_LABEL[l.threeWay as ThreeWayStatus] ?? l.threeWay}</Badge> : '–'}</Td>
              <Td r>{rs(l.amountDue)}</Td>
              <Td r>{rs(l.proposed)}</Td>
              <Td r>
                {admin && p.status === 'SUBMITTED' ? <input form="decide" name={`approved_${l.id}`} defaultValue={l.proposed} className="w-24 rounded border border-slate-300 px-1 text-right text-xs" aria-label={`Approved amount ${l.party}`} /> : rs(l.approved)}
              </Td>
              <Td>
                {l.paidDate ? `${rs(l.paidAmount)} on ${l.paidDate}` : p.status === 'APPROVED' && edit ? (
                  <AForm op="plan.paid" back={back} className="flex items-center gap-1">
                    <Hidden name="id" value={l.id} />
                    <input name="paidDate" type="date" required className="rounded border border-slate-300 px-1 text-xs" aria-label="Paid date" />
                    <input name="paidAmount" defaultValue={l.approved ?? l.proposed} className="w-24 rounded border border-slate-300 px-1 text-right text-xs" aria-label="Paid amount" />
                    <Submit>Paid</Submit>
                  </AForm>
                ) : '–'}
              </Td>
              <Td>
                {editable && (
                  <AForm op="plan.remove" back={back}>
                    <Hidden name="id" value={l.id} />
                    <button className="text-[11px] text-rose-700 underline">remove</button>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {p && <p className="mt-2 text-xs font-semibold text-slate-700">Total proposed Rs {rs(total)}</p>}

        <div className="mt-3 flex flex-wrap gap-3">
          {p && edit && (p.status === 'DRAFT' || p.status === 'REJECTED') && (
            <AForm op="plan.submit" back={back}>
              <Hidden name="planId" value={p.id} />
              <Hidden name="decision" value="SUBMIT" />
              <Submit tone="green">Submit to {v.approver} for approval</Submit>
            </AForm>
          )}
          {p && edit && (p.status === 'SUBMITTED' || p.status === 'REJECTED') && (
            <AForm op="plan.submit" back={back}>
              <Hidden name="planId" value={p.id} />
              <Hidden name="decision" value="REOPEN" />
              <Submit tone="red">Reopen for changes</Submit>
            </AForm>
          )}
          {p && admin && p.status === 'SUBMITTED' && (
            <AForm id="decide" op="plan.decide" back={back} className="flex flex-wrap items-end gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-2">
              <Hidden name="planId" value={p.id} />
              <F label="Remark (required to reject)" name="remark" w="w-64" />
              <Sel label="Decision" name="decision" options={[['APPROVE', 'Approve'], ['REJECT', 'Reject']]} />
              <span className="text-[11px] text-slate-600">Approved amounts: edit in the table above (blank = proposed).</span>
              <Submit tone="green">Record decision</Submit>
            </AForm>
          )}
        </div>
        {p && admin && p.status === 'SUBMITTED' && <p className="mt-1 text-[11px] text-slate-500">Approved amounts typed in the table are sent with the decision.</p>}

        {editable && (
          <Add label="+ Add a payment line by hand (job work, statutory, loan, salary, other)">
            <AForm op="plan.add" back={back}>
              <Hidden name="weekStart" value={v.weekStart} />
              <F label="Party" name="party" required w="w-48" />
              <F label="Bill ref" name="billRef" />
              <F label="Bill date" name="billDate" type="date" w="w-36" />
              <F label="Due date" name="dueDate" type="date" w="w-36" />
              <Sel label="Category" name="category" options={['SUPPLIER', 'JOB_WORK', 'CONTRACTOR', 'TRANSPORT', 'STATUTORY', 'LOAN', 'SALARY', 'CAPEX', 'OTHER']} />
              <F label="Amount due" name="amountDue" type="number" />
              <F label="Proposed" name="proposedAmount" type="number" required />
              <Sel label="Priority" name="priority" options={['NORMAL', 'HIGH', 'LOW']} />
              <F label="Remarks" name="remarks" w="w-48" />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section title={`Payables to propose (Tally T11 – due by ${addDays(v.weekEnd, 7)} or overdue)`}>
        {!v.payablesLoaded && <p className="mb-2 text-xs text-amber-800">Tally T11 (payables) not loaded – add lines by hand.</p>}
        <Tbl head={['Party', 'Bill', 'Bill date', 'Due', 'Overdue', 'Group', '3-way', 'Amount', '']} empty={v.candidates.length ? false : v.payablesLoaded ? 'Nothing else due.' : false}>
          {v.candidates.slice(0, 150).map((c, i) => (
            <tr key={i}>
              <Td>{c.party}</Td>
              <Td>{c.billRef}</Td>
              <Td>{c.billDate ?? '–'}</Td>
              <Td>{c.dueDate ?? '–'}</Td>
              <Td r cls={c.overdueDays > 0 ? 'text-rose-700' : ''}>{c.overdueDays > 0 ? `${c.overdueDays} d` : '–'}</Td>
              <Td>{c.group}</Td>
              <Td>{c.threeWay ? <Badge tone={twTone(c.threeWay)}>{THREE_WAY_LABEL[c.threeWay]}</Badge> : <span className="text-slate-400">no PO ref</span>}</Td>
              <Td r>{rs(c.amount)}</Td>
              <Td>
                {editable && (
                  <AForm op="plan.add" back={back} className="flex items-center gap-1">
                    <Hidden name="weekStart" value={v.weekStart} />
                    <Hidden name="party" value={c.party} />
                    <Hidden name="billRef" value={c.billRef} />
                    {c.billDate && <Hidden name="billDate" value={c.billDate} />}
                    {c.dueDate && <Hidden name="dueDate" value={c.dueDate} />}
                    <Hidden name="category" value={c.group === 'GALV_JOBWORK' ? 'JOB_WORK' : c.group === 'FAB_CONTRACTORS' ? 'CONTRACTOR' : c.group === 'TRANSPORTERS' ? 'TRANSPORT' : 'SUPPLIER'} />
                    <Hidden name="amountDue" value={c.amount} />
                    {c.threeWay && <Hidden name="threeWayStatus" value={c.threeWay} />}
                    <input name="proposedAmount" defaultValue={c.amount} className="w-24 rounded border border-slate-300 px-1 text-right text-xs" aria-label="Proposed amount" />
                    <button className="text-[11px] font-semibold text-blue-700 underline">+ plan</button>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
      </Section>

      <Section id="three-way" title={`Three-way match – PO ↔ GRN ↔ bill (${mismatches.length} exception(s) of ${tw.rows.length})`}>
        <p className="mb-2 text-[11px] text-slate-500">
          PO qty, rate and GRN qty from the ERP PO register (erp_po_lines); bills = Tally purchase (T05) by our PO ref. {!tw.loaded.erp && 'ERP PO register not loaded. '}{!tw.loaded.tally && 'Tally T05 not loaded. '}Pay only “Matched” / “Part received” lines; explain the rest in the plan remarks. Tolerances: Settings.
        </p>
        <Tbl head={['Status', 'PO', 'Party', 'PO qty', 'PO rate', 'GRN qty', 'Billed qty', 'Bill amount', 'Bill rate', 'Bills', 'Note']} empty={tw.rows.length ? false : 'No POs with receipts or bills yet.'}>
          {[...mismatches, ...tw.rows.filter((r) => PAYABLE_STATUSES.has(r.status))].slice(0, 300).map((r, i) => (
            <tr key={i}>
              <Td><Badge tone={twTone(r.status)}>{r.label}</Badge></Td>
              <Td>{r.poNo ?? '–'}</Td>
              <Td>{r.party ?? '–'}</Td>
              <Td r>{rs(r.poQty)}</Td>
              <Td r>{r.poRate ?? '–'}</Td>
              <Td r>{rs(r.grnQty)}</Td>
              <Td r>{rs(r.billQty)}</Td>
              <Td r>{rs(r.billAmount)}</Td>
              <Td r>{r.billRate ?? '–'}</Td>
              <Td>{r.bills.join(', ') || '–'}</Td>
              <Td cls="text-slate-500">{r.note}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>

      {v.recent.length > 0 && (
        <p className="text-[11px] text-slate-500">
          Recent plans:{' '}
          {v.recent.map((r) => (
            <Link key={r.id} className="mr-2 text-blue-700 underline" href={`/accounts/payments?week=${r.weekStart}`}>
              {r.weekStart} ({r.status.toLowerCase()})
            </Link>
          ))}
        </p>
      )}
      <PayablesDetail back={`/accounts/payments?week=${v.weekStart}`} edit={edit} />
    </div>
  );
}
