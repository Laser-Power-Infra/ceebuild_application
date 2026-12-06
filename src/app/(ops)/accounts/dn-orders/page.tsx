import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { DN_RULE_LABEL } from '@/lib/dispatch/dnOrderMatch';
import { FixButton } from '@/components/fix/FixCell';
import { FilterHead } from '@/components/hub/FilterHead';
import { DNO_HREF, DNO_LIST, dnoCounts, loadDnoData, type DnoRow } from '@/modules/dispatch/server/dnOrders';
import { AForm, AccountsHeader, Kpi, Section, Submit, Tbl, Td, readSP, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Tally delivery notes → orders · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = DNO_HREF;
type St = DnoRow['state'] | 'NOT_IN_APP' | 'KG_DIFF';
const STATES: St[] = ['PENDING', 'AUTO', 'LINKED', 'NO_ORDER', 'NOT_IN_APP', 'KG_DIFF'];
const ST_LABEL: Record<St, string> = { PENDING: 'Pending fix', AUTO: 'Auto-linked', LINKED: 'Linked', NO_ORDER: 'No order', NOT_IN_APP: 'Not in the app', KG_DIFF: 'kg differs from the app' };
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kg = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));

/** Tally delivery notes -> app orders (Puja 06-12-2026, fix list 9): the notes not in the app and those with a kg difference. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit') || can(role, 'billing.edit');
  const s = (STATES as string[]).includes(get('s') ?? '') ? (get('s') as St) : 'PENDING';
  const d = await loadDnoData();
  const c = dnoCounts(d.rows);
  const rows = d.rows.filter((r) => (s === 'NOT_IN_APP' ? !r.inApp : s === 'KG_DIFF' ? !!r.match?.kgDiff : r.state === s));
  const tile = s === 'PENDING' ? c.pending : s === 'AUTO' ? c.auto : s === 'LINKED' ? c.linked : s === 'NO_ORDER' ? c.noOrder : s === 'NOT_IN_APP' ? c.notInApp : c.kgDiff;
  const back = `${BACK}?s=${s}`;
  const po = (id: number | null) => (id ? d.orders.get(id) : null);
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        tally
        title="Tally delivery notes → orders"
        sub={`Every Tally delivery note is linked to its app order. Rules in order: Tally order ref on the note (never overridden) → app dispatch of the same party within ${d.settings.dupDays} days (same vehicle when both have one; a kg difference is shown, not hidden) → Tally sales invoice of the party within ${d.settings.invoiceDays} days after the note, kg within ${d.settings.tolPct} % → same party + same state, PO not after the note, item and balance fit. One order = linked automatically and recorded; unclear = Fix with the candidates. A linked note is never re-matched.`}
        msg={msg}
      />
      {!d.loaded && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Tally delivery notes are not loaded yet – nothing to map (not 0).</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Kpi label="Not in the app" value={c.notInApp} sub={`of ${c.notes} notes`} tone={c.notInApp ? 'amber' : 'green'} href={`${BACK}?s=NOT_IN_APP#notes`} />
        <Kpi label="kg differs from the app" value={c.kgDiff} tone={c.kgDiff ? 'amber' : 'green'} href={`${BACK}?s=KG_DIFF#notes`} />
        <Kpi label="Linked" value={c.linked} tone="green" href={`${BACK}?s=LINKED#notes`} />
        <Kpi label="Auto-linked" value={c.auto} href={`${BACK}?s=AUTO#notes`} />
        <Kpi label="Pending fix" value={c.pending} sub={c.ready ? `${c.ready} link on the next run` : undefined} tone={c.pending ? 'red' : 'green'} href={`${BACK}?s=PENDING#notes`} />
        <Kpi label="No order" value={c.noOrder} sub="sample / replacement / own use" href={`${BACK}?s=NO_ORDER#notes`} />
      </div>
      <FilterHead
        id="notes"
        back={BACK}
        tile={ST_LABEL[s]}
        n={rows.length}
        noun={['delivery note', 'delivery notes']}
        filter={`Tally delivery notes – ${ST_LABEL[s].toLowerCase()}${rows.length > 500 ? ' · first 500 rows shown' : ''}`}
        check={{ tile, list: rows.length }}
        why0={d.loaded ? 'no Tally delivery note in this state.' : 'Tally delivery notes not loaded.'}
      />
      <Section
        title={`${ST_LABEL[s]} – ${rows.length} note(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {STATES.map((x) => (
              <Link key={x} href={`${BACK}?s=${x}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${x === s ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {ST_LABEL[x]}
              </Link>
            ))}
            <AForm op="dno.run" back={back} canEdit={edit} className="flex">
              <Submit>Run auto-link now</Submit>
            </AForm>
          </div>
        }
      >
        <Tbl head={['Note', 'Date', 'Party', 'State', 'Tally order ref', 'Items', 'kg (Tally)', 'App dispatch', 'Order / rules found', 'Action']} empty={rows.length ? false : 'Nothing here.'}>
          {rows.slice(0, 500).map((r) => {
            const o = po(r.orderId);
            const m = r.match;
            return (
              <tr key={r.key}>
                <Td>{r.no ?? '?'}</Td>
                <Td>{dmy(r.date)}</Td>
                <Td cls="max-w-[200px] truncate">{r.party ?? '–'}</Td>
                <Td>{r.partyState ?? '–'}</Td>
                <Td>{r.orderRef ?? '–'}</Td>
                <Td cls="max-w-[200px] truncate">{r.items.join(', ') || '–'}</Td>
                <Td r>{kg(r.kg)}</Td>
                <Td cls="text-xs">
                  {m?.kgDiff ? (
                    <span className="font-semibold text-amber-700">
                      {kg(m.kgDiff.appKg)} kg ({m.kgDiff.diffPct > 0 ? '+' : ''}
                      {m.kgDiff.diffPct} %)
                    </span>
                  ) : r.inApp ? (
                    'yes'
                  ) : (
                    <span className="text-red-700">not in the app</span>
                  )}
                </Td>
                <Td cls="max-w-[320px] text-xs whitespace-normal">
                  {r.state === 'PENDING' ? (
                    <>
                      <div>{m?.state === 'LINK' && m.rule ? `${DN_RULE_LABEL[m.rule]} – links on the next run` : m?.state === 'UNCLEAR' ? `${m.candidates.length} candidate(s)` : 'No order found'}</div>
                      <div className="text-slate-500">{m?.why}</div>
                    </>
                  ) : r.state === 'NO_ORDER' ? (
                    (r.noOrderReason ?? '–')
                  ) : o ? (
                    <>
                      <Link className="text-blue-700 underline" href={`/orders/${o.id}`}>PO {o.po}</Link>
                      <div className="text-slate-500">{o.client} · {r.linkedBy}</div>
                    </>
                  ) : (
                    `#${r.orderId}`
                  )}
                </Td>
                <Td>{edit ? <FixButton list={DNO_LIST} k={r.key} back={back} label={r.state === 'PENDING' ? 'Fix' : 'Change'} /> : null}</Td>
              </tr>
            );
          })}
        </Tbl>
      </Section>
    </div>
  );
}
