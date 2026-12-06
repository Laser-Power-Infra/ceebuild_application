import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { groupView } from '@/modules/accounts/server/group';
import { today } from '@/modules/accounts/server/common';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, lakh, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Inter-company · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/group';

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const admin = can(role, 'accounts.approve');
  const v = await groupView();
  const name = new Map(v.companies.map((c) => [c.id, c.code]));
  const opts = v.companies.map((c) => [String(c.id), c.name] as [string, string]);
  const lastMonth = (() => {
    const t = today();
    const m = Number(t.slice(5, 7));
    return m === 1 ? `${Number(t.slice(0, 4)) - 1}-12` : `${t.slice(0, 4)}-${String(m - 1).padStart(2, '0')}`;
  })();
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally title="Inter-company (group)" sub="Group companies with GSTIN and agreed pricing basis; group prices checked against the basis and minimum VA; monthly group ledger reconciliation with Tally both ways; group share, ageing and margin." active={BACK} msg={msg} />
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Every group movement needs a vehicle indent + challan / invoice from the app: GMD threading = outside job-work challan (<Link className="text-blue-700 underline" href="/production/outside">Outside Job Work</Link>, ITC-04 in the <Link className="text-blue-700 underline" href="/accounts/statutory#calendar">compliance calendar</Link>), keyways to GMD = challan from the keyway bin, sales to Laser = order dispatch + invoice (<Link className="text-blue-700 underline" href="/billing">Billing</Link>), purchases from GMD = normal PO. Open with management: keyways sold or free; pricing basis for Laser orders and GMD job work.
      </div>

      <Section title="Group companies – share, ageing, margin (this FY, Tally)">
        <Tbl head={['Company', 'GSTIN', 'Pricing basis', 'Min VA %', 'Sales (T01)', 'Share', 'Receivable', '0-30', '31-60', '61-90', '>90', 'Payable', 'VA % (profit)', '']}>
          {v.companies.map((c) => (
            <tr key={c.id} className={c.active ? '' : 'opacity-50'}>
              <Td><div className="font-semibold">{c.name}</div><div className="text-[10px] text-slate-400">{c.aliases}</div></Td>
              <Td>{c.gstin ?? <Badge tone="amber">pending</Badge>}</Td>
              <Td><div className="max-w-xs whitespace-normal">{c.pricingBasis ?? <Badge tone="amber">pending (management)</Badge>}</div></Td>
              <Td r>{c.minVaPct ?? `${v.minVa} (default)`}</Td>
              <Td r>{v.loaded.T01 ? lakh(c.sales) : '–'}</Td>
              <Td r>{c.sharePct === null ? '–' : `${c.sharePct} %`}</Td>
              <Td r>{v.loaded.T10 ? rs(c.receivable) : '–'}</Td>
              {(['0-30', '31-60', '61-90', '>90'] as const).map((b) => <Td key={b} r cls={b === '>90' && (c.buckets?.[b] ?? 0) > 0 ? 'text-rose-700' : ''}>{c.buckets ? rs(c.buckets[b]) : '–'}</Td>)}
              <Td r>{v.loaded.T11 ? rs(c.payable) : '–'}</Td>
              <Td r>{c.vaPct === null ? '–' : <Badge tone={c.vaPct < v.minVa ? 'red' : 'green'}>{c.vaPct} %</Badge>}</Td>
              <Td>
                {admin && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">edit</summary>
                    <AForm op="group.company" back={BACK}>
                      <Hidden name="id" value={c.id} />
                      <F label="Name" name="name" def={c.name} w="w-56" />
                      <F label="GSTIN" name="gstin" def={c.gstin} w="w-40" />
                      <F label="Agreed pricing basis" name="pricingBasis" def={c.pricingBasis} w="w-80" />
                      <F label="Min VA %" name="minVaPct" type="number" def={c.minVaPct} w="w-20" />
                      <F label="Names in Tally (comma)" name="aliases" def={c.aliases} w="w-64" />
                      <F label="Remarks" name="remarks" def={c.remarks} w="w-64" />
                      <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" name="active" defaultChecked={c.active} /> active</label>
                      <Submit />
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {(!v.loaded.T01 || !v.loaded.T10) && <p className="mt-1 text-[11px] text-amber-800">Tally {[!v.loaded.T01 && 'T01', !v.loaded.T10 && 'T10', !v.loaded.T11 && 'T11'].filter(Boolean).join(', ')} not loaded – those figures show “–”.</p>}
        {!admin && <p className="mt-1 text-[11px] text-slate-500">GSTIN / pricing basis are set by an Admin (management decision).</p>}
      </Section>

      <Section title="Monthly group ledger reconciliation (app ↔ Tally ↔ their ledger)">
        <Tbl head={['Month', 'Company', 'App', 'Tally (ours)', 'Their ledger', 'App − Tally', 'Tally + theirs', 'Status', 'Remarks', 'By']} empty={v.recons.length ? false : 'No month reconciled yet.'}>
          {v.recons.map((r) => (
            <tr key={r.id}>
              <Td>{r.month}</Td>
              <Td>{name.get(r.companyId)}</Td>
              <Td r>{rs(r.app)}</Td>
              <Td r>{rs(r.tally)}</Td>
              <Td r>{rs(r.theirs)}</Td>
              <Td r cls={r.appVsTally ? 'text-rose-700' : ''}>{rs(r.appVsTally)}</Td>
              <Td r cls={r.tallyVsTheirs ? 'text-rose-700' : ''}>{rs(r.tallyVsTheirs)}</Td>
              <Td><Badge tone={r.status === 'MATCHED' ? 'green' : r.status === 'OPEN' ? 'red' : 'blue'}>{r.status}</Badge></Td>
              <Td>{r.remarks ?? ''}</Td>
              <Td>{r.by ?? ''}</Td>
            </tr>
          ))}
        </Tbl>
        {edit && (
          <Add label="+ Record a month (their ledger balance in their books' sign: our receivable = their payable, negative)">
            <AForm op="group.recon" back={BACK}>
              <Sel label="Company" name="companyId" options={opts} w="w-56" />
              <F label="Month" name="month" type="month" def={lastMonth} w="w-36" />
              <F label="App balance" name="app" type="number" />
              <F label="Tally balance (ours)" name="tally" type="number" />
              <F label="Their ledger balance" name="theirs" type="number" />
              <F label="Remarks (explain differences)" name="remarks" w="w-64" />
              <Submit>Save</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section title="Group price check – against the agreed basis and minimum VA">
        <Tbl head={['Date', 'Company', 'Ref', 'Item', 'Rate', 'Cost', 'Basis', 'VA %', 'Result', 'Note', 'By']} empty={v.checks.length ? false : 'No checks yet.'}>
          {v.checks.map((c) => (
            <tr key={c.id}>
              <Td>{c.at}</Td>
              <Td>{name.get(c.companyId)}</Td>
              <Td>{c.ref ?? ''}</Td>
              <Td>{c.item ?? ''}</Td>
              <Td r>{c.rate}</Td>
              <Td r>{c.cost ?? '–'}</Td>
              <Td r>{c.basis ?? '–'}</Td>
              <Td r>{c.vaPct ?? '–'}</Td>
              <Td><Badge tone={c.result === 'OK' ? 'green' : c.result === 'NO_COST' ? 'grey' : 'red'}>{c.result}</Badge></Td>
              <Td>{c.remarks ?? ''}</Td>
              <Td>{c.by ?? ''}</Td>
            </tr>
          ))}
        </Tbl>
        {edit && (
          <Add label="+ Check a group price (per kg / unit)">
            <AForm op="group.price" back={BACK}>
              <Sel label="Company" name="companyId" options={opts} w="w-56" />
              <F label="Ref (PO / invoice / challan)" name="ref" />
              <F label="Item" name="item" w="w-48" />
              <F label="Rate" name="rate" type="number" required />
              <F label="Our cost" name="cost" type="number" />
              <F label="Agreed basis rate" name="basisRate" type="number" />
              <F label="Remarks" name="remarks" />
              <Submit>Check & save</Submit>
            </AForm>
          </Add>
        )}
      </Section>
    </div>
  );
}
