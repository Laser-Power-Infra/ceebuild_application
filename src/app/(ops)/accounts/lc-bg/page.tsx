import Link from 'next/link';
import type { ReactNode } from 'react';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { AMENDMENT_KINDS, BG_LABEL, BG_TYPES, LC_BILL_LABEL, bgNext, billNext, type BgState } from '@/lib/accounts/lcbg';
import { billableDispatches, lcbgSettings, listBgs, listBills, listContacts, listLcs, listSubmissions, orderDocsFor, syncApprovals } from '@/modules/accounts/server/lcbg';
import { lcbgFormAction } from '@/app/actions/lcbg';
import { today } from '@/modules/accounts/server/common';
import { FilterHead } from '@/components/hub/FilterHead';
import { AccountsHeader, Add, Badge, F, Hidden, Kpi, Sel, Section, Submit, Tbl, Td, fieldCls, fileHref, lakh, readSP, rs, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'LC / BG for banker · Accounts' };
export const dynamic = 'force-dynamic';

// ACC-02 (Puja 02-12-2026): Accounts dashboard > Banking. Tabs: LCs | LC bills | BG requests | BG register | Banker contacts (+ log).
const BASE = '/accounts/lc-bg';
const TABS = [
  ['lcs', 'LCs'],
  ['bills', 'LC bills'],
  ['bg', 'BG requests'],
  ['register', 'BG register'],
  ['contacts', 'Banker contacts'],
  ['log', 'Submissions log'],
] as const;

function LForm({ op, back, children, className = 'flex flex-wrap items-end gap-2', upload, canEdit = true }: { op: string; back: string; children: ReactNode; className?: string; upload?: boolean; canEdit?: boolean }) {
  if (!canEdit) return null;
  return (
    <form action={lcbgFormAction} className={className} {...(upload ? { encType: 'multipart/form-data' } : {})}>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="back" value={back} />
      {children}
    </form>
  );
}
const FileIn = ({ name = 'file', label = 'File', required }: { name?: string; label?: string; required?: boolean }) => (
  <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
    {label}
    <input type="file" name={name} required={required} accept=".pdf,.png,.jpg,.jpeg,.webp" className="text-xs" />
  </label>
);
const Area = ({ label, name, def, rows = 3, w = 'w-80' }: { label: string; name: string; def?: string | null; rows?: number; w?: string }) => (
  <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
    {label}
    <textarea name={name} rows={rows} defaultValue={def ?? undefined} className={`${fieldCls} ${w}`} />
  </label>
);
const Pdf = ({ doc, id, children }: { doc: string; id: number; children: ReactNode }) => (
  <a className="text-[11px] text-blue-700 underline" href={`/api/accounts/lc-bg/${doc}/${id}`} target="_blank" rel="noreferrer">
    {children}
  </a>
);
const FileLink = ({ k, children }: { k: string | null; children: ReactNode }) => (k ? <a className="text-blue-700 underline" href={fileHref(k)} target="_blank" rel="noreferrer">{children}</a> : null);
const toneOf = (l: string | null) => (l === 'red' ? 'red' : l === 'amber' ? 'amber' : l === 'blue' ? 'blue' : 'grey') as 'red' | 'amber' | 'blue' | 'grey';

type Contacts = Awaited<ReturnType<typeof listContacts>>;
const ContactSel = ({ contacts, def, label = 'Banker' }: { contacts: Contacts; def?: number | null; label?: string }) => (
  <Sel label={label} name="bankerContactId" options={[['', '–'], ...contacts.filter((c) => c.active).map((c) => [String(c.id), `${c.bank}${c.branch ? ` – ${c.branch}` : ''}${c.rmName ? ` (${c.rmName})` : ''}`] as [string, string])]} def={def ? String(def) : ''} w="w-56" />
);
const SendFields = ({ contacts, def }: { contacts: Contacts; def?: number | null }) => (
  <>
    <ContactSel contacts={contacts} def={def} />
    <Sel label="How" name="channel" options={[['EMAIL', 'Mail (draft)'], ['HAND', 'Hand delivery']]} w="w-36" />
    <F label="Date" name="submittedOn" type="date" def={today()} w="w-36" />
  </>
);

type Lc = Awaited<ReturnType<typeof listLcs>>[number];
function LcFields({ lc, contacts }: { lc?: Lc; contacts: Contacts }) {
  return (
    <>
      {lc && <Hidden name="id" value={lc.id} />}
      <F label="LC no." name="lcNo" def={lc?.lcNo} w="w-40" />
      <F label="Order PO no." name="po" def={lc?.po} w="w-40" />
      <F label="Issuing bank" name="issuingBank" def={lc?.issuingBank} w="w-40" />
      <F label="Advising bank" name="advisingBank" def={lc?.advisingBank} w="w-40" />
      <ContactSel contacts={contacts} def={lc?.bankerContactId} label="Our banker (contact)" />
      <F label="Amount" name="amount" type="number" def={lc?.amount} />
      <F label="Tolerance %" name="tolerancePct" type="number" def={lc?.tolerancePct} w="w-20" />
      <F label="Issue date" name="issueDate" type="date" def={lc?.issueDate} w="w-36" />
      <F label="Expiry" name="expiryDate" type="date" def={lc?.expiryDate} w="w-36" />
      <F label="Last shipment date" name="lastShipmentDate" type="date" def={lc?.lastShipmentDate} w="w-36" />
      <F label="Presentation (days)" name="presentationDays" type="number" def={lc?.presentationDays} w="w-24" />
      <F label="Usance (days)" name="usanceDays" type="number" def={lc?.usanceDays} w="w-24" />
      <Sel label="Partial shipment" name="partialShipment" options={[['', '–'], ['YES', 'Allowed'], ['NO', 'Not allowed']]} def={lc?.partialShipment === true ? 'YES' : lc?.partialShipment === false ? 'NO' : ''} w="w-28" />
      <Sel label="Status" name="status" options={['ACTIVE', 'CLOSED']} def={lc?.status ?? 'ACTIVE'} w="w-24" />
      <Area label="Beneficiary name / address exactly" name="beneficiaryText" def={lc?.beneficiary} />
      <Area label="Applicant name / address exactly" name="applicantText" def={lc?.applicant} />
      <Area label="Documents required (one per line)" name="documentsRequired" def={lc?.documentsRequired.join('\n')} rows={5} w="w-96" />
      <Area label="Special clauses" name="specialClauses" def={lc?.specialClauses} rows={5} w="w-96" />
      <F label="Remarks" name="remarks" def={lc?.remarks} w="w-64" />
      <label className="flex items-center gap-1 text-[11px] text-slate-600">
        <input type="checkbox" name="confirm" /> Checked against the LC copy – confirm
      </label>
    </>
  );
}

