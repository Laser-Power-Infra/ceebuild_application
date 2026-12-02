import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { CATEGORY_LABEL, IN_CATEGORIES, OUT_CATEGORIES, SCENARIOS } from '@/lib/accounts/cashflow';
import { cashFlowView, cashItems } from '@/modules/accounts/server/cashflow';
import { today } from '@/modules/accounts/server/common';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, lakh, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: '13-week cash flow · Accounts' };
export const dynamic = 'force-dynamic';

const SCEN_LABEL: Record<string, string> = { BASE: 'Base', BEST: 'Best (collections earlier)', WORST: 'Worst (later + part)' };

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const [v, items] = await Promise.all([cashFlowView(get('scenario')), cashItems()]);
  const back = `/accounts/cashflow?scenario=${v.scenario}`;
  const r = v.result;
  const cats = [...IN_CATEGORIES, ...OUT_CATEGORIES].filter((c) => r.weeks.some((w) => w.byCategory[c]));
  const t = today();
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="Rolling 13-week cash flow" sub="Inflows at each client's actual payment pattern, LC / BOE, discounting and releases; outflows from the payment plan, payables, RM ordered / to buy, job work, salaries, statutory, loans and capex. Weeks below the minimum cash line are red." active="/accounts/cashflow" msg={msg} />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {SCENARIOS.map((s) => (
          <Link key={s} href={`/accounts/cashflow?scenario=${s}`} className={`rounded-full border px-3 py-1 ${s === v.scenario ? 'border-blue-600 bg-blue-50 font-semibold text-blue-700' : 'border-slate-200 text-slate-600'}`}>
            {SCEN_LABEL[s]}
          </Link>
        ))}
        <span className="ml-2 text-slate-500">Opening {rs(r.opening)} · minimum cash {r.minCash === null ? <Badge tone="amber">pending input</Badge> : rs(r.minCash)} · lowest week {r.lowest ? `${r.lowest.week} (${rs(r.lowest.closing)})` : '–'} · max funding gap {rs(r.maxGap)}</span>
        {edit && (
          <AForm op="cash.snapshot" back={back} className="ml-auto">
            <Hidden name="scenario" value={v.scenario} />
            <Submit>Freeze this week&apos;s forecast</Submit>
          </AForm>
        )}
      </div>
      {v.alert && <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{v.alert} (n8n reads /api/n8n/cash-alert for the WhatsApp alert; sending is off unless CASH_ALERT_AUTO_SEND = 1.)</div>}
      {(v.openingNote || v.notes.length > 0) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {v.openingNote && <div>{v.openingNote}</div>}
          {v.notes.map((n) => <div key={n}>{n}</div>)}
        </div>
      )}

      <Section title={`Weeks from ${r.start} (${SCEN_LABEL[v.scenario]})`}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="sticky left-0 bg-white px-2 py-1">Rs</th>
                {r.weeks.map((w) => (
                  <th key={w.index} className={`whitespace-nowrap px-2 py-1 text-right ${w.red ? 'bg-rose-50 text-rose-700' : ''}`}>
                    W{w.index}
                    <div className="font-normal">{w.start.slice(8, 10)}-{w.start.slice(5, 7)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              <Row label="Opening" vals={r.weeks.map((w) => w.opening)} />
              {cats.map((c) => (
                <Row key={c} label={CATEGORY_LABEL[c] ?? c} vals={r.weeks.map((w) => w.byCategory[c] ?? 0)} muted />
              ))}
              <Row label="Net" vals={r.weeks.map((w) => w.net)} />
              <Row label="Closing" vals={r.weeks.map((w) => w.closing)} bold red={r.weeks.map((w) => w.red)} />
              {r.minCash !== null && <Row label="Minimum cash" vals={r.weeks.map(() => r.minCash!)} muted />}
              {r.minCash !== null && <Row label="Funding gap" vals={r.weeks.map((w) => w.gap)} red={r.weeks.map((w) => w.gap > 0)} />}
            </tbody>
          </table>
        </div>
      </Section>

      {v.vsActual && (
        <Section title={`Forecast vs actual – forecast frozen for the week of ${v.snapshotOf}`}>
          <Tbl head={['Week', 'Forecast closing', 'Actual bank position', 'Difference', '%']}>
            {v.vsActual.map((x) => (
              <tr key={x.start}>
                <Td>{x.start}</Td>
                <Td r>{rs(x.forecast)}</Td>
                <Td r>{rs(x.actual)}</Td>
                <Td r cls={(x.diff ?? 0) < 0 ? 'text-rose-700' : ''}>{rs(x.diff)}</Td>
                <Td r>{x.diffPct === null ? '–' : `${x.diffPct} %`}</Td>
              </tr>
            ))}
          </Tbl>
          <p className="mt-1 text-[11px] text-slate-500">Large differences point at a wrong payment pattern or a missing flow – correct the source (plan, register, manual item).</p>
        </Section>
      )}

      <Section title="Manual items – capex, releases, loans, other (one-off or recurring)">
        <Tbl head={['Date', 'In / out', 'Category', 'Party', 'Amount', 'Repeat', 'Until', 'Scenario', 'Remarks', '']} empty={items.length ? false : 'None.'}>
          {items.map((i) => (
            <tr key={i.id}>
              <Td>{i.date}</Td>
              <Td><Badge tone={i.direction === 'IN' ? 'green' : 'red'}>{i.direction}</Badge></Td>
              <Td>{CATEGORY_LABEL[i.category] ?? i.category}</Td>
              <Td>{i.party ?? ''}</Td>
              <Td r>{rs(i.amount)}</Td>
              <Td>{i.recurrence}</Td>
              <Td>{i.until ?? '–'}</Td>
              <Td>{i.scenario}</Td>
              <Td>{i.remarks ?? ''}</Td>
              <Td>
                <AForm op="cash.itemDelete" back={back} canEdit={edit}>
                  <Hidden name="id" value={i.id} />
                  <button className="text-[11px] text-rose-700 underline">delete</button>
                </AForm>
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && (
          <div className="grid gap-2 md:grid-cols-2">
            <Add label="+ Inflow (release, discounting, other)">
              <AForm op="cash.item" back={back}>
                <Hidden name="direction" value="IN" />
                <F label="Date" name="itemDate" type="date" def={t} required w="w-36" />
                <Sel label="Category" name="category" options={['RELEASE', 'DISCOUNTING', 'LC_BOE', 'OTHER_IN'].map((c) => [c, CATEGORY_LABEL[c]] as [string, string])} w="w-44" />
                <F label="Party" name="party" />
                <F label="Amount" name="amount" type="number" required />
                <Sel label="Repeat" name="recurrence" options={['NONE', 'WEEKLY', 'MONTHLY']} />
                <F label="Until" name="untilDate" type="date" w="w-36" />
                <Sel label="Scenario" name="scenario" options={['ALL', ...SCENARIOS]} />
                <F label="Remarks" name="remarks" />
                <Submit>Add</Submit>
              </AForm>
            </Add>
            <Add label="+ Outflow (capex, loan, other)">
              <AForm op="cash.item" back={back}>
                <Hidden name="direction" value="OUT" />
                <F label="Date" name="itemDate" type="date" def={t} required w="w-36" />
                <Sel label="Category" name="category" options={['CAPEX', 'LOAN', 'SALARY', 'JOB_WORK', 'STATUTORY', 'SUPPLIER', 'OTHER_OUT'].map((c) => [c, CATEGORY_LABEL[c]] as [string, string])} w="w-44" />
                <F label="Party" name="party" />
                <F label="Amount" name="amount" type="number" required />
                <Sel label="Repeat" name="recurrence" options={['NONE', 'WEEKLY', 'MONTHLY']} />
                <F label="Until" name="untilDate" type="date" w="w-36" />
                <Sel label="Scenario" name="scenario" options={['ALL', ...SCENARIOS]} />
                <F label="Remarks" name="remarks" />
                <Submit>Add</Submit>
              </AForm>
            </Add>
          </div>
        )}
      </Section>

      <Section title={`All flows (${v.flows.length}) – where each figure comes from`}>
        <details>
          <summary className="cursor-pointer text-xs text-blue-700">show the list</summary>
          <Tbl head={['Date', 'In / out', 'Category', 'What', 'Source', 'Amount']}>
            {v.flows.map((f, i) => (
              <tr key={i}>
                <Td cls={f.date < t ? 'text-rose-700' : ''}>{f.date}</Td>
                <Td>{f.direction}</Td>
                <Td>{CATEGORY_LABEL[f.category] ?? f.category}</Td>
                <Td><div className="max-w-md truncate">{f.label}</div></Td>
                <Td>{f.source}</Td>
                <Td r>{rs(f.amount)}</Td>
              </tr>
            ))}
          </Tbl>
        </details>
      </Section>
      <p className="text-[11px] text-slate-500">Minimum cash, salaries, job work per week, to-buy RM rate, scenario shifts and the alert window are in <Link className="text-blue-700 underline" href="/accounts/settings">Settings</Link>. Figures in lakh: opening {lakh(r.opening)}.</p>
    </div>
  );
}

function Row({ label, vals, bold, muted, red }: { label: string; vals: number[]; bold?: boolean; muted?: boolean; red?: boolean[] }) {
  return (
    <tr className={bold ? 'font-semibold' : muted ? 'text-slate-500' : ''}>
      <td className="sticky left-0 whitespace-nowrap bg-white px-2 py-1">{label}</td>
      {vals.map((v, i) => (
        <td key={i} className={`whitespace-nowrap px-2 py-1 text-right tabular-nums ${red?.[i] ? 'bg-rose-50 text-rose-700' : v < 0 && !muted ? 'text-rose-700' : ''}`}>
          {v === 0 ? '–' : rs(v)}
        </td>
      ))}
    </tr>
  );
}
