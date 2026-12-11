'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls } from '@/components/Modal';
import { approvePartsAction, askClientPartAction, commentPartAction, dvGeneratePartDrawingsAction, dvValidationListAction, validateSheetAction } from '@/app/actions/drawingValidation';
import type { DvListGroup, DvListTab, dvValidationList } from '@/modules/drawingValidation/server/service';
import { Badge, type Tone } from '@/modules/rm/ui/parts';
import { DrawingLink } from '@/modules/drawingmap/ui/DrawingLink';
import { ToConfirmLinks, uploadHref } from '@/modules/drawingmap/ui/ApprovedDrawingCell';
import { ownSheetText } from '@/lib/drawingValidation/sheet';

type View = Awaited<ReturnType<typeof dvValidationList>>;

const TABS: { key: DvListTab; label: string }[] = [
  { key: 'TO_VALIDATE', label: 'To validate' },
  { key: 'VALIDATED', label: 'Validated' },
  { key: 'COMMENTS', label: 'Comments pending' },
  { key: 'QUERY', label: 'Client query' },
  { key: 'NOT_MAPPED', label: 'Not mapped' },
  { key: 'BOUGHT_OUT', label: 'Bought-out (no drawing)' },
];
const TONE: Record<DvListTab, Tone> = { TO_VALIDATE: 'amber', VALIDATED: 'green', COMMENTS: 'blue', QUERY: 'blue', NOT_MAPPED: 'red', BOUGHT_OUT: 'slate' };
const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '–');
const at = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
type Row = DvListGroup['rows'][number];
// Approved via (item) (backlog 1.5): "validated via item – own sheet awaited"; not mapped = the reason (backlog 1.6).
const statusOf = (r: Row) =>
  r.tab === 'VALIDATED'
    ? `${r.ownSheet ? 'Validated via item – own sheet awaited' : 'Validated'} by ${r.approvedBy ?? '–'}, ${at(r.approvedAt)}`
    : r.tab === 'TO_VALIDATE'
      ? r.ownSheet ? 'To validate via item – own sheet awaited' : 'To validate'
      : r.tab === 'NOT_MAPPED' && r.notMapped
        ? `Not mapped – ${r.notMapped.text}`
        : r.statusText;
const short = (s: string | null) => (s ?? '').replace(/\b(Private|Pvt\.?|Limited|Ltd\.?)\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 28);

/**
 * Drawing validation (user 04-12-2026): opens directly on the drawings waiting for validation across all open orders –
 * no empty screen. Order is an optional filter; tabs To validate | Validated | Comments pending | Client query | Not
 * mapped; grouped Order → Item. A row opens the existing side-by-side page of that order.
 */
