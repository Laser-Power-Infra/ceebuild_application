'use client';

import { useCallback, useEffect, useState } from 'react';
import { hasAnyRole } from '@/lib/auth/session';
import { Trash2 } from 'lucide-react';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { factoryOrderHref, maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';
import { Button } from '@/components/ui/button';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import {
  addReworkCostAction,
  addReworkReceiptAction,
  attachReworkBasisAction,
  deleteReworkCostAction,
  getReworkAction,
  reworksOfParentAction,
  searchBasisMailsAction,
  updateReworkAction,
} from '@/app/actions/rework';
import { REWORK_COST_KINDS, REWORK_COST_LABELS, REWORK_STAGES, reworkOperationText, reworkStagesOf, REWORK_STATUSES, REWORK_STATUS_LABELS, WHERE_DONE, WHERE_DONE_LABELS, type ReworkView } from '../types';

// Rework order panel on the order page (Puja 30-11-2026): basis mail, items, operation, where, target,
// status; returned-material receipt; cost of rework (booked against the parent PO). Production entry,
// inspection call and dispatch use the order's normal tabs (the returned items are the order's BOM marks).

const box = 'rounded-xl border border-violet-200 bg-violet-50/40 p-4';
const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

export function ReworkPanel({ orderId, role, onChanged }: { orderId: number; role: string; onChanged: () => void }) {
  const [rw, setRw] = useState<ReworkView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await getReworkAction(orderId);
    if (r.success) setRw(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);
  const shop = can(role, 'orders.edit') || hasAnyRole(role, ['Production']);
  const money = can(role, 'money.view');
  const editor = can(role, 'orders.edit');
  const done = async (p: Promise<{ success: boolean; error?: string }>) => {
    setError('');
    const r = await p;
    if (!r.success) return setError(r.error ?? 'Failed');
    await load();
    onChanged();
  };
  if (!rw) return error ? <FormError error={error} /> : null;
  return (
    <section className={box} aria-label="Rework order">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded bg-violet-600 px-2 py-0.5 text-xs font-bold text-white">Rework</span>
        {isFactoryLogin(role) ? (
          // Rule 241 (Puja 11-12-2026): Factory / QC login – the parent by its works order no., never the client PO.
          <h2 className="text-sm font-semibold text-slate-900">
            {maskOrderRefs(rw.reworkNo, { poNumber: rw.parent.poNumber }, rw.parent.id) /* party-ok: masked */} against{' '}
            <a className="text-blue-700 underline" href={factoryOrderHref(rw.parent.id)}>{worksOrderNo(rw.parent.id)}</a>
          </h2>
        ) : (
          <h2 className="text-sm font-semibold text-slate-900">
            {rw.reworkNo} against PO{' '}
            <a className="text-blue-700 underline" href={`/orders/${rw.parent.id}`}>{rw.parent.poNumber /* party-ok: office logins */}</a> dt {rw.parent.poDate}
          </h2>
        )}
        <span className="text-xs text-slate-600">· no billing (Rs 0) · cost booked against the parent PO</span>
      </div>
      <p className="text-sm text-slate-900"><b>Reason:</b> {rw.reason}</p>
      <p className="mt-1 text-xs text-slate-700">
        <b>Basis mail:</b>{' '}
        {rw.basis.documentId ? (
          <>
            {rw.basis.url ? <a className="text-blue-700 underline" href={rw.basis.url}>{rw.basis.subject ?? rw.basis.fileName}</a> : (rw.basis.subject ?? rw.basis.fileName)}
            {rw.basis.from ? ` – from ${rw.basis.from}` : ''}
            {rw.basis.mailDate ? ` (${rw.basis.mailDate.slice(0, 10)})` : ''} · {rw.basis.kind === 'MAIL_ARCHIVE' ? `mail archive thread ${rw.basis.threadId}` : 'uploaded'} · under PO documents
          </>
        ) : (
          <span className="rounded bg-amber-100 px-1.5 font-semibold text-amber-800">Basis mail to be attached</span>
        )}
      </p>
      {editor && <BasisAttach reworkId={rw.id} onDone={(p) => void done(p)} />}
      <table className="mt-2 w-full text-sm">
        <thead className="text-left text-[11px] text-slate-600">
          <tr>
            <th>Mark</th>
            <th>Item returned</th>
            <th className="text-right">Nos</th>
            <th className="text-right">Kg each</th>
            <th className="text-right">Weight (MT)</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {rw.items.map((i) => (
            <tr key={i.markNo} className="border-t border-violet-100">
              <td className="font-semibold">{i.markNo}</td>
              <td>{i.item}</td>
              <td className="text-right tabular-nums">{i.nos.toLocaleString('en-IN')}</td>
              <td className="text-right tabular-nums">{i.kgEach ?? '–'}</td>
              <td className="text-right tabular-nums">{(i.kg / 1000).toFixed(3)}</td>
              <td className="text-xs">{i.note}</td>
            </tr>
          ))}
          <tr className="border-t border-violet-200 font-semibold">
            <td colSpan={4}>Total (received so far {(rw.receivedKg / 1000).toFixed(3)} MT)</td>
            <td className="text-right tabular-nums">{((rw.totalWtKg ?? 0) / 1000).toFixed(3)}</td>
            <td />
          </tr>
        </tbody>
      </table>
      <Fields rw={rw} canEdit={shop} onSave={(input) => void done(updateReworkAction(rw.id, input))} />
      <Receipts rw={rw} canEdit={shop} onAdd={(input) => void done(addReworkReceiptAction(rw.id, input))} />
      {money && <Costs rw={rw} canEdit={editor} onAdd={(input) => void done(addReworkCostAction(rw.id, input))} onDelete={(id) => void done(deleteReworkCostAction(id))} />}
      <p className="mt-2 text-[11px] text-slate-600">
        Production entry (rework operation), inspection call and dispatch: use the Production, Inspection / MC and Dispatch tabs – the returned items are this order&apos;s BOM marks ({rw.items.map((i) => i.markNo).join(', ')}).
      </p>
      <FormError error={error} />
    </section>
  );
}

function Fields({ rw, canEdit, onSave }: { rw: ReworkView; canEdit: boolean; onSave: (i: Record<string, string>) => void }) {
  const init = reworkStagesOf(rw.operation);
  const [stages, setStages] = useState<string[]>(init.stages);
  const [f, setF] = useState({ operation: init.detail, whereDone: rw.whereDone as string, whereNote: rw.whereNote ?? '', jobWorker: rw.jobWorker ?? '', targetDate: rw.targetDate ?? '', status: rw.status as string, statusNote: rw.statusNote ?? '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
      {/* Stages required (user 05-12-2026: multiple selection). */}
      <div className="col-span-2 md:col-span-4">
        <span className={labelCls}>Stages required</span>
        <div className="mt-1 flex flex-wrap gap-1">
          {REWORK_STAGES.map((s) => (
            <label key={s.key} title={s.hint} className={`flex items-center gap-1 rounded border px-2 py-0.5 text-xs ${stages.includes(s.key) ? 'border-violet-600 bg-violet-50 font-semibold' : 'border-slate-200'}`}>
              <input type="checkbox" disabled={!canEdit} checked={stages.includes(s.key)} onChange={(e) => setStages((x) => (e.target.checked ? [...x, s.key] : x.filter((k) => k !== s.key)))} />
              {s.label}
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-op">Details</label>
        <input id="rwf-op" disabled={!canEdit} className={fieldCls} value={f.operation} onChange={set('operation')} />
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-where">Where</label>
        <select id="rwf-where" disabled={!canEdit} className={fieldCls} value={f.whereDone} onChange={set('whereDone')}>
          {WHERE_DONE.map((w) => <option key={w} value={w}>{WHERE_DONE_LABELS[w]}</option>)}
        </select>
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-wn">Where – note</label>
        <input id="rwf-wn" disabled={!canEdit} className={fieldCls} value={f.whereNote} onChange={set('whereNote')} />
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-jw">Job worker</label>
        <input id="rwf-jw" disabled={!canEdit} className={fieldCls} value={f.jobWorker} onChange={set('jobWorker')} />
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-t">Target date</label>
        <input id="rwf-t" type="date" disabled={!canEdit} className={fieldCls} value={f.targetDate} onChange={set('targetDate')} />
      </div>
      <div>
        <label className={labelCls} htmlFor="rwf-s">Status</label>
        <select id="rwf-s" disabled={!canEdit} className={fieldCls} value={f.status} onChange={set('status')}>
          {REWORK_STATUSES.map((s) => <option key={s} value={s}>{REWORK_STATUS_LABELS[s]}</option>)}
        </select>
      </div>
      <div className="col-span-2">
        <label className={labelCls} htmlFor="rwf-sn">Status note</label>
        <input id="rwf-sn" disabled={!canEdit} className={fieldCls} value={f.statusNote} onChange={set('statusNote')} />
      </div>
      {canEdit && (
        <div className="col-span-2 md:col-span-4">
          <Button size="sm" onClick={() => onSave({ ...f, operation: reworkOperationText(stages, f.operation) })}>Save rework details</Button>
        </div>
      )}
    </div>
  );
}

function Receipts({ rw, canEdit, onAdd }: { rw: ReworkView; canEdit: boolean; onAdd: (i: Record<string, unknown>) => void }) {
  const [date, setDate] = useState(today());
  const [challanNo, setChallanNo] = useState('');
  const [nos, setNos] = useState<Record<string, string>>({});
  return (
    <div className="mt-3">
      <h3 className="text-xs font-bold text-slate-800">Returned material received (material receipt)</h3>
      {rw.receipts.length === 0 ? (
        <p className="text-xs text-slate-600">Nothing received yet.</p>
      ) : (
        <ul className="text-xs text-slate-800">
          {rw.receipts.map((r) => (
            <li key={r.id}>
              {r.date} · challan {r.challanNo ?? '–'} · {r.items.map((i) => `${i.markNo} ${i.nos} nos`).join(', ')} · {r.wtKg ?? '–'} kg · by {r.by}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <input type="date" aria-label="Receipt date" className={`${fieldCls} w-40 py-1`} value={date} onChange={(e) => setDate(e.target.value)} />
          <input aria-label="Challan no" placeholder="Client challan no" className={`${fieldCls} w-40 py-1`} value={challanNo} onChange={(e) => setChallanNo(e.target.value)} />
          {rw.items.map((i) => (
            <input key={i.markNo} aria-label={`${i.markNo} nos`} placeholder={`${i.markNo} nos`} className={`${fieldCls} w-28 py-1`} value={nos[i.markNo] ?? ''} onChange={(e) => setNos({ ...nos, [i.markNo]: e.target.value })} />
          ))}
          <Button size="sm" variant="outline" onClick={() => onAdd({ date, challanNo, items: rw.items.map((i) => ({ markNo: i.markNo, nos: nos[i.markNo] ?? '' })) })}>
            Record receipt
          </Button>
        </div>
      )}
    </div>
  );
}

function Costs({ rw, canEdit, onAdd, onDelete }: { rw: ReworkView; canEdit: boolean; onAdd: (i: Record<string, unknown>) => void; onDelete: (id: number) => void }) {
  const [kind, setKind] = useState<string>('JOB_WORK');
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  return (
    <div className="mt-3">
      <h3 className="text-xs font-bold text-slate-800">Cost of rework – booked against PO {rw.parent.poNumber /* party-ok: cost block = money view only, never a factory login */} (total Rs {inr(rw.costTotal)})</h3>
      <ul className="text-xs text-slate-800">
        {rw.costs.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            {c.date} · {REWORK_COST_LABELS[c.kind] ?? c.kind} · Rs {inr(c.amount)} {c.ref ? `· ${c.ref}` : ''} · by {c.by}
            {canEdit && (
              <button type="button" aria-label="Delete cost" className="text-slate-500" onClick={() => window.confirm('Delete this cost entry?') && onDelete(c.id)}>
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <select aria-label="Cost kind" className={`${fieldCls} w-56 py-1`} value={kind} onChange={(e) => setKind(e.target.value)}>
            {REWORK_COST_KINDS.map((k) => <option key={k} value={k}>{REWORK_COST_LABELS[k]}</option>)}
          </select>
          <input type="date" aria-label="Cost date" className={`${fieldCls} w-40 py-1`} value={date} onChange={(e) => setDate(e.target.value)} />
          <input aria-label="Amount Rs" placeholder="Amount Rs" className={`${fieldCls} w-32 py-1`} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input aria-label="Bill / challan ref" placeholder="Bill / LR ref" className={`${fieldCls} w-40 py-1`} value={ref} onChange={(e) => setRef(e.target.value)} />
          <Button size="sm" variant="outline" onClick={() => onAdd({ kind, date, amount, ref })}>Add cost</Button>
        </div>
      )}
    </div>
  );
}

function BasisAttach({ reworkId, onDone }: { reworkId: number; onDone: (p: Promise<{ success: boolean; error?: string }>) => void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [q, setQ] = useState('');
  const [mails, setMails] = useState<{ threadId: string; date: string | null; sender: string | null; subject: string | null }[]>([]);
  const [err, setErr] = useState('');
  if (!open)
    return (
      <button type="button" className="text-[11px] font-semibold text-blue-700 underline" onClick={() => setOpen(true)}>
        Attach / replace basis mail
      </button>
    );
  const send = (threadId?: string) => {
    const fd = new FormData();
    if (file) fd.set('file', file);
    else if (threadId) fd.set('threadId', threadId);
    onDone(attachReworkBasisAction(reworkId, fd));
    setOpen(false);
  };
  return (
    <div className="mt-1 rounded border border-slate-200 bg-white p-2 text-xs">
      <input type="file" accept=".eml,.msg,.pdf,.txt" aria-label="Upload the mail" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Button size="sm" variant="outline" disabled={!file} onClick={() => send()}>Upload</Button>
      <div className="mt-1 flex gap-2">
        <input className={`${fieldCls} py-1`} placeholder="Search the mail archive" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            const r = await searchBasisMailsAction(q);
            if (r.success) setMails(r.data);
            else setErr(r.error);
          }}
        >
          Search
        </Button>
      </div>
      <FormError error={err} />
      <ul>
        {mails.map((m) => (
          <li key={m.threadId}>
            <button type="button" className="text-left hover:underline" onClick={() => send(m.threadId)}>
              {m.date} · {m.sender} · <b>{m.subject}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** On a parent order: its rework orders. */
export function ParentReworks({ orderId, role }: { orderId: number; role: string }) {
  const [rows, setRows] = useState<{ orderId: number; reworkNo: string; status: string; reason: string; totalWtKg: number | null; cost: number }[]>([]);
  useEffect(() => {
    void reworksOfParentAction(orderId).then((r) => r.success && setRows(r.data));
  }, [orderId]);
  if (!rows.length) return null;
  const money = can(role, 'money.view');
  const factory = isFactoryLogin(role);
  return (
    <div className="rounded-lg border border-violet-200 bg-violet-50/40 px-3 py-2 text-xs text-slate-800">
      <b>{factory ? 'Rework orders of this works order:' : 'Rework orders of this PO:'}</b>{' '}
      {rows.map((r, i) => (
        <span key={r.orderId}>
          {i ? '; ' : ''}
          {/* Rule 241: "RW-<parent PO>-n" shown as "RW-WO-<parent>-n" to a Factory / QC login. */}
          <a className="font-semibold text-blue-700 underline" href={`/orders/${r.orderId}`}>{factory ? r.reworkNo.replace(/^RW-.*-(\d+)$/, `RW-${worksOrderNo(orderId)}-$1`) : r.reworkNo}</a> ({REWORK_STATUS_LABELS[r.status as keyof typeof REWORK_STATUS_LABELS] ?? r.status}, {((r.totalWtKg ?? 0) / 1000).toFixed(3)} MT{money ? `, cost Rs ${inr(r.cost)} booked here` : ''})
        </span>
      ))}
    </div>
  );
}
