'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, DraftingCompass, MessageSquareWarning, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { APPROVAL_LABEL, AWAITING_APPROVAL_DAYS, type ApprovalStatus } from '@/lib/fabdrawing/approvalStatus';
import { approvalDrawingsAction, clientApprovalAction, clientCommentsAction, generateApprovalDrawingAction, submitApprovalDrawingAction } from '@/app/actions/drawingmap';
import { Badge, type Tone } from '@/modules/rm/ui/parts';
import type { ApprovalDrawingRow, ApprovalItemRow } from '../server/approvalDrawings';
import { DrawingLink } from './DrawingLink';

const TONE: Record<ApprovalStatus, Tone> = { DRAFT: 'slate', SUBMITTED: 'blue', APPROVED: 'green', COMMENTS: 'amber' };
const today = () => new Date().toISOString().slice(0, 10);

type Dialog = { kind: 'submit' | 'comments' | 'approved'; row: ApprovalDrawingRow; item: ApprovalItemRow } | null;

/**
 * "Drawings for approval": the GA drawing Ceebuild prepares from its BOM, per item / structure, and
 * submits to the client. Generate / regenerate (next revision), open, and track the client's approval.
 * The approved drawing itself is the client's signed copy, uploaded on "Approved" as the APPROVED file.
 * Admin / User act; other roles (Production) only view.
 */
export function ApprovalDrawingsPanel({ orderId, itemId, role, compact = false }: { orderId?: number; itemId?: number; role: string; compact?: boolean }) {
  const [items, setItems] = useState<ApprovalItemRow[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [history, setHistory] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const edit = can(role, 'drawings.approve');

  const load = useCallback(async () => {
    const r = await approvalDrawingsAction({ orderId, itemId });
    if (r.success) setItems(r.data);
    else setError(r.error);
  }, [orderId, itemId]);
  useEffect(() => {
    void load();
  }, [load]);

  const generate = async (itemKey?: string, onlyMissing = false) => {
    setBusy(itemKey ?? 'all');
    setError('');
    setMsg('');
    const r = await generateApprovalDrawingAction({ orderId, itemId, itemKey, onlyMissing });
    setBusy('');
    if (!r.success) return setError(r.error);
    const d = r.data.drawings;
    setMsg(
      d.length === 1
        ? `${d[0].drawingNo} ${d[0].revision} generated (draft – not submitted).`
        : `${d.length} drawing(s) for approval generated as drafts.${r.data.skipped.length ? ` Skipped: ${r.data.skipped.join('; ')}` : ''}`,
    );
    void load();
  };

  if (!items) return <p className="text-xs text-slate-500">{error || 'Loading drawings for approval…'}</p>;
  // Offer stage: only items with an item BOM can have a drawing for approval.
  if (itemId && !orderId && items.length === 0) return null;
  const missing = items.filter((i) => !i.current).length;
  const superseded = items.reduce((n, i) => n + i.history.length, 0);

  return (
    <div className={`flex flex-col gap-2 rounded-xl border border-slate-200 bg-white ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-bold text-slate-800`}>Drawings for approval</h3>
        <span className="text-[11px] text-slate-500">our GA drawing per item, submitted to the client – not the approved drawing</span>
        <div className="flex-1" />
        {superseded > 0 && (
          <label className="flex items-center gap-1 text-[11px] text-slate-600">
            <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /> Superseded ({superseded})
          </label>
        )}
        {edit && missing > 0 && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void generate(undefined, true)}>
            <DraftingCompass /> {busy === 'all' ? 'Generating…' : !orderId ? `Generate drawing for approval${items.length > 1 ? ` (${missing} structures)` : ''}` : `Generate ${missing === items.length ? 'all' : `missing (${missing})`}`}
          </Button>
        )}
      </div>
      <FormError error={error} />
      {msg && <p className="text-[11px] font-bold text-emerald-700">{msg}</p>}
      {items.length === 0 ? (
        <p className="text-[11px] text-slate-400">{orderId ? 'No BOM yet – the drawing is made from the order BOM.' : 'No item BOM yet – make the item BOM first.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
                <th className="py-1 pr-2">Item / structure</th>
                <th className="py-1 pr-2">Drawing for approval</th>
                <th className="py-1 pr-2">Rev</th>
                <th className="py-1 pr-2">Status</th>
                <th className="py-1 pr-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const c = it.current;
                return [
                  <tr key={it.itemKey} className="border-b border-slate-100 align-top">
                    <td className="py-1.5 pr-2">
                      <div className="font-medium text-slate-800">{it.label}</div>
                      <div className="text-[11px] text-slate-400">
                        {it.lines} line(s){it.clientDrawingRef ? ` · client drg ${it.clientDrawingRef}` : ''}
                      </div>
                    </td>
                    <td className="py-1.5 pr-2">{c ? <DrawingLink href={c.href} title="Open (signed in)">{c.drawingNo}</DrawingLink> : <span className="text-slate-400">not generated</span>}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{c?.revision ?? '–'}</td>
                    <td className="py-1.5 pr-2">
                      {c ? (
                        <div className="flex flex-col gap-0.5">
                          <Badge tone={c.daysWaiting !== null && c.daysWaiting > AWAITING_APPROVAL_DAYS ? 'red' : TONE[c.approvalStatus]}>{APPROVAL_LABEL[c.approvalStatus]}</Badge>
                          {c.approvalStatus === 'SUBMITTED' && (
                            <span className="text-[11px] text-slate-500">
                              to {c.submittedTo} on {c.submittedAt?.slice(0, 10)} · {c.daysWaiting} d
                            </span>
                          )}
                          {c.approvalStatus === 'APPROVED' && (
                            <span className="text-[11px] text-slate-500">
                              ref {c.clientApprovalRef} dt {c.clientApprovalDate}
                              {c.approvedHref && (
                                <>
                                  {' · '}
                                  <DrawingLink href={c.approvedHref} title="The client's signed approved copy">signed copy</DrawingLink>
                                </>
                              )}
                            </span>
                          )}
                          {c.remarks && <span className="text-[11px] text-amber-700">Remarks: {c.remarks}</span>}
                        </div>
                      ) : (
                        <span className="text-slate-400">–</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-2">
                      {edit ? (
                        <div className="flex flex-wrap gap-1">
                          {(!c || c.approvalStatus !== 'APPROVED') && (
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void generate(it.itemKey)} title={c ? 'Make the next revision (supersedes the current one)' : 'Generate the GA drawing (draft)'}>
                              <DraftingCompass /> {busy === it.itemKey ? '…' : c ? 'Regenerate' : 'Generate'}
                            </Button>
                          )}
                          {c && (c.approvalStatus === 'DRAFT' || c.approvalStatus === 'COMMENTS') && (
                            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'submit', row: c, item: it })}>
                              <Send /> Submitted
                            </Button>
                          )}
                          {c && c.approvalStatus === 'SUBMITTED' && (
                            <>
                              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'approved', row: c, item: it })}>
                                <CheckCircle2 /> Approved
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'comments', row: c, item: it })}>
                                <MessageSquareWarning /> Comments
                              </Button>
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">view only</span>
                      )}
                    </td>
                  </tr>,
                  ...(history
                    ? it.history.map((h) => (
                        <tr key={`h${h.id}`} className="border-b border-slate-50 text-slate-500">
                          <td className="py-1 pr-2 pl-4 text-[11px]">superseded</td>
                          <td className="py-1 pr-2">
                            <DrawingLink href={h.href} muted title="Superseded revision (history)">
                              {h.drawingNo}
                            </DrawingLink>
                          </td>
                          <td className="py-1 pr-2">{h.revision}</td>
                          <td className="py-1 pr-2 text-[11px]" colSpan={2}>
                            {APPROVAL_LABEL[h.approvalStatus]}
                            {h.remarks ? ` – ${h.remarks}` : ''}
                          </td>
                        </tr>
                      ))
                    : []),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      {dialog && (
        <StatusDialog
          dialog={dialog}
          onClose={() => setDialog(null)}
          onDone={(m) => {
            setDialog(null);
            setMsg(m);
            void load();
          }}
        />
      )}
    </div>
  );
}