export function ValidationListPage({ initialOrderId }: { initialOrderId: number | null }) {
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [v, setV] = useState<View | null>(null);
  const [tab, setTab] = useState<DvListTab>('TO_VALIDATE');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [dialog, setDialog] = useState<{ kind: 'comment' | 'query'; orderId: number; mark: string } | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  // To validate: by approved sheet (Puja 06-12-2026) – one click per sheet, exceptions only; "By mark" = the old list.
  const [byMark, setByMark] = useState(false);

  const load = useCallback(async () => {
    const r = await dvValidationListAction(orderId ?? 0);
    if (!r.success) return setError(r.error);
    setV(r.data);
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
  };

  const groups = useMemo(() => {
    if (!v) return [] as (DvListGroup & { shown: DvListGroup['rows'] })[];
    const s = q.trim().toUpperCase();
    return v.groups
      .map((g) => ({ ...g, shown: g.rows.filter((r) => r.tab === tab && (!s || [g.poNumber, g.itemLabel, r.mark, r.partCode, r.member].some((x) => String(x ?? '').toUpperCase().includes(s)))) }))
      .filter((g) => g.shown.length)
      .sort((a, b) => (tab === 'TO_VALIDATE' ? String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')) : 0));
  }, [v, tab, q]);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Drawing validation</h1>
        <p className="text-xs text-slate-500">Validate each production drawing against the client-approved sheet. No production card until validated.</p>
      </div>
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.key ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {t.label} ({v?.counts[t.key] ?? '…'})
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search" placeholder="Search order, item, mark…" className={`${fieldCls} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Order" className={`${fieldCls} max-w-xs`} value={orderId ?? ''} onChange={(e) => setOrderId(Number(e.target.value) || null)}>
          <option value="">All open orders</option>
          {v?.orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}{o.client ? ` · ${short(o.client)}` : ''}</option>)}
        </select>
        {v && !v.canValidate && <span className="text-xs text-slate-500">View only – Satya and Admin validate.</span>}
      </div>
      <FormError error={error} />
      {msg && <p role="status" className="text-xs font-bold text-emerald-700">{msg}</p>}

      {v && tab === 'TO_VALIDATE' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <b>To validate: {v.summary.marks} · not mapped: {v.summary.notMapped}{v.summary.ownSheetAwaited ? ` · ${ownSheetText(v.summary)}` : ''} · due {dmy(v.summary.due)}</b>
          {!!v.summary.ownSheetBy?.length && <span className="text-slate-500" title="Validated against the item sheet (Approved via item) – the drawing's own sheet is chased from the client / design team">({v.summary.ownSheetBy.map((x) => x.drawings.slice(0, 8).join(', ') + (x.drawings.length > 8 ? ` … +${x.drawings.length - 8}` : '')).join(' · ')})</span>}
          <span className="text-slate-500">· {v.summary.ready} match their approved sheet ({v.summary.sheets} sheet(s), one click per sheet)</span>
          <span className="flex-1" />
          <Button size="sm" variant="outline" onClick={() => setByMark(!byMark)}>{byMark ? 'Show by approved sheet' : 'Show every mark'}</Button>
        </div>
      )}
      {v && tab === 'NOT_MAPPED' && v.notMappedByOrder.length > 0 && (
        <div className="rounded-lg border border-rose-200 bg-rose-50/50 px-3 py-2 text-xs">
          <b>Not mapped by order and reason</b> <span className="text-slate-500">(auto-map by drawing no. / sheet / mark: Admin › Maintenance MAP_UNMAPPED_1012; the rest is tagged by hand – Fix line on the order&apos;s RM Indent tab, Lines to approve)</span>
          <ul className="mt-1 list-disc pl-5">
            {v.notMappedByOrder.map((o) => <li key={o.order}><b>{o.order}</b> – {o.marks} mark(s): {o.text}</li>)}
          </ul>
        </div>
      )}
      {!v ? (
        <p className="text-sm text-slate-500">Loading the drawings…</p>
      ) : tab === 'TO_VALIDATE' && !byMark ? (
        <SheetList v={v} q={q} busy={busy} onSheet={(orderId, key, except) => void act(() => validateSheetAction(orderId, key, except))} onMark={(orderId, mark, kind) => (kind === 'validate' ? void act(() => approvePartsAction(orderId, [mark])) : setDialog({ kind, orderId, mark }))} />
      ) : !groups.length ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">Nothing in this tab.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>{['Part code / mark', 'Description', 'Qty', 'Approved drawing', 'Production drawing', 'Status', 'Actions'].map((h) => <th key={h} className="px-2 py-2 font-bold">{h}</th>)}</tr>
            </thead>
            {groups.map((g) => {
              const key = `${g.orderId}|${g.itemKey}`;
              const isOpen = !closed.has(key);
              const open = g.rows.filter((r) => r.tab === 'TO_VALIDATE');
              return (
                <tbody key={key}>
                  <tr className="border-t border-slate-200 bg-slate-50/70">
                    <td colSpan={7} className="px-2 py-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <button type="button" aria-expanded={isOpen} className="flex items-center gap-1 font-bold text-slate-800" onClick={() => { const n = new Set(closed); if (isOpen) n.add(key); else n.delete(key); setClosed(n); }}>
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          {g.poNumber}
                        </button>
                        <BomChip orderId={g.orderId} />
                        {g.client && <span className="text-slate-600">{short(g.client)}</span>}
                        <span className="font-semibold">{g.itemLabel}</span>
                        {g.qty !== null && <span className="text-slate-500">Qty {g.qty}</span>}
                        <span className="text-slate-500">{g.validated} of {g.parts} parts validated</span>
                        <span className="text-slate-500">Due {dmy(g.due)}</span>
                        <span className="flex-1" />
                        {v.canValidate && tab === 'TO_VALIDATE' && open.length > 0 && (
                          <Button size="sm" disabled={busy} onClick={() => void act(() => approvePartsAction(g.orderId, open.map((r) => r.mark)))}>Validate all parts of this item ({open.length})</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {isOpen &&
                    g.shown.map((r) => {
                      const vk = `${g.orderId}|${r.mark}`;
                      const actions = (
                        v.canValidate && (r.tab === 'TO_VALIDATE' || r.tab === 'COMMENTS' || r.tab === 'QUERY') && (
                          <div className="flex flex-wrap gap-1">
                            {r.tab === 'TO_VALIDATE' && <Button size="sm" disabled={busy} onClick={() => void act(() => approvePartsAction(g.orderId, [r.mark]))}>Validate</Button>}
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'comment', orderId: g.orderId, mark: r.mark })}>Comment</Button>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'query', orderId: g.orderId, mark: r.mark })}>Client query</Button>
                          </div>
                        )
                      );
                      return [
                      <tr key={r.mark} title="Click to open side by side" className="cursor-pointer border-t border-slate-100 align-top hover:bg-blue-50/40" onClick={(e) => { if ((e.target as HTMLElement).closest('a,button')) return; setViewer(viewer === vk ? null : vk); }}>
                        <td className="whitespace-nowrap px-2 py-2"><div className="font-semibold">{r.partCode ?? r.mark}</div>{r.partCode && <div className="text-slate-500">mark {r.mark}</div>}</td>
                        <td className="max-w-[16rem] px-2 py-2">{r.member ?? '–'}</td>
                        <td className="px-2 py-2 tabular-nums">{r.qty ?? '–'}</td>
                        <td className="px-2 py-2">{r.approvedDrawing ? <DrawingLink href={r.approvedDrawing.url}>{r.approvedDrawing.label}</DrawingLink> : <span className="font-semibold text-rose-700">Approved drawing not available – <a href={uploadHref(null)} className="underline">upload</a> <span className="font-normal">(not mapped)</span></span>}<ToConfirmLinks files={r.approvedToConfirm} /></td>
                        <td className="px-2 py-2">
                          {/* Rule 216: a combined drawing is a reference only – the mark opens its own per-mark sheet. */}
                          {r.partDrawing && !r.partDrawing.combined ? <DrawingLink href={r.partDrawing.url}>{r.partDrawing.label}</DrawingLink> : !r.partDrawing ? <span className="text-amber-700">Not generated yet</span> : <span className="text-amber-700">Per-mark sheet not made yet</span>}
                          {r.reference && <div className="text-slate-500"><a className="underline" href={r.reference.url} target="_blank" rel="noreferrer">{r.reference.label}</a></div>}
                        </td>
                        <td className="px-2 py-2"><Badge tone={TONE[r.tab]}>{statusOf(r)}</Badge>{r.comment && (r.tab === 'COMMENTS' || r.tab === 'QUERY') && <div className="mt-1 max-w-[16rem] text-slate-600">“{r.comment}”</div>}</td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {r.tab === 'NOT_MAPPED' ? (
                            v.isAdmin && (
                              <div className="flex flex-wrap gap-1">
                                {!r.partDrawing && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => dvGeneratePartDrawingsAction(g.orderId))}>Generate</Button>}
                                {!r.approvedDrawing && <a className="inline-flex h-8 items-center rounded-md border border-slate-300 px-2 text-xs font-semibold" href="/admin/drawings" target="_blank" rel="noreferrer">Add to master</a>}
                                {!r.approvedDrawing && (r.notMapped?.reason === 'NO_DRAWING_NO' || r.notMapped?.reason === 'MARK_NOT_ON_SHEET' || r.notMapped?.reason === 'NOT_IN_LIBRARY') && <a className="inline-flex h-8 items-center rounded-md border border-slate-300 px-2 text-xs font-semibold" href={`/orders/${g.orderId}?tab=indent#validate-lines`} target="_blank" rel="noreferrer" title="Fix line on the order's draft indent (RM Indent › Lines to approve)">Tag (Fix line)</a>}
                              </div>
                            )
                          ) : (
                            actions
                          )}
                        </td>
                      </tr>,
                      viewer === vk ? (
                        <tr key={`${r.mark}-view`} className="border-t border-slate-100 bg-slate-50">
                          <td colSpan={7} className="p-2">
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              <b>{r.partCode ?? r.mark}</b>
                              <span className="text-slate-500">Our drawing (left) · client-approved sheet (right)</span>
                              <span className="flex-1" />
                              {actions}
                              <Button size="sm" variant="outline" onClick={() => setViewer(null)}>Close</Button>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              {r.partDrawing ? <iframe title="our drawing" src={r.partDrawing.url} className="h-[70vh] w-full rounded border bg-white" /> : <p className="text-amber-700">Production drawing not generated yet.</p>}
                              {r.approvedDrawing ? <iframe title="approved drawing" src={r.approvedDrawing.url} className="h-[70vh] w-full rounded border bg-white" /> : <p className="font-semibold text-rose-700">No approved sheet mapped.</p>}
                            </div>
                          </td>
                        </tr>
                      ) : null,
                      ];
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}

      {dialog && (
        <TextDialog
          title={`${dialog.kind === 'comment' ? 'Comment (Route A – next revision)' : 'Client query (Route B)'} · ${dialog.mark}`}
          hint={dialog.kind === 'comment' ? 'Our drawing goes back for its next revision ("Comments pending").' : 'For section, overall dimensions or hole pattern fixed by the approved drawing. Goes to admin approval before it is sent to the client.'}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(t) => void act(() => (dialog.kind === 'comment' ? commentPartAction(dialog.orderId, dialog.mark, t) : askClientPartAction(dialog.orderId, dialog.mark, t)))}
        />
      )}
    </div>
  );
}

