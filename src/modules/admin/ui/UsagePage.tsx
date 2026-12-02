'use client';

import { useCallback, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Kpi } from '@/components/ServerTable';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import { fmtUsd } from '@/lib/ui/officeTemplates';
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
      <PageHead title="Usage report">
        Per user: logins, active vs idle, actions, pages, tasks, response time, last seen, device; AI questions and cost. Active vs idle time (idle after USAGE_IDLE_AFTER_MIN without input), actions from the audit log, pages used, tasks assigned vs closed, last seen and device. Flags: no login on a working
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
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
        Rule: auto logout after 30 min idle for non-admin users (warning at 25 min, drafts kept) – Admin settings IDLE_LOGOUT_MIN / IDLE_WARN_MIN.
      </p>
      <Card>
        <TemplateTable
          exportName={`usage_${from}_${to}`}
          empty={data ? 'No users.' : 'Loading…'}
          actionLabel="Flags"
          columns={[
            { key: 'user', label: 'User', filter: 'select' },
            { key: 'role', label: 'Role', filter: 'select' },
            { key: 'logins', label: 'Logins', align: 'right' },
            { key: 'active', label: 'Active vs idle', align: 'right' },
            { key: 'actions', label: 'Actions', align: 'right' },
            { key: 'pages', label: 'Pages', align: 'right' },
            { key: 'tasks', label: 'Tasks (closed / assigned)' },
            { key: 'response', label: 'Response time (h)', align: 'right' },
            { key: 'last', label: 'Last seen' },
            { key: 'device', label: 'Device', filter: 'select' },
            { key: 'aiq', label: 'AI questions', align: 'right' },
            { key: 'aicost', label: 'AI cost', align: 'right' },
          ]}
          rows={rows.map((r) => ({
            key: String(r.id),
            tone: r.flags.length ? 'red' : undefined,
            values: {
              user: r.name,
              role: r.role,
              logins: r.logins,
              active: r.activeSec,
              actions: r.actions,
              pages: r.pageViews,
              tasks: `${r.tasksClosed} / ${r.tasksAssigned}`,
              response: r.avgCloseHours,
              last: r.lastSeen,
              device: r.device,
              aiq: r.aiQuestions,
              aicost: r.aiCostUsd,
            },
            cells: {
              user: (
                <div>
                  <div className="font-medium text-slate-900">{r.name}</div>
                  <div className="text-[11px] text-slate-500">{r.isAdminExempt ? 'admin (no auto logout)' : ''}{r.autoLogouts ? `${r.isAdminExempt ? ' · ' : ''}${r.autoLogouts} auto logout(s)` : ''}</div>
                </div>
              ),
              active: (
                <span>
                  {fmtDuration(r.activeSec)}
                  {r.activePct !== null && <span className="text-[11px] text-slate-500"> ({r.activePct} %)</span>}
                  <div className="text-[11px] text-slate-500">idle {fmtDuration(r.idleSec)}</div>
                </span>
              ),
              actions: (
                <div>
                  <div className="font-semibold">{r.actions}</div>
                  {r.actionsByKind.map((k) => <div key={k.kind} className="text-[11px] text-slate-500">{k.kind}: {k.count}</div>)}
                </div>
              ),
              pages: (
                <div className="text-[11px] text-slate-600">
                  {r.pageViews} views
                  {r.topPages.map((p) => <div key={p.path} className="font-mono">{p.path} ({p.views})</div>)}
                </div>
              ),
              response: r.avgCloseHours === null ? '–' : `${r.avgCloseHours} h`,
              last: fmtDT(r.lastSeen),
              aiq: r.aiQuestions ? `${r.aiQuestions}${r.aiModeQuestions ? ` (${r.aiModeQuestions} AI)` : ''}` : '–',
              aicost: fmtUsd(r.aiCostUsd),
            },
            action: (
              <div className="flex flex-col gap-1">
                {r.flags.map((f) => <Badge key={f.code} tone="red">{f.text}</Badge>)}
                {r.missedWorkingDays.length > 0 && r.missedWorkingDays.length <= 7 && <span className="text-[10px] text-slate-500">{r.missedWorkingDays.join(', ')}</span>}
                {!r.flags.length && <span className="text-[11px] text-emerald-700">ok</span>}
              </div>
            ),
          }))}
        />
      </Card>
    </div>
  );
}
