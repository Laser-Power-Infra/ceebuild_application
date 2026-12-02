'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import {
  deleteHourlyEntryAction,
  hourlyAlertsAction,
  hourlyCheckPreviewAction,
  hourlyGridAction,
  missedHourlyEntriesAction,
  replaceToolAction,
  saveHourlyEntryAction,
  saveToolAction,
  toolsAction,
} from '@/app/actions/factory';
import type { HourlyGrid } from '../server/hourly';

type Entry = HourlyGrid['entries'][number];
type Form = { machineId: number; machine: string; hourSlot: number; status: 'RUNNING' | 'IDLE'; idleReason: string; reasonText: string; section: string; pieces: string; kg: string; operatorName: string; cardRef: string; id?: number };
type Tool = Extract<Awaited<ReturnType<typeof toolsAction>>, { success: true }>['data'][number];

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Hourly machine entry (Kalyan, spec 7B): machine × hour grid, running / idle with reason. */
export function HourlyEntryPage({ role }: { role: string }) {
  const canEdit = can(role, 'production.edit');
  const canTools = can(role, 'machines.status');
  const [date, setDate] = useState(today());
  const [grid, setGrid] = useState<HourlyGrid | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<{ id: number; date: string; hourSlot: number; level: string; sent: boolean; recipients: string[]; message: string }[]>([]);
  const [missed, setMissed] = useState<{ expected: number; missed: number; missedPct: number; responsible: string | null } | null>(null);
  const [tools, setTools] = useState<Tool[]>([]);
  const [toolForm, setToolForm] = useState<{ machineId: string; toolName: string; lifeQty: string; lifeUnit: string; fittedOn: string } | null>(null);

  const load = useCallback(async () => {
    const [g, a, t, m] = await Promise.all([hourlyGridAction(date), hourlyAlertsAction(), toolsAction(), missedHourlyEntriesAction(date.slice(0, 8) + '01', date)]);
    if (!g.success) return setError(g.error);
    setGrid(g.data);
    if (a.success) setAlerts(a.data);
    if (t.success) setTools(t.data);
    if (m.success) setMissed(m.data);
  }, [date]);
  useEffect(() => {
    void load();
  }, [load]);

  const entryOf = (machineId: number, hour: number): Entry | undefined => grid?.entries.find((e) => e.machineId === machineId && e.hourSlot === hour);

  const open = (m: { id: number; code: string }, hour: number) => {
    if (!canEdit) return;
    const e = entryOf(m.id, hour);
    setError('');
    setForm({
      id: e?.id,
      machineId: m.id,
      machine: m.code,
      hourSlot: hour,
      status: (e?.status as 'RUNNING' | 'IDLE') ?? 'RUNNING',
      idleReason: e?.idleReason ?? '',
      reasonText: e?.reasonText ?? '',
      section: e?.section ?? '',
      pieces: e?.pieces?.toString() ?? '',
      kg: e?.kg?.toString() ?? '',
      operatorName: e?.operatorName ?? '',
      cardRef: e?.cardRef ?? '',
    });
  };

  const save = async () => {
    if (!form) return;
    setBusy(true);
    const r = await saveHourlyEntryAction({ ...form, date });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setForm(null);
    await load();
  };

  const del = async () => {
    if (!form?.id || !confirm('Delete this hourly entry?')) return;
    const r = await deleteHourlyEntryAction(form.id);
    if (!r.success) return setError(r.error);
    setForm(null);
    await load();
  };

  const cell = (m: HourlyGrid['machines'][number], s: HourlyGrid['slots'][number]) => {
    const e = entryOf(m.id, s.hour);
    const base = 'h-9 min-w-[64px] rounded px-1 text-[11px] font-semibold';
    if (e?.status === 'RUNNING') return <button type="button" onClick={() => open(m, s.hour)} className={`${base} bg-emerald-100 text-emerald-800`}>{e.pieces ? `${e.pieces} pcs` : 'Running'}</button>;
    if (e) return <button type="button" title={e.reasonText ?? ''} onClick={() => open(m, s.hour)} className={`${base} bg-amber-100 text-amber-900`}>Idle · {grid?.reasons.find((r) => r.code === e.idleReason)?.label.split(' ')[0] ?? e.idleReason}</button>;
    if (s.due) return <button type="button" onClick={() => open(m, s.hour)} className={`${base} bg-rose-100 text-rose-700`}>Missing</button>;
    return <button type="button" onClick={() => open(m, s.hour)} className={`${base} border border-dashed border-slate-200 text-slate-400`}>–</button>;
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Hourly machine entry</h1>
          <p className="text-xs text-slate-500">Every machine, every hour: running (pieces) or idle with the reason. Red = hour over and not entered. The hourly WhatsApp check (n8n) reads this grid{grid && !grid.autoSend ? ' – auto-send is OFF (Factory Settings), messages are only logged' : ''}.</p>
        </div>
        <div className="flex items-end gap-2">
          <label>
            <span className={labelCls}>Date</span>
            <input type="date" className={fieldCls} value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              const r = await hourlyCheckPreviewAction();
              setPreview(r.success ? (r.data.checked ? [r.data.message, r.data.escalationMessage].filter(Boolean).join('\n\n') : (r.data.reason ?? '')) : r.error);
            }}
          >
            Preview hourly message
          </Button>
        </div>
      </div>
      <FormError error={error && !form ? error : ''} />
      {preview !== null && <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">{preview}</pre>}
      {grid && !grid.workingDay && <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">Off day (Factory Settings) – no entries expected.</p>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="sticky left-0 bg-white px-3 py-2">Machine</th>
              {grid?.slots.map((s) => <th key={s.hour} className="px-1 py-2 text-center">{s.label.slice(0, 5)}</th>)}
            </tr>
          </thead>
          <tbody>
            {grid?.machines.map((m) => (
              <tr key={m.id} className="border-t border-slate-100">
                <td className="sticky left-0 bg-white px-3 py-1">
                  <div className="font-semibold">{m.code}</div>
                  <div className="text-[11px] text-slate-500">{m.name}</div>
                  {m.breakdown && <div className="text-[11px] font-bold text-rose-700">Breakdown: {m.breakdown}</div>}
                </td>
                {grid.slots.map((s) => <td key={s.hour} className="px-0.5 py-1 text-center">{cell(m, s)}</td>)}
              </tr>
            ))}
            {grid && grid.machines.length === 0 && (
              <tr><td className="px-3 py-3 text-xs text-slate-500">No active machines (Machines master).</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {missed && (
        <p className="text-xs text-slate-600">
          This month to {date}: <b>{missed.missed}</b> missed machine-hours of {missed.expected} due ({missed.missedPct}%){missed.responsible ? ` – entry by ${missed.responsible}` : ' – hourly entry user: pending input (Factory Settings)'}.
        </p>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Tool life (from hourly entries)</h2>
          {canTools && <Button type="button" size="sm" variant="outline" onClick={() => setToolForm({ machineId: '', toolName: '', lifeQty: '', lifeUnit: 'PCS', fittedOn: today() })}>Add tool</Button>}
        </div>
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Machine', 'Tool', 'Fitted', 'Life', 'Used', '%', 'Status', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {tools.length === 0 && <tr><td colSpan={8} className="px-2 py-2 text-slate-500">No tools yet (punch, die, blade …).</td></tr>}
            {tools.map((t) => (
              <tr key={t.id} className="border-t border-slate-100">
                <td className="px-2 py-1">{t.machine}</td>
                <td className="px-2 py-1">{t.toolName}</td>
                <td className="px-2 py-1">{t.fittedOn}{t.removedOn ? ` → ${t.removedOn}` : ''}</td>
                <td className="px-2 py-1">{t.lifeQty} {t.lifeUnit === 'HOURS' ? 'h' : 'pcs'}</td>
                <td className="px-2 py-1">{t.used}</td>
                <td className="px-2 py-1">{t.pct}%</td>
                <td className="px-2 py-1">
                  <span className={`rounded px-1.5 py-0.5 font-bold ${t.status !== 'IN_USE' ? 'bg-slate-100 text-slate-500' : t.alert === 'OVER' ? 'bg-rose-100 text-rose-700' : t.alert === 'DUE' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>
                    {t.status !== 'IN_USE' ? 'Replaced' : t.alert === 'OVER' ? 'Life over – replace' : t.alert === 'DUE' ? 'Near end of life' : 'OK'}
                  </span>
                </td>
                <td className="px-2 py-1">
                  {canTools && t.status === 'IN_USE' && (
                    <button type="button" className="text-blue-700 hover:underline" onClick={async () => { if (!confirm(`Mark ${t.toolName} replaced today?`)) return; const r = await replaceToolAction(t.id, {}); if (!r.success) setError(r.error); await load(); }}>Replaced</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold text-slate-900">Hourly WhatsApp log</h2>
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Date', 'Hour', 'Level', 'To', 'Sent', 'Message'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {alerts.length === 0 && <tr><td colSpan={6} className="px-2 py-2 text-slate-500">No hourly checks yet.</td></tr>}
            {alerts.map((a) => (
              <tr key={a.id} className="border-t border-slate-100 align-top">
                <td className="px-2 py-1">{a.date}</td>
                <td className="px-2 py-1">{String(a.hourSlot).padStart(2, '0')}:00</td>
                <td className={`px-2 py-1 font-bold ${a.level === 'ESCALATION' ? 'text-rose-700' : ''}`}>{a.level}</td>
                <td className="px-2 py-1">{a.recipients.join(', ') || '– (pending input)'}</td>
                <td className="px-2 py-1">{a.sent ? 'Sent' : 'Would send'}</td>
                <td className="whitespace-pre-wrap px-2 py-1">{a.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {form && grid && (
        <Modal title={`${form.machine} · ${String(form.hourSlot).padStart(2, '0')}:00–${String(form.hourSlot + 1).padStart(2, '0')}:00`} onClose={() => setForm(null)}>
          <div className="space-y-3">
            <div className="flex gap-2">
              {(['RUNNING', 'IDLE'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setForm({ ...form, status: s })} className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold ${form.status === s ? (s === 'RUNNING' ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white') : 'bg-slate-100 text-slate-600'}`}>
                  {s === 'RUNNING' ? 'Running' : 'Idle'}
                </button>
              ))}
            </div>
            {form.status === 'IDLE' ? (
              <>
                <label className="block">
                  <span className={labelCls}>Idle reason</span>
                  <select className={fieldCls} value={form.idleReason} onChange={(e) => setForm({ ...form, idleReason: e.target.value })}>
                    <option value="">Choose…</option>
                    {grid.reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                  </select>
                </label>
                {form.idleReason === 'BREAKDOWN' && <p className="text-[11px] text-rose-700">A breakdown ticket is opened for the machine if none is open.</p>}
              </>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <label><span className={labelCls}>Section</span><input className={fieldCls} value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} /></label>
                <label><span className={labelCls}>Pieces</span><input inputMode="numeric" className={fieldCls} value={form.pieces} onChange={(e) => setForm({ ...form, pieces: e.target.value })} /></label>
                <label><span className={labelCls}>Kg</span><input inputMode="decimal" className={fieldCls} value={form.kg} onChange={(e) => setForm({ ...form, kg: e.target.value })} /></label>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label><span className={labelCls}>Operator</span><input className={fieldCls} value={form.operatorName} onChange={(e) => setForm({ ...form, operatorName: e.target.value })} /></label>
              <label><span className={labelCls}>Card / job ref.</span><input className={fieldCls} value={form.cardRef} onChange={(e) => setForm({ ...form, cardRef: e.target.value })} /></label>
            </div>
            <label className="block"><span className={labelCls}>Remarks / reason text</span><input className={fieldCls} maxLength={300} value={form.reasonText} onChange={(e) => setForm({ ...form, reasonText: e.target.value })} /></label>
            <FormError error={error} />
            <div className="flex justify-between gap-2">
              <div>{form.id && <Button type="button" variant="outline" onClick={() => void del()}>Delete</Button>}</div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {toolForm && grid && (
        <Modal title="Add tool (life from hourly entries)" onClose={() => setToolForm(null)}>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2"><span className={labelCls}>Machine</span>
              <select className={fieldCls} value={toolForm.machineId} onChange={(e) => setToolForm({ ...toolForm, machineId: e.target.value })}>
                <option value="">Choose…</option>
                {grid.machines.map((m) => <option key={m.id} value={m.id}>{m.code} – {m.name}</option>)}
              </select>
            </label>
            <label className="col-span-2"><span className={labelCls}>Tool</span><input className={fieldCls} value={toolForm.toolName} onChange={(e) => setToolForm({ ...toolForm, toolName: e.target.value })} /></label>
            <label><span className={labelCls}>Life</span><input inputMode="numeric" className={fieldCls} value={toolForm.lifeQty} onChange={(e) => setToolForm({ ...toolForm, lifeQty: e.target.value })} /></label>
            <label><span className={labelCls}>Unit</span>
              <select className={fieldCls} value={toolForm.lifeUnit} onChange={(e) => setToolForm({ ...toolForm, lifeUnit: e.target.value })}>
                <option value="PCS">Pieces (hourly pcs)</option>
                <option value="HOURS">Running hours</option>
              </select>
            </label>
            <label><span className={labelCls}>Fitted on</span><input type="date" className={fieldCls} value={toolForm.fittedOn} onChange={(e) => setToolForm({ ...toolForm, fittedOn: e.target.value })} /></label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setToolForm(null)}>Cancel</Button>
            <Button type="button" onClick={async () => { const r = await saveToolAction(toolForm); if (!r.success) return setError(r.error); setToolForm(null); await load(); }}>Save</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
