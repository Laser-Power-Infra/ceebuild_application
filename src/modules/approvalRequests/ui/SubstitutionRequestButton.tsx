'use client';

import { useState } from 'react';
import { fieldCls, labelCls } from '@/components/Modal';
import { RequestApprovalButton } from './RequestApprovalButton';

/** Production: request a section substitution against the approved drawing (Admin decides). */
export function SubstitutionRequestButton({ orderId, markNo = '', fromSection = '' }: { orderId: number; markNo?: string; fromSection?: string }) {
  const [mark, setMark] = useState(markNo);
  const [from, setFrom] = useState(fromSection);
  const [to, setTo] = useState('');
  return (
    <RequestApprovalButton
      type="SECTION_SUBSTITUTION"
      orderId={orderId}
      label="Request section substitution"
      size="default"
      getPayload={() => ({ markNo: mark, fromSection: from, toSection: to })}
      fields={
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className={labelCls} htmlFor="sub-mark">Mark</label>
            <input id="sub-mark" required className={fieldCls} value={mark} onChange={(e) => setMark(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sub-from">Drawing section</label>
            <input id="sub-from" required className={fieldCls} value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="sub-to">Substitute section</label>
            <input id="sub-to" required className={fieldCls} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      }
    />
  );
}
