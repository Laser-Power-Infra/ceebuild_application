import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { RCPT_RULE_LABEL } from '@/lib/finance/receiptMatch';
import { FixButton } from '@/components/fix/FixCell';
import { RCPT_LIST, loadReceiptData, receiptCounts, type RcptRow } from '@/modules/finance/server/receiptMap';
import { AForm, AccountsHeader, Kpi, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Tally receipts → orders · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/receipts-map';
type St = RcptRow['state'];
const STATES: St[] = ['PENDING', 'AUTO', 'LINKED', 'ON_ACCOUNT', 'NO_ORDER', 'OTHER'];
const ST_LABEL: Record<St, string> = { PENDING: 'Pending fix', AUTO: 'Auto-linked', LINKED: 'Linked', ON_ACCOUNT: 'Advance / on account', NO_ORDER: 'No order', OTHER: 'Not a customer' };
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

/** Tally receipts (T09) -> orders (Puja 06-12-2026): linked receipts become the app's collections. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const s = (STATES as string[]).includes(get('s') ?? '') ? (get('s') as St) : 'PENDING';
  const d = await loadReceiptData();
  const c = receiptCounts(d.rows);
  const rows = d.rows.filter((r) => r.state === s);
  const back = `${BACK}?s=${s}`;
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader
        tally
        title="Tally receipts → orders"
        sub={`Every receipt in Tally (T09) is linked to its order, and a linked receipt is the order's collection in the app (order receivables, credit control, Home "Collected"). Rules in order: the invoice no. on the receipt (bill-wise ref or narration) = a sales invoice of the party → that invoice's order (sales map) → the order ref on the receipt → advance / on account without an order = marked → party + amount (with or without TDS, ± ₹${d.settings.amountTolRs}) = exactly one open invoice of the last ${d.settings.windowDays} days. One order = linked automatically and recorded; unclear = Fix with the candidates. A linked receipt is never re-matched. Galvanising / job-work bills are on "Job-work bills → orders".`}
        msg={msg}
      />
      {d.migrationMissing && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Migration 20261210150000_enquiry_auto_lost_receipts is not applied yet (set up by the app on its next start): receipts that find their order are still linked as app collections, but the advance / not-a-customer marks are only shown, not stored.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Kpi label="Receipts in Tally" value={c.receipts} sub={rs(c.amount)} />
        <Kpi label="Linked to orders" value={c.auto + c.linked} sub={`${rs(c.linkedRs)} · ${c.auto} auto`} tone="green" href={`${BACK}?s=AUTO`} />
        <Kpi label="Advance / on account" value={c.onAccount} sub={rs(c.onAccountRs)} href={`${BACK}?s=ON_ACCOUNT`} />
        <Kpi label="Pending fix" value={c.pending} sub={c.ready ? `${c.ready} settle on the next run` : undefined} tone={c.pending ? 'red' : 'green'} href={`${BACK}?s=PENDING`} />
        <Kpi label="No order" value={c.noOrder} sub="refund, loan, other income" href={`${BACK}?s=NO_ORDER`} />
        <Kpi label="Not a customer" value={c.other} sub="party without sales" href={`${BACK}?s=OTHER`} />
      </div>

      <Section
        title={`${ST_LABEL[s]} – ${rows.length} receipt(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {STATES.map((x) => (
              <Link key={x} href={`${BACK}?s=${x}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${x === s ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {ST_LABEL[x]}
              </Link>
            ))}
            <AForm op="rcpt.run" back={back} canEdit={edit} className="flex">
              <Submit>Run auto-link now</Submit>
            </AForm>
          </div>
        }
      >
        <Tbl head={['Receipt', 'Date', 'Party', 'Bill ref / type', 'Order ref', '₹', s === 'PENDING' ? 'Rules found' : 'Order / note', 'Action']} empty={rows.length ? false : 'Nothing here.'}>
          {rows.slice(0, 500).map((r) => {
            const o = r.orderId ? d.orders.get(r.orderId) : null;
            const m = r.match;
            return (
              <tr key={r.id}>
                <Td>{r.voucherNo ?? r.id}</Td>
                <Td>{dmy(r.date)}</Td>
                <Td cls="max-w-[200px] truncate">{r.party ?? '–'}</Td>
                <Td cls="max-w-[160px] truncate">{`${r.billRef ?? '–'}${r.mode ? ` (${r.mode})` : ''}`}</Td>
                <Td>{r.orderRef ?? '–'}</Td>
                <Td>{rs(r.amount)}</Td>
                <Td cls="max-w-[320px] text-xs">
                  {s === 'PENDING' ? (
                    <>
                      <div>
                        {m?.state === 'LINK' && m.rule ? `${RCPT_RULE_LABEL[m.rule]} – links on the next run` : m?.state === 'UNCLEAR' ? `${m.candidates.length} candidate(s)` : m?.state === 'ON_ACCOUNT' ? 'Advance / on account – marked on the next run' : m?.state === 'OTHER' ? 'Not a customer receipt – marked on the next run' : 'No order found'}
                      </div>
                      <div className="text-slate-500">{m?.why}</div>
                    </>
                  ) : o ? (
                    <>
                      <Link className="text-blue-700 underline" href={`/orders/${o.id}`}>PO {o.po}</Link>
                      <div className="text-slate-500">{o.client} · {r.linkedBy}{r.rule ? ` · ${r.rule}` : ''}</div>
                    </>
                  ) : (
                    (r.note ?? '–')
                  )}
                </Td>
                <Td><FixButton list={RCPT_LIST} k={r.id} back={back} /></Td>
              </tr>
            );
          })}
        </Tbl>
        {rows.length > 500 && <p className="mt-2 text-xs text-slate-500">First 500 shown.</p>}
      </Section>
    </div>
  );
}
