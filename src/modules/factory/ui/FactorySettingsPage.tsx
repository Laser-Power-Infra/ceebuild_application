'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { factorySettingsAction, idleReasonsAction, saveIdleReasonAction, updateFactorySettingsAction } from '@/app/actions/factory';

type S = Extract<Awaited<ReturnType<typeof factorySettingsAction>>, { success: true }>['data'];
type Reason = Extract<Awaited<ReturnType<typeof idleReasonsAction>>, { success: true }>['data'][number];

const FIELDS: [keyof S, string, string][] = [
  ['shiftStartHour', 'Shift start hour (0–23)', 'num'],
  ['shiftEndHour', 'Shift end hour (1–24)', 'num'],
  ['skipHours', 'Hours without entry (lunch), e.g. 13', 'list'],
  ['offWeekdays', 'Off weekdays (0 = Sunday)', 'list'],
  ['hourlyGraceMinutes', 'Grace minutes after the hour', 'num'],
  ['hourlyEntryUser', 'Hourly entry by (name)', 'text'],
  ['hourlyRecipients', 'Hourly WhatsApp to (mobiles, comma)', 'list'],
  ['escalateAfterSlots', 'Escalate after N hours idle / not entered', 'num'],
  ['escalationRecipients', 'Escalation WhatsApp to (mobiles)', 'list'],
  ['calibrationLeadDays', 'Calibration alert lead days', 'num'],
  ['calibrationRecipients', 'Calibration alert to (mobiles)', 'list'],
  ['maintenancePerson', 'Maintenance person (job card)', 'text'],
  ['toolAlertPct', 'Tool life alert at %', 'num'],
];

/** Factory Settings (Admin): shift hours, hourly check recipients / escalation, calibration lead, maintenance person, idle reasons. */
const asText = (d: S) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'boolean' ? v : Array.isArray(v) ? v.join(', ') : (v ?? '').toString()]));

export function FactorySettingsPage({ role, initial }: { role: string; initial?: { s: Awaited<ReturnType<typeof factorySettingsAction>>; reasons: Awaited<ReturnType<typeof idleReasonsAction>> } }) {
  const canEdit = can(role, 'settings.edit');
  const [s, setS] = useState<Record<string, string | boolean>>(initial?.s.success ? asText(initial.s.data) : {});
  const [reasons, setReasons] = useState<Reason[]>(okOr(initial?.reasons, []));
  const [error, setError] = useState(errOf(initial?.s));
  const [saved, setSaved] = useState('');
  const [nr, setNr] = useState({ code: '', label: '' });

  const load = useCallback(async () => {
    const [r, x] = await Promise.all([factorySettingsAction(), idleReasonsAction()]);
    if (!r.success) return setError(r.error);
    setS(asText(r.data));
    if (x.success) setReasons(x.data);
  }, []);
  useLoadEffect(load, initial);

  const save = async () => {
    const { updatedByName: _u, ...rest } = s;
    void _u;
    const r = await updateFactorySettingsAction(rest);
    if (!r.success) return setError(r.error);
    setError('');
    setSaved('Saved.');
    await load();
  };

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Factory Settings</h1>
        <p className="text-xs text-slate-500">Used by the hourly entry, the n8n hourly check (/api/n8n/hourly-check), calibration alerts (/api/n8n/calibration-due), maintenance job card and tool life. Blank names / mobiles = pending input from management.</p>
      </div>
      <FormError error={error} />
      <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3">
        {FIELDS.map(([k, l]) => (
          <label key={k}>
            <span className={labelCls}>{l}</span>
            <input className={fieldCls} disabled={!canEdit} value={String(s[k] ?? '')} placeholder={['hourlyEntryUser', 'maintenancePerson'].includes(k) ? 'pending input' : ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm sm:col-span-3">
          <input type="checkbox" disabled={!canEdit} checked={s.hourlyAutoSend === true} onChange={(e) => setS({ ...s, hourlyAutoSend: e.target.checked })} />
          <span><b>Send WhatsApp automatically</b> (hourly check, escalation, calibration due). OFF = messages are only logged as &quot;would send&quot;. Keep OFF during development / tests.</span>
        </label>
        {/* No Save until the settings were read (a failed read must not save blanks / defaults over them). */}
        {canEdit && Object.keys(s).length > 0 && (
          <div className="flex items-center gap-2 sm:col-span-3">
            <Button type="button" onClick={() => void save()}>Save settings</Button>
            {saved && <span className="text-xs text-emerald-700">{saved}</span>}
            {s.updatedByName && <span className="text-xs text-slate-500">Last change by {String(s.updatedByName)}</span>}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold text-slate-900">Idle reasons (hourly entry)</h2>
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Code', 'Label', 'Active', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {reasons.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.active ? '' : 'text-slate-400'}`}>
                <td className="px-2 py-1 font-semibold">{r.code}</td>
                <td className="px-2 py-1">{r.label}</td>
                <td className="px-2 py-1">{r.active ? 'Yes' : 'No'}</td>
                <td className="px-2 py-1">
                  {canEdit && (
                    <>
                      <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={async () => { const l = prompt('Label', r.label); if (!l) return; const x = await saveIdleReasonAction({ ...r, label: l }); if (!x.success) setError(x.error); await load(); }}>Edit</button>
                      <button type="button" className="text-slate-600 hover:underline" onClick={async () => { const x = await saveIdleReasonAction({ ...r, active: !r.active }); if (!x.success) setError(x.error); await load(); }}>{r.active ? 'Switch off' : 'Switch on'}</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit && (
          <div className="mt-2 flex gap-2 text-xs">
            <input className="rounded border border-slate-200 px-2 py-1" placeholder="CODE" value={nr.code} onChange={(e) => setNr({ ...nr, code: e.target.value })} />
            <input className="min-w-[260px] rounded border border-slate-200 px-2 py-1" placeholder="Label" value={nr.label} onChange={(e) => setNr({ ...nr, label: e.target.value })} />
            <Button type="button" size="sm" variant="outline" onClick={async () => { const x = await saveIdleReasonAction({ ...nr, sortOrder: reasons.length + 1 }); if (!x.success) return setError(x.error); setNr({ code: '', label: '' }); await load(); }}>Add reason</Button>
          </div>
        )}
      </section>
    </div>
  );
}
