import { can } from '@/lib/auth/permissions';
import { TallyPendingAccounts } from '@/modules/finance/ui/FlowPending';
import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { accountsDashboard } from '@/modules/accounts/server/dashboard';
import { AccountsHeader, Badge, Kpi, Section, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import { fmtLakh as lakh } from '@/lib/ui/template';
import { ACC_STRIP, ACC_TABS, accStripKey } from '@/lib/ui/officeTemplates';

export const metadata = { title: 'Accounts Dashboard · Ceebuild' };
export const dynamic = 'force-dynamic';

const KIND_TONE: Record<string, 'red' | 'amber' | 'blue' | 'grey' | 'green'> = { STATUTORY: 'blue', LICENCE: 'amber', INSURANCE: 'amber', BANK: 'blue', FOLLOW_UP: 'amber', PAYMENT_PLAN: 'green', LOAN: 'grey', TO_BILL: 'red', MSME: 'amber', STOCK_STATEMENT: 'blue', LIMIT_RENEWAL: 'blue', ITC04: 'amber', RECEIVABLE: 'green', HOLD: 'grey' };

/** Accounts dashboard (spec §2 / §7C): opens with the Due dates strip and its triggers. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { msg, get } = await readSP(searchParams);
  const chip = get('strip') ?? '';
  const d = await accountsDashboard();
  const cashTone = d.cash.minCash === null ? undefined : d.cash.redWeeks.length ? 'red' : 'green';
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="Accounts Dashboard" sub="Due dates, to-bill, receivables, payables, banking and statutory in one place. Tally is the book of record – the app reads Tally exports, never connects to Tally." active="/accounts" msg={msg} />

      <TallyPendingAccounts money={can(role, 'money.view')} />

      <nav className="flex flex-wrap gap-2 text-xs" aria-label="Accounts tabs">
        {ACC_TABS.map((t) => (
          <Link key={t.label} href={t.href} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700">
            {t.label}
          </Link>
        ))}
      </nav>

      <Section title={`Due dates – next ${d.stripDays} days and overdue`} tone={d.strip.some((i) => i.overdue) ? 'red' : undefined}>
        <TemplateTiles
          className="mb-2"
          page="Due dates"
          active={chip || null}
          tiles={[...ACC_STRIP, 'Other'].map((k) => {
            const list = d.strip.filter((i) => (accStripKey(i) ?? 'Other') === k);
            return {
              key: k,
              label: k,
              count: list.length,
              tone: list.some((i) => i.overdue) ? 'red' : list.some((i) => i.daysLeft <= 3 || i.tone === 'amber') ? 'amber' : list.length ? 'blue' : 'green',
              href: chip === k ? '/accounts' : `/accounts?strip=${encodeURIComponent(k)}`,
            };
          })}
        />
        {chip && (
          <p className="mb-2 text-xs">
            <Link href="/accounts" className="rounded-md border border-slate-300 px-2 py-0.5 font-semibold text-slate-700">
              ← Back
            </Link>{' '}
            <span className="text-slate-500">Due dates › {chip}</span>
          </p>
        )}
        {d.strip.length === 0 ? (
          <p className="text-xs text-slate-500">Nothing due. (Enter licences, insurance, bank instruments and loans to fill this strip.)</p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {d.strip.filter((i) => !chip || (accStripKey(i) ?? 'Other') === chip).map((i, n) => (
              <Link key={n} href={i.href} className={`min-w-[210px] rounded-lg border px-3 py-2 text-xs ${i.overdue ? 'border-rose-300 bg-rose-50' : i.daysLeft <= 3 || i.tone === 'amber' ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
                <div className="flex items-center gap-1">
                  <Badge tone={KIND_TONE[i.kind]}>{i.kind.replace('_', ' ')}</Badge>
                  <span className={`ml-auto font-semibold ${i.overdue ? 'text-rose-700' : 'text-slate-700'}`}>{i.overdue ? `${-i.daysLeft} d overdue` : i.daysLeft === 0 ? 'today' : `${i.date.slice(8, 10)}-${i.date.slice(5, 7)} · ${i.daysLeft} d`}</span>
                </div>
                <div className="mt-1 font-semibold text-slate-900">{i.title}</div>
                <div className="text-slate-600">→ {i.trigger}</div>
                {i.amount ? <div className="text-slate-500">Rs {rs(i.amount)}</div> : null}
              </Link>
            ))}
          </div>
        )}
      </Section>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="To bill (dispatched, no invoice)" value={d.toBill.count} tone={d.toBill.count ? 'red' : 'green'} href="/billing" />
        <Kpi label="Receivables" value={d.receivables.loaded ? lakh(d.receivables.ageing.total) : '–'} sub={d.receivables.loaded ? `overdue ${lakh(d.receivables.ageing.overdue)}` : d.receivables.note} href="/finance/receivables" />
        <Kpi label="Payables" value={d.payables.loaded ? lakh(d.payables.ageing.total) : '–'} sub={d.payables.loaded ? `due ≤ 7 d ${lakh(d.payables.ageing.dueSoon)}` : d.payables.note} href="/finance/payables" />
        <Kpi label="Bank position" value={lakh(d.bank.total)} sub={d.bank.oldest ? `as of ${d.bank.oldest} · headroom ${lakh(d.bank.headroom)}` : 'enter balances'} href="/accounts/banking" />
        <Kpi label="Cash – red weeks (13)" value={d.cash.minCash === null ? '–' : d.cash.redWeeks.length} sub={d.cash.minCash === null ? 'min. cash pending input' : d.cash.redWeeks.length ? `gap ${lakh(d.cash.maxGap)}` : 'none'} tone={cashTone} href="/accounts/cashflow" />
        <Kpi label="BG / LC / BOE alerts" value={d.instruments.alerts} sub={`${d.instruments.open} open · ${d.instruments.pendingFollowUps} follow-up overdue`} tone={d.instruments.alerts || d.instruments.pendingFollowUps ? 'amber' : undefined} href="/accounts/banking#instruments" />
        <Kpi label="Licences / insurance expired" value={d.statutory.expired.length} sub={`${d.statutory.missing} required not on file`} tone={d.statutory.expired.length ? 'red' : undefined} href="/accounts/statutory" />
        <Kpi label="Payment plan (this week)" value={d.plan === 'NONE' ? 'Not made' : d.plan} tone={d.plan === 'APPROVED' ? 'green' : 'amber'} href="/accounts/payments" />
      </div>

      {d.cash.alert && <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{d.cash.alert}</div>}

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={`To bill – ${d.toBill.count} dispatch(es) without invoice`} actions={<Link href="/billing" className="text-xs text-blue-700 underline">Billing & Collection</Link>}>
          <p className="mb-2 text-[11px] text-slate-500">No dispatch without invoice is enforced on the dispatch screens; this list is what accounts still has to invoice.</p>
          <TemplateTable
            exportName="to_bill"
            empty="Everything dispatched is invoiced."
            columns={[
              { key: 'date', label: 'Dispatch' },
              { key: 'po', label: 'PO' },
              { key: 'client', label: 'Client', filter: 'select' },
              { key: 'kg', label: 'Kg', align: 'right' },
              { key: 'vehicle', label: 'Vehicle' },
            ]}
            rows={d.toBill.rows.map((b) => ({
              key: String(b.id),
              tone: 'amber',
              values: { date: b.date, po: b.po, client: b.client, kg: b.wtKg, vehicle: b.vehicleNo },
              cells: { kg: rs(b.wtKg) },
              action: (
                <Link className="whitespace-nowrap rounded-md border border-slate-300 px-2 py-0.5 text-xs font-semibold text-blue-700" href={`/orders/${b.orderId}?tab=billing`}>
                  Raise invoice
                </Link>
              ),
            }))}
          />
        </Section>
        <Section title="Receivables – top clients" actions={<Link href="/finance/receivables" className="text-xs text-blue-700 underline">All receivables</Link>}>
          <Tbl head={['Client', 'Outstanding', 'Overdue', 'Retention', 'Bills']} empty={d.receivables.top.length ? false : (d.receivables.note ?? 'None')}>
            {d.receivables.top.map((c) => (
              <tr key={c.client}>
                <Td>{c.client}</Td>
                <Td r>{rs(c.amount)}</Td>
                <Td r cls={c.overdue ? 'text-rose-700' : ''}>{rs(c.overdue)}</Td>
                <Td r>{rs(c.retention)}</Td>
                <Td r>{c.bills}</Td>
              </tr>
            ))}
          </Tbl>
        </Section>
        <Section title="Payables – due in the next 7 days" actions={<Link href="/accounts/payments" className="text-xs text-blue-700 underline">Three-way match & payment plan</Link>}>
          <Tbl head={['Party', 'Bill', 'Due', 'Amount']} empty={d.payables.next7.length ? false : (d.payables.note ?? 'None due')}>
            {d.payables.next7.map((p) => (
              <tr key={p.id}>
                <Td>{p.party}</Td>
                <Td>{p.billRef}</Td>
                <Td>{p.dueDate ?? '–'}</Td>
                <Td r>{rs(p.amount)}</Td>
              </tr>
            ))}
          </Tbl>
        </Section>
        <Section title="Bank position" actions={<Link href="/accounts/banking" className="text-xs text-blue-700 underline">Banking</Link>}>
          <Tbl head={['Account', 'Kind', 'Balance', 'As of', 'Limit used']} empty={d.bank.rows.length ? false : 'No bank accounts entered yet.'}>
            {d.bank.rows.filter((b) => b.active).map((b) => (
              <tr key={b.id}>
                <Td>{b.name} <span className="text-slate-400">({b.bank})</span></Td>
                <Td>{b.kind}</Td>
                <Td r cls={(b.balance ?? 0) < 0 ? 'text-rose-700' : ''}>{rs(b.balance)}</Td>
                <Td>{b.asOf ?? '–'}</Td>
                <Td r>{b.pct === null ? '–' : `${b.pct} %`}</Td>
              </tr>
            ))}
          </Tbl>
        </Section>
      </div>
      <p className="text-[11px] text-slate-500">
        Statutory returns, licences and insurance: <Link className="text-blue-700 underline" href="/accounts/statutory">Statutory & insurance</Link> · Tally ↔ app checks: <Link className="text-blue-700 underline" href="/finance/reconciliation">Reconciliation</Link> · group companies: <Link className="text-blue-700 underline" href="/accounts/group">Inter-company</Link>.
      </p>
    </div>
  );
}
