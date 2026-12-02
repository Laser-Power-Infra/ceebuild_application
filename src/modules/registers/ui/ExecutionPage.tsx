'use client';

import { opsActions } from '@/lib/opsSlice';
import { useAppDispatch, useAppSelector } from '@/lib/store';
import { EXECUTION_KEYS, REGISTER_LABELS, type RegisterKey } from '../columns';
import { RegisterTable } from './RegisterTable';

/** All orders' after-fabrication registers in one place; entries are added from each order's page. */
const QUALITY_KEYS: readonly RegisterKey[] = ['stage', 'galv', 'inspection'];

export function ExecutionPage({ role, view = 'all' }: { role: string; view?: 'all' | 'quality' }) {
  const dispatch = useAppDispatch();
  const stored = useAppSelector((s) => s.ops.executionTab);
  const keys: readonly RegisterKey[] = view === 'quality' ? QUALITY_KEYS : EXECUTION_KEYS;
  const tab: RegisterKey = (keys as readonly string[]).includes(stored) ? (stored as RegisterKey) : 'galv';
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{view === 'quality' ? 'Quality registers' : 'Inspection & dispatch'}</h1>
        <p className="text-xs text-slate-500">
          {view === 'quality' ? 'Stage inspection, galvanising and inspection/MC across all orders.' : 'Stage inspection, galvanising, inspection/MC, DI and dispatch across all orders.'}
        </p>
      </div>
      <div role="tablist" aria-label="Registers" className="flex flex-wrap gap-1 border-b border-slate-200">
        {keys.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => dispatch(opsActions.setExecutionTab(k))}
            className={`-mb-px rounded-t-lg border-b-2 px-4 py-2 text-xs font-bold ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {REGISTER_LABELS[k]}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        <RegisterTable key={tab} register={tab} role={role} />
      </div>
    </div>
  );
}
