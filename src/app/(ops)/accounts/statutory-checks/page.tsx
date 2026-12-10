import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { fyChoices } from '@/lib/accounts/gstChecks';
import { StatementUploadFields } from '@/modules/accounts/ui/StatementUploadFields';
import { contractorBillsView, itc04View, statChecksView } from '@/modules/accounts/server/statChecks';
import { FilterHead } from '@/components/hub/FilterHead';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Kpi, Section, Sel, Submit, Tbl, Td, fileHref, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'GST / TDS checks · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/statutory-checks';
const ok = (s: string) => s === 'MATCHED';

/** WP6 statutory checks (Puja 01-12-2026): GST sales / 2B / GST-TDS, TDS 26AS + 194C/J/Q, contractor PF/ESI gate, ITC-04. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const admin = can(role, 'accounts.approve');
  const [v, itc, cb] = await Promise.all([statChecksView({ month: get('month'), fy: get('fy') }), itc04View(), contractorBillsView()]);
  const back = BACK;
  // Tile filter (Puja 06-12-2026 tile rule): cb=blocked = pending contractor bills held by the PF / ESI check.
  const cbBlocked = cb.bills.filter((b) => b.status === 'PENDING' && b.blocked);
  const cbOnly = get('cb') === 'blocked';
  const cbRows = cbOnly ? cbBlocked : cb.bills;
  const sdBad = v.salesDispatch.filter((r) => !ok(r.status));
  const p2bBad = v.purchases2B.filter((r) => !ok(r.status));
  const tdsBad = v.tds26.filter((r) => !ok(r.status));
  const gtBad = v.gstTds.filter((r) => !ok(r.status));
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally
        title="GST / TDS checks, contractor PF-ESI, ITC-04"
        sub={`Books = Tally (T01 sales, T05 purchase, T06 job work, T09 receipts); portal figures come from the files you download and upload here (GSTR-2B, GSTR-1, GSTR-3B, Form 26AS, GST-TDS credit, TDS return – PDF, Excel, CSV or JSON) – the app never logs in to a portal. Month ${v.month}, FY ${v.fy}.`}
        active={BACK}
        msg={msg}
      />
      <form className="flex flex-wrap items-end gap-2 text-xs" action={BACK}>
        <label className="flex flex-col text-[11px] text-slate-600">
          Month (GST)
          <input type="month" name="month" defaultValue={v.month} className="rounded border border-slate-300 px-1" />
        </label>
        <label className="flex flex-col text-[11px] text-slate-600">
          FY (TDS)
          <select name="fy" defaultValue={v.fy} className="rounded border border-slate-300 px-1">{fyChoices(v.fy).map((f) => <option key={f} value={f}>{f}</option>)}</select>
        </label>
        <button className="rounded border border-slate-300 px-2 py-1">Show</button>
      </form>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Kpi label="Sales vs dispatch – exceptions" value={sdBad.length} tone={sdBad.length ? 'red' : 'green'} href="#sales" />
        <Kpi label="Purchases vs 2B – exceptions" value={v.twoBLoaded ? p2bBad.length : '–'} sub={v.twoBLoaded ? undefined : '2B not uploaded'} tone={!v.twoBLoaded ? 'amber' : p2bBad.length ? 'red' : 'green'} href="#gstr2b" />
        <Kpi label="GST-TDS – exceptions" value={v.gstTdsLoaded ? gtBad.length : '–'} tone={!v.gstTdsLoaded ? 'amber' : gtBad.length ? 'red' : 'green'} href="#gsttds" />
        <Kpi label="TDS vs 26AS – exceptions" value={v.as26Loaded ? tdsBad.length : '–'} sub={v.as26Loaded ? undefined : '26AS not uploaded'} tone={!v.as26Loaded ? 'amber' : tdsBad.length ? 'red' : 'green'} href="#tds" />
        <Kpi label="Contractor bills blocked" value={cbBlocked.length} tone={cbBlocked.length ? 'red' : 'green'} href={`${BACK}?cb=blocked#contractor`} />
        <Kpi label="ITC-04 1-year – alert / overdue" value={`${itc.counts.alert} / ${itc.counts.overdue}`} tone={itc.counts.overdue ? 'red' : itc.counts.alert ? 'amber' : 'green'} href="#itc04" />
      </div>

      <Section id="uploads" title="Uploads (GSTR-2B, GSTR-1, GSTR-3B, Form 26AS, GST-TDS credit, TDS return)">
        <AForm op="stat.import" back={back} canEdit={edit} upload>
          <StatementUploadFields month={v.month} fy={v.fy} />
          <Submit>Import</Submit>
        </AForm>
        <p className="mt-1 text-[11px] text-slate-500">A new upload for the same statement + period replaces the earlier one (kept in history). A PDF is read once by AI into the same rows (check the Rows count against the PDF). Columns are found by their header names (GSTIN / TAN, invoice no., date, taxable value, IGST / CGST / SGST / cess, section, amount paid, tax deducted).</p>
        <Tbl head={['Statement', 'Period', 'Rows', 'File', 'By', 'On']} empty={v.imports.length ? false : 'Nothing uploaded yet.'}>
          {v.imports.map((i) => (
            <tr key={i.id}>
              <Td>{i.label}</Td>
              <Td>{i.period}</Td>
              <Td r>{i.rows}</Td>
              <Td>{i.fileKey ? <a href={fileHref(i.fileKey)} className="text-blue-700">{i.file}</a> : (i.file ?? '–')}</Td>
              <Td>{i.by ?? '–'}</Td>
              <Td>{i.at}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>

      <Section id="sales" title={`GST – sales (Tally T01) vs dispatches (app), ${v.month}`} tone={sdBad.length ? 'red' : undefined}>
        {!v.tallyLoaded.sales && <p className="mb-2 text-xs text-slate-500">No Tally T01 sales in {v.month}.</p>}
        <Tbl head={['Date', 'Invoice', 'Party', 'App kg', 'Tally kg', 'Taxable', 'Result', '']} empty={sdBad.length ? false : 'Every dispatch has its invoice in Tally and every invoice its dispatch.'}>
          {sdBad.map((r, i) => (
            <tr key={i}>
              <Td>{r.date}</Td>
              <Td>{r.invoiceNo ?? '–'}</Td>
              <Td>{r.party ?? '–'}</Td>
              <Td r>{rs(r.appKg)}</Td>
              <Td r>{rs(r.tallyKg)}</Td>
              <Td r>{rs(r.taxable)}</Td>
              <Td><Badge tone="red">{r.label}</Badge></Td>
              <Td>{r.orderId ? <Link href={`/orders/${r.orderId}?tab=billing`} className="text-blue-700">order</Link> : null}</Td>
            </tr>
          ))}
        </Tbl>
        <p className="mt-1 text-[11px] text-slate-500">{v.salesDispatch.filter((r) => ok(r.status)).length} matched.</p>
      </Section>

      <Section id="gstr2b" title={`GST – purchases (T05 + T06) vs GSTR-2B, ${v.month}`} tone={p2bBad.length ? 'red' : undefined}>
        {!v.twoBLoaded ? (
          <p className="text-xs text-amber-700">GSTR-2B for {v.month} not uploaded – download it from the GST portal and import it above.</p>
        ) : (
          <>
            <Tbl head={['Supplier GSTIN', 'Supplier', 'Invoice', 'Date', 'Books taxable', '2B taxable', 'Diff', 'Result']} empty={p2bBad.length ? false : 'Books and 2B agree.'}>
              {p2bBad.map((r, i) => (
                <tr key={i} className={r.status === 'NOT_IN_2B' ? 'bg-rose-50' : ''}>
                  <Td>{r.gstin ?? '–'}</Td>
                  <Td>{r.party ?? '–'}</Td>
                  <Td>{r.invoiceNo ?? '–'}</Td>
                  <Td>{r.date ?? '–'}</Td>
                  <Td r>{rs(r.books)}</Td>
                  <Td r>{rs(r.portal)}</Td>
                  <Td r>{rs(r.diff)}</Td>
                  <Td><Badge tone={r.status === 'NOT_IN_BOOKS' ? 'amber' : 'red'}>{r.label}</Badge></Td>
                </tr>
              ))}
            </Tbl>
            <p className="mt-1 text-[11px] text-slate-500">{v.purchases2B.filter((r) => ok(r.status)).length} matched (tolerance Rs {v.gstTol}).</p>
          </>
        )}
      </Section>

      <Section id="gstr3b" title={`GSTR-3B (summary return filed) vs GSTR-1 / GSTR-2B / Tally, ${v.month}`} tone={v.gstr3b?.checks.some((c) => c.status === 'DIFF') ? 'red' : undefined}>
        {!v.gstr3b ? (
          <p className="text-xs text-amber-700">GSTR-3B for {v.month} not uploaded – download the filed GSTR-3B (PDF or JSON) from the GST portal and import it above (Statement = GSTR-3B).</p>
        ) : (
          <>
            <Tbl head={['Table', 'Taxable value', 'Tax (IGST + CGST + SGST + cess)']} empty={v.gstr3b.rows.length ? false : 'No rows.'}>
              {v.gstr3b.rows.map((r) => (
                <tr key={r.code}>
                  <Td>{r.label}</Td>
                  <Td r>{rs(r.taxable)}</Td>
                  <Td r>{rs(r.tax)}</Td>
                </tr>
              ))}
            </Tbl>
            <div className="mt-2" />
            <Tbl head={['GSTR-3B figure', 'Filed in 3B', 'Compared with', 'Other side', 'Diff', 'Result']} empty={false}>
              {v.gstr3b.checks.map((c) => (
                <tr key={c.key} className={c.status === 'DIFF' ? 'bg-rose-50' : ''}>
                  <Td>{c.label}</Td>
                  <Td r>{rs(c.filed)}</Td>
                  <Td>{c.against}</Td>
                  <Td r>{c.other === null ? 'not uploaded' : rs(c.other)}</Td>
                  <Td r>{rs(c.diff)}</Td>
                  <Td><Badge tone={c.status === 'MATCHED' ? 'green' : c.status === 'DIFF' ? 'red' : 'amber'}>{c.status === 'MATCHED' ? 'Matched' : c.status === 'DIFF' ? 'Differs' : 'Not loaded'}</Badge></Td>
                </tr>
              ))}
            </Tbl>
            <p className="mt-1 text-[11px] text-slate-500">Tolerance Rs {v.gstTol}. 3.1(a) should equal GSTR-1 of the month; 4(A) ITC should not be more than GSTR-2B.</p>
          </>
        )}
      </Section>

      <Section id="gsttds" title={`GST-TDS (2 % deducted by government clients) – portal credit vs books, FY ${v.fy}`}>
        {!v.gstTdsLoaded && <p className="mb-2 text-xs text-amber-700">GST-TDS credit statement not uploaded for FY {v.fy}. Books side = GST-TDS entered in the short-payment split on Receivables.</p>}
        <CreditTable rows={v.gstTds} />
      </Section>

      <Section id="tds" title={`TDS deducted by clients – Form 26AS vs books (T09 receipts / split), FY ${v.fy}`}>
        {!v.as26Loaded && <p className="mb-2 text-xs text-amber-700">Form 26AS for FY {v.fy} not uploaded.</p>}
        <CreditTable rows={v.tds26} />
      </Section>

      <Section id="tds-deduct" title={`TDS we deduct – 194C / 194J / 194Q expected per party, FY ${v.fy}`}>
        <p className="mb-2 text-[11px] text-slate-500">Parties get a section here; their FY bills (194C from T06 job work, 194J / 194Q from T05 purchases) are checked against the thresholds in Accounts settings. Compare the expected TDS with the TDS ledger in Tally before the 7th.</p>
        <Tbl head={['Party', 'Section', 'Rate %', 'Bills', 'FY total', 'TDS base', 'Expected TDS', 'Why']} empty={v.tdsDue.length ? false : 'No party has a TDS section yet.'}>
          {v.tdsDue.map((r) => (
            <tr key={r.id} className={r.applies ? '' : 'text-slate-400'}>
              <Td>{r.party}</Td>
              <Td>{r.section}</Td>
              <Td r>{r.ratePct}</Td>
              <Td r>{r.bills}</Td>
              <Td r>{rs(r.total)}</Td>
              <Td r>{rs(r.base)}</Td>
              <Td r>{rs(r.tds)}</Td>
              <Td>{r.why}</Td>
            </tr>
          ))}
        </Tbl>
        <Add label="Set a party's TDS section">
          <AForm op="stat.tdsSection" back={back} canEdit={edit}>
            <F label="Party (as in Tally)" name="party" required w="w-56" />
            <Sel label="Section" name="section" options={['194C', '194J', '194Q', 'NONE']} w="w-24" />
            <F label="Rate % (blank = setting)" name="ratePct" type="number" w="w-24" />
            <F label="Remarks" name="remarks" w="w-48" />
            <Submit />
          </AForm>
        </Add>
      </Section>

      <Section id="contractor" title="Contractor bills – PF / ESI challans before approval">
        {cbOnly && (
          <div className="mb-2">
            <FilterHead back={`${BACK}#contractor`} tile="Contractor bills blocked" n={cbRows.length} noun={['bill', 'bills']} filter="pending, PF / ESI challan or registration missing" why0="no pending contractor bill is blocked." />
          </div>
        )}
        <p className="mb-2 text-[11px] text-slate-500">A bill is approved only when the wage month’s PF{cb.esi ? ' and ESI' : ''} challans are recorded and the contractor’s PF / ESI registration and labour licence are valid (Vendor master › compliance documents). Puja approves; an Admin override needs a reason and is logged.</p>
        <Tbl head={['Contractor', 'Bill', 'Date', 'Wage month', 'Amount', 'PF challan', 'ESI challan', 'Check', 'Status', '']} empty={cbRows.length ? false : 'No contractor bill entered.'}>
          {cbRows.map((b) => (
            <tr key={b.id} className={b.status === 'PENDING' && b.blocked ? 'bg-rose-50' : ''}>
              <Td>{b.party}</Td>
              <Td>{b.fileKey ? <a href={fileHref(b.fileKey)} className="text-blue-700">{b.billNo}</a> : b.billNo}</Td>
              <Td>{b.billDate}</Td>
              <Td>{b.wageMonth}</Td>
              <Td r>{rs(b.amount)}</Td>
              <Td>{b.pf.no ? `${b.pf.no} · ${b.pf.paidOn ?? ''} · Rs ${rs(b.pf.amount)}` : '–'}</Td>
              <Td>{b.esi.no ? `${b.esi.no} · ${b.esi.paidOn ?? ''} · Rs ${rs(b.esi.amount)}` : '–'}</Td>
              <Td>{b.blocked ? <ul className="max-w-xs list-disc whitespace-normal pl-4 text-[11px] text-rose-700">{b.problems.map((p) => <li key={p}>{p}</li>)}</ul> : <Badge tone="green">PF / ESI OK</Badge>}</Td>
              <Td>
                <Badge tone={b.status === 'APPROVED' ? 'green' : b.status === 'REJECTED' ? 'red' : 'amber'}>{b.status.toLowerCase()}</Badge>
                {b.decidedBy && <div className="text-[10px] text-slate-500">{b.decidedBy} {b.decidedAt}{b.overrideReason ? ` · override: ${b.overrideReason}` : ''}</div>}
              </Td>
              <Td>
                {b.status === 'PENDING' && (
                  <>
                    <AForm op="cbill.decide" back={back} canEdit={admin} className="flex items-center gap-1">
                      <Hidden name="id" value={b.id} />
                      <input name="reason" placeholder={b.blocked ? 'override reason (Admin)' : 'remark / reject reason'} className="w-40 rounded border border-slate-300 px-1 text-xs" />
                      <button name="decision" value="APPROVE" className="rounded border border-emerald-400 bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">Approve</button>
                      <button name="decision" value="REJECT" className="rounded border border-rose-300 px-2 py-0.5 text-xs font-semibold text-rose-700">Reject</button>
                    </AForm>
                    <details>
                      <summary className="cursor-pointer text-[11px] text-blue-700">add challans</summary>
                      <ContractorFields b={b} contractors={cb.contractors} back={back} edit={edit} />
                    </details>
                  </>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        <Add label="Enter a contractor bill">
          <ContractorFields contractors={cb.contractors} back={back} edit={edit} />
        </Add>
      </Section>

      <Section id="itc04" title={`ITC-04 – material with job workers must return within ${itc.days} days (alert ${itc.alert} days before)`} tone={itc.counts.overdue ? 'red' : itc.counts.alert ? 'amber' : undefined}>
        <Tbl head={['Type', 'Job worker', 'Challan / issue', 'PO', 'Sent on', 'Sent', 'Still out', 'Limit', 'Status']} empty={itc.rows.length ? false : 'Nothing out with job workers.'}>
          {itc.rows.map((r, i) => (
            <tr key={i} className={r.level === 'OVERDUE' ? 'bg-rose-50' : r.level === 'ALERT' ? 'bg-amber-50' : ''}>
              <Td>{r.kind === 'GALV_LOT' ? 'Galvanising lot' : r.kind === 'ZINC' ? 'Zinc issued' : 'Job work'}</Td>
              <Td>{r.party}</Td>
              <Td>{r.ref}</Td>
              <Td>{r.po ?? '–'}</Td>
              <Td>{r.sentOn}</Td>
              <Td r>{rs(r.sent)} {r.unit}</Td>
              <Td r>{rs(r.balance)} {r.unit}</Td>
              <Td>{r.deadline}</Td>
              <Td><Badge tone={r.level === 'OVERDUE' ? 'red' : r.level === 'ALERT' ? 'amber' : 'green'}>{r.level === 'OVERDUE' ? `${-r.daysLeft} d past` : `${r.daysLeft} d left`}</Badge></Td>
            </tr>
          ))}
        </Tbl>
        <p className="mt-1 text-[11px] text-slate-500">Zinc issued is consumed oldest-first by the actual pick-up (galvanised − black returned). The ITC-04 return itself is on the compliance calendar (Statutory &amp; insurance).</p>
      </Section>
    </div>
  );
}

function CreditTable({ rows }: { rows: { status: string; label: string; party: string; partyId: string | null; books: number | null; portal: number | null; diff: number | null }[] }) {
  return (
    <Tbl head={['Party', 'GSTIN / TAN', 'Books', 'Portal', 'Diff', 'Result']} empty={rows.length ? false : 'Nothing to compare.'}>
      {rows.map((r, i) => (
        <tr key={i} className={r.status === 'MATCHED' ? '' : 'bg-rose-50'}>
          <Td>{r.party}</Td>
          <Td>{r.partyId ?? '–'}</Td>
          <Td r>{rs(r.books)}</Td>
          <Td r>{rs(r.portal)}</Td>
          <Td r>{rs(r.diff)}</Td>
          <Td><Badge tone={r.status === 'MATCHED' ? 'green' : r.status === 'NOT_IN_BOOKS' || r.status === 'EXCESS_IN_PORTAL' ? 'amber' : 'red'}>{r.label}</Badge></Td>
        </tr>
      ))}
    </Tbl>
  );
}

type Bill = Awaited<ReturnType<typeof contractorBillsView>>['bills'][number];
function ContractorFields({ b, contractors, back, edit }: { b?: Bill; contractors: { id: number; name: string }[]; back: string; edit: boolean }) {
  return (
    <AForm op="cbill.save" back={back} canEdit={edit} upload className="mt-1 flex flex-wrap items-end gap-2">
      {b && <Hidden name="id" value={b.id} />}
      <Sel label="Contractor" name="partyId" options={contractors.map((c) => [String(c.id), c.name] as [string, string])} def={b ? String(b.partyId) : undefined} w="w-48" />
      <F label="Bill no." name="billNo" def={b?.billNo} required />
      <F label="Bill date" name="billDate" type="date" def={b?.billDate} required w="w-36" />
      <F label="Wage month" name="wageMonth" type="month" def={b?.wageMonth} required w="w-32" />
      <F label="Amount" name="amount" type="number" def={b?.amount} required />
      <F label="PF challan (TRRN)" name="pfChallanNo" def={b?.pf.no} />
      <F label="PF Rs" name="pfAmount" type="number" def={b?.pf.amount} w="w-20" />
      <F label="PF paid on" name="pfPaidOn" type="date" def={b?.pf.paidOn} w="w-36" />
      <F label="ESI challan" name="esiChallanNo" def={b?.esi.no} />
      <F label="ESI Rs" name="esiAmount" type="number" def={b?.esi.amount} w="w-20" />
      <F label="ESI paid on" name="esiPaidOn" type="date" def={b?.esi.paidOn} w="w-36" />
      <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
        Bill + challans (PDF)
        <input type="file" name="file" className="text-xs" />
      </label>
      <Submit />
    </AForm>
  );
}
