'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Badge, Card, type Tone } from '@/modules/rm/ui/parts';
import { decideApprovalRequestAction, listApprovalRequestsAction, withdrawApprovalRequestAction } from '@/app/actions/approvalRequests';
import type { ApprovalRequestView } from '../server';

const TONE: Record<string, Tone> = { PENDING: 'amber', APPLYING: 'blue', APPROVED: 'green', REJECTED: 'red', WITHDRAWN: 'slate', FAILED: 'red' };
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '–');

/** Approvals that stay with Admin; Production (Satya) requests them. Admin approves = the change is applied. */
export function ApprovalRequestsPage({ role }: { role: string }) {
  const isAdmin = isAdminRole(role);
  const [status, setStatus] = useState('PENDING');
  const [rows, setRows] = useState<ApprovalRequestView[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [remark, setRemark] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  // Bulk approval (user 04-12-2026): tick several pending requests, one remark, Approve / Reject selected.
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [bulkRemark, setBulkRemark] = useState('');

  const load = useCallback(async () => {
    const r = await listApprovalRequestsAction({ status });
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [status]);
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: number, approve: boolean) => {
    setBusy(id);
    setError('');
    const r = await decideApprovalRequestAction(id, approve, remark[id] ?? '');
    setBusy(null);
    if (!r.success) return setError(r.error);
    setMsg(`Request #${id} ${r.data.status.toLowerCase()}${'result' in r.data && r.data.result ? `: ${r.data.result}` : ''}`);
    await load();
  };
  const decideMany = async (approve: boolean) => {
    const ids = [...picked];
    if (!ids.length) return;
    if (!approve && !bulkRemark.trim()) return setError('Give the remark to reject the selected requests.');
    setBusy(-1);
    setError('');
    const fails: string[] = [];
    let ok = 0;
    for (const id of ids) {
      const r = await decideApprovalRequestAction(id, approve, bulkRemark || remark[id] || '');
      if (r.success) ok++;
      else fails.push(`#${id}: ${r.error}`);
    }
    setBusy(null);
    setPicked(new Set());
    setMsg(`${ok} request(s) ${approve ? 'approved' : 'rejected'}.`);
    if (fails.length) setError(fails.slice(0, 5).join(' · '));
    await load();
  };
  const withdraw = async (id: number) => {
    setBusy(id);
    const r = await withdrawApprovalRequestAction(id);
    setBusy(null);
    if (!r.success) return setError(r.error);
    await load();
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Approval requests</h1>
        <p className="text-xs text-slate-500">
          Approvals that stay with Admin (Puja 28-11): RM lot rejection / acceptance above the scrap limit, use of &quot;Not to be cut&quot; bars or re-plan of reserved bars, section
          substitution, order cancellation / quantity reduction, Planning Settings changes. Stock assign requests are approved by rule when clear (wastage within the limit, same
          section, no other order as good, within the order&apos;s open need – shown &quot;Auto&quot; under Approved, Puja reviews them); the rest stay here with the reason. Production requests them; Approve applies the change through the same action as the Admin
          button. Everything is in the Audit Log.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <select aria-label="Status" className={`${fieldCls} max-w-48`} value={status} onChange={(e) => setStatus(e.target.value)}>
          {['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'ALL'].map((s) => (
            <option key={s} value={s}>{s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}</option>
          ))}
        </select>
      </div>
      <FormError error={error} />
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      {isAdmin && rows && rows.some((r) => r.status === 'PENDING') && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
          <label className="text-xs"><input type="checkbox" checked={rows.filter((r) => r.status === 'PENDING').every((r) => picked.has(r.id))} onChange={(e) => setPicked(e.target.checked ? new Set(rows.filter((r) => r.status === 'PENDING').map((r) => r.id)) : new Set())} /> Select all pending</label>
          <input aria-label="Remark for the selected" placeholder="Remark (needed to reject)" className={`${fieldCls} max-w-xs`} value={bulkRemark} onChange={(e) => setBulkRemark(e.target.value)} />
          <Button size="sm" disabled={busy !== null || !picked.size} onClick={() => void decideMany(true)}>Approve selected ({picked.size})</Button>
          <Button size="sm" variant="outline" disabled={busy !== null || !picked.size} onClick={() => void decideMany(false)}>Reject selected</Button>
        </div>
      )}
      <Card title={`Requests (${rows?.length ?? '…'})`}>
        {!rows ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>{['', '#', 'Type', 'Order', 'Request', 'Reason', 'By / when', 'Status', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-1">{isAdmin && r.status === 'PENDING' && <input type="checkbox" aria-label={`Select request ${r.id}`} checked={picked.has(r.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.id); else n.delete(r.id); setPicked(n); }} />}</td>
                    <td className="px-2 py-1">{r.id}</td>
                    <td className="px-2 py-1">
                      {r.typeLabel}
                      {r.type === 'CUTTING_REVIEW' && <div><Link className="text-blue-700 hover:underline" href="/factory/production-plan?tab=review">Review report (before / after per bar)</Link></div>}
                      {r.type === 'DRAWING_PACK' && Array.isArray(r.payload.files) && (
                        <div className="flex flex-col">
                          {(r.payload.files as { label?: string; fileId?: number }[]).filter((f) => Number(f.fileId) > 0).map((f) => (
                            <a key={f.fileId} className="text-blue-700 hover:underline" href={`/api/drawings/open?id=${f.fileId}`} target="_blank" rel="noreferrer">{f.label ?? `File #${f.fileId}`}</a>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-1">{r.orderId ? <Link className="text-blue-700 hover:underline" href={`/orders/${r.orderId}`}>{r.order}</Link> : '–'}</td>
                    <td className="max-w-xs px-2 py-1">{r.summary}</td>
                    <td className="max-w-xs px-2 py-1">{r.reason}</td>
                    <td className="px-2 py-1">{r.requestedByName ?? '–'}<br /><span className="text-slate-400">{dt(r.requestedAt)}</span></td>
                    <td className="px-2 py-1">
                      <Badge tone={TONE[r.status] ?? 'slate'}>{r.status}</Badge>
                      {r.auto && <> <Badge tone="blue">Auto</Badge></>}
                      {r.auto && r.status === 'APPROVED' && isAdmin && (
                        <div><Link className="text-blue-700 hover:underline" href={`/fix?list=stockauto&k=${encodeURIComponent(`req:${r.id}`)}&back=${encodeURIComponent('/production/approval-requests')}`}>Review (not OK = bars back to free)</Link></div>
                      )}
                      {r.decidedByName && <div className="text-slate-500">{r.decidedByName}, {dt(r.decidedAt)}</div>}
                      {r.remark && <div className="text-slate-500">Remark: {r.remark}</div>}
                      {r.result && <div className="text-slate-500">{r.result}</div>}
                    </td>
                    <td className="px-2 py-1">
                      {r.status === 'PENDING' && isAdmin && (
                        <div className="flex min-w-56 flex-col gap-1">
                          <input aria-label="Remark" placeholder="Remark (needed to reject)" className={fieldCls} value={remark[r.id] ?? ''} onChange={(e) => setRemark((m) => ({ ...m, [r.id]: e.target.value }))} />
                          <div className="flex gap-1">
                            <Button size="sm" disabled={busy === r.id} onClick={() => void decide(r.id, true)}>Approve</Button>
                            <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void decide(r.id, false)}>Reject</Button>
                          </div>
                        </div>
                      )}
                      {r.status === 'PENDING' && !isAdmin && (
                        <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => void withdraw(r.id)}>Withdraw</Button>
                      )}
                    </td>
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
