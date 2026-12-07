'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { can } from '@/lib/auth/permissions';
import { PENDING_FLAG_WORKING_DAYS } from '@/lib/approvals/register';
import { orderRegisterAction, pendingRegisterAction } from '@/app/actions/approvals';
import { Card, Notice } from '@/modules/rm/ui/parts';
import type { OrderRegister, RegisterRow } from '../server/register';
import { AddEntryDialog, RegisterTable } from './RegisterTable';

/** Order -> Documents for approval (QAP, drawings, assembly drawings, other). */
export function ApprovalRegisterTab({ orderId, role }: { orderId: number; role: string }) {
  const [data, setData] = useState<OrderRegister | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const canEdit = can(role, 'drawings.approve');
  const load = useCallback(async () => {
    const r = await orderRegisterAction(orderId);
    if (r.success) setData(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  return (
    <div className="flex flex-col gap-3">
      {!data.qap.approved && <Notice tone="red">Inspection offer flagged – {data.qap.detail}</Notice>}
      {data.overdue > 0 && <Notice tone="amber">{data.overdue} document(s) pending with the client for more than {PENDING_FLAG_WORKING_DAYS} working days.</Notice>}
      <Card
        title="Documents for approval"
        actions={
          canEdit && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus /> Add document sent outside the app
            </Button>
          )
        }
      >
        <p className="mb-2 text-[11px] text-slate-500">
          QAP sent, drawings for approval submitted and assembly drawings sent from the app are logged automatically; documents mailed outside the app are added here or by the n8n mail reader. A newer revision supersedes the older one.
        </p>
        <RegisterTable rows={data.rows} canEdit={canEdit} onChanged={() => void load()} />
      </Card>
      {adding && (
        <AddEntryDialog
          orderId={orderId}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

/** /planning/approvals – company-wide list of documents awaiting the client's approval. */
export function ApprovalsPendingPage({ role }: { role: string }) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await pendingRegisterAction(all);
    if (r.success) setRows(r.data);
    else setError(r.error);
  }, [all]);
  useEffect(() => {
    void load();
  }, [load]);
  const overdue = rows?.filter((r) => r.overdue).length ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Approvals Pending</h1>
          <p className="text-xs text-slate-500">
            Every QAP, drawing and assembly drawing sent to clients and not yet decided. Flagged red after {PENDING_FLAG_WORKING_DAYS} working days (Sunday off).
          </p>
        </div>
        <div className="flex-1" />
        <label className="flex items-center gap-1 text-xs text-slate-600">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show decided entries too
        </label>
      </div>
      {overdue > 0 && <Notice tone="red">{overdue} document(s) pending more than {PENDING_FLAG_WORKING_DAYS} working days – follow up with the client.</Notice>}
      <Card>{!rows ? <p className="text-sm text-slate-500">{error || 'Loading…'}</p> : <RegisterTable rows={rows} canEdit={can(role, 'drawings.approve')} showOrder onChanged={() => void load()} />}</Card>
    </div>
  );
}
