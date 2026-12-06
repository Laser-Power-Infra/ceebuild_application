import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { OPENING_HEAD_LABEL } from '@/lib/accounts/orderMapping';
import { openingCostView, voucherTagView } from '@/modules/accounts/server/mapping';
import { FilterHead } from '@/components/hub/FilterHead';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Order Cost Mapping · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/mapping';
const STATE_TONE = { TAGGED: 'green', SUGGESTED: 'blue', UNMAPPED: 'red' } as const;

/** Mapping to orders from 01-12-2026 (Puja, mail E): opening cost, Tally cost centres, voucher tags / splits. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const admin = can(role, 'accounts.approve');
  const state = get('state') ?? null;
  const table = get('table') ?? null;
  const [oc, tags] = await Promise.all([openingCostView(), voucherTagView({ state, table })]);
  // Tile filters (Puja 06-12-2026 tile rule): oc = which opening-cost rows the tile counts; state=NOT_TAGGED = suggested + unmapped.
  const ocF = get('oc');
  const ocRows = ocF === 'frozen' ? oc.rows.filter((r) => r.frozenTotal !== null) : ocF === 'cc' ? oc.rows.filter((r) => !r.costCentre?.createdOn) : oc.rows;
  const ocHead =
    ocF === 'all'
      ? { tile: 'Open orders', figure: null, tileN: oc.rows.length, filter: 'open orders with their opening cost' }
      : ocF === 'cost'
        ? { tile: `Opening cost (app, as on ${oc.asOn})`, figure: `Rs ${rs(oc.totals.calc)}`, tileN: oc.rows.length, filter: 'sum of the opening cost column' }
        : ocF === 'frozen'
          ? { tile: 'Orders frozen', figure: null, tileN: oc.totals.frozenOrders, filter: 'opening cost frozen' }
          : ocF === 'cc'
            ? { tile: 'Cost centres not created in Tally', figure: null, tileN: oc.totals.ccPending, filter: 'no "created in Tally" date' }
            : null;
  const q = (k: string, v: string | null) => {
    const p = new URLSearchParams();
    if (k !== 'state' && state) p.set('state', state);
    if (k !== 'table' && table) p.set('table', table);
    if (v) p.set(k, v);
    const s = p.toString();
    return `${BACK}${s ? `?${s}` : ''}#tags`;
  };
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally
        title="Order Cost Mapping"
        sub={`Opening cost as on ${oc.asOn} for every open order (app cost items before that date: indent → PO → inward, galvanising lots, contractor work, freight), the Tally cost centre per order, and vouchers from ${oc.tagFrom} tagged / split to orders. The app keeps its own mapping regardless of Tally.`}
        active={BACK}
        msg={msg}
      />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Open orders" value={oc.rows.length} href={`${BACK}?oc=all#opening`} />
        <Kpi label={`Opening cost (app, as on ${oc.asOn})`} value={`Rs ${rs(oc.totals.calc)}`} href={`${BACK}?oc=cost#opening`} />
        <Kpi label="Orders frozen" value={`${oc.totals.frozenOrders} / ${oc.rows.length}`} tone={oc.totals.frozenOrders < oc.rows.length ? 'amber' : 'green'} href={`${BACK}?oc=frozen#opening`} />
        <Kpi label="Cost centres not created in Tally" value={oc.totals.ccPending} tone={oc.totals.ccPending ? 'amber' : 'green'} href={`${BACK}?oc=cc#opening`} />
        <Kpi label={`Vouchers from ${tags.tagFrom} not tagged`} value={tags.counts.SUGGESTED + tags.counts.UNMAPPED} sub={`${tags.counts.UNMAPPED} without suggestion`} tone={tags.counts.UNMAPPED ? 'red' : undefined} href={`${BACK}?state=NOT_TAGGED#tags`} />
      </div>

      <Section
        id="opening"
        title={`Opening cost as on ${oc.asOn} + Tally cost centre`}
        actions={
          <div className="flex gap-2">
            <AForm op="map.freeze" back={BACK} canEdit={edit} className="flex">
              <Hidden name="orderId" value={0} />
              <Submit>Freeze all (app figures)</Submit>
            </AForm>
            <AForm op="map.costCentreAll" back={BACK} canEdit={edit} className="flex">
              <Submit>Request cost centres for all</Submit>
            </AForm>
          </div>
        }
      >
        <p className="mb-2 text-[11px] text-slate-500">“Freeze” stores the computed heads per order (re-freezing updates them; manual lines stay). Whether the opening cost is also posted as a Tally journal is pending Puja’s decision – the app figure is used either way.</p>
        {ocHead && (
          <div className="mb-2">
            <FilterHead back={BACK} tile={ocHead.tile} figure={ocHead.figure} n={ocRows.length} noun={['order', 'orders']} filter={ocHead.filter} check={{ tile: ocHead.tileN, list: ocRows.length }} why0="no open order in this group." />
          </div>
        )}
        <Tbl head={['PO', 'Client', 'Opening cost (app)', 'By head', 'Frozen', 'Cost centre', '']}>
          {ocRows.map((r) => (
            <tr key={r.orderId} className={r.changed ? 'bg-amber-50' : ''}>
              <Td>
                <Link href={`/orders/${r.orderId}?tab=financial`} className="font-semibold text-blue-700">{r.po}</Link>
              </Td>
              <Td><div className="max-w-[12rem] truncate">{r.client ?? '–'}</div></Td>
              <Td r>{rs(r.calc.total)}</Td>
              <Td>
                <div className="flex max-w-md flex-wrap gap-1">
                  {r.calc.byHead.map((h) => (
                    <span key={h.head} className="rounded bg-slate-100 px-1 text-[11px]" title={`${h.lines} item(s), ${h.kg} kg`}>
                      {OPENING_HEAD_LABEL[h.head] ?? h.head}: {rs(h.amount)}
                    </span>
                  ))}
                  {!r.calc.byHead.length && <span className="text-slate-400">no cost before {oc.asOn}</span>}
                </div>
              </Td>
              <Td>
                {r.frozenTotal === null ? <Badge tone="grey">not frozen</Badge> : <Badge tone={r.changed ? 'amber' : 'green'}>Rs {rs(r.frozenTotal)}{r.changed ? ' – app changed' : ''}</Badge>}
                {r.frozen.filter((x) => x.source === 'MANUAL').map((x) => (
                  <div key={x.id} className="text-[10px] text-slate-500">
                    manual Rs {rs(x.amount)} – {x.remarks}
                    <AForm op="map.deleteLine" back={BACK} canEdit={admin} className="inline">
                      <Hidden name="id" value={x.id} />
                      <button className="ml-1 text-rose-700">×</button>
                    </AForm>
                  </div>
                ))}
              </Td>
              <Td>
                {r.costCentre ? (
                  <div>
                    <div className="font-semibold">{r.costCentre.name}</div>
                    <div className="text-[10px] text-slate-500">{r.costCentre.createdOn ? `created ${r.costCentre.createdOn}` : `requested ${r.costCentre.requestedOn ?? '–'}`}</div>
                  </div>
                ) : (
                  <Badge tone="amber">not requested</Badge>
                )}
              </Td>
              <Td>
                <details>
                  <summary className="cursor-pointer text-[11px] font-semibold text-blue-700">edit</summary>
                  <AForm op="map.freeze" back={BACK} canEdit={edit} className="mt-1 flex">
                    <Hidden name="orderId" value={r.orderId} />
                    <Submit>Freeze this order</Submit>
                  </AForm>
                  <AForm op="map.costCentre" back={BACK} canEdit={edit} className="mt-1 flex flex-wrap items-end gap-1">
                    <Hidden name="orderId" value={r.orderId} />
                    <F label="Cost centre" name="costCentre" def={r.costCentre?.name ?? `CB-${r.po}`} w="w-36" />
                    <F label="Requested" name="requestedOn" type="date" def={r.costCentre?.requestedOn} w="w-32" />
                    <F label="Created in Tally" name="createdOn" type="date" def={r.costCentre?.createdOn} w="w-32" />
                    <Submit />
                  </AForm>
                  <AForm op="map.adjust" back={BACK} canEdit={admin} className="mt-1 flex flex-wrap items-end gap-1">
                    <Hidden name="orderId" value={r.orderId} />
                    <F label="Manual adjustment Rs" name="amount" type="number" w="w-28" required />
                    <F label="Reason" name="remarks" w="w-44" required />
                    <Submit>Save</Submit>
                  </AForm>
                </details>
              </Td>
            </tr>
          ))}
        </Tbl>
      </Section>

      <Section id="tags" title={`Vouchers from ${tags.tagFrom} → orders (${tags.total})`}>
        {!tags.loaded && <p className="mb-2 text-xs text-slate-500">No Tally voucher (T01 / T05 / T06 / T09) from {tags.tagFrom} loaded yet.</p>}
        {state === 'NOT_TAGGED' && (
          <div className="mb-2">
            <FilterHead
              back={`${BACK}#tags`}
              tile={`Vouchers from ${tags.tagFrom} not tagged`}
              n={tags.listed}
              noun={['voucher', 'vouchers']}
              filter={`suggested + unmapped${table ? ` · ${table.replace('tl_', '')} only` : ''}${tags.more ? ' · first 300 shown' : ''}`}
              check={table ? null : { tile: tags.counts.SUGGESTED + tags.counts.UNMAPPED, list: tags.listed }}
              why0="every voucher from the tag date is tagged to an order."
            />
          </div>
        )}
        <nav className="mb-2 flex flex-wrap gap-1 text-xs">
          {(['TAGGED', 'SUGGESTED', 'UNMAPPED'] as const).map((s) => (
            <Link key={s} href={q('state', state === s ? null : s)} className={`rounded-full border px-2 py-0.5 ${state === s ? 'border-blue-600 bg-blue-50 font-semibold' : 'border-slate-200'}`}>
              {s.toLowerCase()} {tags.counts[s]}
            </Link>
          ))}
          <span className="mx-2 text-slate-300">|</span>
          {(['tl_purchase', 'tl_jobwork', 'tl_sales', 'tl_receipts'] as const).map((t) => (
            <Link key={t} href={q('table', table === t ? null : t)} className={`rounded-full border px-2 py-0.5 ${table === t ? 'border-blue-600 bg-blue-50 font-semibold' : 'border-slate-200'}`}>
              {t.replace('tl_', '')}
            </Link>
          ))}
        </nav>
        <Tbl head={['Date', 'Type', 'Voucher / bill', 'Party', 'Ref', 'Item / ledger', 'Amount', 'State', 'Orders', '']} empty={tags.rows.length ? false : 'Nothing to show.'}>
          {tags.rows.map((r) => (
            <tr key={`${r.table}-${r.id}`}>
              <Td>{r.date}</Td>
              <Td>{r.tableLabel}</Td>
              <Td><a href={r.href} className="text-blue-700">{r.voucherNo ?? '–'}</a></Td>
              <Td><div className="max-w-[10rem] truncate">{r.party ?? '–'}</div></Td>
              <Td>{r.ref ?? '–'}</Td>
              <Td><div className="max-w-[10rem] truncate">{r.text ?? ''}</div></Td>
              <Td r>{rs(r.amount)}</Td>
              <Td><Badge tone={STATE_TONE[r.state]}>{r.state.toLowerCase()}</Badge></Td>
              <Td>{(r.state === 'TAGGED' ? r.manual : r.suggested).map((x) => `${x.po}${x.pct < 100 ? ` ${x.pct} %` : ''}`).join(', ') || '–'}</Td>
              <Td>
                {r.state === 'SUGGESTED' && (
                  <AForm op="map.accept" back={BACK} canEdit={edit} className="inline-flex">
                    <Hidden name="table" value={r.table} />
                    <Hidden name="id" value={r.id} />
                    <Hidden name="shares" value={r.suggested.map((x) => `${x.orderId}:${x.pct}`).join(',')} />
                    <Submit tone="green">Confirm</Submit>
                  </AForm>
                )}
                <details className="inline-block">
                  <summary className="cursor-pointer text-[11px] text-blue-700">{r.state === 'TAGGED' ? 'change' : 'tag / split'}</summary>
                  <AForm op="map.tag" back={BACK} canEdit={edit} className="mt-1 flex flex-wrap items-end gap-1">
                    <Hidden name="table" value={r.table} />
                    <Hidden name="id" value={r.id} />
                    {[1, 2, 3].map((k) => (
                      <span key={k} className="flex gap-1">
                        <F label={`PO ${k}`} name={`po${k}`} w="w-28" def={k === 1 ? (r.manual[0]?.po ?? r.suggested[0]?.po) : undefined} />
                        <F label="%" name={`pct${k}`} type="number" w="w-14" />
                      </span>
                    ))}
                    <Submit />
                  </AForm>
                </details>
              </Td>
            </tr>
          ))}
        </Tbl>
        {tags.more > 0 && <p className="mt-1 text-[11px] text-slate-500">{tags.more} more – filter by state / type.</p>}
        <Add label="How tagging works">
          <p className="text-[11px] text-slate-600">The suggestion is the finance module’s own matching (indent “Ordered to” ref split by indent kg, galvanising challan no., client PO no., invoice no.). “Confirm” stores it as the order tag; “tag / split” lets you give up to three POs with % shares adding to 100. Tagged vouchers feed order profit and cost to date.</p>
        </Add>
      </Section>
    </div>
  );
}
