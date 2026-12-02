import { bankDuesView, payablesDetailView } from '@/modules/accounts/server/detail';
import { AForm, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, fileHref, rs } from './kit';

// Payables detail (r3, Puja 01-12-2026 mail E): MSME day-45 (amber from day 40), bills on hold with reason,
// payment intimation to vendors (send behind PAYMENT_INTIMATION_AUTO_SEND, default OFF), advances, material
// at job workers. Rendered at the bottom of /accounts/payments.

const levelTone = (l: string) => (l === 'OVERDUE' ? 'red' : l === 'DUE_TODAY' || l === 'AMBER' ? 'amber' : 'green');

export async function PayablesDetail({ back, edit }: { back: string; edit: boolean }) {
  const v = await payablesDetailView();
  return (
    <>
      <Section id="msme" title={`MSME bills – pay within ${v.payDays} days (amber from day ${v.amberDay})`} tone={v.msmeRows.some((m) => m.level === 'OVERDUE') ? 'red' : v.msmeRows.some((m) => m.level !== 'OK') ? 'amber' : undefined}>
        {!v.loaded && <p className="mb-2 text-xs text-slate-500">{v.note} – MSME bills show once Tally T11 is loaded.</p>}
        <Tbl head={['Vendor', 'Category', 'Bill', 'Bill date', 'Day', 'Pay by', 'Amount', 'Status', 'Hold']} empty={v.msmeRows.length ? false : v.msmeVendors.length ? 'No open MSME bill.' : 'No MSME vendor marked yet – add them below (Udyam no.).'}>
          {v.msmeRows.map((m) => (
            <tr key={`${m.party}-${m.billRef}`} className={m.level === 'OVERDUE' ? 'bg-rose-50' : m.level !== 'OK' ? 'bg-amber-50' : ''}>
              <Td>{m.party}</Td>
              <Td>{m.category}</Td>
              <Td>{m.billRef}</Td>
              <Td>{m.billDate}</Td>
              <Td r>{m.day}</Td>
              <Td>{m.dueDate}</Td>
              <Td r>{rs(m.amount)}</Td>
              <Td><Badge tone={levelTone(m.level)}>{m.level === 'OVERDUE' ? `${-m.daysLeft} d late` : m.level === 'OK' ? `${m.daysLeft} d left` : m.level === 'DUE_TODAY' ? 'pay today' : `${m.daysLeft} d left`}</Badge></Td>
              <Td>{m.hold ?? '–'}</Td>
            </tr>
          ))}
        </Tbl>
        <Add label={`MSME vendors (${v.msmeVendors.length}) – add / edit`}>
          <Tbl head={['Vendor (as in Tally)', 'Udyam no.', 'Category', 'Agreed days', 'Remarks', '']}>
            {v.msmeVendors.map((m) => (
              <tr key={m.id}>
                <Td>{m.party}</Td>
                <Td>{m.udyam ?? '–'}</Td>
                <Td>{m.category}</Td>
                <Td>{m.payDays ?? '–'}</Td>
                <Td>{m.remarks ?? ''}</Td>
                <Td>
                  <AForm op="pay.msmeDelete" back={back} canEdit={edit}>
                    <Hidden name="id" value={m.id} />
                    <Submit tone="red">Remove</Submit>
                  </AForm>
                </Td>
              </tr>
            ))}
          </Tbl>
          <AForm op="pay.msme" back={back} canEdit={edit} className="mt-2 flex flex-wrap items-end gap-2">
            <F label="Vendor (as in Tally)" name="party" required w="w-56" />
            <F label="Udyam no." name="udyam" />
            <Sel label="Category" name="category" options={['MICRO', 'SMALL', 'MEDIUM']} />
            <F label="Agreed days (≤ 45)" name="payDays" type="number" w="w-20" />
            <F label="Remarks" name="remarks" w="w-48" />
            <Submit />
          </AForm>
        </Add>
      </Section>

      <Section id="holds" title={`Bills on hold (${v.holds.filter((h) => !h.releasedAt).length} open)`}>
        <Tbl head={['Vendor', 'Bill', 'Amount', 'Reason', 'Held by', 'On', 'Released', '']} empty={v.holds.length ? false : 'No bill on hold.'}>
          {v.holds.map((h) => (
            <tr key={h.id} className={h.releasedAt ? 'text-slate-400' : ''}>
              <Td>{h.party}</Td>
              <Td>{h.billRef}</Td>
              <Td r>{rs(h.amount)}</Td>
              <Td><div className="max-w-xs whitespace-normal">{h.reason}</div></Td>
              <Td>{h.by ?? '–'}</Td>
              <Td>{h.at}</Td>
              <Td>{h.releasedAt ? `${h.releasedAt} · ${h.releasedBy ?? ''} · ${h.releaseNote ?? ''}` : <Badge tone="amber">on hold</Badge>}</Td>
              <Td>
                {!h.releasedAt && (
                  <AForm op="pay.release" back={back} canEdit={edit} className="flex items-center gap-1">
                    <Hidden name="id" value={h.id} />
                    <input name="note" placeholder="release note" required className="w-36 rounded border border-slate-300 px-1 text-xs" />
                    <Submit tone="green">Release</Submit>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        <AForm op="pay.hold" back={back} canEdit={edit} className="mt-2 flex flex-wrap items-end gap-2">
          <F label="Vendor" name="party" required w="w-48" />
          <F label="Bill no." name="billRef" required />
          <F label="Amount" name="amount" type="number" />
          <F label="Reason (e.g. short supply, TC missing, rate dispute)" name="reason" required w="w-80" />
          <Submit>Put on hold</Submit>
        </AForm>
      </Section>

      <Section id="intimation" title="Payment intimation to vendors">
        <p className="mb-2 text-[11px] text-slate-500">The message is drafted from the payment; “Send” mails / WhatsApps it only when Accounts settings PAYMENT_INTIMATION_AUTO_SEND = 1 (default 0 = logged “would send”). Give the UTR / cheque no. – never a bank account no.</p>
        <Tbl head={['Vendor', 'Amount', 'Paid on', 'Ref', 'Bills', 'To', 'Status', '']} empty={v.intimations.length ? false : 'No intimation yet.'}>
          {v.intimations.map((i) => (
            <tr key={i.id}>
              <Td>{i.party}</Td>
              <Td r>{rs(i.amount)}</Td>
              <Td>{i.paidOn}</Td>
              <Td>{i.payRef ?? '–'}</Td>
              <Td>{i.bills ?? 'on account'}</Td>
              <Td>{[i.toMail, i.toWhatsapp].filter(Boolean).join(' · ') || '–'}</Td>
              <Td>
                <Badge tone={i.status === 'SENT' ? 'green' : i.status === 'FAILED' ? 'red' : i.status === 'WOULD_SEND' ? 'amber' : 'grey'}>{i.status.replace('_', ' ').toLowerCase()}</Badge>
                {i.result && <div className="text-[10px] text-slate-500">{i.result}</div>}
              </Td>
              <Td>
                {i.status !== 'SENT' && (
                  <AForm op="pay.intimationSend" back={back} canEdit={edit}>
                    <Hidden name="id" value={i.id} />
                    <Submit>Send</Submit>
                  </AForm>
                )}
                <details>
                  <summary className="cursor-pointer text-[11px] text-blue-700">text</summary>
                  <pre className="max-w-sm whitespace-pre-wrap text-[11px]">{i.message}</pre>
                </details>
              </Td>
            </tr>
          ))}
        </Tbl>
        <Add label="New intimation">
          <AForm op="pay.intimation" back={back} canEdit={edit}>
            <F label="Vendor" name="party" required w="w-48" />
            <F label="Amount" name="amount" type="number" required />
            <F label="Paid on" name="paidOn" type="date" required w="w-36" />
            <F label="UTR / cheque no." name="payRef" placeholder="UTR…" />
            <F label="Bills (comma)" name="bills" w="w-48" />
            <F label="Vendor mail" name="toMail" w="w-48" />
            <F label="Vendor WhatsApp" name="toWhatsapp" w="w-36" />
            <Submit>Draft</Submit>
          </AForm>
        </Add>
      </Section>

      <Section id="advances" title={`Advances to vendors (${v.advances.filter((a) => a.status === 'OPEN').length} open, Rs ${rs(v.advances.filter((a) => a.status === 'OPEN').reduce((s, a) => s + a.balance, 0))})`}>
        <Tbl head={['Vendor', 'Order / PO', 'Purpose', 'Paid', 'On', 'Adjusted', 'Balance', 'Age', '']} empty={v.advances.length ? false : 'No advance recorded.'}>
          {v.advances.map((a) => (
            <tr key={a.id} className={a.status !== 'OPEN' ? 'text-slate-400' : a.days > 60 ? 'bg-amber-50' : ''}>
              <Td>{a.party}</Td>
              <Td>{a.po ?? a.poRef ?? '–'}</Td>
              <Td>{a.purpose ?? '–'}</Td>
              <Td r>{rs(a.amount)}</Td>
              <Td>{a.paidOn}</Td>
              <Td r>{rs(a.adjusted)}{a.adjustRef ? ` (${a.adjustRef})` : ''}</Td>
              <Td r>{rs(a.balance)}</Td>
              <Td r>{a.days} d</Td>
              <Td>
                {a.status === 'OPEN' && (
                  <AForm op="pay.advanceAdjust" back={back} canEdit={edit} className="flex items-center gap-1">
                    <Hidden name="id" value={a.id} />
                    <input name="adjust" type="number" step="any" placeholder="Rs" required className="w-24 rounded border border-slate-300 px-1 text-xs" />
                    <input name="adjustRef" placeholder="against bill" required className="w-28 rounded border border-slate-300 px-1 text-xs" />
                    <Submit>Adjust</Submit>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        <Add label="Record an advance">
          <AForm op="pay.advance" back={back} canEdit={edit}>
            <F label="Vendor" name="party" required w="w-48" />
            <F label="Client PO (optional)" name="po" />
            <F label="Our PO ref." name="poRef" />
            <F label="Purpose" name="purpose" w="w-48" />
            <F label="Amount" name="amount" type="number" required />
            <F label="Paid on" name="paidOn" type="date" required w="w-36" />
            <Submit />
          </AForm>
        </Add>
      </Section>

      <Section id="jobworkers" title={`Material at job workers (${v.atJobWorkers.length})`}>
        <Tbl head={['Type', 'Job worker', 'Challan', 'PO', 'Sent on', 'Sent', 'Back', 'At job worker']} empty={v.atJobWorkers.length ? false : 'Nothing lying with job workers.'}>
          {v.atJobWorkers.map((m, i) => (
            <tr key={i}>
              <Td>{m.kind === 'GALV' ? 'Galvanising lot' : 'Job work'}</Td>
              <Td>{m.party}</Td>
              <Td>{m.ref}</Td>
              <Td>{m.po ?? '–'}</Td>
              <Td>{m.date}</Td>
              <Td r>{rs(m.sent)} {m.unit}</Td>
              <Td r>{rs(m.back)} {m.unit}</Td>
              <Td r>{rs(m.balance)} {m.unit}</Td>
            </tr>
          ))}
        </Tbl>
      </Section>
    </>
  );
}

/** Stock statement / limit renewal due items (rendered on /accounts/banking). */
export async function BankSubmissions({ back, edit }: { back: string; edit: boolean }) {
  const v = await bankDuesView();
  return (
    <Section id="submissions" title={`Stock statement & limit renewal (statement due on day ${v.day}; renewal alert ${v.renewDays} days before)`} tone={v.items.some((i) => i.overdue) ? 'red' : undefined}>
      <Tbl head={['Account', 'Bank', 'Item', 'Period', 'Due', 'Submitted', '']} empty={v.items.length ? false : 'No CC / OD account with a limit, or no renewal due – add the limit expiry on the bank account.'}>
        {v.items.map((i) => (
          <tr key={`${i.bankAccountId}-${i.kind}-${i.period}`} className={i.overdue ? 'bg-rose-50' : ''}>
            <Td>{i.account}</Td>
            <Td>{i.bank}</Td>
            <Td>{i.kind === 'STOCK_STATEMENT' ? 'Stock statement' : 'Limit renewal'}</Td>
            <Td>{i.period}</Td>
            <Td>{i.dueDate}</Td>
            <Td>{i.submittedOn ? <Badge tone="green">{i.submittedOn}</Badge> : i.overdue ? <Badge tone="red">overdue</Badge> : <Badge tone={i.daysLeft <= 3 ? 'amber' : 'grey'}>{i.daysLeft} d</Badge>}{i.fileKey && <a href={fileHref(i.fileKey)} className="ml-1 text-blue-700">copy</a>}</Td>
            <Td>
              {!i.submittedOn && (
                <AForm op="bank.submission" back={back} canEdit={edit} upload className="flex items-center gap-1">
                  <Hidden name="bankAccountId" value={i.bankAccountId} />
                  <Hidden name="kind" value={i.kind} />
                  <Hidden name="period" value={i.period} />
                  <Hidden name="dueDate" value={i.dueDate} />
                  <input name="submittedOn" type="date" required className="rounded border border-slate-300 px-1 text-xs" />
                  <input name="file" type="file" className="w-40 text-[11px]" />
                  <Submit>Submitted</Submit>
                </AForm>
              )}
            </Td>
          </tr>
        ))}
      </Tbl>
    </Section>
  );
}
