import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { JW_RULE_LABEL } from '@/lib/accounts/jwOrderMatch';
import { FixButton } from '@/components/fix/FixCell';
import { FilterHead } from '@/components/hub/FilterHead';
import { JWO_LIST, jwOrderFigures, jwoCounts, loadJwoData, type JwoRow } from '@/modules/accounts/server/jwOrders';
import { MOVE_COLS, movementMonths } from '@/modules/accounts/server/movementMonths';
import { AForm, AccountsHeader, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Job-work bills → orders · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/jw-orders';
type St = JwoRow['state'];
const STATES: St[] = ['PENDING', 'AUTO', 'LINKED', 'NO_ORDER'];
const ST_LABEL: Record<St, string> = { PENDING: 'Pending fix', AUTO: 'Auto-linked', LINKED: 'Linked', NO_ORDER: 'No order' };
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kg = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n.toFixed(1)} %`);

/** Job-work / galvanising bills (Tally T06) -> orders (Puja 06-12-2026), with galvanising cost per order and per galvaniser. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const s = (STATES as string[]).includes(get('s') ?? '') ? (get('s') as St) : 'PENDING';
  const d = await loadJwoData();
  const [c, fig, months] = [jwoCounts(d.rows), await jwOrderFigures(d), await movementMonths(d)];
  const all = get('s') === 'ALL';
  const rows = all ? d.rows : d.rows.filter((r) => r.state === s);
  const back = `${BACK}?s=${s}`;
  const po = (id: number | null) => (id ? d.orders.get(id) : null);
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        tally
        title="Job-work bills → orders"
        sub={`Every galvanising / job-work bill in Tally (T06) is linked to its order. Rules in order: Tally order ref on the bill (never overridden) → challan / DC no. on the bill = our OUT challan (app, gate sheet, Tally) → our sales to the client within ${d.settings.salesDays} days after the bill, same item, kg within ${d.settings.kgTolPct} % → galvaniser + kg + date window (${d.settings.windowDays} days) against orders running then. One order = linked automatically and recorded; unclear = Fix with the candidates; repairs / trials / own use = "no order". A linked bill is never re-matched.`}
        msg={msg}
      />
      {d.notLoaded.length > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Not used yet (not loaded): {d.notLoaded.join(', ')}.</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Bills" value={c.bills} href={`${BACK}?s=ALL#bills`} />
        <Kpi label="Linked" value={c.linked} tone="green" href={`${BACK}?s=LINKED#bills`} />
        <Kpi label="Auto-linked" value={c.auto} href={`${BACK}?s=AUTO#bills`} />
        <Kpi label="Pending fix" value={c.pending} sub={c.ready ? `${c.ready} link on the next run` : undefined} tone={c.pending ? 'red' : 'green'} href={`${BACK}?s=PENDING#bills`} />
        <Kpi label="No order" value={c.noOrder} sub="repairs / trials / own use" href={`${BACK}?s=NO_ORDER#bills`} />
      </div>
      {/* Puja 17-12-2026: backward mapping month by month, latest month first. */}
      <Section id="months" title="Month-wise backward mapping (legacy material movement)">
        <p className="mb-2 text-[11px] text-slate-500">MT per month from the legacy Material Transaction sheet (17-10-2025 to 20-11-2026), next to how much of the month is mapped: galvaniser / job-work bills to orders, old dispatch lines to their PO. Links already saved that agree with the sheet: {d.agree}; naming another order: {d.differs.length}.</p>
        <Tbl head={['Month', 'Annealing out', 'Annealing in', 'Galvanising out', 'Galvanising in', 'Sale', 'Bills mapped', 'Bills pending', 'Dispatch lines with PO', 'Lines without PO']}>
          {months.map((m) => (
            <tr key={m.month}>
              <Td>{m.month.split('-').reverse().join('-')}</Td>
              {MOVE_COLS.map((k) => <Td key={k} r>{m.mt[k] ? m.mt[k].toFixed(1) : '–'}</Td>)}
              <Td r>{m.bills ? `${m.billsMapped} / ${m.bills}` : '–'}</Td>
              <Td r>{m.bills ? m.bills - m.billsMapped : '–'}</Td>
              <Td r>{m.dispatchLines ? `${m.dispatchMapped} / ${m.dispatchLines}` : '–'}</Td>
              <Td r>{m.dispatchLines ? m.dispatchLines - m.dispatchMapped : '–'}</Td>
            </tr>
          ))}
        </Tbl>
        {d.onTrading.length > 0 && (
          <div className="mt-3">
            <p className="mb-1 text-xs font-semibold text-red-700">Bills on an order that is bought outside and supplied (trading) – no such bill belongs there; open Fix to take it off</p>
            <Tbl head={['Bill date', 'Party', 'Bill no.', 'Linked to', 'Amount', '']}>
              {d.onTrading.map((x) => (
                <tr key={x.key}>
                  <Td>{dmy(x.date)}</Td><Td>{x.party}</Td><Td>{x.billNo}</Td>
                  <Td>{x.parts.map((p) => po(p.orderId)?.po ?? `#${p.orderId}`).join(', ')}</Td>
                  <Td r>{`₹${Math.round(x.amount).toLocaleString('en-IN')}`}</Td>
                  <Td><FixButton list={JWO_LIST} k={x.key} back={BACK} /></Td>
                </tr>
              ))}
            </Tbl>
          </div>
        )}
        {d.differs.length > 0 && (
          <div className="mt-3">
            <p className="mb-1 text-xs font-semibold">Saved links to look at again – the sheet names another order (nothing is changed)</p>
            <Tbl head={['Bill date', 'Party', 'Bill no.', 'Linked to', 'Sheet says', 'Docket']}>
              {d.differs.map((x) => (
                <tr key={x.key}>
                  <Td>{dmy(x.date)}</Td><Td>{x.party}</Td><Td>{x.billNo}</Td>
                  <Td>{x.linked.map((id) => po(id)?.po ?? `#${id}`).join(', ')}</Td>
                  <Td>{x.movement.map((id) => po(id)?.po ?? `#${id}`).join(', ')}</Td>
                  <Td>{x.docket}</Td>
                </tr>
              ))}
            </Tbl>
          </div>
        )}
      </Section>
      {/* Tile rule (Puja 06-12-2026): the list below is the tile's bills; the line repeats tile + figure. */}
      <FilterHead
        id="bills"
        back={BACK}
        tile={all ? 'Bills' : ST_LABEL[s]}
        n={rows.length}
        noun={['bill', 'bills']}
        filter={`${all ? 'every Tally T06 bill' : 'Tally T06 bills in this state'}${rows.length > 500 ? ' · first 500 rows shown' : ''}`}
        check={{ tile: all ? c.bills : s === 'LINKED' ? c.linked : s === 'AUTO' ? c.auto : s === 'PENDING' ? c.pending : c.noOrder, list: rows.length }}
        why0="no Tally T06 bill in this state."
      />

      <Section
        title={`${all ? 'All bills' : ST_LABEL[s]} – ${rows.length} bill(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {STATES.map((x) => (
              <Link key={x} href={`${BACK}?s=${x}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${x === s ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {ST_LABEL[x]}
              </Link>
            ))}
            <AForm op="jwo.run" back={back} canEdit={edit} className="flex">
              <Submit>Run auto-link now</Submit>
            </AForm>
          </div>
        }
      >
        <Tbl head={['Bill', 'Date', 'Galvaniser / job worker', 'Tally order ref', 'Challans', 'Process', 'kg', '₹', all ? 'Order / rules found' : s === 'PENDING' ? 'Rules found' : 'Order', 'Action']} empty={rows.length ? false : 'Nothing here.'}>
          {await Promise.all(
            rows.slice(0, 500).map(async (r) => {
              const o = po(r.orderId);
              const m = r.match;
              return (
                <tr key={r.key}>
                  <Td>{r.billNo}</Td>
                  <Td>{dmy(r.date)}</Td>
                  <Td cls="max-w-[200px] truncate">{r.party}</Td>
                  <Td>{r.orderRef ?? '–'}</Td>
                  <Td cls="max-w-[160px] truncate">{r.refs.join(', ') || '–'}</Td>
                  <Td cls="max-w-[160px] truncate">{r.process || '–'}</Td>
                  <Td>{kg(r.kg)}</Td>
                  <Td>{rs(r.amount)}</Td>
                  <Td cls="max-w-[300px] text-xs">
                    {r.state === 'PENDING' ? (
                      <>
                        <div>{m?.state === 'LINK' ? `${JW_RULE_LABEL[m.rule!]} – links on the next run` : m?.state === 'UNCLEAR' ? `${m.candidates.length} candidate(s)` : 'No order found'}</div>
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
                  <Td><FixButton list={JWO_LIST} k={r.key} back={back} /></Td>
                </tr>
              );
            }),
          )}
        </Tbl>
      </Section>

      <Section title="Galvanising cost per galvaniser (linked bills)">
        <Tbl head={['Galvaniser', 'Bills', 'kg billed', '₹', 'Actual ₹/kg', 'Rate contract ₹/kg', 'Weight gain (zinc %)', 'Gain band P10–P90 (bills)']} empty={fig.perGalvaniser.length ? false : 'No linked galvanising bills yet.'}>
          {fig.perGalvaniser.map((p) => {
            const above = p.rsPerKg != null && p.contractRsPerKg != null && p.rsPerKg > p.contractRsPerKg;
            return (
              <tr key={p.party}>
                <Td>{p.party}</Td>
                <Td>{p.bills}</Td>
                <Td>{kg(p.kg)}</Td>
                <Td>{rs(p.amount)}</Td>
                <Td cls={above ? 'font-semibold text-rose-700' : ''}>{p.rsPerKg ?? '–'}{above ? ' – above contract' : ''}</Td>
                <Td>{p.contractRsPerKg ?? 'no rate contract'}</Td>
                <Td>{p.gainPct == null ? '– (no black kg sent found)' : `${pct(p.gainPct)} (${p.gainBills} bills)`}</Td>
                <Td>{p.band ? `${pct(p.band.p10)} – ${pct(p.band.p90)}, median ${pct(p.band.p50)} (${p.band.n})` : '– (fewer than 3 bills with black kg)'}</Td>
              </tr>
            );
          })}
        </Tbl>
        <p className="mt-2 text-xs text-slate-500">Gain = (galvanised kg billed − black kg sent for the order to that galvaniser in the {d.settings.windowDays} days before the bill) / black kg. The band is the range to expect on new lots.</p>
      </Section>

      <Section title="Galvanising / job-work cost per order">
        <Tbl head={['Order', 'Client', 'Bills', 'kg', '₹', '₹/kg']} empty={fig.perOrder.length ? false : 'No linked bills yet.'}>
          {fig.perOrder.slice(0, 300).map((x) => (
            <tr key={x.orderId}>
              <Td>{x.order ? <Link className="text-blue-700 underline" href={`/orders/${x.orderId}`}>PO {x.order.po}</Link> : `#${x.orderId}`}</Td>
              <Td cls="max-w-[220px] truncate">{x.order?.client ?? '–'}</Td>
              <Td>{x.bills}</Td>
              <Td>{kg(x.kg)}</Td>
              <Td>{rs(x.amount)}</Td>
              <Td>{x.rsPerKg ?? '–'}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>
    </div>
  );
}
