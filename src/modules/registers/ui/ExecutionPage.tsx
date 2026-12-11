'use client';

import { EXECUTION_KEYS, REGISTER_LABELS, type RegisterKey } from '../columns';
import { RegisterTable } from './RegisterTable';

/** All orders' after-fabrication registers in one place; entries are added from each order's page. */
const QUALITY_KEYS: readonly RegisterKey[] = ['stage', 'galv', 'inspection'];

// Puja 06-12-2026: the registers are left-panel sub-items (?reg=…); the first one opens by default.
export function ExecutionPage({ role, view = 'all', reg = null }: { role: string; view?: 'all' | 'quality'; reg?: string | null }) {
  const keys: readonly RegisterKey[] = view === 'quality' ? QUALITY_KEYS : EXECUTION_KEYS;
  const tab: RegisterKey = (keys as readonly string[]).includes(reg ?? '') ? (reg as RegisterKey) : keys[0];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{view === 'quality' ? 'Quality registers' : 'Inspection & dispatch'}</h1>
        <p className="text-xs text-slate-500">
          {view === 'quality' ? 'Stage inspection, galvanising and inspection/MC across all orders.' : 'Stage inspection, galvanising, inspection/MC, DI and dispatch across all orders.'}
        </p>
      </div>
      <h2 className="text-sm font-semibold text-slate-800">{REGISTER_LABELS[tab]}</h2>
      <div>
        {/* Rule 241 (Puja 11-12-2026): the stage / galvanising registers of the Quality view are factory screens (WO no.,
            no client); the inspection register is inspection stage and keeps the party. */}
        <RegisterTable key={tab} register={tab} role={role} factory={view === 'quality' && tab !== 'inspection'} />
      </div>
    </div>
  );
}
