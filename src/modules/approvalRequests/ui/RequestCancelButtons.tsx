'use client';

import { useState } from 'react';
import { fieldCls, labelCls } from '@/components/Modal';
import { RequestApprovalButton } from './RequestApprovalButton';

const REASONS = { CLIENT_CANCELLED: 'Cancelled by client', PO_REJECTED: 'PO rejected / withdrawn by client', SUPERSEDED: 'Superseded by new PO', DUPLICATE: 'Duplicate entry', SHORT_CLOSED: 'Short-closed (balance not to be supplied)' };

/** Production: request an order cancellation / quantity reduction (Admin decides on Approval Requests). */
export function RequestCancelButtons({ orderId }: { orderId: number }) {
  const [reason, setReason] = useState('CLIENT_CANCELLED');
  const [replacedByPo, setReplacedByPo] = useState('');
  const [mt, setMt] = useState('');
  return (
    <>
      <RequestApprovalButton
        type="ORDER_CANCEL"
        orderId={orderId}
        label="Request cancellation"
        getPayload={() => ({ reason, replacedByPo })}
        fields={
          <>
            <div>
              <label className={labelCls} htmlFor="rq-cr">Cancellation reason</label>
              <select id="rq-cr" className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)}>
                {Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {reason === 'SUPERSEDED' && (
              <div>
                <label className={labelCls} htmlFor="rq-po">Replaced by PO</label>
                <input id="rq-po" className={fieldCls} value={replacedByPo} onChange={(e) => setReplacedByPo(e.target.value)} />
              </div>
            )}
          </>
        }
      />
      <RequestApprovalButton
        type="QTY_CUT"
        orderId={orderId}
        label="Request qty reduction"
        getPayload={() => ({ mt: Number(mt) })}
        fields={
          <div>
            <label className={labelCls} htmlFor="rq-mt">Cancelled (not to be supplied) qty, MT – total</label>
            <input id="rq-mt" type="number" step="0.001" min={0} required className={fieldCls} value={mt} onChange={(e) => setMt(e.target.value)} />
          </div>
        }
      />
    </>
  );
}
