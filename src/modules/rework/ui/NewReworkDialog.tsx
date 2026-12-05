'use client';

import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { createReworkAction, searchBasisMailsAction, searchParentOrdersAction } from '@/app/actions/rework';
import { REWORK_STAGES, REWORK_STATUSES, REWORK_STATUS_LABELS, WHERE_DONE, WHERE_DONE_LABELS, reworkOperationText } from '../types';

// Orders → Add rework order (Puja 30-11-2026): against an existing parent order; the basis is the
// client's return / rejection mail (upload .eml / .pdf, or link a mail from the archive). Rs 0 billing.

type Parent = { id: number; poNumber: string; poDate: string; client: string | null; state: string | null; project: string | null; docketNo: string | null; cancelled: boolean };
type Mail = { threadId: string; date: string | null; sender: string | null; subject: string | null; msgCount: number };
type Line = { markNo: string; item: string; nos: string; kgEach: string; note: string };

const blank: Line = { markNo: '', item: '', nos: '', kgEach: '', note: '' };

export function NewReworkDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orderId: number) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Parent[]>([]);
  const [parent, setParent] = useState<Parent | null>(null);
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<Line[]>([{ ...blank }]);
  // Stages needed (user 05-12-2026: multiple selection instead of free text) + optional detail.
  const [stages, setStages] = useState<string[]>([]);
  const [operation, setOperation] = useState('');
  const [whereDone, setWhereDone] = useState('TO_CONFIRM');
  const [whereNote, setWhereNote] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [status, setStatus] = useState('AWAITING_RETURN');
  const [statusNote, setStatusNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [mq, setMq] = useState('');
  const [mails, setMails] = useState<Mail[]>([]);
  const [mail, setMail] = useState<Mail | null>(null);
  const [mailErr, setMailErr] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (parent) return;
    const t = setTimeout(async () => {
      const r = await searchParentOrdersAction(q);
      if (r.success) setHits(r.data);
    }, 250);
    return () => clearTimeout(t);
  }, [q, parent]);

  const findMails = async () => {
    setMailErr('');
    const r = await searchBasisMailsAction(mq);
    if (r.success) setMails(r.data);
    else setMailErr(r.error);
  };

  const kgOf = (l: Line) => (Number(l.nos) > 0 && Number(l.kgEach) > 0 ? Math.round(Number(l.nos) * Number(l.kgEach) * 1000) / 1000 : 0);
  const total = lines.reduce((a, l) => a + kgOf(l), 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parent) return setError('Choose the parent order (the original PO).');
    if (!stages.length) return setError('Tick the stages the rework needs.');
    setSaving(true);
    setError('');
    const fd = new FormData();
    fd.set('parentOrderId', String(parent.id));
    fd.set('reason', reason);
    fd.set('items', JSON.stringify(lines));
    fd.set('operation', reworkOperationText(stages, operation));
    fd.set('whereDone', whereDone);
    fd.set('whereNote', whereNote);
    fd.set('targetDate', targetDate);
    fd.set('status', status);
    fd.set('statusNote', statusNote);
    if (file) fd.set('file', file);
    else if (mail) fd.set('threadId', mail.threadId);
    const r = await createReworkAction(fd);
    setSaving(false);
    if (r.success) onCreated(r.data.orderId);
    else setError(r.error);
  };

  return (
    <Modal title="New rework order" onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label className={labelCls} htmlFor="rw-parent">Parent order (original PO)</label>
          {parent ? (
            <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
              <span>
                <strong>{parent.poNumber}</strong> dt {parent.poDate} · {parent.client} {parent.state || parent.project ? `(${[parent.state, parent.project].filter(Boolean).join(' – ')})` : ''} · docket {parent.docketNo ?? '–'}
              </span>
              <button type="button" className="text-xs font-bold text-blue-700 hover:underline" onClick={() => setParent(null)}>Change</button>
            </div>
          ) : (
            <>
              <input id="rw-parent" className={fieldCls} placeholder="PO no, client, project or docket" value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200" aria-label="Matching orders">
                {hits.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">No orders found</li>}
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => setParent(h)} className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                      <strong>{h.poNumber}</strong> dt {h.poDate} · {h.client} {h.project ? `· ${h.project}` : ''}
                      {h.cancelled && <span className="ml-2 rounded bg-rose-100 px-1.5 text-[10px] font-bold text-rose-800">cancelled</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="rw-reason">Reason for rework (from the client mail)</label>
          <textarea id="rw-reason" required rows={2} maxLength={2000} className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <div>
          <span className={labelCls}>Items and qty returned</span>
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] text-slate-600">
              <tr>
                <th className="pr-1">Mark</th>
                <th className="pr-1">Item</th>
                <th className="pr-1">Nos</th>
                <th className="pr-1">Kg each</th>
                <th className="pr-1">Kg</th>
                <th className="pr-1">Note (e.g. with 3 nuts each)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  {(['markNo', 'item', 'nos', 'kgEach'] as const).map((k) => (
                    <td key={k} className="pr-1">
                      <input aria-label={k} className={`${fieldCls} py-1`} value={l[k]} placeholder={k === 'markNo' ? 'auto' : ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                    </td>
                  ))}
                  <td className="pr-1 tabular-nums text-xs">{kgOf(l) || '–'}</td>
                  <td className="pr-1">
                    <input aria-label="note" className={`${fieldCls} py-1`} value={l.note} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                  </td>
                  <td>
                    <button type="button" aria-label="Remove line" className="p-1 text-slate-500" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ ...blank }])}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-1 flex items-center justify-between text-xs">
            <button type="button" className="flex items-center gap-1 font-bold text-blue-700" onClick={() => setLines([...lines, { ...blank }])}>
              <Plus className="h-3 w-3" /> Add item
            </button>
            <span>Total weight: <b>{(total / 1000).toFixed(3)} MT</b></span>
          </div>
        </div>
        <div>
          <span className={labelCls}>Stages required for the rework *</span>
          <div className="mt-1 grid grid-cols-2 gap-1 sm:grid-cols-4">
            {REWORK_STAGES.map((s) => (
              <label key={s.key} className={`flex cursor-pointer items-start gap-1.5 rounded border px-2 py-1 text-xs ${stages.includes(s.key) ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
                <input type="checkbox" className="mt-0.5" checked={stages.includes(s.key)} onChange={(e) => setStages((x) => (e.target.checked ? [...x, s.key] : x.filter((k) => k !== s.key)))} />
                <span><b>{s.label}</b>{s.hint && <span className="block text-[10px] text-slate-500">{s.hint}</span>}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="rw-op">Details (optional)</label>
            <input id="rw-op" className={fieldCls} placeholder="e.g. re-threading to M16 x 2" value={operation} onChange={(e) => setOperation(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rw-where">Where done</label>
            <select id="rw-where" className={fieldCls} value={whereDone} onChange={(e) => setWhereDone(e.target.value)}>
              {WHERE_DONE.map((w) => <option key={w} value={w}>{WHERE_DONE_LABELS[w]}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="rw-wnote">Where – note / job worker</label>
            <input id="rw-wnote" className={fieldCls} value={whereNote} onChange={(e) => setWhereNote(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rw-target">Target date</label>
            <input id="rw-target" type="date" className={fieldCls} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rw-status">Status</label>
            <select id="rw-status" className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value)}>
              {REWORK_STATUSES.map((s) => <option key={s} value={s}>{REWORK_STATUS_LABELS[s]}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="rw-snote">Status note</label>
            <input id="rw-snote" className={fieldCls} value={statusNote} onChange={(e) => setStatusNote(e.target.value)} />
          </div>
        </div>
        <fieldset className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-700">Basis document – the client&apos;s return / rejection mail (instead of a PO copy)</legend>
          <input type="file" accept=".eml,.msg,.pdf,.txt" aria-label="Upload the mail" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
          <p className="my-1 text-[11px] text-slate-500">or link a mail from the archive:</p>
          <div className="flex gap-2">
            <input className={fieldCls} placeholder="Subject words, e.g. Thread Mismatch" value={mq} onChange={(e) => setMq(e.target.value)} />
            <Button type="button" variant="outline" onClick={() => void findMails()}>Search</Button>
          </div>
          <FormError error={mailErr} />
          {mail ? (
            <p className="mt-1 text-xs">Linked: <b>{mail.subject}</b> ({mail.date}) <button type="button" className="ml-1 text-blue-700 underline" onClick={() => setMail(null)}>remove</button></p>
          ) : (
            mails.length > 0 && (
              <ul className="mt-1 max-h-40 overflow-y-auto rounded border border-slate-200 text-xs">
                {mails.map((m) => (
                  <li key={m.threadId}>
                    <button type="button" className="w-full px-2 py-1 text-left hover:bg-slate-50" onClick={() => setMail(m)}>
                      {m.date} · {m.sender} · <b>{m.subject}</b> ({m.msgCount} msg)
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}
          {!file && !mail && <p className="mt-1 text-[11px] text-amber-700">No basis yet: the order is saved with &quot;basis mail to be attached&quot;.</p>}
        </fieldset>
        <p className="text-[11px] text-slate-500">No billing (Rs 0). The cost of rework (job work, transport both ways) is entered on the rework order and booked against the parent PO&apos;s profit.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create rework order'}</Button>
        </div>
      </form>
    </Modal>
  );
}
