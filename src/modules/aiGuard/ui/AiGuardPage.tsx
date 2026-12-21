'use client';

import { useCallback, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { aiGuardViewAction, pauseAiAction, resumeAiAction, setAiGuardSettingAction } from '@/app/actions/schedulerAiGuard';
import { Btn, PageHead, fmtDT, useAdminData } from '@/modules/admin/ui/common';

const rs = (n: number) => `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AiGuardPage() {
  const [month, setMonth] = useState('');
  const load = useCallback(() => aiGuardViewAction(month || undefined), [month]);
  const { data, error, run, busy } = useAdminData(load);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const st = data?.status;
  const group = (title: string, rows: { key: string | null; calls: number; costInr: number; inputTokens: number; outputTokens: number }[]) => (
    <Card title={title}>
      <SimpleTable head={['', 'Calls', 'Tokens in / out', 'Cost']} align={['left', 'right', 'right', 'right']} rows={rows.map((r) => [r.key ?? '(system)', r.calls, `${r.inputTokens.toLocaleString('en-IN')} / ${r.outputTokens.toLocaleString('en-IN')}`, rs(r.costInr)])} />
    </Card>
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="AI spend guard">
        Every AI call of the app (Gemini, Gemini through n8n, Groq, Ask Ceebuild / Claude, Growth posters by Claude – OpenAI only if chosen) is logged here with its cost. No cap (21-12-2026): AI calls are never paused or refused – the monthly budget is only a reference for the spend shown here; WhatsApp alerts go to the owner at the warning % and on anomalies (one per event).
      </PageHead>
      <FormError error={error} />
      <div className="flex items-center gap-2 text-xs">
        Month <input className={`${fieldCls} w-[110px]`} placeholder="yyyy-mm" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>
      {st && data && (
        <Card>
          <div className="flex flex-wrap items-center gap-4 px-4 py-3">
            <div>
              <div className="text-xs text-slate-500">Spend {data.month}</div>
              <div className="text-xl font-semibold text-slate-900">
                {rs(st.spentInr)} <span className="text-sm font-normal text-slate-500">of {rs(st.budgetInr)} ({st.pct}%)</span>
              </div>
              <div className="mt-1 h-2 w-64 overflow-hidden rounded bg-slate-100">
                <div className={`h-2 ${st.pct >= 100 ? 'bg-rose-500' : st.warn ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, st.pct)}%` }} />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              {st.paused ? <Badge tone="red">AI PAUSED{st.pausedReason ? ` – ${st.pausedReason}` : ''}</Badge> : <Badge tone="green">AI running</Badge>}
              {st.overridden && <Badge tone="amber">Over budget – resumed by Admin for {data.month}</Badge>}
              {st.resumedByName && <span className="text-[11px] text-slate-500">Last resumed by {st.resumedByName}, {fmtDT(st.resumedAt)}</span>}
            </div>
            <div className="flex-1" />
            {st.paused ? (
              <Btn tone="green" disabled={busy} onClick={() => void run(resumeAiAction())}>
                Resume AI
              </Btn>
            ) : (
              <div className="flex items-center gap-1">
                <input className={`${fieldCls} w-[200px]`} placeholder="Reason to pause" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Btn tone="red" disabled={busy || !reason.trim()} onClick={() => void run(pauseAiAction(reason)).then(() => setReason(''))}>
                  Pause AI
                </Btn>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2 px-4 pb-3 text-xs text-slate-500">
            {data.byStatus.map((s) => (
              <span key={s.status}>
                {s.status}: <b>{s.calls}</b>
              </span>
            ))}
          </div>
        </Card>
      )}
      {data && (
        <div className="grid gap-4 lg:grid-cols-3">
          {group('By purpose', data.byPurpose)}
          {group('By provider', data.byProvider)}
          {group('By user', data.byUser)}
        </div>
      )}
      <Card title="Settings">
        <SimpleTable
          head={['Setting', 'Value', '', 'Last change']}
          rows={(data?.settings ?? []).map((s) => [
            <div key="l" className="max-w-[360px]">
              <div className="text-xs text-slate-900">{s.label ?? s.key}</div>
              <div className="font-mono text-[10px] text-slate-400">{s.key}</div>
            </div>,
            s.key === 'ai_price_table' || s.key === 'ai_allowed_purposes' ? (
              <textarea key="v" rows={3} className={`${fieldCls} min-w-[320px] font-mono text-[11px]`} value={edit[s.key] ?? s.value} onChange={(e) => setEdit({ ...edit, [s.key]: e.target.value })} />
            ) : (
              <input key="v" className={`${fieldCls} min-w-[160px]`} value={edit[s.key] ?? s.value} onChange={(e) => setEdit({ ...edit, [s.key]: e.target.value })} />
            ),
            <Btn key="b" small disabled={busy || edit[s.key] === undefined || edit[s.key] === s.value} onClick={() => void run(setAiGuardSettingAction(s.key, edit[s.key])).then(() => setEdit((x) => { const y = { ...x }; delete y[s.key]; return y; }))}>
              Save
            </Btn>,
            <span key="u" className="text-xs text-slate-500">{s.updatedByName ? `${s.updatedByName}, ${fmtDT(s.updatedAt)}` : '–'}</span>,
          ])}
        />
      </Card>
      <Card title="Alerts (WhatsApp to the owner, one per event)">
        <SimpleTable
          head={['When', 'Kind', 'Message', 'To', 'Status']}
          rows={(data?.alerts ?? []).map((a) => [
            <span key="w" className="text-xs">{fmtDT(a.at)}</span>,
            <Badge key="k" tone={a.kind === 'PAUSE' ? 'red' : a.kind === 'WARN' ? 'amber' : 'blue'}>{a.kind}</Badge>,
            <span key="m" className="text-xs">{a.message}</span>,
            <span key="t" className="text-xs">{a.toNumber ?? '–'}</span>,
            <span key="s" className="text-xs">
              {a.status}
              {a.error ? ` – ${a.error}` : ''}
            </span>,
          ])}
        />
      </Card>
      <Card title="Latest calls">
        <SimpleTable
          head={['When', 'Purpose', 'Provider / model', 'Status', 'Tokens', 'Cost', 'User / page', 'Flags']}
          rows={(data?.calls ?? []).map((c) => [
            <span key="w" className="text-xs">{fmtDT(c.at)}</span>,
            <span key="p" className="font-mono text-[11px]">{c.purpose}</span>,
            <span key="m" className="text-xs">{c.provider} {c.model ?? ''}</span>,
            <Badge key="s" tone={c.status === 'OK' || c.status === 'EXTERNAL' ? 'green' : c.status === 'CACHED' ? 'blue' : c.status === 'REFUSED' ? 'amber' : 'red'}>{c.status}</Badge>,
            <span key="t" className="text-xs">{c.inputTokens} / {c.outputTokens}</span>,
            rs(c.costInr),
            <span key="u" className="text-xs text-slate-500">{c.userName ?? '–'}{c.page ? ` · ${c.page}` : ''}</span>,
            <span key="f" className="text-xs text-rose-700">{[c.flags, c.error].filter(Boolean).join(' · ')}</span>,
          ])}
        />
      </Card>
    </div>
  );
}
