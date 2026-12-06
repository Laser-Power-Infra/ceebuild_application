'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, FilePlus2, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import {
  approveQapAction,
  createQapRevisionAction,
  generateQapAction,
  getOrderQapAction,
  markQapSentAction,
  recordQapCommentsAction,
  saveQapOverridesAction,
  setQapClientFormatAction,
  updateQapCheckpointAction,
  addQapCheckpointFileAction,
  removeQapCheckpointFileAction,
  uploadQapRevisionCopyAction,
} from '@/app/actions/qap';
import { can } from '@/lib/auth/permissions';
import { uploadQaFile } from '@/modules/qa/ui/QaComplianceTab';
import { OVERRIDE_KEYS, type QapRecord } from '@/lib/qap/fill';
import { EDITABLE_STATUSES, QAP_STATUS_LABEL, type QapStatus } from '@/lib/qap/rules';
import type { OrderQapView } from '../server/service';

type Result = { success: boolean; error?: string };
type Checkpoint = OrderQapView['checkpoints'][number];
const today = () => new Date().toISOString().slice(0, 10);
const fileHref = (key: string) => `/api/qa/file?key=${encodeURIComponent(key)}`;

/** File picker that uploads to S3 (qa-records/) and hands the key on. */
function UploadButton({ label, onFile }: { label: string; onFile: (f: { key: string; name: string }) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      {label}
      <input
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try {
            await onFile(await uploadQaFile(f));
          } catch (err) {
            window.alert(err instanceof Error ? err.message : 'Upload failed');
          }
          setBusy(false);
        }}
      />
    </label>
  );
}

const STATUS_CLS: Record<QapStatus, string> = {
  DRAFT: 'bg-rose-100 text-rose-700',
  INTERNAL_REVIEW: 'bg-amber-100 text-amber-800',
  SENT: 'bg-blue-100 text-blue-700',
  COMMENTS_RECEIVED: 'bg-orange-100 text-orange-800',
  REVISED: 'bg-violet-100 text-violet-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
};

/** The editable part of the record, as pretty JSON for the admin form. */
function editableJson(r: QapRecord) {
  return JSON.stringify(Object.fromEntries(OVERRIDE_KEYS.map((k) => [k, r[k]])), null, 2);
}

