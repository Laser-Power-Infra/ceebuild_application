import Link from 'next/link';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { BANK_ACCOUNT_KINDS, BOE_STATUSES, CHARGE_KINDS, INSTRUMENT_KINDS, INSTRUMENT_LABEL, INSTRUMENT_STATUSES } from '@/lib/accounts/registers';
import { bankCharges, bankPosition, instrumentRegister, statementLines } from '@/modules/accounts/server/banking';
import { today } from '@/modules/accounts/server/common';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, alertText, alertTone, lakh, readSP, rs, type SP } from '@/modules/accounts/ui/kit';
import { BankSubmissions } from '@/modules/accounts/ui/PayablesDetail';

export const metadata = { title: 'Banking · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/banking';
type Inst = Awaited<ReturnType<typeof instrumentRegister>>['list'][number];

function InstrumentFields({ i }: { i?: Inst }) {
  return (
    <>
      {i && <Hidden name="id" value={i.id} />}
      <Sel label="Kind" name="kind" options={INSTRUMENT_KINDS.map((k) => [k, INSTRUMENT_LABEL[k]] as [string, string])} def={i?.kind} w="w-44" />
      <F label="Ref no." name="refNo" def={i?.refNo} />
      <F label="Order PO no." name="po" def={i?.po} w="w-40" />
      <F label="Bank (name only)" name="bank" def={i?.bank} />
      <F label="Counterparty" name="counterparty" def={i?.counterparty} />
      <F label="Amount" name="amount" type="number" def={i?.amount} />
      <F label="Margin" name="marginAmount" type="number" def={i?.margin} w="w-24" />
      <F label="Issue" name="issueDate" type="date" def={i?.issueDate} w="w-36" />
      <F label="Expiry" name="expiryDate" type="date" def={i?.expiryDate} w="w-36" />
      <F label="Claim expiry" name="claimExpiryDate" type="date" def={i?.claimExpiryDate} w="w-36" />
      <F label="Due (BOE / discount)" name="dueDate" type="date" def={i?.dueDate} w="w-36" />
      <F label="Fund date" name="fundDate" type="date" def={i?.fundDate} w="w-36" />
      <Sel label="Status" name="status" options={INSTRUMENT_STATUSES} def={i?.status ?? 'ACTIVE'} />
      <Sel label="BOE status" name="boeStatus" options={['', ...BOE_STATUSES]} def={i?.boeStatus ?? ''} />
      <F label="Under LC (parent id)" name="parentId" type="number" def={i?.parentId} w="w-24" />
      <F label="Follow-up by" name="followUpOwner" def={i?.followUpOwner} />
      <F label="Follow-up due" name="followUpDue" type="date" def={i?.followUpDue?.slice(0, 10)} w="w-36" />
      <F label="Follow-up note" name="followUpNote" def={i?.followUpNote} w="w-64" />
      <F label="Remarks" name="remarks" def={i?.remarks} w="w-64" />
      <label className="flex items-center gap-1 text-[11px] text-slate-600">
        <input type="checkbox" name="placeholder" defaultChecked={i?.placeholder} /> Placeholder (ref / bank / amount to confirm)
      </label>
    </>
  );
}

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const sp = await readSP(searchParams);
  const { msg } = sp;
  const focusCharge = Number(sp.get('charge')) > 0 ? Number(sp.get('charge')) : null;
  const edit = can(role, 'accounts.edit');
  const [pos, reg, charges, lines] = await Promise.all([bankPosition(), instrumentRegister(), bankCharges(focusCharge), statementLines()]);
  const acctName = new Map(pos.rows.map((r) => [r.id, r.name]));
  const t = today();
  const unmatched = lines.filter((l) => l.status === 'UNMATCHED');
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader tally title="Banking" sub="Bank position, limits and loans, BG / PBG / LC / BOE / discounting register with expiry alerts, bank charges allocated to orders, bank reconciliation. No account numbers are stored – use short names." active={BACK} msg={msg} />

      <Section title={`Bank position – total ${lakh(pos.total)} · limit headroom ${lakh(pos.headroom)}`}>
        <Tbl head={['Account', 'Bank', 'Kind', 'Balance', 'As of', 'Limit', 'Drawn', 'Used', 'Headroom', 'Interest %', 'EMI', 'Limit renewal', '']} empty={pos.rows.length ? false : 'No bank accounts yet – add one below.'}>
          {pos.rows.map((b) => (
            <tr key={b.id} className={b.active ? '' : 'opacity-50'}>
              <Td>{b.name}</Td>
              <Td>{b.bank}</Td>
              <Td>{b.kind}</Td>
              <Td r cls={(b.balance ?? 0) < 0 ? 'text-rose-700' : ''}>{rs(b.balance)}</Td>
              <Td cls={b.asOf && b.asOf < t ? 'text-amber-700' : ''}>{b.asOf ?? '–'}</Td>
              <Td r>{rs(b.limit)}</Td>
              <Td r>{rs(b.drawn)}</Td>
              <Td r>{b.pct === null ? '–' : <Badge tone={b.pct > 90 ? 'red' : b.pct > 75 ? 'amber' : 'green'}>{b.pct} %</Badge>}</Td>
              <Td r>{rs(b.headroom)}</Td>
              <Td r>{b.interestPct ?? '–'}</Td>
              <Td r>{b.emiAmount ? `${rs(b.emiAmount)} on ${b.emiDay}` : '–'}</Td>
              <Td>{b.limitExpiry ?? '–'}</Td>
              <Td>
                {edit && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">edit</summary>
                    <AForm op="bank.account" back={BACK}>
                      <Hidden name="id" value={b.id} />
                      <F label="Name" name="name" def={b.name} />
                      <F label="Bank" name="bank" def={b.bank} />
                      <Sel label="Kind" name="kind" options={BANK_ACCOUNT_KINDS} def={b.kind} />
                      <F label="Sanctioned limit" name="sanctionedLimit" type="number" def={b.limit} />
                      <F label="Interest %" name="interestPct" type="number" def={b.interestPct} w="w-20" />
                      <F label="EMI" name="emiAmount" type="number" def={b.emiAmount} />
                      <F label="EMI day" name="emiDay" type="number" def={b.emiDay} w="w-16" />
                      <F label="Limit renewal" name="limitExpiry" type="date" def={b.limitExpiry} w="w-36" />
                      <F label="Remarks" name="remarks" def={b.remarks} />
                      <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" name="active" defaultChecked={b.active} /> Active</label>
                      <Submit />
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && pos.rows.length > 0 && (
          <AForm op="bank.balance" back={BACK} className="mt-3 flex flex-wrap items-end gap-2">
            <Sel label="Account" name="bankAccountId" options={pos.rows.filter((r) => r.active).map((r) => [String(r.id), r.name] as [string, string])} w="w-44" />
            <F label="Date" name="asOf" type="date" def={t} w="w-36" required />
            <F label="Balance (– = debit / drawn)" name="balance" type="number" required w="w-40" />
            <F label="Remarks" name="remarks" w="w-48" />
            <Submit>Save balance</Submit>
          </AForm>
        )}
        {edit && (
          <Add label="+ Add bank account / CC / OD / loan (no account number)">
            <AForm op="bank.account" back={BACK}>
              <F label="Short name (e.g. SBI CC)" name="name" required w="w-40" />
              <F label="Bank" name="bank" required />
              <Sel label="Kind" name="kind" options={BANK_ACCOUNT_KINDS} />
              <F label="Sanctioned limit" name="sanctionedLimit" type="number" />
              <F label="Interest %" name="interestPct" type="number" w="w-20" />
              <F label="EMI / interest per month" name="emiAmount" type="number" />
              <F label="EMI day" name="emiDay" type="number" w="w-16" />
              <F label="Limit renewal" name="limitExpiry" type="date" w="w-36" />
              <F label="Tally ledger" name="tallyLedger" />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section id="instruments" title={`BG / PBG / LC / BOE / discounting register – alerts ${reg.alertDays} days before expiry`}>
        <Tbl head={['#', 'Kind', 'Ref', 'Order', 'Bank', 'Counterparty', 'Amount', 'Expiry / due', 'Alert', 'Status', 'BOE', 'Follow-up', 'Remarks', '']} empty={reg.list.length ? false : 'Nothing in the register yet.'}>
          {reg.list.map((i) => (
            <tr key={i.id} className={i.open ? '' : 'opacity-60'}>
              <Td>{i.id}{i.parentId ? <span className="text-slate-400"> ↳{i.parentId}</span> : null}</Td>
              <Td>{INSTRUMENT_LABEL[i.kind] ?? i.kind}</Td>
              <Td>{i.refNo ?? '–'} {i.placeholder && <Badge tone="amber">placeholder</Badge>}</Td>
              <Td>{i.orderId ? <Link className="text-blue-700 underline" href={`/orders/${i.orderId}?tab=billing`}>{i.po}</Link> : '–'}</Td>
              <Td>{i.bank ?? '–'}</Td>
              <Td>{i.counterparty ?? '–'}</Td>
              <Td r>{rs(i.amount)}</Td>
              <Td>{i.kind === 'BOE' || i.kind === 'BILL_DISCOUNT' || i.kind === 'MSME_VBD' ? (i.dueDate ?? i.fundDate ?? '–') : (i.claimExpiryDate ?? i.expiryDate ?? '–')}</Td>
              <Td>{i.open ? <Badge tone={alertTone(i.alert)}>{alertText(i.alert, i.daysLeft)}</Badge> : '–'}</Td>
              <Td><Badge tone={i.open ? (i.status === 'EXTENSION_PENDING' || i.status === 'PENDING' ? 'amber' : 'blue') : 'grey'}>{i.status}</Badge></Td>
              <Td>{i.boeStatus ?? '–'}</Td>
              <Td cls={i.followUpOverdue ? 'text-rose-700' : ''}>{i.followUpOwner ? `${i.followUpOwner} by ${i.followUpDue?.slice(0, 10)}` : '–'}{i.followUpNote ? <div className="max-w-xs whitespace-normal text-slate-500">{i.followUpNote}</div> : null}</Td>
              <Td><div className="max-w-xs whitespace-normal text-slate-600">{i.remarks ?? ''}</div></Td>
              <Td>
                {edit && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">edit</summary>
                    <AForm op="bank.instrument" back={BACK}>
                      <InstrumentFields i={i} />
                      <Submit />
                    </AForm>
                    <AForm op="bank.delete" back={BACK} className="mt-1">
                      <Hidden name="table" value="acc_bank_instruments" />
                      <Hidden name="id" value={i.id} />
                      <button className="text-[11px] text-rose-700 underline">delete (soft)</button>
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && (
          <Add label="+ Add BG / PBG / LC / BOE / bill discounting / MSME VBD">
            <AForm op="bank.instrument" back={BACK}>
              <InstrumentFields />
              <Submit>Add</Submit>
            </AForm>
            <p className="mt-1 text-[11px] text-slate-500">A BOE drawn under an LC: put the LC&apos;s # in “Under LC”. The BOE&apos;s due / fund date drives the 13-week cash flow.</p>
          </Add>
        )}
        {reg.fromBilling.length > 0 && (
          <div className="mt-4">
            <h4 className="mb-1 text-xs font-semibold text-slate-700">PBG / LC entered on orders (Billing tab) – not yet tracked here</h4>
            <Tbl head={['Kind', 'Ref', 'Order', 'Client', 'Bank', 'Amount', 'Expiry', 'Status', '']}>
              {reg.fromBilling.map((s) => (
                <tr key={s.id}>
                  <Td>{s.kind}</Td>
                  <Td>{s.refNo ?? '–'}</Td>
                  <Td><Link className="text-blue-700 underline" href={`/orders/${s.orderId}?tab=billing`}>{s.po}</Link></Td>
                  <Td>{s.client ?? '–'}</Td>
                  <Td>{s.bank ?? '–'}</Td>
                  <Td r>{rs(s.amount)}</Td>
                  <Td>{s.expiryDate ?? '–'}</Td>
                  <Td>{s.status}</Td>
                  <Td>
                    <AForm op="bank.track" back={BACK} canEdit={edit}>
                      <Hidden name="securityId" value={s.id} />
                      <button className="text-[11px] font-semibold text-blue-700 underline">Track in register</button>
                    </AForm>
                  </Td>
                </tr>
              ))}
            </Tbl>
          </div>
        )}
      </Section>

      <Section id="charges" title="Bank charges – allocated to orders">
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <Tbl head={['Date', 'Kind', 'Instrument', 'Order', 'Amount', 'GST', 'Narration', '']} empty={charges.list.length ? false : 'No charges entered.'}>
              {charges.list.map((c) => (
                <tr key={c.id} id={`charge-${c.id}`} className="scroll-mt-20 target:bg-amber-50">
                  <Td>{c.date}</Td>
                  <Td>{c.kind}</Td>
                  <Td>{c.instrument ?? '–'}</Td>
                  <Td>{c.orderId ? <Link className="text-blue-700 underline" href={`/finance/orders/${c.orderId}`}>{c.po}</Link> : <Badge tone="grey">general</Badge>}</Td>
                  <Td r>{rs(c.amount)}</Td>
                  <Td r>{rs(c.gst)}</Td>
                  <Td>{c.narration ?? ''}</Td>
                  <Td>
                    <AForm op="bank.delete" back={BACK} canEdit={edit}>
                      <Hidden name="table" value="acc_bank_charges" />
                      <Hidden name="id" value={c.id} />
                      <button className="text-[11px] text-rose-700 underline">delete</button>
                    </AForm>
                  </Td>
                </tr>
              ))}
            </Tbl>
          </div>
          <div>
            <Tbl head={['Order', 'Bank charges']}>
              {charges.byOrder.map((o) => (
                <tr key={o.po}>
                  <Td>{o.po}</Td>
                  <Td r>{rs(o.amount)}</Td>
                </tr>
              ))}
            </Tbl>
          </div>
        </div>
        {edit && (
          <Add label="+ Add bank charge (allocated to the instrument's order, or the PO typed)">
            <AForm op="bank.charge" back={BACK}>
              <F label="Date" name="chargeDate" type="date" def={t} required w="w-36" />
              <Sel label="Kind" name="kind" options={CHARGE_KINDS} w="w-40" />
              <Sel label="Account" name="bankAccountId" options={[['', '–'], ...pos.rows.map((r) => [String(r.id), r.name] as [string, string])]} />
              <Sel label="Instrument" name="instrumentId" options={[['', '–'], ...reg.list.map((i) => [String(i.id), `#${i.id} ${i.kind} ${i.refNo ?? ''}`] as [string, string])]} w="w-48" />
              <F label="Order PO no." name="po" w="w-40" />
              <F label="Amount" name="amount" type="number" required />
              <F label="GST" name="gstAmount" type="number" w="w-24" />
              <F label="Narration" name="narration" w="w-48" />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section id="recon" title={`Bank reconciliation – ${unmatched.length} unmatched line(s)`} actions={edit && unmatched.length > 0 ? <AForm op="bank.automatch" back={`${BACK}`}><Submit>Auto-match with Tally receipts & paid plan lines</Submit></AForm> : null}>
        <Tbl head={['Date', 'Account', 'Narration', 'Ref', 'Debit', 'Credit', 'Status', 'Matched to', 'Remark', '']} empty={lines.length ? false : 'No statement lines – paste them below.'}>
          {lines.map((l) => (
            <tr key={l.id}>
              <Td>{l.date}</Td>
              <Td>{acctName.get(l.bankAccountId) ?? '–'}</Td>
              <Td><div className="max-w-xs truncate">{l.narration}</div></Td>
              <Td>{l.ref ?? ''}</Td>
              <Td r>{rs(l.debit)}</Td>
              <Td r>{rs(l.credit)}</Td>
              <Td><Badge tone={l.status === 'MATCHED' ? 'green' : l.status === 'EXPLAINED' ? 'blue' : 'amber'}>{l.status}</Badge></Td>
              <Td>{l.matched ?? '–'}</Td>
              <Td>{l.remark ?? ''}</Td>
              <Td>
                {edit && (
                  <AForm op="bank.explain" back={BACK} className="flex items-center gap-1">
                    <Hidden name="id" value={l.id} />
                    {l.status === 'UNMATCHED' ? (
                      <>
                        <Hidden name="status" value="EXPLAINED" />
                        <input name="remark" placeholder="explain (charges, interest…)" className="w-40 rounded border border-slate-300 px-1 text-xs" aria-label="Remark" />
                        <button className="text-[11px] text-blue-700 underline">explain</button>
                      </>
                    ) : (
                      <>
                        <Hidden name="status" value="UNMATCHED" />
                        <button className="text-[11px] text-slate-600 underline">unmatch</button>
                      </>
                    )}
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && pos.rows.length > 0 && (
          <Add label="+ Paste bank statement rows (date, narration, ref, debit, credit – CSV or tab; no account numbers)">
            <AForm op="bank.statement" back={BACK} className="flex flex-col gap-2">
              <Sel label="Account" name="bankAccountId" options={pos.rows.map((r) => [String(r.id), r.name] as [string, string])} w="w-48" />
              <textarea name="text" rows={6} required className="w-full rounded-md border border-slate-300 p-2 font-mono text-xs" placeholder={'03/12/2026,NEFT LASER POWER INV-123,UTR123,,500000\n04/12/2026,CHQ 55 SINHA GALV,55,120000,'} />
              <div><Submit>Import</Submit></div>
            </AForm>
          </Add>
        )}
      </Section>
      <BankSubmissions back={BACK} edit={edit} />
    </div>
  );
}
