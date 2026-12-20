'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { approvePartsAction, askClientPartAction, commentPartAction, modifyPartAction, partApprovalAction } from '@/app/actions/drawingValidation';
import type { PartApprovalGroup, PartApprovalRow, PartApprovalStatus } from '@/modules/drawingValidation/server/service';
import { Badge, type Tone } from '@/modules/rm/ui/parts';
import { DrawingLink } from './DrawingLink';

type View = { groups: PartApprovalGroup[]; counts: Record<PartApprovalStatus, number>; canApprove: boolean; hasItemBom: boolean };

const TABS: { key: PartApprovalStatus; label: string }[] = [
  { key: 'TO_APPROVE', label: 'To approve' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'COMMENTS', label: 'Comments pending' },
  { key: 'NOT_MAPPED', label: 'Not mapped' },
  { key: 'BOUGHT_OUT', label: 'Bought-out (no drawing)' },
];
const TONE: Record<PartApprovalStatus, Tone> = { TO_APPROVE: 'amber', APPROVED: 'green', COMMENTS: 'blue', NOT_MAPPED: 'red', BOUGHT_OUT: 'slate' };

type Dialog = { kind: 'comment' | 'ask' | 'modify'; row: PartApprovalRow } | null;

/**
 * Order → Documents → Drawings & mapping, first view (user 04-12-2026): production drawings to approve, item-wise, in four
 * tabs (one table at a time). Each row: part code, production drawing, the client approved / pre-approved sheet of that item,
 * qty, status and Approve / Comment / Ask client / Modify (Puja and Satya; others view).
 */
export function PartApprovalPanel({ orderId, onChanged }: { orderId: number; onChanged?: () => void }) {
  const [v, setV] = useState<View | null>(null);
  const [tab, setTab] = useState<PartApprovalStatus>('TO_APPROVE');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);

  const load = useCallback(async () => {
    const r = await partApprovalAction(orderId);
    if (!r.success) return setError(r.error);
    setV(r.data);
    setOpen((o) => (o.size ? o : new Set(r.data.groups.map((g) => g.itemKey))));
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<{ success: boolean; data?: unknown; error?: string }>) => {
    setBusy(true);
    setError('');
    setMsg('');
    const r = await fn();
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    setMsg(typeof r.data === 'string' ? r.data : 'Saved.');
    setDialog(null);
    await load();
    onChanged?.();
  };

  if (!v) return <p className="text-sm text-slate-500">{error || 'Loading the production drawings…'}</p>;
  const groups = v.groups.map((g) => ({ ...g, shown: g.rows.filter((r) => r.status === tab) })).filter((g) => g.shown.length);

  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.key ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            {t.label} ({v.counts[t.key]})
          </button>
        ))}
      </div>
      {!v.canApprove && <p className="text-xs text-slate-500">View only: Puja and Tanmay approve production drawings.</p>}
      <FormError error={error} />
      {msg && <p role="status" className="text-xs font-bold text-emerald-700">{msg}</p>}

      {!groups.length ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">Nothing in this tab.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                {['Part code', 'Production drawing', 'Client approved / pre-approved drawing', 'Qty', 'Status', 'Actions'].map((h) => (
                  <th key={h} className="px-2 py-2 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            {groups.map((g) => {
              const isOpen = open.has(g.itemKey);
              const openToApprove = g.rows.filter((r) => r.status === 'TO_APPROVE' && r.partDrawing);
              return (
                <tbody key={g.itemKey}>
                  <tr className="border-t border-slate-200 bg-slate-50/70">
                    <td colSpan={6} className="px-2 py-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          className="flex items-center gap-1 font-bold text-slate-800"
                          aria-expanded={isOpen}
                          onClick={() => {
                            const n = new Set(open);
                            if (isOpen) n.delete(g.itemKey);
                            else n.add(g.itemKey);
                            setOpen(n);
                          }}
                        >
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          {g.itemLabel}
                        </button>
                        {g.qty !== null && <span className="text-slate-500">Qty {g.qty}</span>}
                        <span className="text-slate-500">{g.approved} of {g.parts} parts approved</span>
                        <a className="text-blue-700 underline" href={`/drawings/compare?order=${orderId}&item=${encodeURIComponent(g.itemKey)}`} target="_blank" rel="noreferrer">
                          Validate side by side (approved | all production drawings)
                        </a>
                        <span className="flex-1" />
                        {v.canApprove && tab === 'TO_APPROVE' && openToApprove.length > 0 && (
                          <Button size="sm" disabled={busy} onClick={() => void act(() => approvePartsAction(orderId, openToApprove.map((r) => r.mark)))}>
                            Approve all parts of this item ({openToApprove.length})
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {isOpen &&
                    g.shown.map((r) => (
                      <tr key={r.mark} className="border-t border-slate-100 align-top">
                        <td className="whitespace-nowrap px-2 py-2">
                          <div className="font-semibold">{r.partCode ?? r.mark}</div>
                          {r.partCode && <div className="text-slate-500">mark {r.mark}</div>}
                          {r.member && <div className="max-w-[14rem] text-slate-500">{r.member}</div>}
                        </td>
                        <td className="px-2 py-2">{r.partDrawing ? <DrawingLink href={r.partDrawing.url}>{r.partDrawing.label}</DrawingLink> : <span className="text-amber-700">Not generated yet</span>}</td>
                        <td className="px-2 py-2">{r.approvedDrawing ? <DrawingLink href={r.approvedDrawing.url}>{r.approvedDrawing.label}</DrawingLink> : <span className="font-semibold text-rose-700">Not mapped</span>}</td>
                        <td className="px-2 py-2 tabular-nums">{r.qty ?? '–'}</td>
                        <td className="px-2 py-2">
                          <Badge tone={TONE[r.status]}>{r.statusText}</Badge>
                          {r.comment && r.status === 'COMMENTS' && <div className="mt-1 max-w-[16rem] text-slate-600">“{r.comment}”</div>}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {v.canApprove && r.partDrawing && r.status !== 'APPROVED' && (
                            <div className="flex flex-wrap gap-1">
                              {r.status !== 'NOT_MAPPED' && r.status !== 'BOUGHT_OUT' && r.status !== 'COMMENTS' && (
                                <Button size="sm" disabled={busy} onClick={() => void act(() => approvePartsAction(orderId, [r.mark]))}>
                                  Approve
                                </Button>
                              )}
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'comment', row: r })}>Comment</Button>
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'modify', row: r })}>Modify</Button>
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'ask', row: r })}>Ask client</Button>
                            </div>
                          )}
                          {/* Puja 19-12-2026: an approved part drawing found wrong can be sent back (comment = back for revision). */}
                          {v.canApprove && r.partDrawing && r.status === 'APPROVED' && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'comment', row: r })} title="Approved by mistake / wrong – write what is wrong; the drawing goes back for revision">
                              Send back
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}

      {!v.hasItemBom && <p className="text-xs text-slate-500">Quoted without item BOM</p>}

      {dialog && (dialog.kind === 'modify' ? (
        <ModifyDialog row={dialog.row} busy={busy} onClose={() => setDialog(null)} onSave={(changes, reason) => void act(() => modifyPartAction(orderId, dialog.row.mark, changes, reason))} />
      ) : (
        <TextDialog
          title={`${dialog.kind === 'comment' ? 'Comment' : 'Ask client'} · ${dialog.row.partCode ?? dialog.row.mark}`}
          hint={dialog.kind === 'comment' ? 'The part goes back for revision ("Comments pending").' : 'A query letter is drafted and waits for Puja’s approval – nothing is sent to the client before that.'}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(t) => void act(() => (dialog.kind === 'comment' ? commentPartAction(orderId, dialog.row.mark, t) : askClientPartAction(orderId, dialog.row.mark, t)))}
        />
      ))}
    </div>
  );
}

