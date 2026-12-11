'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import {
  deleteHourlyEntryAction,
  hourlyAlertsAction,
  hourlyCheckPreviewAction,
  hourlyGridAction,
  missedHourlyEntriesAction,
  previewSampleAction,
  replaceToolAction,
  saveHourlyEntryAction,
  saveToolAction,
  toolsAction,
} from '@/app/actions/factory';
import type { HourlyGrid } from '../server/hourly';
import { StatusPill, TemplateBreadcrumb, TemplateHeader, TemplateTable, TemplateTiles } from '@/components/ui/templateF';
import { screenOf } from '@/lib/ui/factoryScreens';

type Entry = HourlyGrid['entries'][number];
type Form = { machineId: number; machine: string; hourSlot: number; status: 'RUNNING' | 'IDLE'; idleReason: string; reasonText: string; section: string; pieces: string; kg: string; operatorName: string; cardRef: string; id?: number };
type Tool = Extract<Awaited<ReturnType<typeof toolsAction>>, { success: true }>['data'][number];

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

const SCREEN = screenOf('SAT-03');
type HourTile = 'RUNNING' | 'IDLE' | 'MISSING';

/**
 * Hourly production entry (Kalyan, spec 7B; template SAT-03 /factory/entry): machine-wise list, one cell per machine
 * per hour - running (card no. + pcs done this hour) or idle with reason; "No ongoing production" + reason for all;
 * after the qty the IS 2500 sample size to check (readings on Random dimension checks, marker dot on sampled pieces).
 */
