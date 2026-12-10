'use client';

import { can } from '@/lib/auth/permissions';
import { useState } from 'react';
import { EntriesTable } from './EntriesTable';
import { MachinePlanView } from './MachinePlanView';
import { ProgressView } from './ProgressView';
import { MarkStagesView } from './MarkStagesView';
import { RoutingEditor } from './RoutingEditor';
import { ProductionPlanView } from './ProductionPlanView';
import { StockCoverPanel } from './StockCoverPanel';

type Sub = 'jobs' | 'progress' | 'routing' | 'plan' | 'entries';
const SUBS: { key: Sub; label: string }[] = [
  { key: 'jobs', label: 'Production plan (job card)' },
  { key: 'progress', label: 'Progress' },
  { key: 'routing', label: 'Routing' },
  { key: 'plan', label: 'Machine plan' },
  { key: 'entries', label: 'Daily entries' },
];

/** Production for one order: progress by mark, routing, machine load/bottleneck and daily entries. */
export function OrderProductionTab({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const [sub, setSub] = useState<Sub>('jobs');
  // Routing or entries change the progress and the plan.
  const [token, setToken] = useState(0);
  const bump = () => {
    setToken((n) => n + 1);
    onChanged?.();
  };
  const canEdit = can(role, 'production.edit');

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Production" className="inline-flex w-fit rounded-lg border border-slate-200 bg-slate-50 p-0.5">
        {SUBS.map((s) => (
          <button
            key={s.key}
            role="tab"
            type="button"
            aria-selected={sub === s.key}
            onClick={() => setSub(s.key)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${sub === s.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {sub === 'jobs' && (
          <div className="flex flex-col gap-4">
            {/* Stock first (Puja 10-12-2026): pieces from stock per mark and the plan left to cut. */}
            <StockCoverPanel orderId={orderId} reloadToken={token} />
            <ProductionPlanView orderId={orderId} role={role} onChanged={bump} />
          </div>
        )}
        {sub === 'progress' && (
          <div className="flex flex-col gap-4">
            <MarkStagesView orderId={orderId} reloadToken={token} />
            <ProgressView orderId={orderId} reloadToken={token} />
          </div>
        )}
        {sub === 'routing' && <RoutingEditor orderId={orderId} canEdit={canEdit} onSaved={bump} />}
        {sub === 'plan' && <MachinePlanView orderId={orderId} reloadToken={token} />}
        {sub === 'entries' && <EntriesTable orderId={orderId} role={role} onChanged={bump} />}
      </div>
    </div>
  );
}
