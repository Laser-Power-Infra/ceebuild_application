import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { BUDGET_HEADS, BUDGET_HEAD_LABEL } from '@/lib/accounts/matching';
import { BUDGET_VERSIONS, budgetView } from '@/modules/accounts/server/budget';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, lakh, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Budget · Accounts' };
export const dynamic = 'force-dynamic';

const mon = (m: string) => new Date(`${m}T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const admin = can(role, 'accounts.approve');
  const b = await budgetView(get('fy'), get('version'));
  const back = `/accounts/budget?fy=${b.fy}&version=${b.version}`;
  const locked = b.status === 'APPROVED';
  const prevFy = `${Number(b.fy.slice(0, 4)) - 1}-${String(Number(b.fy.slice(0, 4)) % 100).padStart(2, '0')}`;
  const nextFy = `${Number(b.fy.slice(0, 4)) + 1}-${String((Number(b.fy.slice(0, 4)) + 2) % 100).padStart(2, '0')}`;
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally title="Budget vs actual" sub={`Annual budget by month (sales, RM, conversion, job work, overheads, capex) and quarterly latest estimates; actuals from Tally; variance above ${b.threshold} % flagged for the MIS.`} active="/accounts/budget" msg={msg} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Link className="text-blue-700 underline" href={`/accounts/budget?fy=${prevFy}&version=${b.version}`}>← {prevFy}</Link>
        <span className="font-semibold">FY {b.fy}</span>
        <Link className="text-blue-700 underline" href={`/accounts/budget?fy=${nextFy}&version=${b.version}`}>{nextFy} →</Link>
        {BUDGET_VERSIONS.map((v) => (
          <Link key={v} href={`/accounts/budget?fy=${b.fy}&version=${v}`} className={`rounded-full border px-3 py-1 ${v === b.version ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700' : 'border-slate-200 text-slate-600'}`}>
            {v === 'BUDGET' ? 'Budget' : `Latest estimate ${v.slice(3)}`}
          </Link>
        ))}
        <Badge tone={locked ? 'green' : 'grey'}>{locked ? `Approved by ${b.approvedBy}` : 'Draft'}</Badge>
      </div>
      {(b.pending.period || b.pending.approver) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Pending input from management: {b.pending.period && 'budget period (FY April–March assumed)'}{b.pending.period && b.pending.approver && '; '}{b.pending.approver && `approver (${b.approver ?? 'to confirm'})`} – set in <Link className="underline" href="/accounts/settings">Settings</Link>.
        </div>
      )}

      <Section title={`Budget vs actual – ${b.version === 'BUDGET' ? 'Budget' : b.version} (Rs)`}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="px-2 py-1">Head</th>
                <th className="px-2 py-1" />
                {b.months.map((m) => <th key={m} className="whitespace-nowrap px-2 py-1 text-right">{mon(m)}</th>)}
                <th className="px-2 py-1 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {b.grid.map((g) => (
                <tr key={g.head} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap px-2 py-1 font-semibold">{BUDGET_HEAD_LABEL[g.head]}<div className="font-normal text-[10px] text-slate-400">actual: {g.actualSource}</div></td>
                  <td className="px-2 py-1 text-slate-500">Budget<br />Actual<br />Var %</td>
                  {g.cells.map((c) => (
                    <td key={c.month} className={`whitespace-nowrap px-2 py-1 text-right tabular-nums ${c.flagged ? 'bg-rose-50' : ''}`}>
                      {lakh(c.budget)}
                      <br />
                      {lakh(c.actual)}
                      <br />
                      <span className={c.flagged ? 'font-semibold text-rose-700' : 'text-slate-500'}>{c.pct === null ? '–' : `${c.pct > 0 ? '+' : ''}${c.pct}`}</span>
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-2 py-1 text-right font-semibold tabular-nums">{lakh(g.total.budget)}<br />{lakh(g.total.actual)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">Figures in lakh. Sales actual = Tally T01 taxable value; RM = T05 RM purchase lines; job work = T06. Conversion / overheads / capex have no Tally source in the app (no P&L) – reviewed in the MIS.</p>
      </Section>

      {b.flagged.length > 0 && (
        <Section title={`Variances above ${b.threshold} % (go to the MIS)`} tone="red">
          <Tbl head={['Head', 'Month', 'Budget', 'Actual', 'Variance %']}>
            {b.flagged.map((x, i) => (
              <tr key={i}>
                <Td>{BUDGET_HEAD_LABEL[x.head]}</Td>
                <Td>{mon(x.month)}</Td>
                <Td r>{rs(x.budget)}</Td>
                <Td r>{rs(x.actual)}</Td>
                <Td r cls="text-rose-700">{x.pct} %</Td>
              </tr>
            ))}
          </Tbl>
        </Section>
      )}

      <Section title={`Budget lines (${b.lines.length})`}>
        <Tbl head={['Month', 'Head', 'Segment', 'Amount', 'Qty MT', 'Remarks']} empty={b.lines.length ? false : 'No lines yet.'}>
          {b.lines.sort((x, y) => x.month.localeCompare(y.month) || x.head.localeCompare(y.head)).map((l) => (
            <tr key={l.id}>
              <Td>{mon(l.month)}</Td>
              <Td>{BUDGET_HEAD_LABEL[l.head] ?? l.head}</Td>
              <Td>{l.segment || '–'}</Td>
              <Td r>{rs(l.amount)}</Td>
              <Td r>{l.qtyMt ?? '–'}</Td>
              <Td>{l.remarks ?? ''}</Td>
            </tr>
          ))}
        </Tbl>
        {edit && !locked && (
          <Add label="+ Add / change a budget line (same month + head + segment overwrites)">
            <AForm op="budget.line" back={back}>
              <Hidden name="fy" value={b.fy} />
              <Hidden name="version" value={b.version} />
              <Sel label="Month" name="month" options={b.months.map((m) => [m.slice(0, 7), mon(m)] as [string, string])} w="w-28" />
              <Sel label="Head" name="head" options={BUDGET_HEADS.map((h) => [h, BUDGET_HEAD_LABEL[h]] as [string, string])} w="w-56" />
              <F label="Segment (e.g. Laser / outside, product)" name="segment" w="w-48" />
              <F label="Amount (Rs)" name="amount" type="number" />
              <F label="Qty MT" name="qtyMt" type="number" w="w-24" />
              <F label="Remarks (e.g. RM Rs/kg basis)" name="remarks" w="w-56" />
              <Submit>Save</Submit>
            </AForm>
          </Add>
        )}
        <div className="mt-3 flex flex-wrap gap-3">
          {edit && (
            <AForm op="budget.copy" back={back}>
              <Hidden name="fy" value={b.fy} />
              <Sel label="Copy from" name="from" options={BUDGET_VERSIONS} def={b.version} />
              <Sel label="to" name="to" options={BUDGET_VERSIONS} def="LE_Q1" />
              <Submit>Copy (start latest estimate)</Submit>
            </AForm>
          )}
          {admin && (
            <AForm op="budget.approve" back={back}>
              <Hidden name="fy" value={b.fy} />
              <Hidden name="version" value={b.version} />
              <Hidden name="decision" value={locked ? 'REOPEN' : 'APPROVE'} />
              <Submit tone={locked ? 'red' : 'green'}>{locked ? 'Reopen (unlock)' : 'Approve & lock this version'}</Submit>
            </AForm>
          )}
        </div>
      </Section>
    </div>
  );
}