function AmendmentBlock({ subjectType, subjectId, list, edit, back, lc }: { subjectType: 'LC' | 'BG'; subjectId: number; list: { id: number; kind: string; state: string; reason: string | null; newExpiryDate: string | null; newAmount: number | null; open: boolean; next: string[] }[]; edit: boolean; back: string; lc?: boolean }) {
  return (
    <div className="mt-2 rounded border border-slate-200 p-2">
      <div className="mb-1 text-[11px] font-semibold text-slate-700">{subjectType === 'LC' ? 'Amendment / extension requests' : 'Extension / amendment (client letter > banker > amended BG > client)'}</div>
      {list.map((a) => (
        <div key={a.id} className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
          <Badge tone={a.open ? 'amber' : a.state === 'REJECTED' ? 'red' : 'green'}>{a.kind} · {a.state}</Badge>
          <span className="text-slate-600">{a.reason}{a.newExpiryDate ? ` → expiry ${a.newExpiryDate}` : ''}{a.newAmount ? ` → Rs ${rs(a.newAmount)}` : ''}</span>
          <Pdf doc="amendment" id={a.id}>letter</Pdf>
          {edit &&
            a.next.map((n) => (
              <LForm key={n} op="amd.move" back={back} upload className="inline-flex items-end gap-1">
                <Hidden name="id" value={a.id} />
                <Hidden name="to" value={n} />
                {n === 'RECEIVED' && <input type="file" name="file" className="w-44 text-[10px]" aria-label="Amended copy" />}
                {n === 'WITH_BANK' && subjectType === 'BG' && <input type="hidden" name="channel" value="EMAIL" />}
                <button className="text-[11px] text-blue-700 underline">{n.replace(/_/g, ' ').toLowerCase()}</button>
              </LForm>
            ))}
        </div>
      ))}
      {edit && (
        <LForm op="amd.request" back={back} upload>
          <Hidden name="subjectType" value={subjectType} />
          <Hidden name="subjectId" value={subjectId} />
          <Sel label="Kind" name="kind" options={AMENDMENT_KINDS} w="w-32" />
          <F label="Reason" name="reason" required w="w-56" />
          <F label="New expiry" name="newExpiryDate" type="date" w="w-36" />
          {lc && <F label="New last shipment" name="newLastShipment" type="date" w="w-36" />}
          <F label="New amount" name="newAmount" type="number" />
          {!lc && <FileIn label="Client request letter" />}
          <Submit>Raise request</Submit>
        </LForm>
      )}
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { get, msg } = await readSP(searchParams);
  const tab = (TABS.find(([k]) => k === get('tab'))?.[0] ?? 'lcs') as (typeof TABS)[number][0];
  const edit = can(role, 'accounts.edit');
  const back = `${BASE}?tab=${tab}`;
  if (edit) await syncApprovals().catch(() => 0); // read Puja's queue decisions
  const [contacts, lcs, bills, bgs, subs, s, dispatches] = await Promise.all([listContacts(), listLcs(), listBills(), listBgs(), listSubmissions(), lcbgSettings(), billableDispatches()]);
  const docs = await orderDocsFor(bgs.map((g) => g.orderId));
  const contactName = new Map(contacts.map((c) => [c.id, `${c.bank}${c.branch ? ` – ${c.branch}` : ''}`]));
  const blocked = lcs.filter((l) => l.problems.length);
  const openBills = bills.filter((b) => b.open);
  const billAlerts = openBills.filter((b) => b.alerts.length);
  const requests = bgs.filter((g) => ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT_TO_BANK', 'CANCELLED'].includes(g.state));
  const register = bgs.filter((g) => !['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT_TO_BANK', 'CANCELLED'].includes(g.state));
  const bgDue = register.filter((g) => g.alert.level === 'red' || g.alert.level === 'amber');
  const noResponse = subs.filter((x) => x.overdue || (x.escalatedOn && !x.respondedOn));
  // Tile filters (Puja 06-12-2026 tile rule): each tile opens its tab showing exactly the records it counts.
  const f = get('f');
  const activeLcs = lcs.filter((l) => l.status === 'ACTIVE');
  const inProgress = requests.filter((g) => g.state !== 'CANCELLED');
  const lcsShown = tab === 'lcs' && f === 'active' ? activeLcs : tab === 'lcs' && f === 'blocked' ? blocked : lcs;
  const billsShown = tab === 'bills' && f === 'open' ? openBills : bills;
  const requestsShown = tab === 'bg' && f === 'progress' ? inProgress : requests;
  const registerShown = tab === 'register' && f === 'due' ? bgDue : register;
  const subsShown = tab === 'log' && f === 'noresp' ? noResponse : subs;
  const lakhS = (n: number) => lakh(n);
  const head =
    tab === 'lcs' && f === 'active'
      ? { tile: 'Active LCs', figure: `balance ${lakhS(activeLcs.reduce((a, l) => a + (l.balance ?? 0), 0))}`, n: activeLcs.length, noun: ['LC', 'LCs'] as [string, string], filter: 'LC status active' }
      : tab === 'lcs' && f === 'blocked'
        ? { tile: 'LC orders – dispatch blocked', figure: null, n: blocked.length, noun: ['LC', 'LCs'] as [string, string], filter: 'expired / past last shipment / no balance' }
        : tab === 'bills' && f === 'open'
          ? { tile: 'LC bills open', figure: lakhS(openBills.reduce((a, b) => a + b.amount, 0)), n: openBills.length, noun: ['bill', 'bills'] as [string, string], filter: 'not yet realised' }
          : tab === 'bg' && f === 'progress'
            ? { tile: 'BG requests in progress', figure: null, n: inProgress.length, noun: ['request', 'requests'] as [string, string], filter: 'draft → approval → bank, not cancelled' }
            : tab === 'register' && f === 'due'
              ? { tile: 'BG actions due', figure: null, n: bgDue.length, noun: ['BG', 'BGs'] as [string, string], filter: `expiry within ${s.bgAlertDays.join(' / ')} days (red / amber)` }
              : tab === 'log' && f === 'noresp'
                ? { tile: 'No bank response', figure: null, n: noResponse.length, noun: ['submission', 'submissions'] as [string, string], filter: `no response in ${s.escalateWd} working days` }
                : null;

  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="LC / BG documentation for banker" sub={`LC terms read from the LC copy (AI once per file, manual entry always possible), dispatch gate on LC orders, bill pack + discrepancy check, Puja's approval in the approval queue, banker mail (draft only${s.autoSend ? ' – auto-send flag ON: logged as would-send' : ''}), tracking to realisation; BG requests, register with ${s.bgAlertDays.join(' / ')}-day alerts, extension and release. Ceebuild name only; no bank account numbers.`} active="/accounts/lc-bg" msg={msg} />

      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Kpi label="Active LCs" value={lcs.filter((l) => l.status === 'ACTIVE').length} sub={`balance ${lakh(lcs.filter((l) => l.status === 'ACTIVE').reduce((a, l) => a + (l.balance ?? 0), 0))}`} href={`${BASE}?tab=lcs&f=active#list`} />
        <Kpi label="LC orders – dispatch blocked" value={blocked.length} tone={blocked.length ? 'red' : 'green'} sub="expired / last shipment / balance" href={`${BASE}?tab=lcs&f=blocked#list`} />
        <Kpi label="LC bills open" value={openBills.length} sub={lakh(openBills.reduce((a, b) => a + b.amount, 0))} tone={billAlerts.some((b) => b.alerts.some((a) => a.level === 'red')) ? 'red' : billAlerts.length ? 'amber' : undefined} href={`${BASE}?tab=bills&f=open#list`} />
        <Kpi label="BG requests in progress" value={requests.filter((g) => g.state !== 'CANCELLED').length} href={`${BASE}?tab=bg&f=progress#list`} />
        <Kpi label="BG actions due" value={bgDue.length} tone={bgDue.some((g) => g.alert.level === 'red') ? 'red' : bgDue.length ? 'amber' : 'green'} sub={`live ${lakh(register.filter((g) => g.live).reduce((a, g) => a + g.amount, 0))}`} href={`${BASE}?tab=register&f=due#list`} />
        <Kpi label="No bank response" value={noResponse.length} tone={noResponse.length ? 'red' : 'green'} sub={`> ${s.escalateWd} working days → ${s.escalateTo}`} href={`${BASE}?tab=log&f=noresp#list`} />
      </div>

      <nav className="flex flex-wrap gap-2 text-xs">
        <h2 className="text-sm font-semibold text-slate-900">{TABS.find(([k]) => k === tab)?.[1]}</h2>
        <span className="flex-1" />
        <Link href="/home/approvals" className="rounded-md border border-slate-200 px-3 py-1 text-slate-700">Approval queue ↗</Link>
      </nav>

      {head && <FilterHead id="list" back={`${BASE}?tab=${tab}`} tile={head.tile} figure={head.figure} n={head.n} noun={head.noun} filter={head.filter} why0="nothing in this group." />}

      {tab === 'lcs' && (
        <Section title="Letters of credit – terms checklist and dispatch gate" tone={blocked.length ? 'red' : undefined}>
          <Tbl head={['LC no.', 'Order', 'Issuing / advising', 'Amount (+tol.)', 'Drawn', 'Balance', 'Expiry', 'Last shipment', 'Pres. / usance', 'Partial', 'Dispatch', 'Read', '']} empty={lcs.length ? false : 'No LC yet – upload the LC copy below.'}>
            {lcsShown.map((l) => (
              <tr key={l.id} id={`lc-${l.id}`} className={l.status === 'ACTIVE' ? '' : 'opacity-60'}>
                <Td>{l.lcNo ?? <Badge tone="red">LC no. missing</Badge>}</Td>
                <Td>{l.orderId ? <Link className="text-blue-700 underline" href={`/orders/${l.orderId}?tab=billing`}>{l.po}</Link> : '–'}<div className="text-slate-500">{l.client ?? ''}</div></Td>
                <Td>{l.issuingBank ?? '–'}<div className="text-slate-500">{l.advisingBank ?? ''}</div></Td>
                <Td r>{rs(l.amount)}{l.tolerancePct ? <div className="text-slate-500">±{l.tolerancePct} % = {rs(l.max)}</div> : null}</Td>
                <Td r>{rs(l.drawn)}<div className="text-slate-500">{l.bills} bill(s)</div></Td>
                <Td r cls={(l.balance ?? 1) <= 0 ? 'text-rose-700 font-semibold' : ''}>{rs(l.balance)}</Td>
                <Td cls={l.problems.some((p) => p.code === 'EXPIRED') ? 'text-rose-700 font-semibold' : ''}>{l.expiryDate ?? '–'}</Td>
                <Td cls={l.problems.some((p) => p.code === 'PAST_LAST_SHIPMENT') ? 'text-rose-700 font-semibold' : ''}>{l.lastShipmentDate ?? '–'}</Td>
                <Td>{l.presentationDays ?? `(${s.presentationDefault})`} / {l.usanceDays ?? '–'} d</Td>
                <Td>{l.partialShipment === null ? '–' : l.partialShipment ? 'Allowed' : 'Not allowed'}</Td>
                <Td>{l.status !== 'ACTIVE' ? '–' : l.problems.length ? <div className="max-w-xs whitespace-normal"><Badge tone="red">Blocked</Badge> <span className="text-rose-700">{l.problems.map((p) => p.text).join(' ')}</span></div> : <Badge tone="green">OK</Badge>}</Td>
                <Td>
                  <Badge tone={l.aiStatus === 'FAILED' ? 'red' : l.confirmedBy ? 'green' : 'amber'}>{l.confirmedBy ? `confirmed – ${l.confirmedBy}` : l.aiStatus === 'MANUAL' ? 'manual – confirm' : `${l.aiStatus.toLowerCase()} – confirm`}</Badge>
                  {l.fileKey && <div><FileLink k={l.fileKey}>LC copy</FileLink></div>}
                </Td>
                <Td>
                  <details>
                    <summary className="cursor-pointer text-[11px] text-blue-700">checklist / amend</summary>
                    <div className="mt-2 flex w-[56rem] flex-col gap-2 whitespace-normal">
                      {l.aiNote && <p className="text-[11px] text-slate-600">{l.aiNote}</p>}
                      <p className="text-[11px] text-slate-600">Documents the LC asks for (read from the list): {l.asked.length ? l.asked.join(', ') : '–'}</p>
                      <LForm op="lc.save" back={`${back}#lc-${l.id}`} canEdit={edit}>
                        <LcFields lc={l} contacts={contacts} />
                        <Submit>Save checklist</Submit>
                      </LForm>
                      <LForm op="lc.upload" back={`${back}#lc-${l.id}`} upload canEdit={edit}>
                        <Hidden name="id" value={l.id} />
                        <FileIn label="Upload (amended) LC copy – fills empty fields only" required />
                        <Submit>Upload & read</Submit>
                      </LForm>
                      <AmendmentBlock subjectType="LC" subjectId={l.id} list={l.amendments} edit={edit} back={`${back}#lc-${l.id}`} lc />
                    </div>
                  </details>
                </Td>
              </tr>
            ))}
          </Tbl>
          {edit && (
            <>
              <Add label="+ Upload LC copy (AI reads the terms once per file; check and confirm)">
                <LForm op="lc.upload" back={back} upload>
                  <F label="Order PO no." name="po" w="w-44" />
                  <FileIn label="LC copy (PDF / image)" required />
                  <Submit>Upload & read</Submit>
                </LForm>
              </Add>
              <Add label="+ Enter an LC by hand">
                <LForm op="lc.save" back={back}>
                  <LcFields contacts={contacts} />
                  <Submit>Add LC</Submit>
                </LForm>
              </Add>
            </>
          )}
          <p className="mt-2 text-[11px] text-slate-500">An LC order cannot be dispatched (dispatch entry, vehicle assignment) while its LC is expired, past the last shipment date or out of balance (amount + tolerance − bills drawn) – raise the amendment / extension request first. The LC is also kept in the Banking register (LC received).</p>
        </Section>
      )}

      {tab === 'bills' && (
        <Section title="LC bills – pack, discrepancy check, approval, banker, tracking">
          <Tbl head={['LC no.', 'Bill no.', 'Invoice', 'Amount', 'Submitted', 'Bank scrutiny', 'Discrepancy', 'Accepted (BOE)', 'Due date', 'Realised / discounted', 'Days pending', 'Status / alerts', 'Action']} empty={bills.length ? false : 'No LC bill yet – start one from a dispatch below.'}>
            {billsShown.map((b) => {
              const blocks = (b.ruleCheck ?? []).filter((d) => d.severity === 'BLOCK');
              const warns = (b.ruleCheck ?? []).filter((d) => d.severity === 'WARN');
              const editable = b.state === 'DRAFT' || b.state === 'DISCREPANCY';
              return (
                <tr key={b.id} id={`bill-${b.id}`} className={b.open ? '' : 'opacity-60'}>
                  <Td>{b.lcNo ?? `#${b.lcId}`}</Td>
                  <Td>{b.billNo}</Td>
                  <Td>{b.invoiceNo ?? '–'}</Td>
                  <Td r>{rs(b.amount)}</Td>
                  <Td>{b.submittedDate ?? '–'}</Td>
                  <Td>{b.scrutinyDate ?? '–'}</Td>
                  <Td cls={b.state === 'DISCREPANCY' ? 'text-rose-700' : ''}>{b.discrepancyDate ?? '–'}{b.discrepancyNote ? <div className="max-w-xs whitespace-normal">{b.discrepancyNote}</div> : null}</Td>
                  <Td>{b.acceptedDate ?? '–'}</Td>
                  <Td>{b.dueDate ?? '–'}</Td>
                  <Td>{b.realisedDate ?? b.discountedDate ?? '–'}{b.realisedAmount ? <div className="text-slate-500">{rs(b.realisedAmount)}</div> : null}</Td>
                  <Td r>{b.daysPending ?? '–'}</Td>
                  <Td>
                    <Badge tone={b.state === 'DISCREPANCY' ? 'red' : b.open ? 'blue' : 'green'}>{b.label}</Badge>
                    {b.alerts.map((a) => (
                      <div key={a.code}><Badge tone={a.level}>{a.text}</Badge></div>
                    ))}
                  </Td>
                  <Td>
                    <details>
                      <summary className="cursor-pointer text-[11px] text-blue-700">pack / next step</summary>
                      <div className="mt-2 flex w-[52rem] flex-col gap-2 whitespace-normal">
                        <div className="flex flex-wrap gap-3">
                          <Pdf doc="bill-pack" id={b.id}>Full bill pack (PDF)</Pdf>
                          <Pdf doc="covering" id={b.id}>Covering letter</Pdf>
                          <Pdf doc="boe" id={b.id}>Bill of exchange</Pdf>
                          <span className="text-[11px] text-slate-500">Shipment {b.shipmentDate ?? '–'} · present by {b.presentationDeadline ?? '–'}</span>
                        </div>
                        <LForm op="bill.tick" back={`${back}#bill-${b.id}`} canEdit={edit && editable} className="flex flex-col gap-1">
                          <Hidden name="id" value={b.id} />
                          <table className="text-xs">
                            <thead>
                              <tr className="text-left text-slate-500"><th className="px-1">Document</th><th className="px-1">Status</th><th className="px-1">Source / ref</th><th className="px-1">LC no. shown</th><th className="px-1">Signed / stamped</th></tr>
                            </thead>
                            <tbody>
                              {b.checklist.map((d) => (
                                <tr key={d.code} className={d.status === 'MISSING' ? 'text-rose-700' : d.status === 'NOT_NEEDED' ? 'text-slate-400' : ''}>
                                  <td className="px-1">{d.label}</td>
                                  <td className="px-1"><Badge tone={d.status === 'MISSING' ? 'red' : d.status === 'NOT_NEEDED' ? 'grey' : 'green'}>{d.status === 'MISSING' ? 'Missing' : d.status === 'NOT_NEEDED' ? 'Not needed' : d.status === 'GENERATED' ? 'Made by app' : 'Available'}</Badge></td>
                                  <td className="px-1">{d.fileKey ? <FileLink k={d.fileKey}>{d.ref ?? 'file'}</FileLink> : d.ref ?? ''} <span className="text-slate-400">{d.source ?? ''}</span></td>
                                  <td className="px-1 text-center">{d.required && <input type="checkbox" name={`lc_${d.code}`} defaultChecked={d.lcNoShown} disabled={d.status === 'GENERATED'} aria-label="LC no. shown" />}</td>
                                  <td className="px-1 text-center">{d.required && d.needsSignature && <input type="checkbox" name={`sg_${d.code}`} defaultChecked={d.signed} aria-label="Signed" />}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                            <label className="flex items-center gap-1"><input type="checkbox" name="actualWeightBilling" defaultChecked={b.actualWeightBilling} /> Actual-weight billing (weighbridge slip)</label>
                            <label className="flex items-center gap-1"><input type="checkbox" name="podRequired" defaultChecked={b.podRequired} /> POD required</label>
                            <Submit>Save ticks</Submit>
                          </div>
                        </LForm>
                        <LForm op="bill.upload" back={`${back}#bill-${b.id}`} upload canEdit={edit && editable}>
                          <Hidden name="id" value={b.id} />
                          <Sel label="Document" name="code" options={b.checklist.filter((d) => d.required && d.status !== 'GENERATED').map((d) => [d.code, d.label] as [string, string])} w="w-64" />
                          <FileIn required />
                          <Submit>Attach</Submit>
                        </LForm>
                        {b.ruleCheck && (
                          <div className="rounded border border-slate-200 p-2 text-[11px]">
                            <div className="font-semibold">Discrepancy check {b.checkedAt?.slice(0, 16).replace('T', ' ')} – {blocks.length} to fix, {warns.length} warning(s){b.aiCheck ? ` · clauses ${b.aiCheck.cached ? 'from cache' : 'AI-checked'}` : ''}</div>
                            {blocks.map((d) => <div key={d.code} className="text-rose-700">✗ {d.text}</div>)}
                            {warns.map((d) => <div key={d.code} className="text-amber-700">! {d.text}</div>)}
                            {!blocks.length && !warns.length && <div className="text-emerald-700">No discrepancies.</div>}
                          </div>
                        )}
                        {edit && (
                          <div className="flex flex-wrap items-end gap-3">
                            {editable && (
                              <LForm op="bill.check" back={`${back}#bill-${b.id}`}>
                                <Hidden name="id" value={b.id} />
                                <F label="Present on" name="presentOn" type="date" def={today()} w="w-36" />
                                <Submit>Run discrepancy check</Submit>
                              </LForm>
                            )}
                            {b.state === 'DRAFT' && (
                              <LForm op="bill.submit" back={`${back}#bill-${b.id}`}>
                                <Hidden name="id" value={b.id} />
                                <Submit tone="green">Send to Puja for approval</Submit>
                              </LForm>
                            )}
                            {(b.state === 'APPROVED' || b.state === 'DISCREPANCY') && (
                              <LForm op="bill.send" back={`${back}#bill-${b.id}`}>
                                <Hidden name="id" value={b.id} />
                                <SendFields contacts={contacts} />
                                <Submit tone="green">{b.state === 'DISCREPANCY' ? 'Re-present corrected documents' : 'Send to banker'}</Submit>
                              </LForm>
                            )}
                            {billNext(b.state)
                              .filter((n) => !['PENDING_APPROVAL', 'APPROVED', 'DRAFT', 'SUBMITTED'].includes(n) && !(b.state === 'DISCREPANCY' && n === 'SCRUTINY'))
                              .map((n) => (
                                <LForm key={n} op="bill.move" back={`${back}#bill-${b.id}`} className="flex items-end gap-1 rounded border border-slate-200 p-1">
                                  <Hidden name="id" value={b.id} />
                                  <Hidden name="to" value={n} />
                                  <F label="Date" name="date" type="date" def={today()} w="w-32" />
                                  {(n === 'DISCREPANCY' || n === 'CANCELLED') && <F label={n === 'DISCREPANCY' ? 'Bank discrepancy' : 'Reason'} name="note" required w="w-48" />}
                                  {n === 'ACCEPTED' && <F label="BOE due (blank = + usance)" name="dueDate" type="date" w="w-36" />}
                                  {n === 'ACCEPTED' && <F label="BOE ref" name="boeRef" w="w-28" />}
                                  {(n === 'REALISED' || n === 'DISCOUNTED') && <F label="Amount received" name="amount" type="number" def={b.amount} />}
                                  {n === 'DISCOUNTED' && <F label="Discount charges" name="charges" type="number" w="w-24" />}
                                  <button className="text-[11px] font-semibold text-blue-700 underline">{LC_BILL_LABEL[n]}</button>
                                </LForm>
                              ))}
                          </div>
                        )}
                        {b.remarks && <p className="text-[11px] text-slate-600">{b.remarks}</p>}
                      </div>
                    </details>
                  </Td>
                </tr>
              );
            })}
          </Tbl>
          {edit && (
            <Add label="+ Start a bill pack (auto-compiled from the dispatch, invoice, packing list, LR, e-way bill, DCC / MDCC)">
              <LForm op="bill.create" back={back}>
                {dispatches.length > 0 ? (
                  <Sel label="Dispatch of an LC order" name="dispatchId" options={[['', '–'], ...dispatches.map((d) => [String(d.id), d.label] as [string, string])]} w="w-72" />
                ) : (
                  <span className="text-[11px] text-slate-500">No unbilled dispatch on an LC order – pick the LC and type the amount.</span>
                )}
                <Sel label="LC" name="lcId" options={lcs.filter((l) => l.status === 'ACTIVE').map((l) => [String(l.id), `${l.lcNo ?? `#${l.id}`} ${l.po ?? ''}`] as [string, string])} w="w-56" />
                <F label="Amount (blank = invoice)" name="amount" type="number" />
                <F label="Shipment date (no dispatch)" name="shipmentDate" type="date" w="w-36" />
                <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" name="actualWeightBilling" /> Actual-weight billing</label>
                <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" name="podRequired" /> POD required</label>
                <Submit>Compile pack</Submit>
              </LForm>
              <p className="mt-1 text-[11px] text-slate-500">The LC of the dispatch&apos;s order must be picked. Rule checks come first (names, amounts, dates, document list); the AI reads only the LC&apos;s free-text clauses – one call per pack, cached. Acceptance puts the BOE in the Banking register (13-week cash flow); realisation records the receipt against the invoice (receivables) and marks the BOE funded.</p>
            </Add>
          )}
        </Section>
      )}

      {tab === 'bg' && (
        <Section title="BG requests – client format > banker pack > Puja's approval > banker">
          <Tbl head={['#', 'Type', 'Order', 'Beneficiary', 'Amount', 'Validity', 'Claim', 'Purpose', 'Banker pack', 'Status', 'Action']} empty={requests.length ? false : 'No BG request.'}>
            {requestsShown.map((g) => (
              <tr key={g.id} id={`bg-${g.id}`}>
                <Td>{g.id}</Td>
                <Td>{g.bgType}</Td>
                <Td>{g.po ?? '–'}</Td>
                <Td>{g.beneficiary ?? '–'}</Td>
                <Td r>{rs(g.amount)}</Td>
                <Td>{g.validityDate ?? '–'}</Td>
                <Td>{g.claimPeriodDays ? `${g.claimPeriodDays} d` : '–'}</Td>
                <Td><div className="max-w-xs whitespace-normal">{g.purpose ?? ''}</div></Td>
                <Td>
                  {g.pack.map((p) => (
                    <div key={p.code} className={p.ok ? '' : 'text-rose-700'}>{p.ok ? '✓' : '✗'} {p.fileKey ? <FileLink k={p.fileKey}>{p.label}</FileLink> : p.label}{p.note && !p.ok ? ` – ${p.note}` : ''}</div>
                  ))}
                  <Pdf doc="bg-pack" id={g.id}>Banker pack (PDF)</Pdf>
                </Td>
                <Td><Badge tone={g.state === 'CANCELLED' ? 'grey' : g.state === 'PENDING_APPROVAL' ? 'amber' : 'blue'}>{BG_LABEL[g.state as BgState] ?? g.state}</Badge>{g.remarks ? <div className="max-w-xs whitespace-normal text-slate-500">{g.remarks}</div> : null}</Td>
                <Td>
                  {edit && (
                    <div className="flex flex-col gap-1">
                      {g.state === 'DRAFT' && (
                        <>
                          <details>
                            <summary className="cursor-pointer text-[11px] text-blue-700">edit</summary>
                            <LForm op="bg.save" back={`${back}#bg-${g.id}`} upload>
                              <Hidden name="id" value={g.id} />
                              <BgFields g={g} contacts={contacts} docs={docs.filter((d) => d.orderId === g.orderId)} />
                              <Submit />
                            </LForm>
                          </details>
                          <LForm op="bg.submit" back={`${back}#bg-${g.id}`}>
                            <Hidden name="id" value={g.id} />
                            <Submit tone="green">Send to Puja for approval</Submit>
                          </LForm>
                          <LForm op="bg.move" back={`${back}#bg-${g.id}`}>
                            <Hidden name="id" value={g.id} />
                            <Hidden name="to" value="CANCELLED" />
                            <F label="Reason" name="note" required w="w-40" />
                            <button className="text-[11px] text-rose-700 underline">cancel request</button>
                          </LForm>
                        </>
                      )}
                      {g.state === 'APPROVED' && (
                        <LForm op="bg.move" back={`${back}#bg-${g.id}`}>
                          <Hidden name="id" value={g.id} />
                          <Hidden name="to" value="SENT_TO_BANK" />
                          <SendFields contacts={contacts} def={g.bankerContactId} />
                          <Submit tone="green">Send to banker</Submit>
                        </LForm>
                      )}
                      {g.state === 'SENT_TO_BANK' && (
                        <LForm op="bg.move" back={`${back}#bg-${g.id}`} upload>
                          <Hidden name="id" value={g.id} />
                          <Hidden name="to" value="ISSUED" />
                          <F label="BG no." name="bgNo" required w="w-32" />
                          <F label="Issue date" name="issueDate" type="date" def={today()} w="w-36" />
                          <F label="Expiry" name="expiryDate" type="date" def={g.validityDate} required w="w-36" />
                          <F label="Claim expiry (blank = + claim period)" name="claimExpiryDate" type="date" w="w-36" />
                          <F label="Release date" name="releaseDate" type="date" w="w-36" />
                          <FileIn label="BG copy" />
                          <Submit tone="green">BG issued</Submit>
                        </LForm>
                      )}
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </Tbl>
          {edit && (
            <Add label="+ New BG request (PBG / ABG / EMD) with the client's BG format">
              <LForm op="bg.save" back={back} upload>
                <BgFields contacts={contacts} docs={[]} />
                <Submit>Add request</Submit>
              </LForm>
              <p className="mt-1 text-[11px] text-slate-500">The client&apos;s BG format: attach it here, or pick it from the order&apos;s documents after saving (edit). The PO / LOA copy is taken from the order&apos;s documents.</p>
            </Add>
          )}
        </Section>
      )}

      {tab === 'register' && (
        <Section title={`BG register – alerts ${s.bgAlertDays.join(' / ')} days before expiry; release letter and original back to the bank`} tone={bgDue.some((g) => g.alert.level === 'red') ? 'red' : undefined}>
          <Tbl head={['BG no.', 'Type', 'Order', 'Beneficiary', 'Amount', 'Issued', 'Expiry', 'Claim expiry', 'Release date', 'Alert', 'Status', 'Action']} empty={register.length ? false : 'No BG issued yet.'}>
            {registerShown.map((g) => (
              <tr key={g.id} id={`bg-${g.id}`} className={g.live ? '' : 'opacity-60'}>
                <Td>{g.bgNo ?? '–'} {g.bgCopyKey && <FileLink k={g.bgCopyKey}>copy</FileLink>}</Td>
                <Td>{g.bgType}</Td>
                <Td>{g.po ?? '–'}</Td>
                <Td>{g.beneficiary ?? '–'}</Td>
                <Td r>{rs(g.amount)}</Td>
                <Td>{g.issueDate ?? '–'}</Td>
                <Td>{g.expiryDate ?? '–'}</Td>
                <Td>{g.claimExpiryDate ?? '–'}</Td>
                <Td>{g.releaseDate ?? '–'}</Td>
                <Td>{g.alert.text ? <Badge tone={toneOf(g.alert.level)}>{g.alert.text}</Badge> : '–'}</Td>
                <Td><Badge tone={g.live ? 'blue' : 'green'}>{BG_LABEL[g.state as BgState] ?? g.state}</Badge>{g.releaseLetterKey && <div><FileLink k={g.releaseLetterKey}>release letter</FileLink></div>}</Td>
                <Td>
                  {edit && (
                    <details>
                      <summary className="cursor-pointer text-[11px] text-blue-700">next step / extend</summary>
                      <div className="mt-2 flex w-[40rem] flex-col gap-2 whitespace-normal">
                        {bgNext(g.state).map((n) => (
                          <LForm key={n} op="bg.move" back={`${back}#bg-${g.id}`} upload={n === 'RETURNED_TO_BANK'}>
                            <Hidden name="id" value={g.id} />
                            <Hidden name="to" value={n} />
                            <F label="Date" name="date" type="date" def={today()} w="w-36" />
                            {n === 'RETURNED_TO_BANK' && (
                              <>
                                <FileIn label="Client release letter" />
                                <SendFields contacts={contacts} def={g.bankerContactId} />
                              </>
                            )}
                            <Submit>{BG_LABEL[n]}</Submit>
                            {n === 'RETURNED_TO_BANK' && <Pdf doc="bg-release" id={g.id}>covering letter</Pdf>}
                          </LForm>
                        ))}
                        {g.live && <AmendmentBlock subjectType="BG" subjectId={g.id} list={g.amendments} edit={edit} back={`${back}#bg-${g.id}`} />}
                      </div>
                    </details>
                  )}
                </Td>
              </tr>
            ))}
          </Tbl>
        </Section>
      )}

      {tab === 'contacts' && (
        <Section title="Banker contacts (no bank account numbers stored)">
          <Tbl head={['Bank', 'Branch', 'Relationship manager', 'Email', 'Phone', 'Remarks', '']} empty={contacts.length ? false : 'No banker contact yet.'}>
            {contacts.map((c) => (
              <tr key={c.id} className={c.active ? '' : 'opacity-50'}>
                <Td>{c.bank}</Td>
                <Td>{c.branch ?? '–'}</Td>
                <Td>{c.rmName ?? '–'}</Td>
                <Td>{c.email ?? '–'}</Td>
                <Td>{c.phone ?? '–'}</Td>
                <Td>{c.remarks ?? ''}</Td>
                <Td>
                  {edit && (
                    <details>
                      <summary className="cursor-pointer text-[11px] text-blue-700">edit</summary>
                      <LForm op="contact.save" back={back}>
                        <Hidden name="id" value={c.id} />
                        <ContactFields c={c} />
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" name="active" defaultChecked={c.active} /> Active</label>
                        <Submit />
                      </LForm>
                      <LForm op="contact.delete" back={back} className="mt-1">
                        <Hidden name="id" value={c.id} />
                        <button className="text-[11px] text-rose-700 underline">delete (soft)</button>
                      </LForm>
                    </details>
                  )}
                </Td>
              </tr>
            ))}
          </Tbl>
          {edit && (
            <Add label="+ Add banker contact">
              <LForm op="contact.save" back={back}>
                <ContactFields />
                <Submit>Add</Submit>
              </LForm>
            </Add>
          )}
        </Section>
      )}

      {tab === 'log' && (
        <Section title={`Submissions to the bank – acknowledgement per submission; no response in ${s.escalateWd} working days → ${s.escalateTo}`}>
          <Tbl head={['Date', 'For', 'Banker', 'How', 'Mail', 'Pending docs', 'Acknowledgement', 'Response', 'Escalated', '']} empty={subs.length ? false : 'Nothing submitted yet.'}>
            {subsShown.map((x) => (
              <tr key={x.id}>
                <Td>{x.submittedOn}</Td>
                <Td>{x.subjectType.replace(/_/g, ' ').toLowerCase()} #{x.subjectId}</Td>
                <Td>{x.bankerContactId ? (contactName.get(x.bankerContactId) ?? '–') : '–'}</Td>
                <Td>{x.channel === 'HAND' ? 'Hand' : 'Mail'}</Td>
                <Td>
                  {x.channel === 'EMAIL' ? (
                    <details>
                      <summary className="cursor-pointer text-[11px] text-blue-700"><Badge tone="grey">{x.mailStatus === 'DRAFT' ? 'Draft' : x.mailStatus === 'WOULD_SEND' ? 'Would send' : x.mailStatus}</Badge> {x.mailSubject}</summary>
                      <pre className="mt-1 max-w-md whitespace-pre-wrap text-[11px] text-slate-700">{`To: ${x.mailTo ?? '(no email on the contact)'}\n\n${x.mailBody ?? ''}`}</pre>
                      {x.mailTo && <a className="text-[11px] text-blue-700 underline" href={`mailto:${x.mailTo}?subject=${encodeURIComponent(x.mailSubject ?? '')}&body=${encodeURIComponent(x.mailBody ?? '')}`}>open in mail app</a>}
                    </details>
                  ) : (
                    x.mailSubject
                  )}
                </Td>
                <Td cls={x.pendingDocs.length ? 'text-rose-700' : ''}>{x.pendingDocs.length ? x.pendingDocs.join(', ') : '–'}</Td>
                <Td>{x.ackKey ? <FileLink k={x.ackKey}>ack {x.ackOn}</FileLink> : '–'}</Td>
                <Td cls={x.overdue ? 'text-rose-700 font-semibold' : ''}>{x.respondedOn ? `${x.respondedOn}${x.responseNote ? ` – ${x.responseNote}` : ''}` : x.overdue ? 'No response – overdue' : 'Awaited'}</Td>
                <Td>{x.escalatedOn ? <Badge tone="red">{x.escalatedOn}</Badge> : '–'}</Td>
                <Td>
                  {edit && !x.ackKey && (
                    <LForm op="sub.ack" back={back} upload className="flex items-end gap-1">
                      <Hidden name="id" value={x.id} />
                      <input type="file" name="file" className="w-40 text-[10px]" aria-label="Acknowledgement" />
                      <F label="Response note" name="responseNote" w="w-36" />
                      <Submit>Save</Submit>
                    </LForm>
                  )}
                </Td>
              </tr>
            ))}
          </Tbl>
          <p className="mt-2 text-[11px] text-slate-500">Escalation runs from the scheduler (n8n POST /api/n8n/lcbg-jobs) – it also moves accepted bills to Due, gives the BG 60 / 30 / 15-day alerts once each and flags BG release dates. Mails are drafts only (LCBG_MAIL_AUTO_SEND off).</p>
        </Section>
      )}
    </div>
  );
}

function ContactFields({ c }: { c?: Contacts[number] }) {
  return (
    <>
      <F label="Bank" name="bank" def={c?.bank} required w="w-40" />
      <F label="Branch" name="branch" def={c?.branch} w="w-40" />
      <F label="Relationship manager" name="rmName" def={c?.rmName} w="w-40" />
      <F label="Email" name="email" type="email" def={c?.email} w="w-48" />
      <F label="Phone" name="phone" def={c?.phone} w="w-32" />
      <F label="Remarks (no account nos.)" name="remarks" def={c?.remarks} w="w-48" />
    </>
  );
}

type Bg = Awaited<ReturnType<typeof listBgs>>[number];
function BgFields({ g, contacts, docs }: { g?: Bg; contacts: Contacts; docs: { id: number; kind: string; fileName: string }[] }) {
  const docOpts = [['', '–'], ...docs.map((d) => [String(d.id), `${d.kind}: ${d.fileName}`] as [string, string])] as [string, string][];
  return (
    <>
      <Sel label="Type" name="bgType" options={BG_TYPES} def={g?.bgType} w="w-24" />
      <F label="Order PO no." name="po" def={g?.po} w="w-40" />
      <F label="Amount" name="amount" type="number" def={g?.amount} required />
      <F label="Validity" name="validityDate" type="date" def={g?.validityDate} w="w-36" />
      <F label="Claim period (days)" name="claimPeriodDays" type="number" def={g?.claimPeriodDays} w="w-24" />
      <F label="Beneficiary" name="beneficiary" def={g?.beneficiary} w="w-56" />
      <F label="Purpose" name="purpose" def={g?.purpose} w="w-56" />
      <ContactSel contacts={contacts} def={g?.bankerContactId} />
      <F label="Margin %" name="marginPct" type="number" def={g?.marginPct} w="w-20" />
      <F label="Margin Rs" name="marginAmount" type="number" def={g?.marginAmount} />
      <F label="Limit / margin note" name="limitNote" def={g?.limitNote} w="w-48" />
      {docs.length > 0 && <Sel label="Client BG format (order doc)" name="formatDocId" options={docOpts} def={g?.formatDocId ? String(g.formatDocId) : ''} w="w-56" />}
      {docs.length > 0 && <Sel label="PO / LOA copy (order doc)" name="poDocId" options={docOpts} def={g?.poDocId ? String(g.poDocId) : ''} w="w-56" />}
      <FileIn name="formatFile" label={g?.formatFileName ? `Client BG format (now: ${g.formatFileName})` : 'Client BG format file'} />
      <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" name="authorityNeeded" defaultChecked={g?.authorityNeeded} /> Authority letter needed</label>
      <F label="Remarks" name="remarks" def={g?.remarks} w="w-48" />
    </>
  );
}
