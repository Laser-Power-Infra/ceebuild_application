import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { SM_RULE_LABEL } from '@/lib/finance/salesOrderMatch';
import { FixButton } from '@/components/fix/FixCell';
import { SALES_MAP_MIGRATION, SMAP_LIST, SM_STATE_LABEL, ordersBilledInTally, salesMapCounts, salesMapData, smapRowKey, type SmState } from '@/modules/finance/server/salesOrderMap';
import { AForm, AccountsHeader, Badge, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Tally sales ↔ orders · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/sales-map';
const STATES: SmState[] = ['PENDING', 'AUTO', 'MAPPED', 'NO_ORDER'];
const TONE: Record<SmState, 'red' | 'blue' | 'green' | 'grey'> = { PENDING: 'red', AUTO: 'blue', MAPPED: 'green', NO_ORDER: 'grey' };
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');
const kg = (n: number | null) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));

/** Tally sales <-> app orders (Puja 06-12-2026): mapped / auto-linked / pending fix / no order, and the reverse side. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'billing.edit') || can(role, 'accounts.edit');
  const s = (STATES as string[]).includes(get('s') ?? '') ? (get('s') as SmState) : 'PENDING';
  const [d, c, pairs] = await Promise.all([salesMapData(), salesMapCounts(), ordersBilledInTally()]);
  const rows = d.rows.filter((r) => r.state === s).slice(0, 500);
  const po = (id: number | null) => (id ? d.orderById.get(id) : null);
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        tally
        title="Tally sales ↔ app orders"
        sub="Every Tally sales voucher from 01-04-2025 is mapped to its app order. Rules: Tally order ref saved earlier → PO no. / Tally SO no. (CB-SO/…, O225Y-…) → voucher no. = app invoice → dispatch ref → same party + kg + date. One order found = auto-linked and recorded; unclear vouchers go to Fix (Billing). AI only ranks the candidates of unclear vouchers – its links stay in the AI review list for Puja. Each confirmed link saves the Tally order ref on the order, so later invoices map by themselves. Scrap sales = no order."
        msg={msg}
      />
      {!d.migrated && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Migration {SALES_MAP_MIGRATION} is not on the server yet: links work, but order-ref aliases and “No order” marks are not saved.</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Mapped" value={c.mapped} tone="green" href={`${BACK}?s=MAPPED`} />
        <Kpi label="Auto-linked" value={c.auto} sub={c.aiAuto ? `${c.aiAuto} by AI – in Puja's review` : undefined} href={`${BACK}?s=AUTO`} />
        <Kpi label="Pending fix" value={c.pending} sub={`₹${rs(c.pendingAmount)}${c.willAutoLink ? ` · ${c.willAutoLink} link on the next run` : ''}`} tone={c.pending ? 'red' : 'green'} href={`${BACK}?s=PENDING`} />
        <Kpi label="No order (genuine)" value={c.noOrder} sub="scrap / misc sale" href={`${BACK}?s=NO_ORDER`} />
        <Kpi label="Orders pending but billed in Tally" value={pairs.length} tone={pairs.length ? 'amber' : undefined} href={`${BACK}#reverse`} />
      </div>

      <Section
        title={`${SM_STATE_LABEL[s]} – ${d.rows.filter((r) => r.state === s).length} voucher(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {STATES.map((x) => (
              <Link key={x} href={`${BACK}?s=${x}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${x === s ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {SM_STATE_LABEL[x]}
              </Link>
            ))}
            <AForm op="smap.run" back={BACK} canEdit={edit} className="flex">
              <Submit>Run auto-link now</Submit>
            </AForm>
          </div>
        }
      >
        <Tbl head={['Voucher', 'Date', 'Party', 'Tally order ref', 'Items', 'kg', 'Taxable ₹', s === 'PENDING' ? 'Rules found' : 'Order', '']} empty={rows.length ? false : 'Nothing here.'}>
          {await Promise.all(
            rows.map(async (r) => {
              const o = po(r.orderId);
              const best = r.match.candidates[0] ? po(r.match.candidates[0].orderId) : null;
              return (
                <tr key={r.key}>
                  <Td>
                    <a className="text-blue-700 underline" href={r.href}>{r.voucherNo ?? '?'}</a>
                    {/credit/i.test(r.voucherType ?? '') && <div className="text-[11px] text-slate-500">credit note</div>}
                  </Td>
                  <Td>{dmy(r.date)}</Td>
                  <Td cls="max-w-[220px] truncate">{r.party ?? '–'}</Td>
                  <Td>{r.orderRef ?? '–'}</Td>
                  <Td cls="max-w-[240px] truncate">{r.items.join(', ') || '–'}</Td>
                  <Td r>{kg(r.kg)}</Td>
                  <Td r>{rs(r.amount)}</Td>
                  <Td cls="whitespace-normal">
                    {s === 'PENDING' ? (
                      <>
                        <Badge tone={r.match.kind === 'AUTO' ? 'blue' : r.match.kind === 'NO_ORDER' ? 'grey' : r.match.kind === 'SUGGEST' ? 'amber' : 'red'}>
                          {r.match.kind === 'AUTO' ? 'links on the next run' : r.match.kind === 'NO_ORDER' ? 'scrap – no order' : r.match.kind === 'SUGGEST' ? `${r.match.candidates.length} candidate(s)` : 'nothing found'}
                        </Badge>
                        <div className="text-[11px] text-slate-600">{best ? `PO ${best.po} · ${best.client} – ` : ''}{r.match.rule ? SM_RULE_LABEL[r.match.rule] : r.match.why}</div>
                      </>
                    ) : (
                      <>
                        {o ? <Link className="text-blue-700 underline" href={`/orders/${o.id}`}>PO {o.po}</Link> : <Badge tone={TONE[r.state]}>{SM_STATE_LABEL[r.state]}</Badge>}
                        {o && <div className="text-[11px] text-slate-600">{o.client}</div>}
                        <div className="text-[11px] text-slate-500">{r.how}{r.ai ? ' · AI – in review' : ''}</div>
                      </>
                    )}
                  </Td>
                  <Td>{edit ? <FixButton list={SMAP_LIST} k={smapRowKey(r.key)} back={`${BACK}?s=${s}`} label={s === 'PENDING' ? 'Fix' : 'Change'} /> : null}</Td>
                </tr>
              );
            }),
          )}
        </Tbl>
      </Section>

      <Section id="reverse" title={`Orders still pending in the app with unmapped Tally sales of the party – ${pairs.length}`} tone={pairs.length ? 'amber' : undefined}>
        <p className="px-4 pb-2 text-xs text-slate-600">Open app orders with a balance whose party has Tally sales not mapped yet (the vouchers that name the order first). Linking a voucher to the order counts its Tally kg as billed / dispatched and closes the pending qty.</p>
        <Tbl head={['Order', 'Client', 'Balance kg (app)', 'Unmapped Tally kg', 'Vouchers']} empty={pairs.length ? false : 'No pending order has unmapped Tally sales of its party.'}>
          {await Promise.all(
            pairs.slice(0, 200).map(async (p) => (
              <tr key={p.orderId}>
                <Td><Link className="text-blue-700 underline" href={`/orders/${p.orderId}`}>PO {p.po}</Link></Td>
                <Td cls="max-w-[200px] truncate">{p.client}</Td>
                <Td r>{kg(p.balanceKg)}</Td>
                <Td r>{kg(p.tallyKg)}</Td>
                <Td cls="whitespace-normal">
                  <div className="flex flex-col gap-1">
                    {await Promise.all(
                      p.vouchers.slice(0, 8).map(async (v) => (
                        <div key={v.key} className="flex flex-wrap items-center gap-2 text-xs">
                          <a className="text-blue-700 underline" href={v.row.href}>{v.row.voucherNo ?? '?'}</a>
                          <span>{dmy(v.date)} · {kg(v.kg)} kg{v.named ? ' · named by the rules' : ''}</span>
                          {edit && <FixButton list={SMAP_LIST} k={smapRowKey(v.key)} back={`${BACK}#reverse`} label="Link" />}
                        </div>
                      )),
                    )}
                    {p.vouchers.length > 8 && <span className="text-[11px] text-slate-500">+{p.vouchers.length - 8} more in the pending list</span>}
                  </div>
                </Td>
              </tr>
            )),
          )}
        </Tbl>
      </Section>
    </div>
  );
}
