'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { TileFilterHead, useUrlFilter } from '@/components/hub/TileFilter';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/lib/auth/permissions';
import { Card } from '@/modules/rm/ui/parts';
import { confirmLegacyPosAction, legacyPoGroupsAction, legacyPoLinesAction, undoLegacyPosAction } from '@/app/actions/legacyPo';
import type { PoGroup, PoLine } from '../server/poConfirm';

type Data = { groups: PoGroup[]; totals: { lines: number; mt: number; confirmed: number; confirmedMt: number } };
const gKey = (g: PoGroup) => `${g.customer}|${g.suggestedPo ?? ''}`;

/**
 * Legacy dispatches without a customer PO (status PO_TO_BE_UPDATED): confirm the suggested planning PO or
 * type the customer PO, per group (customer + suggested PO) or per line. The legacy row is never changed.
 */
export function LegacyPoConfirmPage({ role }: { role: string }) {
  const canEdit = can(role, 'orders.edit');
  // Tile rule (Puja 06-12-2026): the tiles set the list filter (URL ?show=, Back keeps it); default = to confirm.
  const [showQ, setShow] = useUrlFilter('show');
  const show = showQ === 'confirmed' || showQ === 'all' ? showQ : 'pending';
  const [q, setQ] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [lines, setLines] = useState<PoLine[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await legacyPoGroupsAction({ show, q });
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [show, q]);
  useEffect(() => {
    void load();
  }, [load]);

  const after = async (r: { success: boolean; error?: string; data?: { saved?: number; skipped?: number; errors?: string[]; removed?: number } }) => {
    setBusy(false);
    if (!r.success) return setError(r.error ?? 'Failed');
    setError('');
    const d = r.data ?? {};
    setMsg(d.removed !== undefined ? `${d.removed} line(s) back to "PO to be updated".` : `${d.saved ?? 0} line(s) confirmed${d.skipped ? `, ${d.skipped} skipped: ${(d.errors ?? []).slice(0, 3).join(' ')}` : ''}.`);
    setSel(new Set());
    setOpen(null);
    await load();
  };
  const groupsSel = (data?.groups ?? []).filter((g) => sel.has(gKey(g)));
  const confirmSuggested = async () => {
    setBusy(true);
    await after(await confirmLegacyPosAction(groupsSel.flatMap((g) => g.lgRowIds.map((id) => ({ lgRowId: id, mode: 'SUGGESTED' })))));
  };
  const confirmTyped = async (g: PoGroup) => {
    const po = typed[gKey(g)] ?? '';
    if (!po.trim()) return setError('Type the customer PO for the group.');
    setBusy(true);
    await after(await confirmLegacyPosAction(g.lgRowIds.map((id) => ({ lgRowId: id, mode: 'ENTERED', po }))));
  };
  const openGroup = async (g: PoGroup) => {
    if (open === gKey(g)) return setOpen(null);
    const r = await legacyPoLinesAction(g.lgRowIds);
    if (r.success) {
      setLines(r.data);
      setOpen(gKey(g));
    } else setError(r.error);
  };

  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  const t = data.totals;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Legacy dispatch – confirm customer PO</h1>
        <p className="text-xs text-slate-500">
          S1 dispatch lines without a customer PO (status &quot;PO to be updated&quot;). Confirm the PO suggested from the planning line, or type the customer PO. The confirmation is kept beside the
          legacy row (never changed); dispatch history, order history, differences and pending orders use the confirmed PO.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Kpi label="Lines without PO" value={`${fmtNum(t.lines, 0)} / ${fmtNum(t.mt, 1)} MT`} active={show === 'all'} onClick={() => setShow('all')} />
        <Kpi label="Confirmed" value={`${fmtNum(t.confirmed, 0)} / ${fmtNum(t.confirmedMt, 1)} MT`} tone="green" active={show === 'confirmed'} onClick={() => setShow('confirmed')} />
        <Kpi label="Still to confirm" value={`${fmtNum(t.lines - t.confirmed, 0)} / ${fmtNum(t.mt - t.confirmedMt, 1)} MT`} tone={t.lines > t.confirmed ? 'amber' : 'green'} active={show === 'pending'} onClick={() => setShow('')} />
      </div>
      <TileFilterHead
        id="po-groups"
        tile={show === 'all' ? 'Lines without PO' : show === 'confirmed' ? 'Confirmed' : 'Still to confirm'}
        n={data.groups.reduce((s, g) => s + g.lines, 0)}
        figure={`${fmtNum(data.groups.reduce((s, g) => s + g.mt, 0), 1)} MT`}
        noun={['line', 'lines']}
        filter={`${fmtNum(data.groups.length, 0)} groups${q ? ` · search “${q}”` : ''}`}
        whyZero={show === 'pending' ? 'every legacy dispatch line without a PO is confirmed.' : show === 'confirmed' ? 'no line is confirmed yet.' : 'no legacy dispatch line is without a PO.'}
        onClear={() => setShow('all')}
      />
      <FormError error={error} />
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      <Card
        title="Groups (customer + suggested PO)"
        actions={
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search" className={fieldCls} placeholder="Customer / PO / challan" value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Show" className={fieldCls} value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="pending">To confirm</option>
              <option value="confirmed">Confirmed</option>
              <option value="all">All</option>
            </select>
            {canEdit && (
              <Button type="button" disabled={busy || !groupsSel.length} onClick={() => void confirmSuggested()}>
                Confirm suggested PO ({groupsSel.reduce((s, g) => s + g.lines, 0)} lines)
              </Button>
            )}
            {canEdit && show !== 'pending' && (
              <Button type="button" variant="outline" disabled={busy || !groupsSel.length} onClick={async () => { setBusy(true); await after(await undoLegacyPosAction(groupsSel.flatMap((g) => g.lgRowIds))); }}>
                Undo confirmation
              </Button>
            )}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                <th className="px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={data.groups.length > 0 && sel.size === data.groups.length}
                    onChange={(e) => setSel(e.target.checked ? new Set(data.groups.map(gKey)) : new Set())}
                  />
                </th>
                {['Customer', 'Suggested PO (planning)', 'Past order', 'Lines', 'MT', 'Dates', 'Confirmed', 'Enter customer PO', ''].map((h) => <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.groups.length === 0 && <tr><td colSpan={10} className="px-2 py-6 text-center text-slate-500">Nothing here.</td></tr>}
              {data.groups.map((g) => (
                <Fragment key={gKey(g)}>
                  <tr className="border-b border-slate-100 align-top">
                    <td className="px-2 py-1">
                      <input type="checkbox" aria-label={`Select ${g.customer} ${g.suggestedPo ?? ''}`} checked={sel.has(gKey(g))} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(gKey(g)); else n.delete(gKey(g)); setSel(n); }} />
                    </td>
                    <td className="px-2 py-1">{g.customer}</td>
                    <td className="px-2 py-1 font-semibold">{g.suggestedPo ?? <span className="text-slate-400">none</span>}</td>
                    <td className="px-2 py-1">{g.suggestedOrder ?? <span className="text-amber-700">not a known order</span>}</td>
                    <td className="px-2 py-1 text-right">{g.lines}</td>
                    <td className="px-2 py-1 text-right">{fmtNum(g.mt, 3)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{g.firstDate}{g.lastDate !== g.firstDate ? ` – ${g.lastDate}` : ''}</td>
                    <td className="px-2 py-1">{g.confirmed ? `${g.confirmed} · ${g.confirmedPos}` : ''}</td>
                    <td className="px-2 py-1">
                      {canEdit && (
                        <span className="inline-flex gap-1">
                          <input aria-label="Customer PO" className="w-40 rounded border border-slate-300 px-1 py-0.5" placeholder="Customer PO" value={typed[gKey(g)] ?? ''} onChange={(e) => setTyped({ ...typed, [gKey(g)]: e.target.value })} />
                          <button type="button" disabled={busy} className="text-blue-700 underline" onClick={() => void confirmTyped(g)}>Save</button>
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1"><button type="button" className="text-blue-700 underline" onClick={() => void openGroup(g)}>{open === gKey(g) ? 'Hide' : 'Lines'}</button></td>
                  </tr>
                  {open === gKey(g) && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={10} className="px-4 py-2">
                        <LineTable lines={lines} canEdit={canEdit} busy={busy} onConfirm={async (items) => { setBusy(true); await after(await confirmLegacyPosAction(items)); }} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function LineTable({ lines, canEdit, busy, onConfirm }: { lines: PoLine[]; canEdit: boolean; busy: boolean; onConfirm: (items: { lgRowId: string; mode: string; po?: string }[]) => Promise<void> }) {
  const [po, setPo] = useState<Record<string, string>>({});
  return (
    <table className="text-xs">
      <thead>
        <tr className="text-left text-slate-500">{['Date', 'Challan', 'Mark', 'Pcs', 'Kg', 'Suggested PO', 'Confirmed PO', 'Customer PO', ''].map((h) => <th key={h} className="px-2">{h}</th>)}</tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.lgRowId}>
            <td className="px-2">{l.date}</td>
            <td className="px-2">{l.challan}</td>
            <td className="px-2">{l.mark}</td>
            <td className="px-2 text-right">{l.pcs ?? ''}</td>
            <td className="px-2 text-right">{l.kg === null ? '' : fmtNum(l.kg, 1)}</td>
            <td className="px-2">{l.suggestedPo}</td>
            <td className="px-2">{l.confirmedPo ? `${l.confirmedPo} (${l.confirmSource === 'SUGGESTED' ? 'suggested' : 'entered'}, ${l.confirmedBy ?? ''})` : ''}</td>
            <td className="px-2">
              {canEdit && <input aria-label="Customer PO" className="w-36 rounded border border-slate-300 px-1" value={po[l.lgRowId] ?? ''} onChange={(e) => setPo({ ...po, [l.lgRowId]: e.target.value })} />}
            </td>
            <td className="px-2 whitespace-nowrap">
              {canEdit && (
                <>
                  <button type="button" disabled={busy || !l.suggestedPo} className="mr-2 text-blue-700 underline" onClick={() => void onConfirm([{ lgRowId: l.lgRowId, mode: 'SUGGESTED' }])}>Confirm suggested</button>
                  <button type="button" disabled={busy || !(po[l.lgRowId] ?? '').trim()} className="text-blue-700 underline" onClick={() => void onConfirm([{ lgRowId: l.lgRowId, mode: 'ENTERED', po: po[l.lgRowId] }])}>Save typed</button>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
