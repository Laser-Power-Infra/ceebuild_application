'use client';

import { useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { adminSettingsAction, setAdminSettingAction } from '@/app/actions/adminPanel';
import { Btn, PageHead, fmtDT, useAdminData } from './common';

export function SettingsPage() {
  const { data, error, run, busy } = useAdminData(adminSettingsAction);
  const [edit, setEdit] = useState<Record<string, string>>({});
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Admin settings">Auto logout, usage report, vault owner, 2-step, asset and capex thresholds. &quot;Pending&quot; = waiting for management input (default in use).</PageHead>
      <FormError error={error} />
      <Card>
        <SimpleTable
          head={['Setting', 'Value', '', 'Last change']}
          rows={(data ?? []).map((s) => [
            <div key="l">
              <div className="font-medium text-slate-900">{s.label ?? s.key}</div>
              <div className="font-mono text-[10px] text-slate-400">{s.key}</div>
            </div>,
            <div key="v" className="flex items-center gap-2">
              <input className={`${fieldCls} min-w-[220px]`} value={edit[s.key] ?? s.value} onChange={(e) => setEdit({ ...edit, [s.key]: e.target.value })} />
              {s.pending && <Badge tone="amber">pending</Badge>}
            </div>,
            <Btn key="b" small disabled={busy || edit[s.key] === undefined || edit[s.key] === s.value} onClick={() => void run(setAdminSettingAction(s.key, edit[s.key])).then(() => setEdit((x) => { const y = { ...x }; delete y[s.key]; return y; }))}>
              Save
            </Btn>,
            <span key="u" className="text-xs text-slate-500">{s.updatedByName ? `${s.updatedByName}, ${fmtDT(s.updatedAt)}` : '–'}</span>,
          ])}
        />
      </Card>
    </div>
  );
}