/** Order page "QAP" tab: generate / send / comments / revise / approve, and the H/W checkpoints. */
export function QapTab({ orderId, role }: { orderId: number; role: string }) {
  const isAdmin = isAdminRole(role);
  const [view, setView] = useState<OrderQapView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'sent' | 'comments' | 'revision' | 'approve' | 'fill' | null>(null);
  const [f, setF] = useState({ date: today(), text: '' });
  const [fillText, setFillText] = useState('');
  const [cf, setCf] = useState({ flag: false, note: '' });

  const load = useCallback(async () => {
    const r = await getOrderQapAction(orderId);
    if (!r.success) return setError(r.error);
    setView(r.data);
    setCf({ flag: r.data.qap?.clientFormat ?? false, note: r.data.qap?.clientFormatNote ?? '' });
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<Result>, close = true) => {
    setBusy(true);
    setError('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    if (close) setModal(null);
    await load();
  };
  const open = (m: typeof modal) => {
    setError('');
    setF({ date: today(), text: '' });
    if (m === 'fill' && view) setFillText(editableJson(view.record));
    setModal(m);
  };

  if (!view) return <p className="p-4 text-sm text-slate-500">{error || 'Loading QAP...'}</p>;
  const q = view.qap;
  const status = q?.status;
  const editable = !q || EDITABLE_STATUSES.includes(q.status);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="mr-auto">
          <p className="text-xs font-bold text-slate-500">Quality Assurance Plan · template {view.template}</p>
          {q ? (
            <p className="text-lg font-semibold text-slate-900">
              {q.qapNo} · Rev. {q.rev}{' '}
              <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLS[q.status]}`}>{QAP_STATUS_LABEL[q.status]}</span>
            </p>
          ) : (
            <p className="text-sm text-slate-600">No QAP yet. Generate makes Rev. 0 from the order, its PO lines and the latest correct BOM.</p>
          )}
        </div>
        {q && (
          <a href={`/api/orders/${orderId}/qap/pdf`} target="_blank" rel="noreferrer">
            <Button variant="outline">
              <Download /> Download PDF
            </Button>
          </a>
        )}
        {isAdmin && editable && (
          <Button disabled={busy} onClick={() => run(() => generateQapAction(orderId), false)}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} {q ? 'Regenerate QAP' : 'Generate QAP'}
          </Button>
        )}
        {isAdmin && q && editable && (
          <Button variant="outline" onClick={() => open('fill')}>
            Edit fill values
          </Button>
        )}
        {isAdmin && (status === 'INTERNAL_REVIEW' || status === 'REVISED') && (
          <Button variant="outline" onClick={() => open('sent')}>
            <Send /> Mark as sent
          </Button>
        )}
        {isAdmin && (status === 'SENT' || status === 'COMMENTS_RECEIVED') && (
          <>
            <Button variant="outline" onClick={() => open('comments')}>
              <MessageSquare /> Record client comments
            </Button>
            <Button variant="outline" onClick={() => open('approve')}>
              <CheckCircle2 /> Approve
            </Button>
          </>
        )}
        {isAdmin && (status === 'SENT' || status === 'COMMENTS_RECEIVED' || status === 'APPROVED') && (
          <Button variant="outline" onClick={() => open('revision')}>
            <FilePlus2 /> Create new revision
          </Button>
        )}
      </div>

      <FormError error={modal ? '' : error} />

      {view.missing.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-bold">The QAP stays DRAFT until these have a value ({view.missing.length}):</p>
          <p className="mt-1">{view.missing.join(' · ')}</p>
          <p className="mt-1 text-xs">Fill them on the order (PO details, BOM) or with “Edit fill values”, then Regenerate.</p>
        </div>
      )}

      {q && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <label className="flex items-center gap-2 font-semibold text-slate-700">
            <input type="checkbox" disabled={!isAdmin} checked={cf.flag} onChange={(e) => setCf({ ...cf, flag: e.target.checked })} />
            Purchaser wants its own QAP format
          </label>
          <input className={`${fieldCls} max-w-md`} disabled={!isAdmin} placeholder="Note (format name, who asked)" value={cf.note} onChange={(e) => setCf({ ...cf, note: e.target.value })} />
          {isAdmin && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() =>
                run(async () => {
                  const r = await setQapClientFormatAction(orderId, cf.flag, cf.note);
                  // The "QAP format" point of the printed QAP follows the flag.
                  return r.success && editable ? generateQapAction(orderId) : r;
                }, false)
              }>
              Save
            </Button>
          )}
        </div>
      )}

      {q && <Checkpoints rows={view.checkpoints} isAdmin={isAdmin} canUpload={can(role, 'qa.edit')} onSaved={load} />}

      {view.revisions.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <p className="px-4 pt-3 text-xs font-bold text-slate-500">Revisions</p>
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                {['Rev.', 'Status', 'Change', 'Made', 'Sent', 'Comments', 'Approved', 'PDF', 'Signed / stamped copy', 'Client-approved copy'].map((h) => (
                  <th key={h} className="px-4 py-2 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.revisions.map((r) => (
                <tr key={r.rev} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2 font-semibold">{r.rev}</td>
                  <td className="px-4 py-2">{QAP_STATUS_LABEL[r.status as QapStatus] ?? r.status}</td>
                  <td className="max-w-xs px-4 py-2">
                    {r.changeNote}
                    {r.issuedRef && <div className="text-xs font-semibold text-slate-500">Issued as {r.issuedRef}</div>}
                  </td>
                  <td className="px-4 py-2 text-xs">{r.createdAt.slice(0, 10)} · {r.createdByName ?? '–'}</td>
                  <td className="px-4 py-2 text-xs">{r.sentDate ? `${r.sentDate} · ${r.sentTo ?? ''}` : '–'}</td>
                  <td className="max-w-xs px-4 py-2 text-xs">{r.comments ? `${r.commentsDate}: ${r.comments}` : '–'}</td>
                  <td className="px-4 py-2 text-xs">{r.approvedDate ?? '–'}</td>
                  <td className="px-4 py-2">
                    <a className="text-blue-700 hover:underline" href={`/api/orders/${orderId}/qap/pdf?rev=${r.rev}`} target="_blank" rel="noreferrer">
                      PDF
                    </a>
                  </td>
                  <td className="px-4 py-2 text-xs">
                    {r.signedCopyKey ? (
                      <a className="text-blue-700 hover:underline" href={fileHref(r.signedCopyKey)} target="_blank" rel="noreferrer">{r.signedCopyName ?? 'Signed copy'}</a>
                    ) : (
                      <span className="text-slate-400">–</span>
                    )}
                    {isAdmin && (
                      <div className="mt-1">
                        <UploadButton
                          label={r.signedCopyKey ? 'Replace' : 'Upload'}
                          onFile={async (f) => {
                            const res = await uploadQapRevisionCopyAction(orderId, { rev: r.rev, kind: 'SIGNED', ...f });
                            if (!res.success) window.alert(res.error);
                            await load();
                          }}
                        />
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2 text-xs">
                    {r.clientCopyKey ? (
                      <a className="font-semibold text-emerald-700 hover:underline" href={fileHref(r.clientCopyKey)} target="_blank" rel="noreferrer">{r.clientCopyName ?? 'Client-approved copy'}</a>
                    ) : (
                      <span className="text-slate-400">–</span>
                    )}
                    {isAdmin && (
                      <div className="mt-1">
                        <UploadButton
                          label={r.clientCopyKey ? 'Replace' : 'Upload'}
                          onFile={async (f) => {
                            const ref = window.prompt('Client approval ref. (letter / mail no.) – blank = the file name', '') ?? '';
                            const res = await uploadQapRevisionCopyAction(orderId, { rev: r.rev, kind: 'CLIENT', ...f, approvalRef: ref });
                            if (!res.success) window.alert(res.error);
                            await load();
                          }}
                        />
                        <div className="mt-0.5 text-[10px] text-slate-500">Sets Approved + approval register</div>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal === 'sent' && (
        <Modal title="Mark QAP as sent to purchaser" onClose={() => setModal(null)}>
          <div className="grid gap-3">
            <label className={labelCls}>
              Sent on
              <input type="date" className={fieldCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </label>
            <label className={labelCls}>
              Recipients
              <input className={fieldCls} value={f.text} placeholder="Names / e-mail ids" onChange={(e) => setF({ ...f, text: e.target.value })} />
            </label>
            <FormError error={error} />
            <Button disabled={busy} onClick={() => run(() => markQapSentAction(orderId, { date: f.date, to: f.text }))}>Save</Button>
          </div>
        </Modal>
      )}
      {modal === 'comments' && (
        <Modal title="Record client comments" onClose={() => setModal(null)}>
          <div className="grid gap-3">
            <label className={labelCls}>
              Received on
              <input type="date" className={fieldCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </label>
            <label className={labelCls}>
              Comments
              <textarea rows={6} className={fieldCls} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
            </label>
            <FormError error={error} />
            <Button disabled={busy} onClick={() => run(() => recordQapCommentsAction(orderId, { date: f.date, comments: f.text }))}>Save</Button>
          </div>
        </Modal>
      )}
      {modal === 'revision' && (
        <Modal title={`Create Rev. ${(q?.rev ?? 0) + 1}`} onClose={() => setModal(null)}>
          <div className="grid gap-3">
            <p className="text-xs text-slate-600">The new revision is made from the current order data and fill values, with this note in the revision history.</p>
            <label className={labelCls}>
              Change note (one line)
              <input className={fieldCls} maxLength={300} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
            </label>
            <FormError error={error} />
            <Button disabled={busy} onClick={() => run(() => createQapRevisionAction(orderId, f.text))}>Create revision</Button>
          </div>
        </Modal>
      )}
      {modal === 'approve' && (
        <Modal title={`Approve Rev. ${q?.rev}`} onClose={() => setModal(null)}>
          <div className="grid gap-3">
            <label className={labelCls}>
              Approved on
              <input type="date" className={fieldCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </label>
            <FormError error={error} />
            <Button disabled={busy} onClick={() => run(() => approveQapAction(orderId, f.date))}>Approve</Button>
          </div>
        </Modal>
      )}
      {modal === 'fill' && (
        <Modal title="QAP fill values and narrative" onClose={() => setModal(null)} wide>
          <div className="grid gap-3">
            <p className="text-xs text-slate-600">
              Pre-filled with the values read from the order. Only what you change is kept as an override; a blank value stays missing. Flags
              has_pipes / has_foundation_bolts / has_jb_post (yes / no) print the matching QAP rows.
            </p>
            <textarea rows={24} spellCheck={false} className={`${fieldCls} font-mono text-xs`} value={fillText} onChange={(e) => setFillText(e.target.value)} />
            <FormError error={error} />
            <Button
              disabled={busy}
              onClick={() => {
                let parsed: unknown;
                try {
                  parsed = JSON.parse(fillText);
                } catch {
                  return setError('Not valid JSON. Check quotes and commas.');
                }
                void run(async () => {
                  const r = await saveQapOverridesAction(orderId, parsed);
                  return r.success ? generateQapAction(orderId) : r;
                });
              }}
            >
              Save and regenerate
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Checkpoints({ rows, isAdmin, canUpload, onSaved }: { rows: Checkpoint[]; isAdmin: boolean; canUpload: boolean; onSaved: () => Promise<void> }) {
  const [edit, setEdit] = useState<Checkpoint | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Checkpoint, v: string) => edit && setEdit({ ...edit, [k]: v || null });
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setError('');
    const r = await updateQapCheckpointAction(edit.id, edit);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setEdit(null);
    await onSaved();
  };
  const date = (k: 'plannedDate' | 'callDate' | 'responseDate' | 'releasedDate', label: string) => (
    <label className={labelCls}>
      {label}
      <input type="date" className={fieldCls} value={edit?.[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
    </label>
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <p className="px-4 pt-3 text-xs font-bold text-slate-500">
        Hold (H) and witness (W) points · only two holds block: the galvanising OUT challan until 4.1 (release for galvanizing), and dispatch and invoicing until 7.1 (dispatch clearance) is released with the DCC (F-08 record) on file. Missing tests / records are shown as TO BE ARRANGED on the QA records tab.
      </p>
      <table className="min-w-full text-sm">
        <thead className="text-left text-xs text-slate-500">
          <tr>
            {['Sl.', 'Type', 'Stage', 'Planned', 'Call raised', 'Client / TPI response', 'Released', 'Records', ''].map((h) => (
              <th key={h} className="px-3 py-2 font-bold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className={`border-t border-slate-100 align-top ${c.kind === 'H' ? 'bg-amber-50' : ''}`}>
              <td className="px-3 py-2 font-semibold">{c.sl}</td>
              <td className="px-3 py-2 text-xs">{c.kind === 'H' ? `Hold${c.holdName ? `: ${c.holdName}` : ''}` : `Witness (${c.code})`}</td>
              <td className="max-w-xs px-3 py-2">{c.title}</td>
              <td className="px-3 py-2 text-xs">{c.plannedDate ?? '–'}</td>
              <td className="px-3 py-2 text-xs">
                {c.callDate ?? '–'}
                {c.callStatus && <div className="text-[10px] font-semibold text-blue-700">Call {c.callStatus.toLowerCase()}</div>}
              </td>
              <td className="max-w-xs px-3 py-2 text-xs">
                {c.response ? `${c.responseDate ?? ''} ${c.response}` : '–'}
                {c.noticeLapsed && <span className="ml-1 rounded bg-orange-100 px-1.5 py-0.5 font-bold text-orange-800">notice lapsed</span>}
              </td>
              <td className="px-3 py-2 text-xs">{c.releasedDate ? <span className="font-bold text-emerald-700">{c.releasedDate}</span> : '–'}</td>
              <td className="max-w-xs px-3 py-2 text-xs">
                {c.files.map((f) => (
                  <div key={f.key} className="flex items-center gap-1">
                    <a className="text-blue-700 hover:underline" href={fileHref(f.key)} target="_blank" rel="noreferrer">{f.name}</a>
                    {isAdmin && (
                      <button
                        type="button"
                        className="text-[10px] text-rose-600 hover:underline"
                        onClick={async () => {
                          if (!window.confirm(`Remove ${f.name} from ${c.sl}?`)) return;
                          const res = await removeQapCheckpointFileAction(c.id, f.key);
                          if (!res.success) window.alert(res.error);
                          await onSaved();
                        }}
                      >
                        remove
                      </button>
                    )}
                  </div>
                ))}
                {c.recordsNote && <div className="text-slate-500">{c.recordsNote}</div>}
                {!c.files.length && !c.recordsNote && '–'}
                {canUpload && (
                  <div className="mt-1">
                    <UploadButton
                      label="+ file"
                      onFile={async (f) => {
                        const res = await addQapCheckpointFileAction(c.id, f);
                        if (!res.success) window.alert(res.error);
                        await onSaved();
                      }}
                    />
                  </div>
                )}
              </td>
              <td className="px-3 py-2">
                {isAdmin && (
                  <Button size="xs" variant="outline" onClick={() => setEdit(c)}>
                    Update
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Modal title={`${edit.sl} ${edit.title}`} onClose={() => setEdit(null)}>
          <div className="grid grid-cols-2 gap-3">
            {date('plannedDate', 'Planned date')}
            {date('callDate', 'Inspection call raised')}
            {date('responseDate', 'Response date')}
            {date('releasedDate', 'Released date')}
            <label className={`${labelCls} col-span-2`}>
              Client / TPI response
              <input className={fieldCls} value={edit.response ?? ''} onChange={(e) => set('response', e.target.value)} />
            </label>
            <label className={`${labelCls} col-span-2`}>
              Records note (files: "+ file" in the Records column)
              <input className={fieldCls} value={edit.recordsNote ?? ''} onChange={(e) => set('recordsNote', e.target.value)} />
            </label>
            <div className="col-span-2">
              <FormError error={error} />
            </div>
            <Button className="col-span-2" disabled={busy} onClick={save}>
              Save
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
