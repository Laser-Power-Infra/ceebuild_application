'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import {
  companyAction,
  confirmTwoStepAction,
  decideVendorAction,
  deletePersonAction,
  disableTwoStepAction,
  myTwoStepAction,
  peopleAction,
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

// ---------- people
const blankP = { id: '', empCode: '', name: '', designation: '', department: '', mobile: '', email: '', joinDate: '', userId: '', reportsToId: '', remarks: '' };
export function PeoplePage({ canEdit }: { canEdit: boolean }) {
  const { data, error, run, busy } = useAdminData(peopleAction);
  const [f, setF] = useState<typeof blankP | null>(null);
  const [exit, setExit] = useState<{ personId: number; name: string; date: string; reason: string } | null>(null);
  const [msg, setMsg] = useState('');
  const rows = data?.rows ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Employee / people master">Staff with their app login. A staff exit disables the login the same day and flags the digital assets the person used for a password change.</PageHead>
      <FormError error={error} />
      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{msg}</div>}
      {canEdit && <div><Btn onClick={() => setF({ ...blankP })}>Add person</Btn></div>}
      {f && (
        <Card title={f.id ? `Edit – ${f.name}` : 'New person'}>
          <div className="grid gap-2 md:grid-cols-4">
            {(['empCode', 'name', 'designation', 'department', 'mobile', 'email', 'remarks'] as const).map((k) => (
              <Field key={k} label={{ empCode: 'Emp. code', name: 'Name', designation: 'Designation', department: 'Department', mobile: 'Mobile', email: 'Email', remarks: 'Remarks' }[k]}>
                <TextIn value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />
              </Field>
            ))}
            <Field label="Joined"><TextIn type="date" value={f.joinDate} onChange={(v) => setF({ ...f, joinDate: v })} /></Field>
            <Field label="App login">
              <select className={fieldCls} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}>
                <option value="">– none –</option>
                {data?.users.map((u) => <option key={u.id} value={u.id}>{u.name} {u.email ? `(${u.email})` : ''}</option>)}
              </select>
            </Field>
            <Field label="Reports to">
              <select className={fieldCls} value={f.reportsToId} onChange={(e) => setF({ ...f, reportsToId: e.target.value })}>
                <option value="">–</option>
                {rows.filter((p) => String(p.id) !== f.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn disabled={busy} onClick={async () => { if ((await run(savePersonAction(f))) !== null) setF(null); }}>Save</Btn>
            <Btn tone="slate" onClick={() => setF(null)}>Cancel</Btn>
          </div>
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
              if (r) { setMsg(`${exit.name}: exited${r.userDisabled ? ', login disabled' : ''}; ${r.assetsFlagged} digital asset(s) flagged for a password change.`); setExit(null); }
            }}>Record exit</Btn>
            <Btn tone="slate" onClick={() => setExit(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card title={`People (${rows.filter((p) => p.status === 'ACTIVE').length} active)`}>
        <SimpleTable
          head={['Name', 'Designation / dept.', 'Contact', 'Login', 'Reports to', 'Status', '']}
          empty="No people yet."
          rows={rows.map((p) => [
            <div key="n"><div className="font-medium">{p.name}</div><div className="text-[11px] text-slate-500">{p.empCode ?? ''}</div></div>,
            <div key="d" className="text-xs">{p.designation ?? '–'}<div className="text-[11px] text-slate-500">{p.department ?? ''}</div></div>,
            <div key="c" className="text-xs">{p.mobile ?? ''}<div className="text-[11px] text-slate-500">{p.email ?? ''}</div></div>,
            p.userName ? <span key="u" className="text-xs">{p.userName} {p.userActive === false && <Badge tone="red">disabled</Badge>}</span> : <span key="u" className="text-xs text-slate-400">–</span>,
            p.reportsTo ?? '–',
            p.status === 'ACTIVE' ? <Badge key="s" tone="green">Active</Badge> : <span key="s" className="text-xs text-slate-500">Exited {p.exitDate}</span>,
            canEdit ? (
              <div key="b" className="flex gap-1">
                <Btn small tone="slate" onClick={() => setF({ ...blankP, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === null ? '' : String(v)])) } as typeof blankP)}>Edit</Btn>
                {p.status === 'ACTIVE' && <Btn small tone="red" onClick={() => setExit({ personId: p.id, name: p.name, date: new Date().toISOString().slice(0, 10), reason: '' })}>Exit</Btn>}
                <Btn small tone="slate" onClick={() => confirm(`Remove ${p.name} from the list?`) && void run(deletePersonAction(p.id))}>Remove</Btn>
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
