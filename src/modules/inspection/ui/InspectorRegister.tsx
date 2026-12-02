'use client';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { FormError } from '@/components/Modal';
import { inspectorRegisterAction, saveInspectorAction } from '@/app/actions/purchaseExtras';
import { Badge, Card, dmy, inputCls, run, td, th, useLoad } from '@/modules/orderExec/ui/shared';

const EMPTY = { id: 0, agency: '', name: '', designation: '', mobile: '', email: '', idNo: '', remarks: '', active: true };

/** Inspector register per agency (GAPS WP9): filled from nominations, editable by QC. */
export function InspectorRegister({ role }: { role: string }) {
  const { data, error, setError, reload } = useLoad(() => inspectorRegisterAction(), []);
  const [f, setF] = useState<typeof EMPTY | null>(null);
  const canEdit = can(role, 'inspectionCall.raise');
  if (!data) return <p className="text-sm text-slate-500">{error || 'Loading…'}</p>;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Inspector register</h1>
        <p className="text-xs text-slate-500">Inspectors per agency (client / TPI / department), added from each nomination (letter or QC entry) on the order&apos;s Inspection tab; visits = nominations recorded.</p>
      </div>
      <FormError error={error} />
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 text-xs">
          {(['agency', 'name', 'designation', 'mobile', 'email', 'idNo', 'remarks'] as const).map((k) => (
            <input key={k} className={`${inputCls} w-36`} placeholder={{ agency: 'Agency', name: 'Inspector', designation: 'Designation', mobile: 'Mobile', email: 'E-mail', idNo: 'ID no.', remarks: 'Remarks' }[k]} value={(f ?? EMPTY)[k]} onChange={(e) => setF({ ...(f ?? EMPTY), [k]: e.target.value })} />
          ))}
          {f?.id ? <label className="flex items-center gap-1"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> active</label> : null}
          <button type="button" className="rounded bg-slate-800 px-2 py-1 text-white" onClick={async () => { if (!f) return; const e = await run(saveInspectorAction(f.id || null, f), reload); setError(e); if (!e) setF(null); }}>{f?.id ? 'Save changes' : 'Add inspector'}</button>
          {f && <button type="button" className="underline" onClick={() => setF(null)}>clear</button>}
        </div>
      )}
      {!data.length && <p className="text-sm text-slate-500">No inspector yet.</p>}
      {data.map((g) => (
        <Card key={g.agency} title={g.agency}>
          <table className="min-w-full">
            <thead><tr>{['Inspector', 'Designation', 'Mobile', 'E-mail', 'Visits', 'Last visit', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {g.inspectors.map((i) => (
                <tr key={i.id} className={`border-t border-slate-100 ${i.active ? '' : 'opacity-60'}`}>
                  <td className={td}>{i.name} {!i.active && <Badge>inactive</Badge>}</td>
                  <td className={td}>{i.designation ?? ''}</td>
                  <td className={td}>{i.mobile ?? ''}</td>
                  <td className={td}>{i.email ?? ''}</td>
                  <td className={td}>{i.visits}</td>
                  <td className={td}>{dmy(i.lastVisit)}</td>
                  <td className={`${td} text-xs`}>{canEdit && <button type="button" className="text-blue-700 underline" onClick={() => setF({ id: i.id, agency: i.agency, name: i.name, designation: i.designation ?? '', mobile: i.mobile ?? '', email: i.email ?? '', idNo: i.idNo ?? '', remarks: i.remarks ?? '', active: i.active })}>edit</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}
