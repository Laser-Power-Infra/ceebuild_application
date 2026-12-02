'use client';

import { useCallback, useEffect, useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/lib/auth/permissions';
import { REVIEW_LABEL, type ReviewDecision } from '@/lib/orders/dormant';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { decideDormantAction, dormantOrdersAction } from '@/app/actions/dormantOrders';
import type { DormantRow } from '../server/dormant';

const key = (r: DormantRow) => `${r.scope}:${r.id}`;

/** Open orders (app + past) with no production / movement / dispatch for N days – bulk Live / Short-closed / Cancelled. */
export function DormantOrdersPage({ role }: { role: string }) {
  const canDecide = can(role, 'orders.cancel');
  const [days, setDays] = useState('60');
  const [rows, setRows] = useState<DormantRow[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [decision, setDecision] = useState<ReviewDecision>('LIVE');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await dormantOrdersAction(Number(days) || 60);
    if (r.success) setRows(r.data.rows);
    else setError(r.error);
  }, [days]);
  useEffect(() => {
    void load();
  }, [load]);

  const apply = async () => {
    if (!rows) return;
    setBusy(true);
    const items = rows.filter((r) => sel.has(key(r))).map((r) => ({ scope: r.scope, id: r.id }));
    const r = await decideDormantAction({ decision, reason, items });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setError(r.data.errors.length ? r.data.errors.slice(0, 3).join(' ') : '');
    setMsg(`${r.data.done} order(s) marked ${REVIEW_LABEL[decision].toLowerCase()}.`);
    setSel(new Set());
    setReason('');
    await load();
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Dormant open orders</h1>
        <p className="text-xs text-slate-500">
          Open orders (app and past / legacy) with no production, movement, galvanising, inspection or dispatch for the chosen number of days. Confirm each as Live (the clock restarts),
          Short-closed (balance not supplied) or Cancelled. App orders are closed as on the order page; past orders are closed in the app only (legacy rows are never changed).
        </p>
      </div>
      <FormError error={error} />
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      <Card
        title={rows ? `${rows.length} dormant order(s)` : 'Dormant orders'}
        actions={
          <label className="text-xs font-semibold text-slate-700">
            No activity for (days){' '}
            <input aria-label="Days" className="w-20 rounded border border-slate-300 px-1 py-0.5" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
        }
      >
        {canDecide && (
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <select aria-label="Decision" className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value as ReviewDecision)}>
              {(['LIVE', 'SHORT_CLOSED', 'CANCELLED'] as const).map((d) => <option key={d} value={d}>{REVIEW_LABEL[d]}</option>)}
            </select>
            <input aria-label="Reason" className={`${fieldCls} max-w-md`} placeholder={decision === 'LIVE' ? 'Note (optional)' : 'Reason (required)'} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button type="button" disabled={busy || !sel.size} onClick={() => void apply()}>Apply to {sel.size} selected</Button>
          </div>
        )}
        {!rows ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-1.5">
                    <input type="checkbox" aria-label="Select all" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map(key)) : new Set())} />
                  </th>
                  {['Source', 'PO', 'Client', 'Project', 'PO date', 'Status', 'Balance MT', 'Last activity', 'Idle days', 'Last review'].map((h) => <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={11} className="px-2 py-6 text-center text-slate-500">No dormant open orders.</td></tr>}
                {rows.map((r) => (
                  <tr key={key(r)} className="border-b border-slate-100 align-top">
                    <td className="px-2 py-1">
                      <input type="checkbox" aria-label={`Select ${r.po}`} checked={sel.has(key(r))} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(key(r)); else n.delete(key(r)); setSel(n); }} />
                    </td>
                    <td className="px-2 py-1"><Badge tone={r.scope === 'APP' ? 'blue' : 'slate'}>{r.scope === 'APP' ? 'App' : 'Past'}</Badge></td>
                    <td className="px-2 py-1 font-semibold">{r.scope === 'APP' ? <a className="text-blue-700 underline" href={`/orders/${r.id}`}>{r.po}</a> : r.po}</td>
                    <td className="px-2 py-1">{r.client}</td>
                    <td className="px-2 py-1">{r.project}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.poDate}</td>
                    <td className="px-2 py-1">{r.status}</td>
                    <td className="px-2 py-1 text-right">{r.balanceMt === null ? '–' : fmtNum(r.balanceMt, 3)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.lastActivity ? `${r.lastActivity} (${r.lastActivityWhat})` : 'none recorded'}</td>
                    <td className="px-2 py-1 text-right font-semibold">{r.idleDays}</td>
                    <td className="px-2 py-1">{r.review ? `${REVIEW_LABEL[r.review.decision]} ${r.review.on}${r.review.by ? ` (${r.review.by})` : ''}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
