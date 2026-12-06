import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { shortPayView } from '@/modules/accounts/server/detail';
import { AForm, AccountsHeader, Badge, F, Hidden, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Short Payments & Deductions · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/receivables';
const TONE = { PAID_FULL: 'green', EXPLAINED: 'green', UNEXPLAINED: 'red', OVER_EXPLAINED: 'amber', OPEN: 'grey' } as const;

/** Receivables detail (Puja 01-12-2026): short-payment split (TDS, GST-TDS, retention, LD, debit notes) + collections due in 7 days. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const v = await shortPayView();
  const unexplained = v.rows.filter((r) => r.result.status === 'UNEXPLAINED');
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally
        title="Short Payments & Deductions (follow-ups)"
        sub={`Bill − received = short payment, split into TDS, GST-TDS, retention, LD, debit notes and other (suggested from Tally T09 receipts and T04 notes; within Rs ${v.tol} = explained). Collections are followed up from 7 days before the due date (Credit control reminders −7 / 0 / +7 / +15 / +30).`}
        active={BACK}
        msg={msg}
      />
      {!v.loaded && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">Tally T10 (receivables) not loaded – short payments show once it is.</div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Bills with short payment" value={v.rows.length} />
        <Kpi label="Not explained" value={unexplained.length} sub={`Rs ${rs(v.totals.unexplained)}`} tone={unexplained.length ? 'red' : 'green'} />
        {Object.entries(v.totals.byPart).slice(0, 3).map(([k, a]) => (
          <Kpi key={k} label={k} value={`Rs ${rs(a)}`} />
        ))}
      </div>

      <Section title={`Due in the next 7 days (${v.dueSoon.length}) – follow up now`}>
        <Tbl head={['Client', 'Bill', 'PO', 'Due', 'In', 'Amount']} empty={v.dueSoon.length ? false : 'Nothing falls due in the next 7 days.'}>
          {v.dueSoon.map((r) => (
            <tr key={`${r.party}-${r.billRef}`}>
              <Td>{r.party}</Td>
              <Td>{r.billRef}</Td>
              <Td>{r.po ?? '–'}</Td>
              <Td>{r.dueDate}</Td>
              <Td r>{r.daysLeft} d</Td>
              <Td r>{rs(r.amount)}</Td>
            </tr>
          ))}
        </Tbl>
        <p className="mt-1 text-[11px] text-slate-500">
          Reminder drafts (incl. the −7 day one) are on <Link href="/billing" className="text-blue-700">Billing › Credit control</Link>; the daily list also goes through the scheduler job “Accounts due reminders” (auto-send OFF by default).
        </p>
      </Section>

      <Section title={`Short-payment split (Tally T10 as on ${v.asOn ?? '–'})`}>
        <Tbl head={['Client', 'Bill', 'PO', 'Bill amt', 'Received', 'Short', 'TDS', 'GST-TDS', 'Retention', 'LD', 'Debit notes', 'Other', 'Unexplained', 'Status', '']} empty={v.rows.length ? false : 'No short payment.'}>
          {v.rows.map((r) => (
            <tr key={r.key} className={r.result.status === 'UNEXPLAINED' ? 'bg-rose-50' : ''}>
              <Td><div className="max-w-[10rem] truncate">{r.party}</div></Td>
              <Td>{r.billRef}</Td>
              <Td>{r.orderId ? <Link href={`/orders/${r.orderId}?tab=billing`} className="text-blue-700">{r.po ?? '#'}</Link> : '–'}</Td>
              <Td r>{rs(r.billAmount)}</Td>
              <Td r>{rs(r.received)}</Td>
              <Td r>{rs(r.result.short)}</Td>
              <Td r>{rs(r.split.tds)}</Td>
              <Td r>{rs(r.split.gstTds)}</Td>
              <Td r>{rs(r.split.retention)}</Td>
              <Td r>{rs(r.split.ld)}</Td>
              <Td r>{rs(r.split.debitNote)}</Td>
              <Td r>{rs(r.split.other)}</Td>
              <Td r cls={r.result.status === 'UNEXPLAINED' ? 'font-semibold text-rose-700' : ''}>{rs(r.result.unexplained)}</Td>
              <Td>
                <Badge tone={TONE[r.result.status]}>{r.label}</Badge>
                {!r.saved && <div className="text-[10px] text-slate-400">suggested</div>}
              </Td>
              <Td>
                <details>
                  <summary className="cursor-pointer text-[11px] font-semibold text-blue-700">split</summary>
                  <AForm op="rec.split" back={BACK} canEdit={edit} className="mt-1 flex flex-wrap items-end gap-1">
                    <Hidden name="party" value={r.party} />
                    <Hidden name="billRef" value={r.billRef} />
                    <Hidden name="billAmount" value={r.billAmount} />
                    <Hidden name="received" value={r.received} />
                    {r.orderId && <Hidden name="orderId" value={r.orderId} />}
                    <F label="TDS" name="tds" type="number" def={r.split.tds} w="w-20" />
                    <F label="GST-TDS" name="gstTds" type="number" def={r.split.gstTds} w="w-20" />
                    <F label="Retention" name="retention" type="number" def={r.split.retention} w="w-20" />
                    <F label="LD" name="ld" type="number" def={r.split.ld} w="w-20" />
                    <F label="Debit notes" name="debitNote" type="number" def={r.split.debitNote} w="w-20" />
                    <F label="Other" name="other" type="number" def={r.split.other} w="w-20" />
                    <F label="Other is" name="otherNote" def={r.split.otherNote} w="w-28" />
                    <F label="Remarks" name="remarks" def={r.split.remarks} w="w-36" />
                    <Submit />
                  </AForm>
                </details>
              </Td>
            </tr>
          ))}
        </Tbl>
      </Section>
    </div>
  );
}