function TextDialog({ title, hint, busy, onClose, onSave }: { title: string; hint: string; busy: boolean; onClose: () => void; onSave: (text: string) => void }) {
  const [t, setT] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); onSave(t); }}>
        <textarea className={fieldCls} rows={4} required minLength={3} maxLength={2000} value={t} onChange={(e) => setT(e.target.value)} />
        <p className="text-[11px] text-slate-500">{hint}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || t.trim().length < 3}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}

const holesText = (r: PartApprovalRow) => (r.data?.holes ?? []).map((h) => `${h.diaMm}@${h.positionMm}${h.gaugeMm !== null ? `/${h.gaugeMm}` : ''}`).join(', ');
const bendsText = (r: PartApprovalRow) => (r.data?.bends ?? []).map((b) => `${b.angleDeg}@${b.positionMm}`).join(', ');
const parseList = (s: string) => s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);

/** Modify: a proposal to edit the auto-generated production drawing (only changed fields are sent). */
function ModifyDialog({ row, busy, onClose, onSave }: { row: PartApprovalRow; busy: boolean; onClose: () => void; onSave: (changes: Record<string, unknown>, reason: string) => void }) {
  const [section, setSection] = useState(row.data?.section ?? '');
  const [length, setLength] = useState(row.data?.lengthMm != null ? String(row.data.lengthMm) : '');
  const [holes, setHoles] = useState(holesText(row));
  const [bends, setBends] = useState(bendsText(row));
  const [reason, setReason] = useState('');
  const submit = () => {
    const c: Record<string, unknown> = {};
    if (section.trim() && section.trim() !== (row.data?.section ?? '')) c.section = section.trim();
    if (length.trim() && Number(length) !== row.data?.lengthMm) c.lengthMm = Number(length);
    if (holes.trim() !== holesText(row)) c.holes = parseList(holes).map((h) => { const [dp, g] = h.split('/'); const [d, p] = dp.split('@'); return { diaMm: Number(d), positionMm: Number(p), gaugeMm: g ? Number(g) : null }; });
    if (bends.trim() !== bendsText(row)) c.bends = parseList(bends).map((b) => { const [a, p] = b.split('@'); return { angleDeg: Number(a), positionMm: Number(p) }; });
    onSave(c, reason);
  };
  return (
    <Modal title={`Modify production drawing · ${row.partCode ?? row.mark}`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="md-sec">Section</label>
            <input id="md-sec" className={fieldCls} value={section} onChange={(e) => setSection(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="md-len">Length (mm)</label>
            <input id="md-len" className={fieldCls} inputMode="numeric" value={length} onChange={(e) => setLength(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="md-holes">Holes (dia@position/gauge, comma separated)</label>
          <input id="md-holes" className={fieldCls} placeholder="18@40/28, 18@2256/28" value={holes} onChange={(e) => setHoles(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="md-bends">Bends (angle@position)</label>
          <input id="md-bends" className={fieldCls} placeholder="90@1000" value={bends} onChange={(e) => setBends(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="md-why">Reason (required)</label>
          <textarea id="md-why" className={fieldCls} rows={2} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="text-[11px] text-slate-500">Within the approved drawing: a new revision after confirmation. Anything that departs from the client’s approved drawing becomes a client query, approved by Puja first.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || reason.trim().length < 3}>Propose modification</Button>
        </div>
      </form>
    </Modal>
  );
}
