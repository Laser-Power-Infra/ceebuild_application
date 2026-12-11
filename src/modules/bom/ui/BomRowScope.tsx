'use client';

// Rule 225 (Puja 11-12-2026): BOM row actions on the BOM tab – Remove – not in PO scope / Restore, Bought-out <->
// Fabricated, Client / other party supply – for Admin and the BOM owner, also on a ✓ Correct BOM (it stays ✓ Correct),
// with a required reason; the BOM history (row actions + Fix line) in a window.
import { useEffect, useState } from 'react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { bomHistoryAction, bomRowScopeAction, bomRowScopeRightAction } from '@/app/actions/bom';
import type { PieceRow } from '../columns';

export type RowAction = 'SCOPE_REMOVE' | 'SCOPE_RESTORE' | 'FAB_SWITCH' | 'CLIENT_SUPPLY' | 'CLIENT_SUPPLY_OFF';

/** Admin / BOM owner? (asked once per BOM; null while loading or for logins without BOM edit rights). */
export function useRowScopeRight(uploadId: number | null, canEdit: boolean) {
  const [right, setRight] = useState<{ canAct: boolean; why: string | null; owner: string | null } | null>(null);
  useEffect(() => {
    if (!uploadId || !canEdit) return;
    let gone = false;
    void bomRowScopeRightAction(uploadId).then((r) => !gone && setRight(r.success ? r.data : { canAct: false, why: r.error, owner: null }));
    return () => {
      gone = true;
    };
  }, [uploadId, canEdit]);
  return uploadId && canEdit ? right : null;
}

const label = (r: PieceRow) => [r.partNo, r.markNo].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ') || `row ${r.rowNo}`;

/** The actions a row offers (same order as src/lib/bom/scope.ts rowMenu). */
export function rowActions(r: PieceRow): { action: RowAction; label: string }[] {
  if (r.scopeRemoved) return [{ action: 'SCOPE_RESTORE', label: 'Restore to the BOM' }];
  return [
    { action: 'SCOPE_REMOVE', label: 'Remove – not in PO scope' },
    { action: 'FAB_SWITCH', label: r.boughtOut ? 'Bought-out → Fabricated' : 'Fabricated → Bought-out' },
    r.clientSupply ? { action: 'CLIENT_SUPPLY_OFF', label: 'Client supply – take off (we supply)' } : { action: 'CLIENT_SUPPLY', label: 'Client / other party supply' },
  ];
}

