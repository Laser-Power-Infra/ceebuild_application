import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { SM_RULE_LABEL, clearBest } from '@/lib/finance/salesOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { FixButton } from '@/components/fix/FixCell';
import { FilterHead } from '@/components/hub/FilterHead';
import { SALES_MAP_MIGRATION, SMAP_LIST, SM_STATE_LABEL, fifoPreview, orderBalances, ordersBilledInTally, salesMapCounts, salesMapData, smapRowKey, type SmState } from '@/modules/finance/server/salesOrderMap';
import { AForm, AccountsHeader, Badge, F, Hidden, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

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
  const [d, c, pairs, bal] = await Promise.all([salesMapData(), salesMapCounts(), ordersBilledInTally(), orderBalances()]);
  const back = `${BACK}?s=${s}`;
  const btn = 'inline-flex w-fit items-center rounded border px-2 py-0.5 text-xs font-semibold';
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
        <Kpi label="Mapped" value={c.mapped} tone="green" href={`${BACK}?s=MAPPED#vouchers`} />
        <Kpi label="Auto-linked" value={c.auto} sub={c.aiAuto ? `${c.aiAuto} by AI – in Puja's review` : undefined} href={`${BACK}?s=AUTO#vouchers`} />
        <Kpi label="Pending fix" value={c.pending} sub={`₹${rs(c.pendingAmount)}${c.willAutoLink ? ` · ${c.willAutoLink} link on the next run` : ''}`} tone={c.pending ? 'red' : 'green'} href={`${BACK}?s=PENDING#vouchers`} />
        <Kpi label="No order (genuine)" value={c.noOrder} sub="scrap / misc sale" href={`${BACK}?s=NO_ORDER#vouchers`} />
        <Kpi label="Orders pending but billed in Tally" value={pairs.length} tone={pairs.length ? 'amber' : undefined} href={`${BACK}#reverse`} />
      </div>
      {/* Tile rule (Puja 06-12-2026): the list below is the tile's vouchers; the line repeats tile + figure. */}
      <FilterHead
        id="vouchers"
        back={BACK}
        tile={SM_STATE_LABEL[s]}
        figure={s === 'PENDING' ? `₹${rs(c.pendingAmount)}` : null}
        n={d.rows.filter((r) => r.state === s).length}
        noun={['voucher', 'vouchers']}
        filter={`Tally sales vouchers in this state${d.rows.filter((r) => r.state === s).length > 500 ? ' · first 500 rows shown' : ''}`}
        check={{ tile: s === 'MAPPED' ? c.mapped : s === 'AUTO' ? c.auto : s === 'PENDING' ? c.pending : s === 'NO_ORDER' ? c.noOrder : null, list: d.rows.filter((r) => r.state === s).length }}
        why0="no Tally sales voucher in this state."
      />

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
        <Tbl head={['Voucher', 'Date', 'Party', 'Tally order ref', 'Items', 'kg', 'Taxable ₹', s === 'PENDING' ? 'Rules found' : 'Order', 'Action']} empty={rows.length ? false : 'Nothing here.'}>
          {await Promise.all(
            rows.map(async (r) => {
              const o = po(r.orderId);
              const best = r.match.candidates[0] ? po(r.match.candidates[0].orderId) : null;
              const clear = s === 'PENDING' ? (r.match.kind === 'AUTO' && r.match.orderId ? { orderId: r.match.orderId } : clearBest(r.match.candidates)) : null;
              const fifo = s === 'PENDING' && edit ? await fifoPreview(r, d) : null;
              const nCand = r.match.candidates.length;
              // Only same-party, same-state orders offered (fix list 7): Billing checks them on Fix, or creates the order.
              const partyOnly = nCand > 0 && r.match.candidates.every((x) => x.rule === 'PARTY_ITEM');
              const splitOpts = [...r.match.candidates.map((x) => x.orderId), ...d.orders.filter((o) => o.open && r.party && o.parties.some((p) => sameParty(p, r.party))).map((o) => o.id)].filter((v, i, a) => a.indexOf(v) === i).slice(0, 40);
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
                          {r.match.kind === 'AUTO' ? 'links on the next run' : r.match.kind === 'NO_ORDER' ? 'scrap – no order' : r.match.kind === 'SUGGEST' ? (partyOnly ? 'same-party orders to check' : 'best candidate') : 'nothing found'}
                        </Badge>
                        <div className="text-[11px] text-slate-600">
                          {best ? `PO ${best.po} · ${best.client}${bal.get(best.id) ? ` · balance ${kg(bal.get(best.id)!)} kg` : ''} – ` : ''}
                          {r.match.candidates[0] ? r.match.candidates[0].why : r.match.rule ? SM_RULE_LABEL[r.match.rule] : r.match.why}
                        </div>
                        {nCand > 1 && <div className="text-[11px] text-slate-500">+{nCand - 1} more – all listed on Fix</div>}
                        {r.match.createRef && <div className="text-[11px] text-amber-700">No order {r.match.createRef} in the app</div>}
                      </>
                    ) : (
                      <>
                        {o ? <Link className="text-blue-700 underline" href={`/orders/${o.id}`}>PO {o.po}</Link> : <Badge tone={TONE[r.state]}>{SM_STATE_LABEL[r.state]}</Badge>}
                        {o && <div className="text-[11px] text-slate-600">{o.client}</div>}
                        <div className="text-[11px] text-slate-500">{r.how}{r.ai ? ' · AI – in review' : ''}</div>
                      </>
                    )}
                  </Td>
                  <Td cls="whitespace-normal">
                    {edit ? (
                      <div className="flex min-w-[11rem] flex-col gap-1">
                        <FixButton list={SMAP_LIST} k={smapRowKey(r.key)} back={back} label={s === 'PENDING' ? 'Fix' : 'Change'} />
                        {s === 'PENDING' && (
                          <>
                            {clear && (
                              <AForm op="smap.best" back={back} className="inline">
                                <Hidden name="key" value={r.key} />
                                <button type="submit" className={`${btn} border-emerald-600 bg-emerald-600 text-white`} title={`Link to PO ${po(clear.orderId)?.po}`}>Link best · PO {po(clear.orderId)?.po}</button>
                              </AForm>
                            )}
                            {fifo && (
                              <AForm op="smap.fifo" back={back} className="inline">
                                <Hidden name="key" value={r.key} />
                                <button type="submit" className={`${btn} border-violet-600 text-violet-800`} title={fifo.note}>
                                  FIFO (assumed): {fifo.parts.map((p) => `PO ${po(p.orderId)?.po} ${kg(p.kg)} kg`).join(' + ')}
                                </button>
                              </AForm>
                            )}
                            {(r.match.kind === 'NONE' || r.match.createRef || partyOnly) && r.party && (
                              <Link href={`${BACK}/create?k=${encodeURIComponent(r.key)}`} className={`${btn} border-blue-600 text-blue-700`}>
                                {r.match.ownSo ? 'Create order from Tally (type the client PO no.)' : `Create order ${r.match.createRef ?? r.orderRef ?? ''} from Tally`}
                              </Link>
                            )}
                            <details>
                              <summary className="cursor-pointer text-[11px] font-semibold text-blue-700">Split by kg</summary>
                              <AForm op="smap.split" back={back} className="mt-1 flex flex-col gap-1">
                                <Hidden name="key" value={r.key} />
                                {[1, 2, 3, 4].map((i) => (
                                  <div key={i} className="flex items-center gap-1">
                                    <select name={`o${i}`} className="h-7 w-40 rounded border border-slate-300 text-xs" defaultValue="">
                                      <option value="">– order –</option>
                                      {splitOpts.map((id) => (
                                        <option key={id} value={id}>PO {po(id)?.po}{bal.get(id) ? ` (bal ${kg(bal.get(id)!)} kg)` : ''}</option>
                                      ))}
                                    </select>
                                    <input name={`kg${i}`} type="number" step="any" placeholder="kg" className="h-7 w-20 rounded border border-slate-300 px-1 text-xs" />
                                  </div>
                                ))}
                                <Submit>Save split</Submit>
                              </AForm>
                            </details>
                            <details>
                              <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Mark no order</summary>
                              <AForm op="smap.noOrder" back={back} className="mt-1 flex flex-wrap items-end gap-1">
                                <Hidden name="key" value={r.key} />
                                <F label="Reason (scrap / misc)" name="reason" w="w-40" />
                                <Submit>Save</Submit>
                              </AForm>
                            </details>
                          </>
                        )}
                      </div>
                    ) : null}
                  </Td>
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