function StatusDialog({ dialog, onClose, onDone }: { dialog: NonNullable<Dialog>; onClose: () => void; onDone: (msg: string) => void }) {
  const { kind, row, item } = dialog;
  const [to, setTo] = useState('');
  const [date, setDate] = useState(today());
  const [ref, setRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [drawingNo, setDrawingNo] = useState(item.clientDrawingRef && item.clientDrawingRef === item.clientDrawingRef.toUpperCase() ? item.clientDrawingRef : row.drawingNo);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError('');
    let r;
    if (kind === 'submit') r = await submitApprovalDrawingAction(row.id, { submittedTo: to, submittedAt: date });
    else if (kind === 'comments') r = await clientCommentsAction(row.id, { remarks });
    else {
      if (!file) {
        setBusy(false);
        return setError('Upload the signed approved copy.');
      }
      const f = new FormData();
      f.set('id', String(row.id));
      f.set('approvalRef', ref);
      f.set('approvalDate', date);
      f.set('remarks', remarks);
      f.set('drawingNo', drawingNo);
      f.set('file', file);
      r = await clientApprovalAction(f);
    }
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone(
      kind === 'submit'
        ? `${row.drawingNo} ${row.revision} marked submitted.`
        : kind === 'comments'
          ? `Comments recorded; the next revision was generated as a draft.`
          : `${row.drawingNo} ${row.revision} approved by the client; the signed copy is filed as the approved drawing.`,
    );
  };

  const title = kind === 'submit' ? 'Submitted to the client' : kind === 'comments' ? 'Client comments – revise' : 'Approved by the client';
  return (
    <Modal title={`${title}: ${row.drawingNo} ${row.revision}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-500">{item.label}</p>
        {kind === 'submit' && (
          <>
            <label>
              <span className={labelCls}>Submitted to (client / department contact)</span>
              <input className={fieldCls} value={to} onChange={(e) => setTo(e.target.value)} placeholder="e.g. SBPDCL Executive Engineer, by mail" />
            </label>
            <label>
              <span className={labelCls}>Submitted on</span>
              <input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </>
        )}
        {kind === 'comments' && (
          <label>
            <span className={labelCls}>Client&apos;s comments (go into the next revision)</span>
            <textarea className={fieldCls} rows={4} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </label>
        )}
        {kind === 'approved' && (
          <>
            <label>
              <span className={labelCls}>Client approval ref. (letter / mail no.)</span>
              <input className={fieldCls} value={ref} onChange={(e) => setRef(e.target.value)} />
            </label>
            <label>
              <span className={labelCls}>Approval date</span>
              <input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              <span className={labelCls}>Signed approved copy (PDF / scan)</span>
              <input type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
            </label>
            <label>
              <span className={labelCls}>Filed as approved drawing no. (links the BOM lines of this drawing no.)</span>
              <input className={fieldCls} value={drawingNo} onChange={(e) => setDrawingNo(e.target.value)} />
            </label>
            <label>
              <span className={labelCls}>Remarks (optional)</span>
              <input className={fieldCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </label>
          </>
        )}
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