/** Badges of a row: Removed / Client supply / switched / scope check (with who / why on hover). */
export function ScopeBadges({ row }: { row: PieceRow }) {
  const who = [row.scopeNote, row.scopeBy, row.scopeAt].filter(Boolean).join(' · ');
  const chips: { text: string; cls: string; title?: string }[] = [];
  if (row.scopeRemoved) chips.push({ text: 'Removed – not in PO scope', cls: 'bg-slate-200 text-slate-700', title: who });
  else if (row.clientSupply) chips.push({ text: 'Client supply', cls: 'bg-sky-100 text-sky-800', title: who });
  if (row.fabOverride === 'FABRICATED') chips.push({ text: 'Bought-out → fabricated', cls: 'bg-violet-100 text-violet-800', title: who });
  else if (row.fabOverride === 'BOUGHT_OUT') chips.push({ text: 'Fabricated → bought-out', cls: 'bg-violet-100 text-violet-800', title: who });
  if (row.scopeCheck && !row.scopeRemoved) chips.push({ text: 'Scope check – not in PO BOQ', cls: 'bg-amber-100 text-amber-800', title: row.scopeCheck });
  if (!chips.length) return <span className="text-slate-300">–</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map((c) => (
        <span key={c.text} title={c.title} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.cls}`}>
          {c.text}
        </span>
      ))}
    </div>
  );
}

/** Row menu (one select): picking an action opens the reason window. */
export function RowActionSelect({ row, onPick }: { row: PieceRow; onPick: (a: RowAction) => void }) {
  return (
    <select
      aria-label={`Row action for ${label(row)}`}
      className="rounded border border-slate-300 bg-white px-1 py-0.5 text-[11px]"
      value=""
      onChange={(e) => {
        const v = e.target.value as RowAction;
        if (v) onPick(v);
      }}
    >
      <option value="">Row action…</option>
      {rowActions(row).map((a) => (
        <option key={a.action} value={a.action}>
          {a.label}
        </option>
      ))}
    </select>
  );
}

const TITLE: Record<RowAction, string> = {
  SCOPE_REMOVE: 'Remove – not in PO scope',
  SCOPE_RESTORE: 'Restore to the BOM',
  FAB_SWITCH: 'Bought-out ↔ Fabricated',
  CLIENT_SUPPLY: 'Client / other party supply',
  CLIENT_SUPPLY_OFF: 'Client supply – take off',
};
const HELP: Record<RowAction, string> = {
  SCOPE_REMOVE:
    'The row stays listed here (with Restore) but drops out of the BOM weight, indent, plan, cutting, part drawings, assembly drawings, packing, inspection and dispatch. Refused while it is on an issued indent or an open production card / cutting job.',
  SCOPE_RESTORE: 'The row comes back into the BOM and every list that uses it.',
  FAB_SWITCH:
    'Bought-out → fabricated: the row is planned, indented and cut, and gets its part drawing from the BOM / approved drawing (never invented dimensions – what is missing shows on Drawings & mapping). Fabricated → bought-out: no RM, cutting or part drawing (refused while on an issued indent / open card / cutting job).',
  CLIENT_SUPPLY:
    'Supplied by the client / another party: stays on the BOM and the assembly drawing as "Client supply" (and is named on the packing list), but is never indented, planned, cut, drawn or dispatched by us. Refused while on an issued indent or an open production card / cutting job.',
  CLIENT_SUPPLY_OFF: 'We supply the row again (indent, plan, dispatch as normal).',
};

/** Reason window of one action; the BOM's ✓ Correct status is never changed. */
export function RowScopeModal({ row, action, locked, onClose, onDone }: { row: PieceRow; action: RowAction; locked: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await bomRowScopeAction(row.id, action, reason);
    setBusy(false);
    if (!r.success) return setErr(r.error);
    onDone([r.data.message, ...r.data.notes].join(' · '));
  };
  return (
    <Modal title={`${TITLE[action]} – ${label(row)}`} onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-slate-700">
          {row.description ?? '–'} · {row.section ?? 'no section'} · qty {row.totalQty ?? '–'} · {row.totalWtKg ?? '–'} kg
        </p>
        <p className="text-xs text-slate-600">{HELP[action]}</p>
        {locked && <p className="text-xs font-semibold text-emerald-700">The BOM stays ✓ Correct – no reopen, no re-confirm.</p>}
        <div>
          <label className={labelCls} htmlFor="row-scope-reason">
            Reason (goes into the BOM history and the edit log)
          </label>
          <textarea id="row-scope-reason" className={fieldCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={action === 'SCOPE_REMOVE' ? 'e.g. LCC PO 42008150 scope correction: not in LCC PO scope' : ''} />
        </div>
        <FormError error={err} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !reason.trim()} onClick={go}>
            {busy ? 'Saving…' : TITLE[action]}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

interface HistRow {
  id: number;
  at: string;
  byName: string;
  kindLabel: string;
  mark: string;
  reason: string;
}

/** BOM history of the order: row actions + Fix line changes, newest first. */
export function BomHistoryModal({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const [rows, setRows] = useState<HistRow[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void bomHistoryAction(orderId).then((r) => (r.success ? setRows(r.data) : setErr(r.error)));
  }, [orderId]);
  return (
    <Modal title="BOM history – row actions and Fix line" onClose={onClose}>
      <FormError error={err} />
      {!rows && !err && <p className="text-sm text-slate-500">Loading…</p>}
      {rows && !rows.length && <p className="text-sm text-slate-500">No row actions or line fixes on this order yet.</p>}
      {rows && rows.length > 0 && (
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-2 py-1">When</th>
                <th className="px-2 py-1">Row</th>
                <th className="px-2 py-1">Action</th>
                <th className="px-2 py-1">Reason</th>
                <th className="px-2 py-1">By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <tr key={h.id} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap px-2 py-1">{new Date(h.at).toLocaleString('en-IN')}</td>
                  <td className="px-2 py-1 font-semibold">{h.mark}</td>
                  <td className="px-2 py-1">{h.kindLabel}</td>
                  <td className="px-2 py-1">{h.reason}</td>
                  <td className="px-2 py-1">{h.byName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
