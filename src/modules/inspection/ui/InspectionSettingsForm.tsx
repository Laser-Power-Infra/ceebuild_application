'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { updateInspectionSettingsAction } from '@/app/actions/inspectionCalls';
import type { InspectionSettingsValues } from '../types';

/** Admin form for inspection call defaults and the CCPL running number; read-only for others. */
export function InspectionSettingsForm({ initial, role }: { initial: InspectionSettingsValues; role: string }) {
  const isAdmin = isAdminRole(role);
  const [values, setValues] = useState(initial);
  const [d, setD] = useState({
    contactPerson: initial.contactPerson ?? '',
    contactMobile: initial.contactMobile ?? '',
    lccNoticeMobile: initial.lccNoticeMobile ?? '',
    place: initial.place,
    lastCallNo: String(initial.lastCallNo),
    lastCallFy: initial.lastCallFy ?? '',
    defaultLeadDays: String(initial.defaultLeadDays),
  });
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const field = (k: keyof typeof d, label: string, help: string, type = 'text') => (
    <div>
      <label className={labelCls} htmlFor={`is-${k}`}>{label}</label>
      <input id={`is-${k}`} type={type} disabled={!isAdmin} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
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
        const r = await updateInspectionSettingsAction(d);
        if (!r.success) return setError(r.error);
        setValues(r.data);
        setSaved(true);
      }}
    >
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-slate-900">Inspection calls</h2>
        <span className="text-xs text-slate-500">Next call no: <b>{values.nextCallNo}</b></span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {field('contactPerson', 'Contact person', 'Named in the call letter (place of inspection).')}
        {field('contactMobile', 'Contact mobile', 'Shown next to the contact person. Inspection notices (20 MT ready) go here when no own notice mobile is set.')}
        {field('lccNoticeMobile', "Puja's mobile (LCC notices)", 'LCC orders: the inspection notice goes to Puja only, on this WhatsApp number. Blank = logged only.')}
        {field('defaultLeadDays', 'Default lead days', 'Used when the order has no lead days of its own.', 'number')}
        {field('lastCallNo', 'Last CCPL running no used', 'The next approved call takes this + 1 (restarts at 1 in a new FY).', 'number')}
        {field('lastCallFy', 'FY of that number', 'e.g. 2026-27')}
      </div>
      {field('place', 'Default place of inspection', 'Address printed in the letter.')}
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
