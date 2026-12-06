'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Kpi } from '@/components/ServerTable';
import { TileFilterHead, useUrlFilter } from '@/components/hub/TileFilter';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { ASSET_CATEGORIES, ASSET_COST_KINDS, DISPOSAL_METHODS } from '@/lib/admin/assets';
import {
  addAssetCostAction,
  addVerificationAction,
  assetRegisterAction,
  capexAction,
  commissionCapexAction,
  decideCapexAction,
  decideDisposalAction,
  requestDisposalAction,
  saveAssetAction,
  saveCapexBudgetAction,
  saveCapexProposalAction,
} from '@/app/actions/adminPanel';
import { Btn, Field, PageHead, TextIn, fmtRs, useAdminData } from './common';

const today = () => new Date().toISOString().slice(0, 10);
const blankA = { id: '', assetTag: '', name: '', category: 'PLANT', machineId: '', instrumentId: '', location: '', make: '', model: '', serialNo: '', invoiceNo: '', invoiceDate: '', costRs: '', tallyFaRef: '', insuranceRef: '', commissionedOn: '', status: 'ACTIVE', remarks: '' };

async function uploadPhoto(file: File): Promise<string> {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch('/api/upload', { method: 'POST', body: fd });
  const j = (await r.json().catch(() => ({}))) as { filename?: string; error?: string };
  if (!r.ok || !j.filename) throw new Error(j.error ?? 'Upload failed');
  return j.filename;
}

