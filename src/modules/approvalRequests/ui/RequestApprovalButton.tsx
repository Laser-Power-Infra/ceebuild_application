'use client';

import { useState, type ReactNode } from 'react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { requestApprovalAction } from '@/app/actions/approvalRequests';
import { REQUEST_LABELS, type RequestType } from '@/lib/approvalRequests';

/**
 * "Request approval" (Production): sends one of the Admin-only approvals to Admin with a reason.
 * `fields` renders extra inputs; `getPayload` builds the payload from them when the form is sent.
 */
export function RequestApprovalButton({
  type,
  orderId,
  payload,
  getPayload,
  fields,
  label,
  size = 'sm',
  variant = 'outline',
}: {
  type: RequestType;
  orderId?: number | null;
  payload?: Record<string, unknown>;
  getPayload?: () => Record<string, unknown>;
  fields?: ReactNode;
  label?: string;
  size?: 'sm' | 'default';
  variant?: 'outline' | 'default';
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => { setOpen(true); setError(''); }} disabled={sent !== null}>
        {sent !== null ? `Requested (#${sent})` : (label ?? 'Request approval')}
      </Button>
      {open && (
        <Modal title={`Request Admin approval – ${REQUEST_LABELS[type]}`} onClose={() => setOpen(false)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const r = await requestApprovalAction({ type, orderId: orderId ?? null, payload: { ...(payload ?? {}), ...(getPayload?.() ?? {}) }, reason });
              setBusy(false);
              if (!r.success) return setError(r.error);
              setSent(r.data.id);
              setOpen(false);
            }}
          >
            {fields}
            <div>
              <label className={labelCls} htmlFor="ar-reason">Reason (goes to Admin and the Audit Log)</label>
              <textarea id="ar-reason" required minLength={5} maxLength={1000} className={fieldCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <p className="text-xs text-slate-500">Admin approves or rejects it on Approval Requests; on approval the change is applied as Admin.</p>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
