'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import {
  assignTicketAction,
  closeTicketAction,
  generateJobCardAction,
  jobCardAction,
  maintenanceEfficiencyAction,
  pmTemplatesAction,
  raiseTicketAction,
  savePmTemplateAction,
  ticketsAction,
  updateJobLineAction,
  dimensionFormOptionsAction,
} from '@/app/actions/factory';

type Card = Extract<Awaited<ReturnType<typeof jobCardAction>>, { success: true }>['data'];
type Ticket = Extract<Awaited<ReturnType<typeof ticketsAction>>, { success: true }>['data'][number];
type Tpl = Extract<Awaited<ReturnType<typeof pmTemplatesAction>>, { success: true }>['data'][number];
type Eff = Extract<Awaited<ReturnType<typeof maintenanceEfficiencyAction>>, { success: true }>['data'];

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

/** Maintenance (spec 7B): daily job card to one maintenance person (time per task = efficiency), breakdown tickets, PM templates. */
export function MaintenancePage({ role }: { role: string }) {
  const canEdit = can(role, 'machines.status');
  const [date, setDate] = useState(today());
  const [card, setCard] = useState<Card | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [allTickets, setAllTickets] = useState(false);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const [eff, setEff] = useState<Eff>([]);
  const [machines, setMachines] = useState<{ id: number; code: string }[]>([]);
  const [error, setError] = useState('');
  const [assignee, setAssignee] = useState('');
  const [ticketForm, setTicketForm] = useState<{ machineId: string; reason: string; priority: string; assignedTo: string } | null>(null);
  const [closeForm, setCloseForm] = useState<{ id: number; actionTaken: string; rootCause: string; sparesUsed: string } | null>(null);
  const [tplForm, setTplForm] = useState<{ id?: number; machineType: string; task: string; frequencyDays: string; stdMinutes: string; active: boolean } | null>(null);

  const load = useCallback(async () => {
    const [c, t, p, e, o] = await Promise.all([jobCardAction(date), ticketsAction(allTickets ? 'ALL' : 'OPEN'), pmTemplatesAction(), maintenanceEfficiencyAction(date.slice(0, 8) + '01', date), dimensionFormOptionsAction()]);
    if (!c.success) return setError(c.error);
    setCard(c.data);
    if (t.success) setTickets(t.data);
    if (p.success) setTpls(p.data);
    if (e.success) setEff(e.data);
    if (o.success) setMachines(o.data.machines);
  }, [date, allTickets]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else setError('');
    await load();
    return r.success;
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Maintenance</h1>
          <p className="text-xs text-slate-500">One job card a day for the maintenance person: preventive tasks due by machine type + open breakdown tickets. Start / finish each task – the time taken against the standard gives the efficiency.</p>
        </div>
        <label><span className={labelCls}>Date</span><input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <FormError error={error && !ticketForm && !closeForm && !tplForm ? error : ''} />

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold text-slate-900">Daily job card – {date}</h2>
        {!card?.card ? (
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <span className="text-slate-500">No job card for this date.</span>
            {canEdit && (
              <>
                <input className="rounded border border-slate-200 px-2 py-1" placeholder={card?.maintenancePerson ?? 'Maintenance person (pending input)'} value={assignee} onChange={(e) => setAssignee(e.target.value)} />
                <Button type="button" size="sm" onClick={() => void run(generateJobCardAction({ date, assignee }))}>Create job card</Button>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="mb-2 text-xs">
              To: <b>{card.card.assignee}</b> · {card.card.status === 'DONE' ? 'All done' : 'Open'} · efficiency{' '}
              <b>{card.card.efficiency.pct !== null ? `${card.card.efficiency.pct}%` : '–'}</b> ({card.card.efficiency.stdMinutes} std min / {card.card.efficiency.actualMinutes} actual min)
            </p>
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500"><tr>{['Machine', 'Type', 'Task', 'Std min', 'Start', 'Finish', 'Actual min', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
              <tbody>
                {card.card.lines.length === 0 && <tr><td colSpan={8} className="px-2 py-2 text-slate-500">Nothing due today.</td></tr>}
                {card.card.lines.map((l) => (
                  <tr key={l.id} className={`border-t border-slate-100 ${l.done ? 'text-slate-400' : ''}`}>
                    <td className="px-2 py-1">{l.machine}</td>
                    <td className={`px-2 py-1 ${l.kind === 'BREAKDOWN' ? 'font-bold text-rose-700' : ''}`}>{l.kind}</td>
                    <td className="px-2 py-1">{l.task}</td>
                    <td className="px-2 py-1">{l.stdMinutes ?? '–'}</td>
                    <td className="px-2 py-1">{time(l.startedAt)}</td>
                    <td className="px-2 py-1">{time(l.finishedAt)}</td>
                    <td className="px-2 py-1">{l.actualMinutes ?? '–'}</td>
                    <td className="whitespace-nowrap px-2 py-1">
                      {canEdit && !l.done && !l.startedAt && <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => void run(updateJobLineAction(l.id, { action: 'start' }))}>Start</button>}
                      {canEdit && !l.done && l.startedAt && <button type="button" className="mr-2 text-emerald-700 hover:underline" onClick={() => void run(updateJobLineAction(l.id, { action: 'finish' }))}>Finish</button>}
                      {canEdit && !l.done && (
                        <button type="button" className="mr-2 text-slate-600 hover:underline" onClick={() => { const m = prompt('Minutes taken?'); if (m) void run(updateJobLineAction(l.id, { action: 'manual', actualMinutes: m })); }}>Done (type min)</button>
                      )}
                      {canEdit && l.done && <button type="button" className="text-slate-600 hover:underline" onClick={() => void run(updateJobLineAction(l.id, { action: 'reopen' }))}>Reopen</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {eff.length > 0 && (
          <p className="mt-2 text-xs text-slate-600">This month: {eff.map((e) => `${e.person} – ${e.done}/${e.tasks} tasks, efficiency ${e.pct ?? '–'}%`).join(' · ')}</p>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Breakdown tickets</h2>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={allTickets} onChange={(e) => setAllTickets(e.target.checked)} /> Show closed</label>
            {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setTicketForm({ machineId: '', reason: '', priority: 'NORMAL', assignedTo: card?.maintenancePerson ?? '' })}>Raise ticket</Button>}
          </div>
        </div>
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Ticket', 'Machine', 'From', 'Hours down', 'Reason', 'Priority', 'Assigned', 'Status', 'Action / root cause', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {tickets.length === 0 && <tr><td colSpan={10} className="px-2 py-2 text-slate-500">No open breakdowns.</td></tr>}
            {tickets.map((t) => (
              <tr key={t.id} className="border-t border-slate-100">
                <td className="px-2 py-1 font-semibold">{t.ticketNo}</td>
                <td className="px-2 py-1">{t.machine}</td>
                <td className="px-2 py-1">{t.fromAt.slice(0, 16).replace('T', ' ')}</td>
                <td className="px-2 py-1">{t.hours}</td>
                <td className="px-2 py-1">{t.reason}{t.source === 'HOURLY' ? ' (hourly entry)' : ''}</td>
                <td className="px-2 py-1">{t.priority ?? '–'}</td>
                <td className="px-2 py-1">{t.assignedTo ?? '–'}</td>
                <td className={`px-2 py-1 font-bold ${t.status === 'CLOSED' ? 'text-emerald-700' : 'text-rose-700'}`}>{t.status}</td>
                <td className="px-2 py-1">{[t.actionTaken, t.rootCause].filter(Boolean).join(' / ') || '–'}</td>
                <td className="whitespace-nowrap px-2 py-1">
                  {canEdit && t.status !== 'CLOSED' && (
                    <>
                      <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => { const a = prompt('Assign to (maintenance person)?', t.assignedTo ?? card?.maintenancePerson ?? ''); if (a) void run(assignTicketAction(t.id, { assignedTo: a })); }}>Assign</button>
                      <button type="button" className="text-emerald-700 hover:underline" onClick={() => setCloseForm({ id: t.id, actionTaken: '', rootCause: '', sparesUsed: '' })}>Close</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">PM templates by machine type</h2>
          {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setTplForm({ machineType: 'ALL', task: '', frequencyDays: '1', stdMinutes: '10', active: true })}>Add task</Button>}
        </div>
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500"><tr>{['Machine type', 'Task', 'Every (days)', 'Std min', 'Active', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr></thead>
          <tbody>
            {tpls.map((t) => (
              <tr key={t.id} className={`border-t border-slate-100 ${t.active ? '' : 'text-slate-400'}`}>
                <td className="px-2 py-1 font-semibold">{t.machineType}</td>
                <td className="px-2 py-1">{t.task}</td>
                <td className="px-2 py-1">{t.frequencyDays}</td>
                <td className="px-2 py-1">{t.stdMinutes}</td>
                <td className="px-2 py-1">{t.active ? 'Yes' : 'No'}</td>
                <td className="px-2 py-1">{canEdit && <button type="button" className="text-blue-700 hover:underline" onClick={() => setTplForm({ id: t.id, machineType: t.machineType, task: t.task, frequencyDays: String(t.frequencyDays), stdMinutes: String(t.stdMinutes), active: t.active })}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-slate-500">Machine type = the machine&apos;s operation (CROPPING, SHEARING, PUNCHING, BENDING, WELDING …) or equipment type; ALL applies to every machine.</p>
      </section>

      {ticketForm && (
        <Modal title="Raise breakdown ticket" onClose={() => setTicketForm(null)}>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2"><span className={labelCls}>Machine</span>
              <select className={fieldCls} value={ticketForm.machineId} onChange={(e) => setTicketForm({ ...ticketForm, machineId: e.target.value })}>
                <option value="">Choose…</option>
                {machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
              </select>
            </label>
            <label className="col-span-2"><span className={labelCls}>What happened</span><input className={fieldCls} value={ticketForm.reason} onChange={(e) => setTicketForm({ ...ticketForm, reason: e.target.value })} /></label>
            <label><span className={labelCls}>Priority</span>
              <select className={fieldCls} value={ticketForm.priority} onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })}>
                {['HIGH', 'NORMAL', 'LOW'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <label><span className={labelCls}>Assign to</span><input className={fieldCls} value={ticketForm.assignedTo} onChange={(e) => setTicketForm({ ...ticketForm, assignedTo: e.target.value })} /></label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTicketForm(null)}>Cancel</Button>
            <Button type="button" onClick={async () => { if (await run(raiseTicketAction(ticketForm))) setTicketForm(null); }}>Raise</Button>
          </div>
        </Modal>
      )}

      {closeForm && (
        <Modal title="Close breakdown ticket" onClose={() => setCloseForm(null)}>
          <div className="space-y-2">
            <label className="block"><span className={labelCls}>Action taken</span><input className={fieldCls} value={closeForm.actionTaken} onChange={(e) => setCloseForm({ ...closeForm, actionTaken: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Root cause</span><input className={fieldCls} value={closeForm.rootCause} onChange={(e) => setCloseForm({ ...closeForm, rootCause: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Spares used</span><input className={fieldCls} value={closeForm.sparesUsed} onChange={(e) => setCloseForm({ ...closeForm, sparesUsed: e.target.value })} /></label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCloseForm(null)}>Cancel</Button>
            <Button type="button" onClick={async () => { if (await run(closeTicketAction(closeForm.id, closeForm))) setCloseForm(null); }}>Machine back in service</Button>
          </div>
        </Modal>
      )}

      {tplForm && (
        <Modal title={tplForm.id ? 'Edit PM task' : 'Add PM task'} onClose={() => setTplForm(null)}>
          <div className="grid grid-cols-2 gap-2">
            <label><span className={labelCls}>Machine type</span><input className={fieldCls} value={tplForm.machineType} onChange={(e) => setTplForm({ ...tplForm, machineType: e.target.value })} /></label>
            <label><span className={labelCls}>Every (days)</span><input inputMode="numeric" className={fieldCls} value={tplForm.frequencyDays} onChange={(e) => setTplForm({ ...tplForm, frequencyDays: e.target.value })} /></label>
            <label className="col-span-2"><span className={labelCls}>Task</span><input className={fieldCls} value={tplForm.task} onChange={(e) => setTplForm({ ...tplForm, task: e.target.value })} /></label>
            <label><span className={labelCls}>Standard minutes</span><input inputMode="numeric" className={fieldCls} value={tplForm.stdMinutes} onChange={(e) => setTplForm({ ...tplForm, stdMinutes: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tplForm.active} onChange={(e) => setTplForm({ ...tplForm, active: e.target.checked })} /> Active</label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTplForm(null)}>Cancel</Button>
            <Button type="button" onClick={async () => { if (await run(savePmTemplateAction(tplForm))) setTplForm(null); }}>Save</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
