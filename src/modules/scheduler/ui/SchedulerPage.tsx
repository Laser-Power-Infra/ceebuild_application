'use client';

import { useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { runJobNowAction, schedulerViewAction, setJobDeliveryAction, setJobEnabledAction, setJobScheduleAction } from '@/app/actions/schedulerAiGuard';
import { Btn, PageHead, fmtDT, useAdminData } from '@/modules/admin/ui/common';

export function SchedulerPage() {
  const { data, error, run, busy } = useAdminData(schedulerViewAction);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const app = (data?.jobs ?? []).filter((j) => j.kind === 'SCHEDULED');
  const ext = (data?.jobs ?? []).filter((j) => j.kind !== 'SCHEDULED');
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Scheduler">
        The app&apos;s own scheduled jobs (replaces the n8n schedules). Times are cron in IST (minute hour day month weekday). A job runs once per slot even with two app instances. Outbound sends keep each module&apos;s own auto-send switch.
      </PageHead>
      <FormError error={error} />
      {data && (
        <Card>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
            Scheduler on this server:{' '}
            {data.running ? <Badge tone="green">running</Badge> : data.envEnabled ? <Badge tone="amber">enabled, not started</Badge> : <Badge tone="slate">off (SCHEDULER_ENABLED is not 1)</Badge>}
            <span className="text-xs text-slate-500">Set SCHEDULER_ENABLED=1 in the server&apos;s .env.production and restart the container; switch the matching n8n schedules off first. &quot;Run now&quot; works either way.</span>
          </div>
        </Card>
      )}
      {msg && <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700">{msg}</div>}
      <Card title="App jobs">
        <SimpleTable
          head={['Job', 'Schedule (IST cron)', 'On', 'Next run', 'Last run', '']}
          rows={app.map((j) => [
            <div key="j" className="max-w-[340px]">
              <div className="font-medium text-slate-900">{j.label}</div>
              <div className="font-mono text-[10px] text-slate-400">{j.jobKey}</div>
              {j.description && <div className="text-[11px] text-slate-500">{j.description}</div>}
              {j.delivery && <div className="text-[11px] text-slate-400">Delivery: {j.delivery}</div>}
              {j.deliverable && (
                <div className="mt-1 flex flex-col gap-1 rounded border border-slate-100 bg-slate-50 p-1.5 text-[11px]">
                  <label className="inline-flex items-center gap-1">
                    <input type="checkbox" checked={j.autoSend} disabled={busy} onChange={(e) => void run(setJobDeliveryAction(j.jobKey, { autoSend: e.target.checked }))} />
                    Send from the app (auto-send {j.autoSend ? 'ON' : 'OFF – would send'})
                  </label>
                  {(['mailTo', 'whatsappTo'] as const).map((f) => {
                    const k = `${j.jobKey}.${f}`;
                    return (
                      <div key={f} className="flex items-center gap-1">
                        <span className="w-16 text-slate-500">{f === 'mailTo' ? 'Mail to' : 'WhatsApp'}</span>
                        <input className={`${fieldCls} flex-1 text-[11px]`} placeholder={f === 'mailTo' ? 'mail, … or ADMINS' : '91…, …'} value={edit[k] ?? j[f] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
                        <Btn small tone="slate" disabled={busy || edit[k] === undefined} onClick={() => void run(setJobDeliveryAction(j.jobKey, { [f]: edit[k] })).then(() => setEdit((x) => { const y = { ...x }; delete y[k]; return y; }))}>
                          Save
                        </Btn>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>,
            <div key="s" className="flex items-center gap-1">
              <input className={`${fieldCls} w-[130px] font-mono`} value={edit[j.jobKey] ?? j.schedule ?? ''} onChange={(e) => setEdit({ ...edit, [j.jobKey]: e.target.value })} />
              <Btn small tone="slate" disabled={busy || edit[j.jobKey] === undefined || edit[j.jobKey] === j.schedule} onClick={() => void run(setJobScheduleAction(j.jobKey, edit[j.jobKey])).then(() => setEdit((x) => { const y = { ...x }; delete y[j.jobKey]; return y; }))}>
                Save
              </Btn>
            </div>,
            <label key="e" className="inline-flex items-center gap-1 text-xs" title={j.alwaysOn ? 'Always on – Tally data is mapped as soon as it arrives (rule 243)' : undefined}>
              <input type="checkbox" checked={j.enabled} disabled={busy || j.alwaysOn} onChange={(e) => void run(setJobEnabledAction(j.jobKey, e.target.checked))} />
              {j.alwaysOn ? 'always on' : j.enabled ? 'on' : 'off'}
            </label>,
            <span key="n" className="text-xs text-slate-600">{fmtDT(j.nextRun)}</span>,
            <div key="l" className="max-w-[280px] text-xs">
              {j.lastStatus ? <Badge tone={j.lastStatus === 'OK' ? 'green' : 'red'}>{j.lastStatus}</Badge> : <span className="text-slate-400">never</span>} <span className="text-slate-500">{fmtDT(j.lastRunAt)}{j.lastDurationMs !== null ? ` · ${(j.lastDurationMs / 1000).toFixed(1)} s` : ''}</span>
              {j.lastError && <div className="text-rose-700">{j.lastError}</div>}
              {j.lastResult && <div className="truncate font-mono text-[10px] text-slate-400" title={j.lastResult}>{j.lastResult}</div>}
            </div>,
            <Btn key="r" small disabled={busy || !j.hasRunner} onClick={() => void run(runJobNowAction(j.jobKey)).then((r) => r && setMsg(`${j.jobKey}: ${r.status}${r.reason ? ` – ${r.reason}` : ''}${r.error ? ` – ${r.error}` : ''}${r.result ? ` – ${r.result.slice(0, 600)}` : ''}`))}>
              Run now
            </Btn>,
          ])}
        />
      </Card>
      <Card title="Stay on n8n (external)">
        <p className="px-4 pt-3 text-xs text-slate-500">These need what only n8n has (Gmail / Drive, the MySQL mail archive, Gemini through the n8n proxy, Google Sheets) or are pushed to the app by n8n / other tools. Not run by the app.</p>
        <SimpleTable head={['Job', 'How']} rows={ext.map((j) => [<span key="j" className="font-medium">{j.label}</span>, <span key="d" className="text-xs text-slate-600">{j.description}</span>])} />
      </Card>
      <Card title="Last runs">
        <SimpleTable
          head={['When', 'Job', 'Slot', 'Trigger', 'Status', 'Time', 'By / host', 'Result / error']}
          rows={(data?.runs ?? []).map((r) => [
            <span key="w" className="text-xs">{fmtDT(r.startedAt)}</span>,
            <span key="j" className="font-mono text-[11px]">{r.jobKey}</span>,
            <span key="s" className="font-mono text-[10px] text-slate-500">{r.slot}</span>,
            r.trigger,
            <Badge key="st" tone={r.status === 'OK' ? 'green' : r.status === 'ERROR' ? 'red' : 'amber'}>{r.status}</Badge>,
            r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(1)} s` : '–',
            <span key="b" className="text-xs text-slate-500">{r.byName}{r.host ? ` · ${r.host}` : ''}</span>,
            // Rule 243: the "Tally mapping run" line (counts per mapping) is the run's result.
            <div key="e" className="max-w-[420px] text-xs">
              {r.error && <div className="text-rose-700">{r.error}</div>}
              {r.result && <div className="line-clamp-3 font-mono text-[10px] text-slate-500" title={r.result}>{r.result}</div>}
            </div>,
          ])}
        />
      </Card>
    </div>
  );
}
