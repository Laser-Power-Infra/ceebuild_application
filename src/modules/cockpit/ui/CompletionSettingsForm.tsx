'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { saveCompletionSettingsAction } from '@/app/actions/completionDates';
import type { CompletionSettingsView } from '../server/completionHistory';

type NumKey = 'factoryLeadMinDays' | 'factoryLeadMaxDays' | 'snapshotStaleDays' | 'historyDays' | 'minShiftDays';

/** Admin form: factory lead for the projected inspection readiness + completion history (GAPS_m14 WP1 / WP5). */
export function CompletionSettingsForm({ initial, role }: { initial: CompletionSettingsView; role: string }) {
  const isAdmin = isAdminRole(role);
  const [values, setValues] = useState(initial);
  const [d, setD] = useState<Record<NumKey, string>>({
    factoryLeadMinDays: String(initial.factoryLeadMinDays),
    factoryLeadMaxDays: String(initial.factoryLeadMaxDays),
    snapshotStaleDays: String(initial.snapshotStaleDays),
    historyDays: String(initial.historyDays),
    minShiftDays: String(initial.minShiftDays),
  });
  const [onProj, setOnProj] = useState(initial.callDueFromProjection);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const field = (k: NumKey, label: string, help: string) => (
    <div>
      <label className={labelCls} htmlFor={`cd-${k}`}>{label}</label>
      <input id={`cd-${k}`} type="number" disabled={!isAdmin} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
      <p className="mt-1 text-[11px] text-slate-500">{help}</p>
    </div>
  );

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        setSaved(false);
        const r = await saveCompletionSettingsAction({ ...d, callDueFromProjection: onProj });
        if (!r.success) return setError(r.error);
        setValues(r.data);
        setSaved(true);
      }}
    >
      <h2 className="text-sm font-semibold text-slate-900">Expected completion & inspection readiness</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {field('factoryLeadMinDays', 'Factory lead – min days', 'Days after RM receipt (Aanchal date) the lot can be ready; the call is due this − lead days.')}
        {field('factoryLeadMaxDays', 'Factory lead – max days', 'Upper end of the readiness window; pre-filled as readiness in a new call.')}
        {field('snapshotStaleDays', 'Snapshot valid for (days)', 'An older daily snapshot is not used for the "Call due" flag.')}
        {field('historyDays', 'History shown (days)', 'Days of expected-date history on the order Overview.')}
        {field('minShiftDays', 'Smallest shift listed (days)', 'Moves of the expected date smaller than this are not listed.')}
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-700">
        <input type="checkbox" disabled={!isAdmin} checked={onProj} onChange={(e) => setOnProj(e.target.checked)} />
        Raise &quot;Inspection call due&quot; from the projected readiness even when no call draft exists
      </label>
      <FormError error={error} />
      {saved && <p className="text-xs font-semibold text-emerald-700">Saved.</p>}
      {isAdmin ? (
        <Button type="submit" className="self-end">
          <Save /> Save
        </Button>
      ) : (
        <p className="text-xs text-slate-500">Only an Admin can change these.</p>
      )}
      {values.updatedByName && <p className="text-[11px] text-slate-400">Last changed by {values.updatedByName}</p>}
    </form>
  );
}
