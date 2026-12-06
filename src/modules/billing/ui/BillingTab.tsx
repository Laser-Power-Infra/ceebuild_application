'use client';

import { useState } from 'react';
import { RegisterTable } from '@/modules/registers/ui/RegisterTable';
import { BILLING_KEYS, REGISTER_LABELS, type RegisterKey } from '@/modules/registers/columns';
import { AgeingStrip } from './AgeingStrip';

/** Billing & collection for one order (order page) or all orders (/billing when orderId is omitted). */
// /billing (all orders): the register comes from the URL (?reg=, left-panel sub-items, Puja 06-12-2026) and there is no
// tab row; on one order's page the row stays (tabs of that record).
export function BillingTab({ orderId, role, onChanged, reg = null }: { orderId?: number; role: string; onChanged?: () => void; reg?: string | null }) {
  const fromUrl = orderId === undefined;
  const [tab, setTab] = useState<RegisterKey>(fromUrl && (BILLING_KEYS as readonly string[]).includes(reg ?? '') ? (reg as RegisterKey) : 'invoice');
  const [reload, setReload] = useState(0);
  return (
    <div className="flex flex-col gap-4">
      <AgeingStrip orderId={orderId} reloadToken={reload} />
      {fromUrl && <h2 className="text-sm font-semibold text-slate-800">{REGISTER_LABELS[tab]}</h2>}
      <div role="tablist" aria-label="Billing registers" className={`flex gap-1 border-b border-slate-200${fromUrl ? ' hidden' : ''}`}>
        {BILLING_KEYS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`-mb-px rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {REGISTER_LABELS[k]}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        <RegisterTable
          key={tab}
          register={tab}
          orderId={orderId}
          role={role}
          onChanged={() => {
            setReload((n) => n + 1);
            onChanged?.();
          }}
        />
      </div>
    </div>
  );
}