export function HourlyEntryPage({
  role,
  initial,
}: {
  role: string;
  initial?: { date: string; grid: Awaited<ReturnType<typeof hourlyGridAction>>; alerts: Awaited<ReturnType<typeof hourlyAlertsAction>>; tools: Awaited<ReturnType<typeof toolsAction>>; missed: Awaited<ReturnType<typeof missedHourlyEntriesAction>> };
}) {
  const canEdit = can(role, 'production.edit');
  const canTools = can(role, 'machines.status');
  const [date, setDate] = useState(initial?.date ?? today());
  const [grid, setGrid] = useState<HourlyGrid | null>(okOr(initial?.grid, null));
  const [error, setError] = useState(errOf(initial?.grid));
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<{ id: number; date: string; hourSlot: number; level: string; sent: boolean; recipients: string[]; message: string }[]>(okOr(initial?.alerts, []));
  const [missed, setMissed] = useState<{ expected: number; missed: number; missedPct: number; responsible: string | null } | null>(okOr(initial?.missed, null));
  const [tools, setTools] = useState<Tool[]>(okOr(initial?.tools, []));
  const [toolForm, setToolForm] = useState<{ machineId: string; toolName: string; lifeQty: string; lifeUnit: string; fittedOn: string } | null>(null);
  const [sample, setSample] = useState<{ machine: string; pcs: number; size: number; note: string; positions: number[] } | null>(null);
  const [noProd, setNoProd] = useState<{ idleReason: string; reasonText: string } | null>(null);
  const [hourTile, setHourTile] = useState<HourTile | null>(null);

  const load = useCallback(async () => {
    const [g, a, t, m] = await Promise.all([hourlyGridAction(date), hourlyAlertsAction(), toolsAction(), missedHourlyEntriesAction(date.slice(0, 8) + '01', date)]);
    if (!g.success) return setError(g.error);
    setGrid(g.data);
    if (a.success) setAlerts(a.data);
    if (t.success) setTools(t.data);
    if (m.success) setMissed(m.data);
  }, [date]);
  useLoadEffect(load, initial);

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
    const pcs = Number(form.pieces);
    setForm(null);
    setSample(null);
    // Template SAT-03 "sampling": after the qty the app shows N sample pieces to check (IS 2500 Pt 1 level II).
    if (form.status === 'RUNNING' && pcs > 0) {
      const sp = await previewSampleAction({ pcsProcessed: pcs });
      if (sp.success) setSample({ machine: form.machine, pcs, size: sp.data.sampleSize, note: sp.data.note, positions: sp.data.positions });
    }
    await load();
  };

  // The hour the tiles and "No ongoing production" refer to: the latest hour already due, else the current hour.
  const focusHour = (() => {
    if (!grid) return null;
    const due = grid.slots.filter((s) => s.due);
    if (due.length) return due[due.length - 1].hour;
    return grid.slots.find((s) => s.hour === grid.nowHour)?.hour ?? grid.slots[0]?.hour ?? null;
  })();
  const hourState = (machineId: number): HourTile => {
    const e = focusHour === null ? undefined : entryOf(machineId, focusHour);
    return e?.status === 'RUNNING' ? 'RUNNING' : e ? 'IDLE' : 'MISSING';
  };
  const machinesShown = grid ? (hourTile ? grid.machines.filter((m) => hourState(m.id) === hourTile) : grid.machines) : [];
  const hourLabel = focusHour === null ? '' : `${String(focusHour).padStart(2, '0')}:00`;

  const saveNoProduction = async () => {
    if (!grid || !noProd || focusHour === null) return;
    if (!noProd.idleReason) return setError('Choose the reason.');
    setBusy(true);
    setError('');
    const todo = grid.machines.filter((m) => !entryOf(m.id, focusHour));
    for (const m of todo) {
      const r = await saveHourlyEntryAction({ machineId: m.id, machine: m.code, hourSlot: focusHour, status: 'IDLE', idleReason: noProd.idleReason, reasonText: noProd.reasonText, section: '', pieces: '', kg: '', operatorName: '', cardRef: '', date });
      if (!r.success) {
        setBusy(false);
        return setError(`${m.code}: ${r.error}`);
      }
    }
    setBusy(false);
    setNoProd(null);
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
    // The server refuses an hour that has not started yet: shown greyed, not clickable.
    if (grid && date === grid.today && grid.nowHour !== null && grid.nowHour !== undefined && s.hour > grid.nowHour) return <span title="Hour not started yet – enter it once the hour begins" className={`${base} inline-flex cursor-not-allowed items-center justify-center bg-slate-50 text-slate-300`}>later</span>;
    return <button type="button" onClick={() => open(m, s.hour)} className={`${base} border border-dashed border-slate-200 text-slate-400`}>–</button>;
  };

  return (
    <div className="space-y-4 p-4">
      <TemplateHeader
        screen={SCREEN.id}
        title={SCREEN.title}
        help={SCREEN.help}
        sub={<>Machine-wise list, one row per machine per hour: Running (card no. + pcs done) or Idle with the reason. Red = hour over and not entered. WhatsApp every hour to Kalyan with this link{grid && !grid.autoSend ? ' – auto-send is OFF (Factory Settings), messages are only logged' : ''}.</>}
      >
        <div className="flex flex-wrap items-end gap-2">
          <label>
            <span className={labelCls}>Date</span>
            <input type="date" className={fieldCls} value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          </label>
          {canEdit && grid && focusHour !== null && date === grid.today && (
            <Button type="button" variant="outline" onClick={() => { setError(''); setNoProd({ idleReason: '', reasonText: '' }); }}>
              No ongoing production
            </Button>
          )}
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
      </TemplateHeader>
      <FormError error={error && !form && !noProd ? error : ''} />
      {preview !== null && <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">{preview}</pre>}
      {grid && !grid.workingDay && <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">Off day (Factory Settings) – no entries expected.</p>}
      {sample && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-slate-800">
          <b>
            {sample.machine}: check {sample.size} sample piece{sample.size === 1 ? '' : 's'} of {sample.pcs}
          </b>{' '}
          ({sample.note}){sample.positions.length ? ` – pieces no. ${sample.positions.join(', ')}` : ''}. Enter the dimension readings and put a marker dot on each sampled piece (the sample no. stays in the record only).{' '}
          <a className="font-semibold text-blue-700 underline" href="/factory/dimension-checks">
            Enter readings →
          </a>
          <button type="button" className="ml-2 text-xs text-slate-500 underline" onClick={() => setSample(null)}>
            close
          </button>
        </div>
      )}
      {grid && focusHour !== null && grid.machines.length > 0 && (
        <div className="space-y-2">
          <TemplateTiles
            money={false}
            active={hourTile}
            onSelect={(k) => setHourTile(k as HourTile | null)}
            tiles={[
              { key: 'RUNNING', label: `Running ${hourLabel}`, count: grid.machines.filter((m) => hourState(m.id) === 'RUNNING').length, countLabel: 'machines', tone: 'ok' },
              { key: 'IDLE', label: `Idle ${hourLabel}`, count: grid.machines.filter((m) => hourState(m.id) === 'IDLE').length, countLabel: 'machines', tone: 'due' },
              { key: 'MISSING', label: `Not entered ${hourLabel}`, count: grid.machines.filter((m) => hourState(m.id) === 'MISSING').length, countLabel: 'machines', tone: 'blocked' },
            ]}
          />
          {hourTile && (
            <TemplateBreadcrumb
              trail={[{ label: 'All machines', onClick: () => setHourTile(null) }, { label: `${hourTile === 'RUNNING' ? 'Running' : hourTile === 'IDLE' ? 'Idle' : 'Not entered'} at ${hourLabel}` }]}
              onBack={() => setHourTile(null)}
            />
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="sticky left-0 bg-white px-3 py-2">Machine</th>
              {grid?.slots.map((s) => <th key={s.hour} className="px-1 py-2 text-center">{s.label.slice(0, 5)}</th>)}
            </tr>
          </thead>
          <tbody>
            {machinesShown.map((m) => (
              <tr key={m.id} className="border-t border-slate-100">
                <td className="sticky left-0 bg-white px-3 py-1">
                  <div className="font-semibold">{m.code}</div>
                  <div className="text-[11px] text-slate-500">{m.name}</div>
                  {m.breakdown && <div className="text-[11px] font-bold text-rose-700">Breakdown: {m.breakdown}</div>}
                </td>
                {grid?.slots.map((s) => <td key={s.hour} className="px-0.5 py-1 text-center">{cell(m, s)}</td>)}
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
        <TemplateTable
          dense
          exportName="tool-life"
          searchPlaceholder="Search machine, tool"
          empty="No tools yet (punch, die, blade …)."
          columns={[
            { key: 'machine', label: 'Machine' },
            { key: 'tool', label: 'Tool' },
            { key: 'fitted', label: 'Fitted' },
            { key: 'life', label: 'Life' },
            { key: 'used', label: 'Used', align: 'right' },
            { key: 'pct', label: '%', align: 'right' },
            { key: 'status', label: 'Status' },
          ]}
          rows={tools.map((t) => {
            const status = t.status !== 'IN_USE' ? 'Replaced' : t.alert === 'OVER' ? 'Life over – replace' : t.alert === 'DUE' ? 'Near end of life' : 'OK';
            return {
              id: t.id,
              values: { machine: t.machine, tool: t.toolName, fitted: `${t.fittedOn}${t.removedOn ? ` → ${t.removedOn}` : ''}`, life: `${t.lifeQty} ${t.lifeUnit === 'HOURS' ? 'h' : 'pcs'}`, used: t.used, pct: t.pct, status },
              cells: { status: <StatusPill status={status} tone={t.status !== 'IN_USE' ? 'neutral' : t.alert === 'OVER' ? 'blocked' : t.alert === 'DUE' ? 'due' : 'ok'} /> },
              action:
                canTools && t.status === 'IN_USE' ? (
                  <button type="button" className="text-blue-700 hover:underline" onClick={async () => { if (!confirm(`Mark ${t.toolName} replaced today?`)) return; const r = await replaceToolAction(t.id, {}); if (!r.success) setError(r.error); await load(); }}>Replaced</button>
                ) : undefined,
            };
          })}
        />
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold text-slate-900">Hourly WhatsApp log</h2>
        <TemplateTable
          dense
          exportName="hourly-whatsapp-log"
          searchPlaceholder="Search message, machine"
          empty="No hourly checks yet."
          columns={[
            { key: 'date', label: 'Date' },
            { key: 'hour', label: 'Hour' },
            { key: 'level', label: 'Level' },
            { key: 'to', label: 'To' },
            { key: 'sent', label: 'Sent' },
            { key: 'message', label: 'Message', filter: false },
          ]}
          rows={alerts.map((a) => ({
            id: a.id,
            values: { date: a.date, hour: `${String(a.hourSlot).padStart(2, '0')}:00`, level: a.level, to: a.recipients.join(', ') || '– (pending input)', sent: a.sent ? 'Sent' : 'Would send', message: a.message },
            tone: a.level === 'ESCALATION' ? 'blocked' : undefined,
            cells: { message: <span className="whitespace-pre-wrap">{a.message}</span> },
          }))}
        />
      </section>

      {form && grid && (
        <Modal title={`${form.machine} · ${String(form.hourSlot).padStart(2, '0')}:00–${String(form.hourSlot + 1).padStart(2, '0')}:00`} onClose={() => setForm(null)}>
          <div className="space-y-3">
            <span className={labelCls}>Status</span>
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
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="sm:col-span-3">
                  <span className={labelCls}>Card no. (open cards on {form.machine})</span>
                  <select
                    className={fieldCls}
                    value={grid.openCards.some((c) => c.machineId === form.machineId && c.cardNo === form.cardRef) ? form.cardRef : form.cardRef ? '__other' : ''}
                    onChange={(e) => {
                      const c = grid.openCards.find((x) => x.machineId === form.machineId && x.cardNo === e.target.value);
                      setForm({ ...form, cardRef: e.target.value === '__other' ? form.cardRef || ' ' : e.target.value, section: c?.section ?? form.section });
                    }}
                  >
                    <option value="">Choose card…</option>
                    {grid.openCards.filter((c) => c.machineId === form.machineId).map((c) => <option key={c.id} value={c.cardNo}>{c.label}</option>)}
                    <option value="__other">Other / not on a card (type below)</option>
                  </select>
                  {grid.openCards.every((c) => c.machineId !== form.machineId) && <span className="text-[11px] text-amber-700">No open card on this machine – plan one on the Production tab, or type the job ref.</span>}
                </label>
                <label><span className={labelCls}>Section</span><input className={fieldCls} value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} /></label>
                <label><span className={labelCls}>Pcs done this hour</span><input inputMode="numeric" className={fieldCls} value={form.pieces} onChange={(e) => setForm({ ...form, pieces: e.target.value })} /></label>
                <label><span className={labelCls}>Kg</span><input inputMode="decimal" className={fieldCls} value={form.kg} onChange={(e) => setForm({ ...form, kg: e.target.value })} /></label>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label><span className={labelCls}>Operator</span><input className={fieldCls} value={form.operatorName} onChange={(e) => setForm({ ...form, operatorName: e.target.value })} /></label>
              <label><span className={labelCls}>{form.status === 'RUNNING' ? 'Card no. / job ref.' : 'Card / job ref.'}</span><input className={fieldCls} value={form.cardRef} onChange={(e) => setForm({ ...form, cardRef: e.target.value })} /></label>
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

      {noProd && grid && focusHour !== null && (
        <Modal title={`No ongoing production · ${hourLabel}–${String(focusHour + 1).padStart(2, '0')}:00`} onClose={() => setNoProd(null)}>
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Every machine without an entry for {hourLabel} ({grid.machines.filter((m) => !entryOf(m.id, focusHour)).length}) is saved as Idle with this reason.
            </p>
            <label className="block">
              <span className={labelCls}>Reason</span>
              <select className={fieldCls} value={noProd.idleReason} onChange={(e) => setNoProd({ ...noProd, idleReason: e.target.value })}>
                <option value="">Choose…</option>
                {grid.reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
              </select>
            </label>
            <label className="block"><span className={labelCls}>Reason text {noProd.idleReason === 'OTHER' ? '(required)' : ''}</span><input className={fieldCls} maxLength={300} value={noProd.reasonText} onChange={(e) => setNoProd({ ...noProd, reasonText: e.target.value })} /></label>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNoProd(null)}>Cancel</Button>
              <Button type="button" disabled={busy} onClick={() => void saveNoProduction()}>{busy ? 'Saving…' : 'Save for all machines'}</Button>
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
