import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { tallyOrderDraft } from '@/modules/finance/server/salesOrderMap';
import { AForm, AccountsHeader, F, Hidden, Section, Submit, Tbl, Td, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Create order from Tally · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/sales-map';
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

/**
 * "Nothing found" Tally sales (Puja 06-12-2026, e.g. Universal MEP 8100008312): the order is pre-filled from the Tally
 * invoices (party, PO no., items + qty); Office checks it, picks the docket (offer) and the state, and confirms – the
 * order is created and every invoice listed links to it.
 */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'billing.edit') || can(role, 'accounts.edit');
  const k = get('k') ?? '';
  const d = await tallyOrderDraft(k).catch((e: Error) => e);
  if (d instanceof Error) return <p className="p-4 text-sm text-red-700">{d.message} <Link href={BACK} className="text-blue-700 underline">back</Link></p>;
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally title={`Create order from Tally – ${d.party}`} sub="Pre-filled from the Tally invoices. Check the PO no., choose the docket (offer) of the party and the state, then confirm: the order is created with these PO lines and every invoice below links to it (who / when recorded)." msg={msg} />
      <Section title={`Invoices that will link (${d.vouchers.length})`}>
        <Tbl head={['Voucher', 'Date', 'kg', 'Taxable ₹']} empty={d.vouchers.length ? false : 'None.'}>
          {d.vouchers.map((v) => (
            <tr key={v.guid}>
              <Td>{v.voucherNo ?? '?'}</Td>
              <Td>{dmy(v.date)}</Td>
              <Td r>{v.kg == null ? '–' : Math.round(v.kg).toLocaleString('en-IN')}</Td>
              <Td r>{rs(v.amount)}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>
      <Section title={`PO lines from Tally (${d.lines.length})`}>
        <Tbl head={['Item', 'Qty', 'Unit', 'Rate', 'Value ₹']} empty={d.lines.length ? false : 'No item lines.'}>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <Td cls="whitespace-normal">{l.item}</Td>
              <Td r>{l.qty}</Td>
              <Td>{l.uom ?? '–'}</Td>
              <Td r>{l.rate ?? '–'}</Td>
              <Td r>{rs(l.value)}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>
      <Section title="Confirm">
        {!d.dockets.length && <p className="px-4 text-xs text-red-700">No docket (offer) of this party in the app – every order needs its offer. Enter the docket first.</p>}
        {d.ownSoRef && (
          <p className="px-4 text-xs text-red-700">
            Tally ref “{d.ownSoRef}” is Ceebuild’s own SO no., not the client PO – type the client’s PO no. (or go back and link the invoice to the client PO on Fix).
          </p>
        )}
        {d.historyDocketId != null && d.defaultDocketId === d.historyDocketId && (
          <p className="px-4 text-xs text-slate-600">No docket of this party dated on or before the PO date ({dmy(d.poDate)}) – the order goes on “No offer – supply history (old PO)” and is closed as fully supplied.</p>
        )}
        {d.lines.length > 0 && d.vouchers.every((v) => v.kg == null) && (
          <p className="px-4 text-xs text-slate-600">No kg in Tally – the order keeps the Tally units and qty ({[...new Set(d.lines.map((l) => l.uom ?? '–'))].join(', ')}).</p>
        )}
        <AForm op="smap.create" back={BACK} canEdit={edit} className="flex flex-wrap items-end gap-2 px-4 pb-3">
          <Hidden name="key" value={k} />
          <F label="PO no." name="po" def={d.poNumber} w="w-48" required />
          <F label="PO date" name="poDate" type="date" def={d.poDate} w="w-36" required />
          <label className="flex flex-col text-[11px] text-slate-600">
            Docket (offer)
            <select name="docket" required className="h-9 w-72 rounded-lg border border-slate-300 px-2 text-sm" defaultValue={d.defaultDocketId ?? d.dockets[0]?.id ?? ''}>
              {d.dockets.map((x) => (
                <option key={x.id} value={x.id}>{x.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-[11px] text-slate-600">
            State (delivery)
            <input name="state" list="smap-states" required defaultValue={d.states.length === 1 ? d.states[0] : ''} className="h-9 w-40 rounded-lg border border-slate-300 px-2 text-sm" />
            <datalist id="smap-states">{d.states.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <Submit tone="green">Create order + link {d.vouchers.length} invoice(s)</Submit>
          <Link href={BACK} className="text-xs text-slate-600 underline">cancel</Link>
        </AForm>
      </Section>
    </div>
  );
}
