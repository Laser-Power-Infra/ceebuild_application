'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { SALE_ITEMS_HEADING, splitSaleItems } from '@/lib/bom/saleItems';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { fmtNum } from '@/components/ServerTable';
import { can } from '@/lib/auth/permissions';
import { Card } from '@/modules/rm/ui/parts';
import {
  createPackingListAction,
  deletePackingListAction,
  listPackingListsAction,
  packingListPdfAction,
  packingOrdersAction,
  packingSourcesAction,
  updatePackingListAction,
} from '@/app/actions/packing';
import type { PackingListView } from '../server';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';

type Sources = { calls: { id: number; label: string }[]; dis: { id: number; label: string }[]; dispatches: { id: number; label: string }[] };

function downloadPdf(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Mark-wise packing list + weight list per inspection lot / DI / dispatch (Puja 28-11-2026). */
export function PackingListsPage({ role, initialOrderId }: { role: string; initialOrderId: number | null }) {
  const canEdit = can(role, 'packing.edit');
  const [orders, setOrders] = useState<{ id: number; poNumber: string }[]>([]);
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [lists, setLists] = useState<PackingListView[] | null>(null);
  const [sources, setSources] = useState<Sources | null>(null);
  const [pick, setPick] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    void packingOrdersAction().then((r) => r.success && setOrders(r.data));
  }, []);
  const load = useCallback(async () => {
    const r = await listPackingListsAction(orderId ?? undefined);
    if (r.success) setLists(r.data);
    else setError(r.error);
    if (orderId) {
      const s = await packingSourcesAction(orderId);
      if (s.success) setSources(s.data);
    } else setSources(null);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    const [source, id] = pick.split(':');
    if (!source || !id) return;
    setBusy(true);
    setError('');
    const r = await createPackingListAction({ source, sourceId: Number(id) });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setPick('');
    setOpen(r.data.id);
    await load();
  };
  const pdf = async (id: number) => {
    const r = await packingListPdfAction(id);
    if (!r.success) return setError(r.error);
    downloadPdf(r.data.base64, r.data.fileName);
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Packing &amp; weight lists</h1>
        <p className="text-xs text-slate-500">
          Mark-wise packing list per inspection lot, DI or dispatch: Part No + mark, pieces, black / galvanised kg and bundle no. Weights from the unit weight of the mark; galvanised kg =
          black x (1 + zinc %), zinc % measured on the order&apos;s galvanising IN challans (editable). A list made for an inspection lot ticks the call&apos;s &quot;Packing list&quot; checklist item. Sale items of the BOM (GI pipe, stay set,
          danger board …) are listed apart, never in the structure kg; a DI / dispatch list takes them at BOM qty (less what was packed) without an inspection.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64">
          <label className={labelCls} htmlFor="pk-order">Order (PO)</label>
          <select id="pk-order" className={fieldCls} value={orderId ?? ''} onChange={(e) => setOrderId(Number(e.target.value) || null)}>
            <option value="">All orders</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
          </select>
          {orderId ? <div className="mt-1"><BomChip orderId={orderId} /></div> : null}
        </div>
        {canEdit && sources && (
          <>
            <div className="min-w-72">
              <label className={labelCls} htmlFor="pk-src">Make a list from</label>
              <select id="pk-src" className={fieldCls} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose…</option>
                {sources.calls.length > 0 && <optgroup label="Inspection lot (call)">{sources.calls.map((c) => <option key={c.id} value={`CALL:${c.id}`}>{c.label}</option>)}</optgroup>}
                {sources.dis.length > 0 && <optgroup label="DI">{sources.dis.map((c) => <option key={c.id} value={`DI:${c.id}`}>{c.label}</option>)}</optgroup>}
                {sources.dispatches.length > 0 && <optgroup label="Dispatch">{sources.dispatches.map((c) => <option key={c.id} value={`DISPATCH:${c.id}`}>{c.label}</option>)}</optgroup>}
              </select>
            </div>
            <Button disabled={!pick || busy} onClick={() => void create()}>{busy ? 'Making…' : 'Make packing list'}</Button>
          </>
        )}
      </div>
      <FormError error={error} />
      <Card title={`Lists (${lists?.length ?? '…'})`}>
        {!lists ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : lists.length === 0 ? (
          <p className="text-sm text-slate-500">No packing list yet{orderId ? ' for this order' : ''}.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {lists.map((l) => (
              <div key={l.id} className="rounded-lg border border-slate-200 p-2">
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => setOpen(open === l.id ? null : l.id)}>{l.listNo}</button>
                  <span className="text-slate-600">PO {l.poNumber} · {l.sourceLabel} · {l.listDate}</span>
                  <BomChip orderId={l.orderId} />
                  <span className="text-slate-600">
                    {l.totals.pieces} pcs · structure black {fmtNum(l.totals.blackKg, 1)} kg · galv {l.totals.galvKg === null ? '–' : fmtNum(l.totals.galvKg, 1)} kg · {l.totals.bundles} bundle(s)
                    {l.totals.saleItemLines > 0 && ` · sale items ${l.totals.saleItemPieces} pcs (supplied separately, not in structure kg)`}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => void pdf(l.id)}>PDF</Button>
                  <span className="text-xs text-slate-500">Copies:</span>
                  <CopiesCell register="packing" entryId={l.id} canAttach={canEdit} />
                  {canEdit && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      if (!window.confirm(`Delete packing list ${l.listNo}?`)) return;
                      const r = await deletePackingListAction(l.id);
                      if (!r.success) return setError(r.error);
                      await load();
                    }}>Delete</Button>
                  )}
                </div>
                {open === l.id && <PackingEditor list={l} canEdit={canEdit} onSaved={load} onError={setError} />}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function PackingEditor({ list, canEdit, onSaved, onError }: { list: PackingListView; canEdit: boolean; onSaved: () => Promise<void>; onError: (e: string) => void }) {
  const [rows, setRows] = useState(list.lines.map((l) => ({ id: l.id, pieces: String(l.pieces), bundleNo: l.bundleNo ?? '' })));
  const [zinc, setZinc] = useState(list.zincPct === null ? '' : String(list.zincPct));
  const [remarks, setRemarks] = useState(list.remarks ?? '');
  const [busy, setBusy] = useState(false);
  const set = (id: number, k: 'pieces' | 'bundleNo', v: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v } : r)));
  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Sl', 'Part No', 'Mark', 'Drawing', 'Section', 'Length', 'Pieces', 'Unit kg', 'Black kg', 'Galv kg', 'Bundle'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {(() => {
              const { structure, saleItems } = splitSaleItems(list.lines, (l) => l.saleItem);
              return [...structure, ...saleItems];
            })().map((l, i, all) => {
              const r = rows.find((x) => x.id === l.id)!;
              const firstSale = !!l.saleItem && !all[i - 1]?.saleItem;
              return (
                <Fragment key={l.id}>
                {firstSale && (
                  <tr className="border-t border-slate-200 bg-amber-50">
                    <td colSpan={11} className="px-2 py-1 font-semibold text-amber-900">{SALE_ITEMS_HEADING} – not part of the fabricated structure, not in the structure kg; dispatched as their own lines.</td>
                  </tr>
                )}
                <tr className="border-t border-slate-100" title={l.saleItem ?? undefined}>
                  <td className="px-2 py-1">{l.slNo}</td>
                  <td className="px-2 py-1">{l.partNo ?? ''}</td>
                  <td className="px-2 py-1 font-medium">
                    {l.markPriority ? <><PriorityBadge p={l.markPriority} title={l.priorityWhy} />{' '}</> : null}
                    {l.markNo}
                    {l.exMark && <span className="ml-1 text-[11px] font-normal text-slate-500" title="Galvanised parts reused from store (old mark)">({l.exMark})</span>}
                  </td>
                  <td className="px-2 py-1">{l.drawingNo ?? ''}</td>
                  <td className="px-2 py-1">{l.section ?? ''}</td>
                  <td className="px-2 py-1 text-right">{l.lengthMm ?? ''}</td>
                  <td className="px-2 py-1">{canEdit ? <input aria-label="Pieces" type="number" min={0} className={`${fieldCls} w-20`} value={r.pieces} onChange={(e) => set(l.id, 'pieces', e.target.value)} /> : l.pieces}</td>
                  <td className="px-2 py-1 text-right">{l.unitWtKg === null ? '–' : fmtNum(l.unitWtKg, 3)}</td>
                  <td className="px-2 py-1 text-right">{l.blackKg === null ? '–' : fmtNum(l.blackKg, 2)}</td>
                  <td className="px-2 py-1 text-right">{l.galvKg === null ? '–' : fmtNum(l.galvKg, 2)}</td>
                  <td className="px-2 py-1">{canEdit ? <input aria-label="Bundle no" className={`${fieldCls} w-24`} value={r.bundleNo} onChange={(e) => set(l.id, 'bundleNo', e.target.value)} /> : l.bundleNo}</td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className={labelCls} htmlFor={`z-${list.id}`}>Zinc %</label>
            <input id={`z-${list.id}`} type="number" step="0.01" min={0} className={`${fieldCls} w-28`} value={zinc} onChange={(e) => setZinc(e.target.value)} />
          </div>
          <div className="min-w-80 flex-1">
            <label className={labelCls} htmlFor={`rm-${list.id}`}>Remarks</label>
            <input id={`rm-${list.id}`} className={fieldCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await updatePackingListAction(list.id, { zincPct: zinc, remarks, lines: rows.map((x) => ({ id: x.id, pieces: Number(x.pieces), bundleNo: x.bundleNo })) });
              setBusy(false);
              if (!r.success) return onError(r.error);
              await onSaved();
            }}
          >
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </div>
  );
}