/**
 * Approved sheets with marks to validate (Puja 06-12-2026): one "Validate sheet" per sheet for the marks that match it;
 * only the marks that do not match are listed, each with its reasons and its own actions.
 */
function SheetList({ v, q, busy, onSheet, onMark }: { v: View; q: string; busy: boolean; onSheet: (orderId: number, key: string, except: string[]) => void; onMark: (orderId: number, mark: string, kind: 'validate' | 'comment' | 'query') => void }) {
  // Fix 24: matching marks ticked as exceptions are left out of "Validate whole sheet".
  const [ticked, setTicked] = useState<Record<string, string[]>>({});
  const toggle = (k: string, m: string) => setTicked((t) => ({ ...t, [k]: (t[k] ?? []).includes(m) ? (t[k] ?? []).filter((x) => x !== m) : [...(t[k] ?? []), m] }));
  const s = q.trim().toUpperCase();
  const orders = v.sheets
    .map((o) => ({ ...o, groups: o.groups.filter((g) => !s || [o.poNumber, g.label, ...g.matching, ...g.exceptions.map((e) => e.mark)].some((x) => String(x ?? '').toUpperCase().includes(s))) }))
    .filter((o) => o.groups.length);
  if (!orders.length) return <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">Nothing to validate.</p>;
  return (
    <div className="flex flex-col gap-3">
      {orders.map((o) => (
        <div key={o.orderId} className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
            <b className="text-slate-800">{o.poNumber}</b>
            <BomChip orderId={o.orderId} />
            {o.client && <span className="text-slate-600">{short(o.client)}</span>}
            <span className="text-slate-500">Due {dmy(o.due)}</span>
          </div>
          {o.groups.map((g) => (
            <div key={g.key} className="border-b border-slate-100 px-3 py-2 text-xs last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">Approved sheet:</span>
                {g.url ? <DrawingLink href={g.url}>{g.label}</DrawingLink> : <span className="font-semibold text-rose-700">{g.label}</span>}
                <Badge tone={g.matching.length ? 'green' : 'amber'}>{g.matching.length} mark(s) match</Badge>
                {g.exceptions.length > 0 && <Badge tone="red">{g.exceptions.length} exception(s)</Badge>}
                {g.done > 0 && <span className="text-slate-500">{g.done} already done</span>}
                <span className="flex-1" />
                {v.canValidate && g.matching.length > 0 && (() => {
                  const out = ticked[`${o.orderId}|${g.key}`] ?? [];
                  const n = g.matching.filter((m) => !out.includes(m)).length;
                  return <Button size="sm" disabled={busy || !n} title={g.matching.filter((m) => !out.includes(m)).join(', ')} onClick={() => { onSheet(o.orderId, g.key, out); setTicked((t) => ({ ...t, [`${o.orderId}|${g.key}`]: [] })); }}>Validate whole sheet ({n}{out.length ? `, ${out.length} left out` : ''})</Button>;
                })()}
              </div>
              {g.matching.length > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                  <span className="text-slate-500">Matching{v.canValidate ? ' (tick to leave out as an exception)' : ''}:</span>
                  {g.matching.map((m) =>
                    v.canValidate ? (
                      <label key={m} className="inline-flex items-center gap-1">
                        <input type="checkbox" checked={(ticked[`${o.orderId}|${g.key}`] ?? []).includes(m)} onChange={() => toggle(`${o.orderId}|${g.key}`, m)} aria-label={`Leave ${m} out`} />
                        <span className={(ticked[`${o.orderId}|${g.key}`] ?? []).includes(m) ? 'text-rose-700 line-through' : ''}>{m}</span>
                      </label>
                    ) : (
                      <span key={m}>{m}</span>
                    ),
                  )}
                </div>
              )}
              {g.exceptions.length > 0 && (
                <table className="mt-2 min-w-full">
                  <tbody>
                    {g.exceptions.map((e) => (
                      <tr key={e.mark} className="border-t border-slate-100 align-top">
                        <td className="whitespace-nowrap py-1 pr-3 font-semibold">{e.mark}</td>
                        <td className="py-1 pr-3 text-rose-800">{e.reasons.join(' · ')}</td>
                        <td className="whitespace-nowrap py-1">
                          {v.canValidate && (
                            <div className="flex flex-wrap gap-1">
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => onMark(o.orderId, e.mark, 'comment')}>Comment</Button>
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => onMark(o.orderId, e.mark, 'query')}>Client query</Button>
                              <a className="inline-flex h-8 items-center rounded-md border border-slate-300 px-2 text-xs font-semibold" href={`/factory/drawing-validation?order=${o.orderId}&mark=${encodeURIComponent(e.mark)}`}>Open</a>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function TextDialog({ title, hint, busy, onClose, onSave }: { title: string; hint: string; busy: boolean; onClose: () => void; onSave: (t: string) => void }) {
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
