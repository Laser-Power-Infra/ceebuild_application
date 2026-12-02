'use client';

import { useCallback, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Kpi } from '@/components/ServerTable';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { fmtDuration } from '@/lib/admin/usage';
import { usageReportAction } from '@/app/actions/adminPanel';
import { PageHead, fmtDT, useAdminData } from './common';

const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);

/** Users usage report (spec 7D): logins, active vs idle, actions, pages, tasks, last seen, device, flags. */
export function UsagePage() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(istToday());
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const load = useCallback(() => usageReportAction(from, to), [from, to]);
  const { data, error } = useAdminData(load);
  const rows = (data?.rows ?? []).filter((r) => !flaggedOnly || r.flags.length);
  const all = data?.rows ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Users usage report">
        Per user: logins, active vs idle time (idle after USAGE_IDLE_AFTER_MIN without input), actions from the audit log, pages used, tasks assigned vs closed, last seen and device. Flags: no login on a working
        day, overdue tasks. Daily / weekly summary for Puja: n8n calls <code>/api/n8n/usage-summary</code>. Missed hourly entries: pending (hourly entry not built).
      </PageHead>
      <FormError error={error} />
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="font-semibold text-slate-700">From <input type="date" className={fieldCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="font-semibold text-slate-700">To <input type="date" className={fieldCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="flex items-center gap-1 font-semibold text-slate-700"><input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} /> Flagged only</label>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Kpi label="Active users" value={all.length} />
        <Kpi label="Logged in" value={all.filter((r) => r.logins > 0 || r.pageViews > 0).length} />
        <Kpi label="Flagged" value={all.filter((r) => r.flags.length).length} tone={all.some((r) => r.flags.length) ? 'red' : undefined} />
        <Kpi label="Actions" value={all.reduce((a, r) => a + r.actions, 0)} />
        <Kpi label="Working days" value={data?.workingDays.length ?? '–'} />
      </div>
      <Card>
        <SimpleTable
          head={['User', 'Logins', 'Active', 'Idle', 'Actions', 'Pages used', 'Tasks closed / assigned', 'Last seen / device', 'Flags']}
          align={['left', 'right', 'right', 'right', 'left', 'left', 'right', 'left', 'left']}
          empty="No users."
          rows={rows.map((r) => [
            <div key="n">
              <div className="font-medium text-slate-900">{r.name}</div>
              <div className="text-[11px] text-slate-500">{r.role}{r.isAdminExempt ? ' · admin (no auto logout)' : ''}{r.autoLogouts ? ` · ${r.autoLogouts} auto logout(s)` : ''}</div>
            </div>,
            r.logins,
            <span key="a">{fmtDuration(r.activeSec)}{r.activePct !== null && <span className="text-[11px] text-slate-500"> ({r.activePct} %)</span>}</span>,
            fmtDuration(r.idleSec),
            <div key="ac" className="text-xs">
              <div className="font-semibold">{r.actions}</div>
              {r.actionsByKind.map((k) => <div key={k.kind} className="text-[11px] text-slate-500">{k.kind}: {k.count}</div>)}
            </div>,
            <div key="p" className="text-[11px] text-slate-600">
              {r.pageViews} views
              {r.topPages.map((p) => <div key={p.path} className="font-mono">{p.path} ({p.views})</div>)}
            </div>,
            <span key="t">{r.tasksClosed} / {r.tasksAssigned}{r.avgCloseHours !== null && <div className="text-[11px] text-slate-500">avg {r.avgCloseHours} h</div>}</span>,
            <div key="l" className="text-xs">{fmtDT(r.lastSeen)}<div className="text-[11px] text-slate-500">{r.device ?? ''}</div></div>,
            <div key="f" className="flex flex-col gap-1">
              {r.flags.map((f) => <Badge key={f.code} tone="red">{f.text}</Badge>)}
              {r.missedWorkingDays.length > 0 && r.missedWorkingDays.length <= 7 && <span className="text-[10px] text-slate-500">{r.missedWorkingDays.join(', ')}</span>}
            </div>,
          ])}
        />
      </Card>
    </div>
  );
}