/** Asset register linked to the machine master: cost per MT, repair-or-replace, verification, disposal. */
export function AssetsPage({ canEdit, money }: { canEdit: boolean; money: boolean }) {
  const { data, error, setError, run, busy } = useAdminData(assetRegisterAction);
  const [f, setF] = useState<typeof blankA | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [cost, setCost] = useState({ date: today(), kind: 'REPAIR', amountRs: '', remarks: '' });
  const [ver, setVer] = useState({ date: today(), found: true, condition: '', photoKey: '', remarks: '' });
  const [disp, setDisp] = useState({ method: 'SCRAP', reason: '', expectedValueRs: '' });
  const all = data?.rows ?? [];
  // Tile rule (Puja 06-12-2026): each tile filters the register below (URL ?show=, Back keeps it).
  const [show, setShow] = useUrlFilter('show');
  const TILE: Record<string, { label: string; pick: (r: (typeof all)[number]) => boolean; why: string }> = {
    assets: { label: 'Assets', pick: (r) => r.status !== 'DISPOSED', why: 'no asset in the register (all disposed or none added).' },
    verify: { label: 'Verification due', pick: (r) => !!r.verificationDue && r.status !== 'DISPOSED', why: 'every asset was verified within its cycle.' },
    repair: { label: 'Repair or replace?', pick: (r) => r.repairReplace.flag, why: 'no asset crosses the repair-or-replace rule.' },
    disposal: { label: 'Disposal pending', pick: (r) => r.status === 'DISPOSAL_PENDING', why: 'no disposal is waiting.' },
  };
  const sel = TILE[show] ?? null;
  const rows = sel ? all.filter(sel.pick) : all;
  const kpi = (k: string) => ({ active: show === k, onClick: () => setShow(show === k ? '' : k) });
  const rs = (n: number | null) => (money ? fmtRs(n) : '–');
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Asset register">
        Plant, lab instruments, tools above the value threshold{data?.thresholdPending ? ' (threshold pending from Puja – all tools listed)' : ''}, vehicles, DG, compressors, cranes, weighing scale, IT, building. Linked to
        the <Link className="text-blue-600 underline" href="/admin/machines">machine master</Link> (capacity, breakdowns, output) and the <Link className="text-blue-600 underline" href="/quality/lab">calibration register</Link>. Depreciation stays in Tally (FA ref). PM / insurance registers: coming.
      </PageHead>
      <FormError error={error} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Assets" value={all.filter(TILE.assets.pick).length} {...kpi('assets')} />
        <Kpi label="Verification due" value={all.filter(TILE.verify.pick).length} tone={all.some((r) => r.verificationDue) ? 'amber' : undefined} {...kpi('verify')} />
        <Kpi label="Repair or replace?" value={all.filter(TILE.repair.pick).length} tone={all.some((r) => r.repairReplace.flag) ? 'red' : undefined} {...kpi('repair')} />
        <Kpi label="Disposal pending" value={all.filter(TILE.disposal.pick).length} {...kpi('disposal')} />
        <Kpi label="Machines not tagged" value={data?.unregisteredMachines.length ?? 0} tone={data?.unregisteredMachines.length ? 'amber' : undefined} {...kpi('untagged')} />
      </div>
      {sel && <TileFilterHead tile={sel.label} n={rows.length} noun={['asset', 'assets']} filter="asset register" whyZero={sel.why} onClear={() => setShow('')} />}
      {show === 'untagged' && (
        <TileFilterHead tile="Machines not tagged" n={data?.unregisteredMachines.length ?? 0} noun={['machine', 'machines']} filter="machine master, not in the asset register (listed below)" whyZero="every machine of the machine master has an asset tag." onClear={() => setShow('')} />
      )}
      {!!data?.unregisteredMachines.length && <p className="text-[11px] text-slate-500">Not in the register yet (one-time tagging – Satya, date TBD): {data.unregisteredMachines.join(', ')}</p>}
      {canEdit && <div><Btn onClick={() => setF({ ...blankA })}>Add asset</Btn></div>}
      {f && (
        <Card title={f.id ? `Edit – ${f.assetTag}` : 'New asset'}>
          <div className="grid gap-2 md:grid-cols-4">
            <Field label="Asset tag no."><TextIn value={f.assetTag} onChange={(v) => setF({ ...f, assetTag: v })} /></Field>
            <Field label="Name"><TextIn value={f.name} onChange={(v) => setF({ ...f, name: v })} /></Field>
            <Field label="Category">
              <select className={fieldCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{ASSET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            </Field>
            <Field label="Machine (machine master)">
              <select className={fieldCls} value={f.machineId} onChange={(e) => setF({ ...f, machineId: e.target.value })}><option value="">–</option>{data?.machines.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            </Field>
            <Field label="Lab instrument (F-09)">
              <select className={fieldCls} value={f.instrumentId} onChange={(e) => setF({ ...f, instrumentId: e.target.value })}><option value="">–</option>{data?.instruments.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            </Field>
            {(
              [['location', 'Location'], ['make', 'Make'], ['model', 'Model'], ['serialNo', 'Serial no.'], ['invoiceNo', 'Invoice no.'], ['costRs', 'Cost (Rs)'], ['tallyFaRef', 'Tally FA ref'], ['insuranceRef', 'Insurance policy ref'], ['remarks', 'Remarks']] as const
            ).map(([k, l]) => <Field key={k} label={l}><TextIn value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} /></Field>)}
            <Field label="Invoice date"><TextIn type="date" value={f.invoiceDate} onChange={(v) => setF({ ...f, invoiceDate: v })} /></Field>
            <Field label="Commissioned on"><TextIn type="date" value={f.commissionedOn} onChange={(v) => setF({ ...f, commissionedOn: v })} /></Field>
            <Field label="Status">
              <select className={fieldCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option>ACTIVE</option><option>UNDER_REPAIR</option></select>
            </Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn disabled={busy} onClick={async () => { if ((await run(saveAssetAction(f))) !== null) setF(null); }}>Save</Btn>
            <Btn tone="slate" onClick={() => setF(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card>
        <SimpleTable
          head={['Tag / asset', 'Links', 'Cost / Tally FA', '12 months: maint. / breakdown / output', 'Cost per MT', 'Verification', 'Status', '']}
          empty="No assets yet."
          rows={rows.map((r) => [
            <div key="a"><div className="font-mono text-xs font-semibold">{r.assetTag}</div><div className="font-medium">{r.name}</div><div className="text-[11px] text-slate-500">{r.category}{r.location ? ` · ${r.location}` : ''}{r.make ? ` · ${r.make}` : ''}</div></div>,
            <div key="l" className="text-[11px]">
              {r.machine && <div>Machine: <Link className="text-blue-600 underline" href="/admin/machines">{r.machine}</Link>{r.machineStatus ? ` (${r.machineStatus})` : ''}</div>}
              {r.instrument && <div>Calibration: <Link className="text-blue-600 underline" href="/quality/lab">{r.instrument}</Link></div>}
              {r.insuranceRef && <div>Insurance: {r.insuranceRef}</div>}
              {!r.inRegisterRule && <Badge tone="amber">below value threshold</Badge>}
            </div>,
            <div key="c" className="text-xs">{rs(r.costRs)}<div className="text-[11px] text-slate-500">{r.tallyFaRef ?? 'FA ref –'}{r.invoiceNo ? ` · inv ${r.invoiceNo}` : ''}</div></div>,
            <div key="m" className="text-xs">{rs(r.maint12mRs)} · {r.breakdownHours12m} h · {r.outputMt12m} MT</div>,
            <div key="p" className="text-xs">{money && r.costPerMt !== null ? `Rs ${r.costPerMt}` : '–'}{r.repairReplace.flag && <div><Badge tone="red">repair or replace?</Badge><div className="text-[10px] text-rose-700">{r.repairReplace.reasons.join('; ')}</div></div>}</div>,
            <div key="v" className="text-xs">
              {r.lastVerified ?? 'never'}{r.lastVerifiedFound === false && <Badge tone="red">not found</Badge>}
              {r.lastVerifiedPhoto && <div><a className="text-[11px] text-blue-600 underline" href={`/api/attachments/${encodeURIComponent(r.lastVerifiedPhoto)}`} target="_blank" rel="noreferrer">photo</a></div>}
              {r.verificationDue && r.status !== 'DISPOSED' && <div><Badge tone="amber">due</Badge></div>}
            </div>,
            <Badge key="s" tone={r.status === 'ACTIVE' ? 'green' : r.status === 'DISPOSED' ? 'slate' : 'amber'}>{r.status}</Badge>,
            canEdit && r.status !== 'DISPOSED' ? (
              <div key="b" className="flex flex-col gap-1">
                <Btn small tone="slate" onClick={() => setF({ ...blankA, ...Object.fromEntries(Object.entries(r).filter(([k]) => k in blankA).map(([k, v]) => [k, v === null ? '' : String(v)])) } as typeof blankA)}>Edit</Btn>
                <Btn small tone="slate" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Close' : 'Cost / verify / dispose'}</Btn>
              </div>
            ) : (
              ''
            ),
          ])}
        />
      </Card>
      {open !== null && (() => {
        const r = rows.find((x) => x.id === open);
        if (!r) return null;
        return (
          <Card title={`${r.assetTag} – ${r.name}`}>
            <div className="grid gap-4 lg:grid-cols-3">
              <div>
                <h4 className="mb-2 text-xs font-semibold text-slate-700">Maintenance cost entry</h4>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Date"><TextIn type="date" value={cost.date} onChange={(v) => setCost({ ...cost, date: v })} /></Field>
                  <Field label="Kind"><select className={fieldCls} value={cost.kind} onChange={(e) => setCost({ ...cost, kind: e.target.value })}>{ASSET_COST_KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field>
                  <Field label="Amount (Rs)"><TextIn value={cost.amountRs} onChange={(v) => setCost({ ...cost, amountRs: v })} /></Field>
                  <Field label="Remarks"><TextIn value={cost.remarks} onChange={(v) => setCost({ ...cost, remarks: v })} /></Field>
                </div>
                <div className="mt-2"><Btn small disabled={busy} onClick={async () => { if ((await run(addAssetCostAction(r.id, cost))) !== null) setCost({ ...cost, amountRs: '', remarks: '' }); }}>Add cost</Btn></div>
                <SimpleTable head={['Date', 'Kind', 'Rs']} empty="No costs." rows={r.costs.map((c) => [c.date, c.kind, rs(c.amountRs)])} />
              </div>
              <div>
                <h4 className="mb-2 text-xs font-semibold text-slate-700">Physical verification (yearly, with photo)</h4>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Date"><TextIn type="date" value={ver.date} onChange={(v) => setVer({ ...ver, date: v })} /></Field>
                  <label className="flex items-end gap-1 pb-2 text-xs font-semibold"><input type="checkbox" checked={ver.found} onChange={(e) => setVer({ ...ver, found: e.target.checked })} /> Found</label>
                  <Field label="Condition"><TextIn value={ver.condition} onChange={(v) => setVer({ ...ver, condition: v })} /></Field>
                  <Field label="Photo">
                    <input type="file" accept="image/*" capture="environment" className="text-xs" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { setVer({ ...ver, photoKey: await uploadPhoto(file) }); } catch (x) { setError((x as Error).message); } }} />
                  </Field>
                </div>
                {ver.photoKey && <p className="text-[11px] text-emerald-700">Photo uploaded.</p>}
                <div className="mt-2"><Btn small disabled={busy} onClick={async () => { if ((await run(addVerificationAction(r.id, ver))) !== null) setVer({ date: today(), found: true, condition: '', photoKey: '', remarks: '' }); }}>Record verification</Btn></div>
              </div>
              <div>
                <h4 className="mb-2 text-xs font-semibold text-slate-700">Disposal (needs approval)</h4>
                {r.disposals.map((d) => (
                  <div key={d.id} className="mb-2 rounded border border-slate-200 p-2 text-xs">
                    {d.method} – {d.reason} {money && d.expectedValueRs !== null ? `(${fmtRs(d.expectedValueRs)})` : ''} <Badge tone={d.status === 'APPROVED' ? 'green' : d.status === 'PENDING' ? 'amber' : 'red'}>{d.status}</Badge>
                    <div className="text-[11px] text-slate-500">by {d.requestedByName}{d.decidedByName ? `, decided by ${d.decidedByName}` : ''}{d.decisionRemark ? ` – ${d.decisionRemark}` : ''}</div>
                    {d.status === 'PENDING' && (
                      <div className="mt-1 flex gap-1">
                        <Btn small tone="green" onClick={() => void run(decideDisposalAction(d.id, true, ''))}>Approve</Btn>
                        <Btn small tone="red" onClick={() => { const rm = prompt('Reason for rejecting'); if (rm) void run(decideDisposalAction(d.id, false, rm)); }}>Reject</Btn>
                      </div>
                    )}
                  </div>
                ))}
                {r.status === 'ACTIVE' || r.status === 'UNDER_REPAIR' ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Method"><select className={fieldCls} value={disp.method} onChange={(e) => setDisp({ ...disp, method: e.target.value })}>{DISPOSAL_METHODS.map((k) => <option key={k}>{k}</option>)}</select></Field>
                      <Field label="Expected value (Rs)"><TextIn value={disp.expectedValueRs} onChange={(v) => setDisp({ ...disp, expectedValueRs: v })} /></Field>
                      <Field label="Reason" className="col-span-2"><TextIn value={disp.reason} onChange={(v) => setDisp({ ...disp, reason: v })} /></Field>
                    </div>
                    <div className="mt-2"><Btn small tone="red" disabled={busy} onClick={async () => { if ((await run(requestDisposalAction(r.id, disp))) !== null) setDisp({ method: 'SCRAP', reason: '', expectedValueRs: '' }); }}>Request disposal</Btn></div>
                  </>
                ) : null}
              </div>
            </div>
          </Card>
        );
      })()}
    </div>
  );
}

// ---------- capex
const blankC = { id: '', title: '', category: 'PLANT', needEvidence: '', amountRs: '', outputGain: '', annualBenefitRs: '', quotes: [{ vendor: '', amountRs: '', note: '' }] };
export function CapexPage() {
  const { data, error, run, busy } = useAdminData(capexAction);
  const assets = useAdminData(assetRegisterAction);
  const [f, setF] = useState<typeof blankC | null>(null);
  const [budget, setBudget] = useState({ fy: '', amountRs: '', remarks: '' });
  const [comm, setComm] = useState<Record<number, { assetId: string; date: string; review6mActual: string }>>({});
  const props = data?.proposals ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Capex proposals & budget">
        Proposal with need evidence, quotes, output gain and payback; approval by Puja (approver 1) and Deepakji (approver 2{data?.approver2Pending ? ' – login email pending: an Admin records his decision' : ''}) against the
        capex budget of the year; after commissioning the asset is added to the register and the 6-month actual vs promised review is recorded (MIS).
      </PageHead>
      <FormError error={error} />
      <Card title="Capex budget">
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <Field label="Financial year"><TextIn value={budget.fy || data?.currentFy || ''} onChange={(v) => setBudget({ ...budget, fy: v })} /></Field>
          <Field label="Budget (Rs)"><TextIn value={budget.amountRs} onChange={(v) => setBudget({ ...budget, amountRs: v })} /></Field>
          <Field label="Remarks"><TextIn value={budget.remarks} onChange={(v) => setBudget({ ...budget, remarks: v })} /></Field>
          <Btn disabled={busy} onClick={() => void run(saveCapexBudgetAction({ ...budget, fy: budget.fy || data?.currentFy }))}>Save budget</Btn>
        </div>
        <SimpleTable head={['FY', 'Budget', 'Committed (approved)', 'Balance']} empty="No capex budget yet (budget period / approver pending)." rows={(data?.budgets ?? []).map((b) => [b.fy, fmtRs(b.amountRs), fmtRs(b.committedRs), fmtRs((b.amountRs ?? 0) - b.committedRs)])} />
      </Card>
      <div><Btn onClick={() => setF({ ...blankC, quotes: [{ vendor: '', amountRs: '', note: '' }] })}>New proposal</Btn></div>
      {f && (
        <Card title={f.id ? 'Edit proposal' : 'New proposal'}>
          <div className="grid gap-2 md:grid-cols-3">
            <Field label="Title"><TextIn value={f.title} onChange={(v) => setF({ ...f, title: v })} /></Field>
            <Field label="Category"><select className={fieldCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{ASSET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Amount (Rs)"><TextIn value={f.amountRs} onChange={(v) => setF({ ...f, amountRs: v })} /></Field>
            <Field label="Need evidence (bottleneck, breakdowns, orders lost …)" className="md:col-span-3"><textarea className={fieldCls} rows={3} value={f.needEvidence} onChange={(e) => setF({ ...f, needEvidence: e.target.value })} /></Field>
            <Field label="Output gain" className="md:col-span-2"><TextIn value={f.outputGain} onChange={(v) => setF({ ...f, outputGain: v })} /></Field>
            <Field label="Annual benefit (Rs) – for payback"><TextIn value={f.annualBenefitRs} onChange={(v) => setF({ ...f, annualBenefitRs: v })} /></Field>
          </div>
          <h4 className="mt-3 text-xs font-semibold text-slate-700">Quotes</h4>
          {f.quotes.map((q, i) => (
            <div key={i} className="mt-1 grid grid-cols-3 gap-2">
              {(['vendor', 'amountRs', 'note'] as const).map((k) => <TextIn key={k} placeholder={{ vendor: 'Vendor', amountRs: 'Rs', note: 'Note' }[k]} value={q[k]} onChange={(v) => setF({ ...f, quotes: f.quotes.map((x, j) => (j === i ? { ...x, [k]: v } : x)) })} />)}
            </div>
          ))}
          <div className="mt-2 flex gap-2">
            <Btn small tone="slate" onClick={() => setF({ ...f, quotes: [...f.quotes, { vendor: '', amountRs: '', note: '' }] })}>+ quote</Btn>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn tone="slate" disabled={busy} onClick={async () => { if ((await run(saveCapexProposalAction(f, false))) !== null) setF(null); }}>Save draft</Btn>
            <Btn disabled={busy} onClick={async () => { if ((await run(saveCapexProposalAction(f, true))) !== null) setF(null); }}>Submit for approval</Btn>
            <Btn tone="slate" onClick={() => setF(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card title="Proposals">
        <SimpleTable
          head={['Proposal', 'Amount / payback', 'Quotes', 'Budget check', 'Approvals', 'Status', '']}
          empty="No capex proposals yet."
          rows={props.map((p) => {
            const c = comm[p.id] ?? { assetId: '', date: today(), review6mActual: '' };
            return [
              <div key="t"><div className="font-mono text-[11px]">{p.proposalNo}</div><div className="font-medium">{p.title}</div><div className="text-[11px] text-slate-500">{p.category} · {p.fy}</div>{p.needEvidence && <div className="text-[11px] text-slate-600">{p.needEvidence}</div>}{p.outputGain && <div className="text-[11px] text-slate-600">Gain: {p.outputGain}</div>}</div>,
              <div key="a" className="text-xs">{fmtRs(p.amountRs)}<div className="text-[11px] text-slate-500">{p.paybackMonths !== null ? `payback ${p.paybackMonths} months` : 'payback –'}</div></div>,
              <div key="q" className="text-[11px]">{p.quotes.map((q, i) => <div key={i}>{q.vendor}: {fmtRs(q.amountRs)}{q.note ? ` (${q.note})` : ''}</div>)}</div>,
              <span key="b" className={`text-xs ${p.budget.over ? 'font-semibold text-rose-700' : ''}`}>{p.budget.text}</span>,
              <div key="ap" className="text-[11px]">
                <div>Puja: {p.approver1 ?? '–'}</div><div>Deepakji: {p.approver2 ?? '–'}</div>{p.decisionRemark && <div className="text-slate-500">{p.decisionRemark}</div>}
                {p.status === 'PENDING' && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {data?.iAmApprover1 && !p.approver1 && <><Btn small tone="green" onClick={() => void run(decideCapexAction(p.id, 1, true, ''))}>Approve (1)</Btn><Btn small tone="red" onClick={() => { const r = prompt('Reason'); if (r) void run(decideCapexAction(p.id, 1, false, r)); }}>Reject (1)</Btn></>}
                    {(data?.iAmApprover2 || data?.approver2Pending) && !p.approver2 && <><Btn small tone="green" onClick={() => void run(decideCapexAction(p.id, 2, true, ''))}>Approve (2{data?.approver2Pending ? ', on behalf' : ''})</Btn><Btn small tone="red" onClick={() => { const r = prompt('Reason'); if (r) void run(decideCapexAction(p.id, 2, false, r)); }}>Reject (2)</Btn></>}
                  </div>
                )}
              </div>,
              <div key="s"><Badge tone={p.status === 'APPROVED' || p.status === 'COMMISSIONED' ? 'green' : p.status === 'REJECTED' ? 'red' : 'amber'}>{p.status}</Badge>{p.review6mDue && <div><Badge tone="amber">6-month review due</Badge></div>}{p.commissionedOn && <div className="text-[11px] text-slate-500">commissioned {p.commissionedOn}</div>}{p.review6mActual && <div className="text-[11px] text-slate-600">Actual: {p.review6mActual}</div>}</div>,
              <div key="x" className="flex flex-col gap-1">
                {(p.status === 'DRAFT' || (p.status === 'PENDING' && !p.approver1 && !p.approver2)) && <Btn small tone="slate" onClick={() => setF({ id: String(p.id), title: p.title, category: p.category, needEvidence: p.needEvidence ?? '', amountRs: String(p.amountRs), outputGain: p.outputGain ?? '', annualBenefitRs: p.annualBenefitRs === null ? '' : String(p.annualBenefitRs), quotes: p.quotes.length ? p.quotes.map((q) => ({ vendor: q.vendor, amountRs: String(q.amountRs), note: q.note ?? '' })) : [{ vendor: '', amountRs: '', note: '' }] })}>Edit</Btn>}
                {p.status === 'APPROVED' && (
                  <div className="flex flex-col gap-1">
                    <select aria-label="Asset" className="rounded border border-slate-300 px-1 text-xs" value={c.assetId} onChange={(e) => setComm({ ...comm, [p.id]: { ...c, assetId: e.target.value } })}><option value="">asset…</option>{assets.data?.rows.map((a) => <option key={a.id} value={a.id}>{a.assetTag} {a.name}</option>)}</select>
                    <input type="date" aria-label="Commissioned" className="rounded border border-slate-300 px-1 text-xs" value={c.date} onChange={(e) => setComm({ ...comm, [p.id]: { ...c, date: e.target.value } })} />
                    <Btn small onClick={() => void run(commissionCapexAction(p.id, c))}>Commissioned</Btn>
                  </div>
                )}
                {p.status === 'COMMISSIONED' && (
                  <div className="flex flex-col gap-1">
                    <input aria-label="6-month actual" placeholder="6-month actual vs promised" className="rounded border border-slate-300 px-1 text-xs" value={c.review6mActual} onChange={(e) => setComm({ ...comm, [p.id]: { ...c, review6mActual: e.target.value } })} />
                    <Btn small tone="slate" onClick={() => void run(commissionCapexAction(p.id, c))}>Save review</Btn>
                  </div>
                )}
              </div>,
            ];
          })}
        />
      </Card>
    </div>
  );
}
