import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { INSURANCE_KINDS, LICENCE_CATEGORIES } from '@/lib/accounts/registers';
import { statutoryView } from '@/modules/accounts/server/statutory';
import { today } from '@/modules/accounts/server/common';
import { AForm, AccountsHeader, Add, Badge, F, Hidden, Section, Sel, Submit, Tbl, Td, alertText, alertTone, fileHref, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Statutory & insurance · Accounts' };
export const dynamic = 'force-dynamic';

const BACK = '/accounts/statutory';
type V = Awaited<ReturnType<typeof statutoryView>>;

function LicenceFields({ l }: { l?: V['licences'][number] }) {
  return (
    <>
      {l && <Hidden name="id" value={l.id} />}
      <Sel label="Type" name="category" options={LICENCE_CATEGORIES} def={l?.category} />
      <F label="Name" name="name" def={l?.name} required w="w-56" />
      <F label="Authority" name="authority" def={l?.authority} />
      <F label="Licence / reg. no." name="licenceNo" def={l?.licenceNo} />
      <F label="Issued" name="issueDate" type="date" def={l?.issueDate} w="w-36" />
      <F label="Expiry" name="expiryDate" type="date" def={l?.expiryDate} w="w-36" />
      <F label="Owner" name="owner" def={l?.owner} />
      <F label="Renewal steps" name="renewalSteps" def={l?.renewalSteps} w="w-80" />
      <F label="Remarks" name="remarks" def={l?.remarks} w="w-48" />
      <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
        Copy (PDF / image)
        <input type="file" name="file" className="text-xs" />
      </label>
    </>
  );
}
function PolicyFields({ p }: { p?: V['policies'][number] }) {
  return (
    <>
      {p && <Hidden name="id" value={p.id} />}
      <Sel label="Cover" name="kind" options={INSURANCE_KINDS} def={p?.kind} w="w-40" />
      <F label="Insurer" name="insurer" def={p?.insurer} />
      <F label="Policy no." name="policyNo" def={p?.policyNo} />
      <F label="Sum insured" name="sumInsured" type="number" def={p?.sumInsured} />
      <F label="Premium" name="premium" type="number" def={p?.premium} />
      <F label="From" name="startDate" type="date" def={p?.startDate} w="w-36" />
      <F label="Expiry" name="expiryDate" type="date" def={p?.expiryDate} w="w-36" />
      <F label="Location (plant / galvaniser)" name="location" def={p?.location} />
      <F label="Transit limit / consignment" name="transitLimit" type="number" def={p?.transitLimit} />
      <F label="Owner" name="owner" def={p?.owner} />
      <F label="Remarks" name="remarks" def={p?.remarks} w="w-48" />
      <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
        Policy copy
        <input type="file" name="file" className="text-xs" />
      </label>
    </>
  );
}

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { msg } = await readSP(searchParams);
  const edit = can(role, 'accounts.edit');
  const v = await statutoryView();
  const t = today();
  const policyName = new Map(v.policies.map((p) => [p.id, `${p.kind} ${p.policyNo ?? ''}`]));
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="Statutory, licences & insurance" sub={`Licences and registrations with copy, owner and renewal steps – alerts at ${v.alertDays.join(' / ')} days, management view at ${v.mgmtDays}, red on Home when expired. Compliance calendar for returns; insurance sum insured vs stock / plant value, transit limit and claims.`} active={BACK} msg={msg} />
      {v.expired.length > 0 && <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">Expired: {v.expired.join(', ')}</div>}

      <Section id="calendar" title="Compliance calendar – returns and deposits (last 60 days to next 90)">
        <Tbl head={['Due', 'Return', 'Period', 'Owner', 'Est. amount', 'Filed', 'Ack no.', 'Paid', '']}>
          {v.calendar.map((c) => (
            <tr key={`${c.itemId}-${c.period}`} className={c.overdue ? 'bg-rose-50' : ''}>
              <Td cls={c.overdue ? 'font-semibold text-rose-700' : ''}>{c.due}</Td>
              <Td>{c.name}</Td>
              <Td>{c.period}</Td>
              <Td>{c.owner ?? '–'}</Td>
              <Td r>{rs(c.estAmount)}</Td>
              <Td>{c.filedOn ? <Badge tone="green">{c.filedOn}</Badge> : c.overdue ? <Badge tone="red">overdue</Badge> : <Badge tone="grey">due</Badge>}</Td>
              <Td>{c.ackNo ?? '–'}</Td>
              <Td r>{rs(c.amount)}</Td>
              <Td>
                {!c.filedOn && (
                  <AForm op="stat.filing" back={BACK} canEdit={edit} className="flex items-center gap-1">
                    <Hidden name="itemId" value={c.itemId} />
                    <Hidden name="period" value={c.period} />
                    <Hidden name="due" value={c.due} />
                    <input type="date" name="filedOn" defaultValue={t} className="rounded border border-slate-300 px-1 text-xs" aria-label="Filed on" />
                    <input name="ackNo" placeholder="ack no." className="w-28 rounded border border-slate-300 px-1 text-xs" aria-label="Ack no." />
                    <input name="amount" placeholder="Rs paid" className="w-24 rounded border border-slate-300 px-1 text-right text-xs" aria-label="Amount paid" />
                    <button className="text-[11px] font-semibold text-blue-700 underline">filed</button>
                  </AForm>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && (
          <Add label="Returns master (due day, months, owner, estimated amount for the cash flow)">
            <Tbl head={['Code', 'Return', 'Frequency', 'Due day', 'Months', 'Owner', 'Est. amount', 'Active', '']}>
              {v.items.map((i) => (
                <tr key={i.id}>
                  <td colSpan={9} className="py-1">
                    <AForm op="stat.item" back={BACK}>
                      <Hidden name="id" value={i.id} />
                      <F label="Code" name="code" def={i.code} w="w-24" />
                      <F label="Return" name="name" def={i.name} w="w-56" />
                      <Sel label="Frequency" name="frequency" options={['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']} def={i.frequency} />
                      <F label="Due day" name="dueDay" type="number" def={i.dueDay} w="w-16" />
                      <F label="Months (1-12, comma)" name="dueMonths" def={i.dueMonths} w="w-28" />
                      <F label="Owner" name="owner" def={i.owner} w="w-28" />
                      <F label="Est. amount" name="estAmount" type="number" def={i.estAmount} w="w-28" />
                      <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" name="active" defaultChecked={i.active} /> active</label>
                      <Submit />
                    </AForm>
                  </td>
                </tr>
              ))}
            </Tbl>
            <AForm op="stat.item" back={BACK} className="mt-2 flex flex-wrap items-end gap-2">
              <F label="Code" name="code" required w="w-24" />
              <F label="New return" name="name" required w="w-56" />
              <Sel label="Frequency" name="frequency" options={['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']} />
              <F label="Due day" name="dueDay" type="number" w="w-16" required />
              <F label="Months" name="dueMonths" w="w-28" />
              <F label="Owner" name="owner" w="w-28" />
              <F label="Est. amount" name="estAmount" type="number" w="w-28" />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section id="licences" title={`Licences, registrations & certifications (${v.licences.length})`} tone={v.licences.some((l) => l.level === 'EXPIRED') ? 'red' : undefined}>
        <Tbl head={['Name', 'Type', 'Authority', 'No.', 'Expiry', 'Alert', 'Owner', 'Renewal steps', 'Copy', '']} empty={v.licences.length ? false : 'Nothing entered yet.'}>
          {v.licences.map((l) => (
            <tr key={l.id}>
              <Td>{l.name}</Td>
              <Td>{l.category}</Td>
              <Td>{l.authority ?? '–'}</Td>
              <Td>{l.licenceNo ?? '–'}</Td>
              <Td>{l.expiryDate ?? '–'}</Td>
              <Td><Badge tone={alertTone(l.level)}>{l.level === 'MGMT' ? `Management – ${l.daysLeft} d` : alertText(l.level, l.daysLeft)}</Badge></Td>
              <Td>{l.owner ?? '–'}</Td>
              <Td><div className="max-w-xs whitespace-normal">{l.renewalSteps ?? ''}</div></Td>
              <Td>{l.fileKey ? <a className="text-blue-700 underline" href={fileHref(l.fileKey)} target="_blank" rel="noreferrer">{l.fileName ?? 'open'}</a> : <span className="text-amber-700">no copy</span>}</Td>
              <Td>
                {edit && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">edit / renew</summary>
                    <AForm op="stat.licence" back={BACK} upload>
                      <LicenceFields l={l} />
                      <Submit />
                    </AForm>
                    <AForm op="stat.delete" back={BACK} className="mt-1">
                      <Hidden name="table" value="acc_licences" />
                      <Hidden name="id" value={l.id} />
                      <button className="text-[11px] text-rose-700 underline">delete (soft)</button>
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {v.missing.length > 0 && <p className="mt-2 text-xs text-amber-800">Not on file yet: {v.missing.join(', ')}. (Who collects the current copies – open with management; ISO 9001 status / target open.)</p>}
        {edit && (
          <Add label="+ Add licence / registration / certification">
            <AForm op="stat.licence" back={BACK} upload>
              <LicenceFields />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section id="insurance" title={`Insurance (${v.policies.length})`} tone={v.policies.some((p) => p.level === 'EXPIRED' || p.check?.status === 'UNDER_INSURED') ? 'red' : undefined}>
        <Tbl head={['Cover', 'Insurer', 'Policy', 'Location', 'Sum insured', 'Expiry', 'Alert', 'Value check (monthly)', 'Transit limit', 'Copy', '']} empty={v.policies.length ? false : 'No policies entered yet (fire, stock incl. at galvaniser, transit, WC own + contract, liability, vehicle).'}>
          {v.policies.map((p) => (
            <tr key={p.id}>
              <Td>{p.kind}</Td>
              <Td>{p.insurer ?? '–'}</Td>
              <Td>{p.policyNo ?? '–'}</Td>
              <Td>{p.location ?? '–'}</Td>
              <Td r>{rs(p.sumInsured)}</Td>
              <Td>{p.expiryDate ?? '–'}</Td>
              <Td><Badge tone={alertTone(p.level)}>{alertText(p.level, p.daysLeft)}</Badge></Td>
              <Td>
                {p.check ? (
                  <span>
                    {p.check.month.slice(0, 7)} value {rs(p.check.value)} – <Badge tone={p.check.status === 'OK' ? 'green' : p.check.status === 'UNDER_INSURED' ? 'red' : 'grey'}>{p.check.status === 'UNDER_INSURED' ? `under-insured by ${rs(p.check.shortBy)}` : p.check.status}</Badge>
                  </span>
                ) : '–'}
                {p.checkDue && <div className="text-amber-700">check due this month</div>}
                {edit && ['FIRE', 'STOCK', 'STOCK_GALVANISER'].includes(p.kind) && (
                  <AForm op="stat.value" back={BACK} className="mt-1 flex items-center gap-1">
                    <Hidden name="policyId" value={p.id} />
                    <input name="month" type="month" defaultValue={t.slice(0, 7)} className="rounded border border-slate-300 px-1 text-xs" aria-label="Month" />
                    <input name="valueAtRisk" placeholder="stock / plant value" className="w-28 rounded border border-slate-300 px-1 text-right text-xs" aria-label="Value at risk" />
                    <input name="basis" placeholder="basis" className="w-24 rounded border border-slate-300 px-1 text-xs" aria-label="Basis" />
                    <button className="text-[11px] text-blue-700 underline">check</button>
                  </AForm>
                )}
              </Td>
              <Td r>{rs(p.transitLimit)}</Td>
              <Td>{p.fileKey ? <a className="text-blue-700 underline" href={fileHref(p.fileKey)} target="_blank" rel="noreferrer">{p.fileName ?? 'open'}</a> : '–'}</Td>
              <Td>
                {edit && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">edit / renew</summary>
                    <AForm op="stat.policy" back={BACK} upload>
                      <PolicyFields p={p} />
                      <Submit />
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        <p className="mt-1 text-[11px] text-slate-500">Transit: a consignment above the transit policy&apos;s limit needs a specific declaration before dispatch.</p>
        {edit && (
          <Add label="+ Add insurance policy">
            <AForm op="stat.policy" back={BACK} upload>
              <PolicyFields />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>

      <Section title={`Insurance claims (${v.claims.length})`}>
        <Tbl head={['Date', 'Policy', 'Incident', 'Claimed', 'Settled', 'Status', 'Settled on', 'Remarks', '']} empty={v.claims.length ? false : 'No claims.'}>
          {v.claims.map((c) => (
            <tr key={c.id}>
              <Td>{c.claimDate}</Td>
              <Td>{policyName.get(c.policyId) ?? `#${c.policyId}`}</Td>
              <Td><div className="max-w-xs whitespace-normal">{c.incident}</div></Td>
              <Td r>{rs(c.amountClaimed)}</Td>
              <Td r>{rs(c.amountSettled)}</Td>
              <Td><Badge tone={c.status === 'SETTLED' ? 'green' : c.status === 'REJECTED' ? 'red' : 'amber'}>{c.status}</Badge></Td>
              <Td>{c.settledDate ?? '–'}</Td>
              <Td>{c.remarks ?? ''}</Td>
              <Td>
                {edit && (
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">update</summary>
                    <AForm op="stat.claim" back={BACK}>
                      <Hidden name="id" value={c.id} />
                      <Hidden name="policyId" value={c.policyId} />
                      <Hidden name="claimDate" value={c.claimDate} />
                      <Hidden name="incident" value={c.incident} />
                      <F label="Claimed" name="amountClaimed" type="number" def={c.amountClaimed} />
                      <F label="Settled" name="amountSettled" type="number" def={c.amountSettled} />
                      <Sel label="Status" name="status" options={['OPEN', 'SURVEY', 'SUBMITTED', 'SETTLED', 'REJECTED']} def={c.status} />
                      <F label="Settled on" name="settledDate" type="date" def={c.settledDate} w="w-36" />
                      <F label="Remarks" name="remarks" def={c.remarks} />
                      <Submit />
                    </AForm>
                  </details>
                )}
              </Td>
            </tr>
          ))}
        </Tbl>
        {edit && v.policies.length > 0 && (
          <Add label="+ New claim">
            <AForm op="stat.claim" back={BACK}>
              <Sel label="Policy" name="policyId" options={v.policies.map((p) => [String(p.id), `${p.kind} ${p.policyNo ?? ''}`] as [string, string])} w="w-48" />
              <F label="Date" name="claimDate" type="date" def={t} required w="w-36" />
              <F label="Incident" name="incident" required w="w-80" />
              <F label="Claimed" name="amountClaimed" type="number" />
              <Submit>Add</Submit>
            </AForm>
          </Add>
        )}
      </Section>
    </div>
  );
}
