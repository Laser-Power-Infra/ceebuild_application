'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { EMPLOYMENT_LABEL, EMPLOYMENT_TYPES } from '@/lib/admin/people';
import {
  approvePersonAction,
  companyAction,
  confirmTwoStepAction,
  decideVendorAction,
  deletePersonAction,
  disableTwoStepAction,
  myTwoStepAction,
  peopleAction,
  personPhotoAction,
  recordExitAction,
  saveCompanyAction,
  savePersonAction,
  startTwoStepAction,
  vendorApprovalsAction,
} from '@/app/actions/adminPanel';
import { Btn, Field, PageHead, TextIn, fmtDT, useAdminData } from './common';

// ---------- company profile
const COMPANY: [string, string][] = [
  ['legalName', 'Legal name'], ['tradeName', 'Trade name'], ['gstin', 'GSTIN'], ['pan', 'PAN'], ['cin', 'CIN'], ['udyam', 'Udyam no.'], ['iec', 'IEC'],
  ['phone', 'Phone'], ['email', 'Email'], ['website', 'Website'], ['regAddress', 'Registered address'], ['factoryAddress', 'Factory address'], ['remarks', 'Remarks'],
];
export function CompanyPage({ canEdit }: { canEdit: boolean }) {
  const { data, error, run, busy } = useAdminData(companyAction);
  const [f, setF] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (data) setF(data);
  }, [data]);
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Company profile">Used on documents, vendor registrations and the capability profile (Ceebuild only). Bank account numbers are not kept here.</PageHead>
      <FormError error={error} />
      <Card>
        <div className="grid gap-3 md:grid-cols-3">
          {COMPANY.map(([k, l]) => (
            <Field key={k} label={l} className={k.includes('ddress') ? 'md:col-span-3' : ''}>
              {canEdit ? <TextIn value={f[k] ?? ''} onChange={(v) => { setSaved(false); setF({ ...f, [k]: v }); }} /> : <div className="text-sm">{f[k] || '–'}</div>}
            </Field>
          ))}
        </div>
        {canEdit && (
          <div className="mt-3 flex items-center gap-2">
            <Btn disabled={busy} onClick={async () => { if ((await run(saveCompanyAction(f))) !== null) setSaved(true); }}>Save</Btn>
            {saved && <span className="text-xs font-semibold text-emerald-700">Saved</span>}
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------- people (employee master, WP3 r3)
const blankP = {
  id: '', empCode: '', name: '', designation: '', department: '', mobile: '', email: '', joinDate: '', confirmationDate: '', userId: '', reportsToId: '', backupPersonId: '', remarks: '',
  location: '', employmentType: '', whatsapp: '', language: '', emergencyContactName: '', emergencyContactPhone: '', shift: '', weeklyOff: '',
  skills: '', machinesTrained: '', checksCanSign: '', approvalLimitRs: '',
};
const P_TEXT: [keyof typeof blankP, string][] = [
  ['empCode', 'Emp. code'], ['name', 'Name'], ['designation', 'Designation / role *'], ['department', 'Department *'], ['location', 'Location'],
  ['mobile', 'Mobile'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['language', 'Language'], ['shift', 'Shift'], ['weeklyOff', 'Weekly off'],
  ['emergencyContactName', 'Emergency contact'], ['emergencyContactPhone', 'Emergency phone'], ['approvalLimitRs', 'Approval limit Rs *'],
];
const P_LIST: [keyof typeof blankP, string][] = [['skills', 'Skills'], ['machinesTrained', 'Machines trained'], ['checksCanSign', 'Checks he / she can sign *']];
const HELD_LABEL: Record<string, string> = { designation: 'designation', department: 'department', userId: 'login', reportsToId: 'reports to', backupPersonId: 'backup', checksCanSign: 'checks can sign', approvalLimitRs: 'approval limit', employmentType: 'employment type' };

export function PeoplePage({ canEdit, canMaintain = canEdit }: { canEdit: boolean; canMaintain?: boolean }) {
  const { data, error, run, busy } = useAdminData(peopleAction);
  const [f, setF] = useState<typeof blankP | null>(null);
  const [exit, setExit] = useState<{ personId: number; name: string; date: string; reason: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [showExited, setShowExited] = useState(false);
  const all = data?.rows ?? [];
  const rows = all.filter((p) => showExited || p.status === 'ACTIVE');
  const awaiting = all.filter((p) => p.approvalStatus === 'PENDING' || (p.pendingChanges && Object.keys(p.pendingChanges).length));
  const nameOf = (id: unknown) => all.find((p) => p.id === Number(id))?.name ?? data?.users.find((u) => u.id === Number(id))?.name ?? String(id ?? '–');
  const heldText = (k: string, v: unknown) => (k === 'reportsToId' || k === 'backupPersonId' || k === 'userId' ? (v ? nameOf(v) : '–') : Array.isArray(v) ? v.join(', ') : String(v ?? '–'));
  const toForm = (p: (typeof all)[number]) =>
    ({ ...blankP, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? '' : String(v)])) }) as typeof blankP;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Employee / people master">
        Staff with their app login, contacts, shift, skills and authority. Satya maintains it; a new person and changes marked * (role, login, reports to / backup, checks, approval limit) wait for Puja&apos;s approval. A staff exit
        disables the login the same day, hands the person&apos;s open tasks and pending inputs to the backup (else the person reported to) and flags the digital assets the person used for a password change. HR documents and ID numbers are not kept here
        (restricted HR folder).
      </PageHead>
      <FormError error={error} />
      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{msg}</div>}
      {awaiting.length > 0 && (
        <Card title={`Awaiting Puja's approval (${awaiting.length})`}>
          <ul className="flex flex-col gap-2 text-xs">
            {awaiting.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <b>{p.name}</b>
                {p.approvalStatus === 'PENDING' && <Badge tone="amber">new person</Badge>}
                {p.pendingChanges && Object.entries(p.pendingChanges).map(([k, v]) => <span key={k} className="rounded bg-amber-50 px-1.5 py-0.5">{HELD_LABEL[k] ?? k}: {heldText(k, v)}</span>)}
                <span className="text-slate-500">by {p.requestedByName ?? '–'}</span>
                {canEdit && (
                  <>
                    <Btn small tone="green" disabled={busy} onClick={() => void run(approvePersonAction(p.id, true))}>Approve</Btn>
                    <Btn small tone="red" disabled={busy} onClick={() => void run(approvePersonAction(p.id, false))}>Reject</Btn>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {canMaintain && <Btn onClick={() => setF({ ...blankP })}>Add person</Btn>}
        <label className="flex items-center gap-1 text-xs font-semibold text-slate-700"><input type="checkbox" checked={showExited} onChange={(e) => setShowExited(e.target.checked)} /> Show exited</label>
      </div>
      {f && (
        <Card title={f.id ? `Edit – ${f.name}` : 'New person'}>
          <div className="grid gap-2 md:grid-cols-4">
            {P_TEXT.map(([k, l]) => (
              <Field key={k} label={l}><TextIn value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} /></Field>
            ))}
            <Field label="Employment type *">
              <select className={fieldCls} value={f.employmentType} onChange={(e) => setF({ ...f, employmentType: e.target.value })}>
                <option value="">–</option>
                {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABEL[t]}</option>)}
              </select>
            </Field>
            <Field label="Joined"><TextIn type="date" value={f.joinDate} onChange={(v) => setF({ ...f, joinDate: v })} /></Field>
            <Field label="Confirmed"><TextIn type="date" value={f.confirmationDate} onChange={(v) => setF({ ...f, confirmationDate: v })} /></Field>
            <Field label="App login (user / role) *">
              <select className={fieldCls} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}>
                <option value="">– none –</option>
                {data?.users.map((u) => <option key={u.id} value={u.id}>{u.name} {u.email ? `(${u.email})` : ''}</option>)}
              </select>
            </Field>
            <Field label="Reports to *">
              <select className={fieldCls} value={f.reportsToId} onChange={(e) => setF({ ...f, reportsToId: e.target.value })}>
                <option value="">–</option>
                {all.filter((p) => String(p.id) !== f.id && p.status === 'ACTIVE').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Backup *">
              <select className={fieldCls} value={f.backupPersonId} onChange={(e) => setF({ ...f, backupPersonId: e.target.value })}>
                <option value="">–</option>
                {all.filter((p) => String(p.id) !== f.id && p.status === 'ACTIVE').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            {P_LIST.map(([k, l]) => (
              <Field key={k} label={`${l} (comma separated)`} className="md:col-span-2"><TextIn value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} /></Field>
            ))}
            <Field label="Remarks" className="md:col-span-2"><TextIn value={f.remarks} onChange={(v) => setF({ ...f, remarks: v })} /></Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn disabled={busy} onClick={async () => {
              const r = await run(savePersonAction(f));
              if (r !== null) {
                setF(null);
                if (r.awaitingApproval.length) setMsg(`Saved; awaiting Puja's approval: ${r.awaitingApproval.map((k) => HELD_LABEL[k] ?? k).join(', ')}.`);
              }
            }}>Save</Btn>
            <Btn tone="slate" onClick={() => setF(null)}>Cancel</Btn>
          </div>
          {f.id && (
            <form
              className="mt-3 flex flex-wrap items-center gap-2 text-xs"
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                if ((await run(personPhotoAction(fd))) !== null) setMsg('Photo saved.');
              }}
            >
              <input type="hidden" name="id" value={f.id} />
              <span className="font-semibold text-slate-700">Photo</span>
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" className="text-xs" aria-label="Photo" />
              <button className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700 hover:bg-slate-50" disabled={busy}>Upload photo</button>
            </form>
          )}
        </Card>
      )}
      {exit && (
        <Card title={`Staff exit – ${exit.name}`}>
          <div className="grid gap-2 md:grid-cols-3">
            <Field label="Exit date"><TextIn type="date" value={exit.date} onChange={(v) => setExit({ ...exit, date: v })} /></Field>
            <Field label="Reason" className="md:col-span-2"><TextIn value={exit.reason} onChange={(v) => setExit({ ...exit, reason: v })} /></Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn tone="red" disabled={busy} onClick={async () => {
              const r = await run(recordExitAction({ personId: exit.personId, date: exit.date, reason: exit.reason }));
              if (r) {
                setMsg(
                  `${exit.name}: exited${r.userDisabled ? ', login disabled' : ''}; ${r.assetsFlagged} digital asset(s) flagged for a password change` +
                    (r.reassignedTo ? `; ${r.tasksReassigned} task(s) and ${r.inputsReassigned} pending input(s) handed to ${r.reassignedTo}.` : '.'),
                );
                setExit(null);
              }
            }}>Record exit</Btn>
            <Btn tone="slate" onClick={() => setExit(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card title={`People (${all.filter((p) => p.status === 'ACTIVE').length} active)`}>
        <SimpleTable
          head={['', 'Name', 'Designation / dept. / type', 'Contact', 'Shift / location', 'Skills / machines / checks', 'Login', 'Reports to / backup', 'Status', '']}
          empty="No people yet."
          rows={rows.map((p) => [
            p.photoKey ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key="ph" src={`/api/attachments/${encodeURIComponent(p.photoKey)}`} alt={p.name} className="h-9 w-9 rounded-full object-cover" />
            ) : <span key="ph" className="inline-block h-9 w-9 rounded-full bg-slate-100" />,
            <div key="n"><div className="font-medium">{p.name}</div><div className="text-[11px] text-slate-500">{p.empCode ?? ''}</div></div>,
            <div key="d" className="text-xs">{p.designation ?? '–'}<div className="text-[11px] text-slate-500">{[p.department, p.employmentType ? EMPLOYMENT_LABEL[p.employmentType as keyof typeof EMPLOYMENT_LABEL] ?? p.employmentType : null].filter(Boolean).join(' · ')}</div></div>,
            <div key="c" className="text-xs">
              {p.mobile ?? ''}
              {p.whatsapp && <div className="text-[11px] text-emerald-700">WA {p.whatsapp}</div>}
              <div className="text-[11px] text-slate-500">{p.email ?? ''}</div>
              {p.language && <div className="text-[11px] text-slate-500">{p.language}</div>}
              {p.emergencyContactPhone && <div className="text-[11px] text-slate-500">Emergency: {p.emergencyContactName ?? ''} {p.emergencyContactPhone}</div>}
            </div>,
            <div key="s" className="text-xs">{p.shift ?? '–'}<div className="text-[11px] text-slate-500">{[p.weeklyOff ? `off ${p.weeklyOff}` : null, p.location].filter(Boolean).join(' · ')}</div></div>,
            <div key="k" className="max-w-56 text-[11px]">
              {p.skills.length > 0 && <div>Skills: {p.skills.join(', ')}</div>}
              {p.machinesTrained.length > 0 && <div>Machines: {p.machinesTrained.join(', ')}</div>}
              {p.checksCanSign.length > 0 && <div>Signs: {p.checksCanSign.join(', ')}</div>}
              {p.approvalLimitRs !== null && <div>Limit Rs {p.approvalLimitRs.toLocaleString('en-IN')}</div>}
            </div>,
            p.userName ? <span key="u" className="text-xs">{p.userName}{p.userRole ? ` (${p.userRole})` : ''} {p.userActive === false && <Badge tone="red">disabled</Badge>}</span> : <span key="u" className="text-xs text-slate-400">–</span>,
            <div key="r" className="text-xs">{p.reportsTo ?? '–'}<div className="text-[11px] text-slate-500">{p.backup ? `backup ${p.backup}` : ''}</div></div>,
            p.status === 'ACTIVE' ? (
              p.approvalStatus === 'PENDING' ? <Badge key="s" tone="amber">Awaiting approval</Badge> : <Badge key="s" tone="green">Active</Badge>
            ) : <span key="s" className="text-xs text-slate-500">Exited {p.exitDate}{p.exitReason ? ` – ${p.exitReason}` : ''}</span>,
            canMaintain ? (
              <div key="b" className="flex gap-1">
                <Btn small tone="slate" onClick={() => setF(toForm(p))}>Edit</Btn>
                {canEdit && p.status === 'ACTIVE' && <Btn small tone="red" onClick={() => setExit({ personId: p.id, name: p.name, date: new Date().toISOString().slice(0, 10), reason: '' })}>Exit</Btn>}
                {canEdit && <Btn small tone="slate" onClick={() => confirm(`Remove ${p.name} from the list?`) && void run(deletePersonAction(p.id))}>Remove</Btn>}
              </div>
            ) : '',
          ])}
        />
      </Card>
    </div>
  );
}

// ---------- vendor approval
export function VendorApprovalPage({ canEdit }: { canEdit: boolean }) {
  const { data, error, run, busy } = useAdminData(vendorApprovalsAction);
  const [d, setD] = useState<{ partyId: number; name: string; status: string; validTill: string; remarks: string } | null>(null);
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => !onlyBlocked || !r.poAllowed);
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Vendor approval">
        No PO without approval: a vendor needs an Admin approval (with validity) and the statutory documents ({data?.required.join(', ') ?? '…'}; Admin settings VENDOR_REQUIRED_DOCS). Documents are uploaded on the
        vendor page (<Link className="text-blue-600 underline" href="/admin/vendors">Vendor Master</Link>); GST / PAN also count from the vendor master fields. The purchase screens call{' '}
        <code>assertVendorApprovedForPo</code>.
      </PageHead>
      <FormError error={error} />
      <label className="flex items-center gap-1 text-xs font-semibold text-slate-700"><input type="checkbox" checked={onlyBlocked} onChange={(e) => setOnlyBlocked(e.target.checked)} /> Only vendors blocked for PO</label>
      {d && (
        <Card title={`Decision – ${d.name}`}>
          <div className="grid gap-2 md:grid-cols-4">
            <Field label="Decision">
              <select className={fieldCls} value={d.status} onChange={(e) => setD({ ...d, status: e.target.value })}>
                {['APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Valid till"><TextIn type="date" value={d.validTill} onChange={(v) => setD({ ...d, validTill: v })} /></Field>
            <Field label="Remarks / reason" className="md:col-span-2"><TextIn value={d.remarks} onChange={(v) => setD({ ...d, remarks: v })} /></Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn disabled={busy} onClick={async () => { if ((await run(decideVendorAction(d.partyId, d))) !== null) setD(null); }}>Save decision</Btn>
            <Btn tone="slate" onClick={() => setD(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card>
        <SimpleTable
          head={['Vendor', 'Types / state', 'Documents', 'Approval', 'PO allowed', '']}
          empty="No vendors in the vendor master."
          rows={rows.map((r) => [
            <div key="n"><Link className="font-medium text-blue-700 hover:underline" href={`/admin/vendors/${r.partyId}`}>{r.name}</Link><div className="text-[11px] text-slate-500">{r.vendorCode ?? ''}</div></div>,
            <div key="t" className="text-xs">{r.vendorTypes.join(', ') || '–'}<div className="text-[11px] text-slate-500">{r.state ?? ''}</div></div>,
            <div key="d" className="text-[11px]">{r.docs.length ? r.docs.map((x, i) => <div key={i}>{x.docType}{x.validTo ? ` – till ${x.validTo}` : ''}</div>) : '–'}</div>,
            <div key="a" className="text-xs">
              <Badge tone={r.status === 'APPROVED' ? 'green' : r.status === 'PENDING' ? 'amber' : 'red'}>{r.status}</Badge>
              {r.validTill && <div className="text-[11px] text-slate-500">till {r.validTill}</div>}
              {r.decidedByName && <div className="text-[11px] text-slate-500">{r.decidedByName}, {fmtDT(r.decidedAt)}</div>}
            </div>,
            r.poAllowed ? <Badge key="p" tone="green">Yes</Badge> : <div key="p" className="text-[11px] text-rose-700">{r.reasons.join('; ')}</div>,
            canEdit ? <Btn key="b" small tone="slate" onClick={() => setD({ partyId: r.partyId, name: r.name, status: r.status === 'PENDING' ? 'APPROVED' : r.status, validTill: r.validTill ?? '', remarks: r.remarks ?? '' })}>Decide</Btn> : '',
          ])}
        />
      </Card>
    </div>
  );
}

// ---------- my 2-step
export function TwoStepPage() {
  const { data, error, run, busy } = useAdminData(myTwoStepAction);
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHead title="My 2-step login">
        With 2-step on, signing in with your password also asks for the 6-digit code from an authenticator app (Google / Microsoft Authenticator). Google / Cloudflare sign-in uses your Google account&apos;s own 2-step.
      </PageHead>
      <FormError error={error} />
      {data && (
        <Card>
          <p className="text-sm">
            Status: {data.enabled ? <Badge tone="green">on</Badge> : <Badge>off</Badge>} {data.required && !data.enabled && <Badge tone="red">required for your account</Badge>}
          </p>
          {!data.enabled && !enrol && <div className="mt-3"><Btn disabled={busy} onClick={async () => { const r = await run(startTwoStepAction()); if (r) setEnrol(r); }}>Set up 2-step</Btn></div>}
          {enrol && !data.enabled && (
            <div className="mt-3 flex flex-col gap-2 text-sm">
              <p>1. Scan this QR code in the authenticator app (or type the key).</p>
              <div className="w-fit rounded border border-slate-200 bg-white p-2" dangerouslySetInnerHTML={{ __html: enrol.qr }} />
              <p className="font-mono text-xs">{enrol.secret.replace(/(.{4})/g, '$1 ')}</p>
              <p>2. Type the 6-digit code it shows.</p>
              <div className="flex gap-2">
                <input className={`${fieldCls} w-32`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                <Btn disabled={busy || code.length !== 6} onClick={async () => { if ((await run(confirmTwoStepAction(code))) !== null) { setEnrol(null); setCode(''); } }}>Turn on</Btn>
              </div>
            </div>
          )}
          {data.enabled && (
            <div className="mt-3 flex gap-2">
              <input className={`${fieldCls} w-32`} inputMode="numeric" placeholder="code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              <Btn tone="slate" disabled={busy || code.length !== 6 || data.required} onClick={async () => { if ((await run(disableTwoStepAction(code))) !== null) setCode(''); }}>Turn off</Btn>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
