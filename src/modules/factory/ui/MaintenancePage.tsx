'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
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
  jobLinePhotoAction,
} from '@/app/actions/factory';
import { StatusPill, TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { screenOf } from '@/lib/ui/factoryScreens';

type Card = Extract<Awaited<ReturnType<typeof jobCardAction>>, { success: true }>['data'];
type Ticket = Extract<Awaited<ReturnType<typeof ticketsAction>>, { success: true }>['data'][number];
type Tpl = Extract<Awaited<ReturnType<typeof pmTemplatesAction>>, { success: true }>['data'][number];
type Eff = Extract<Awaited<ReturnType<typeof maintenanceEfficiencyAction>>, { success: true }>['data'];

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

const SCREEN = screenOf('FAC-04');

/** Maintenance (spec 7B; template FAC-04 /factory/maintenance): daily job card to one maintenance person (time per task = efficiency), breakdown tickets, PM templates. */
export function MaintenancePage({
  role,
  initial,
}: {
  role: string;
  initial?: { date: string; card: Awaited<ReturnType<typeof jobCardAction>>; tickets: Awaited<ReturnType<typeof ticketsAction>>; tpls: Awaited<ReturnType<typeof pmTemplatesAction>>; eff: Awaited<ReturnType<typeof maintenanceEfficiencyAction>>; opts: Awaited<ReturnType<typeof dimensionFormOptionsAction>> };
}) {
  const canEdit = can(role, 'machines.status');
  const [date, setDate] = useState(initial?.date ?? today());
  const [card, setCard] = useState<Card | null>(okOr(initial?.card, null));
  const [tickets, setTickets] = useState<Ticket[]>(okOr(initial?.tickets, []));
  const [allTickets, setAllTickets] = useState(false);
  const [tpls, setTpls] = useState<Tpl[]>(okOr(initial?.tpls, []));
  const [eff, setEff] = useState<Eff>(okOr(initial?.eff, []));
  const [machines, setMachines] = useState<{ id: number; code: string }[]>(initial?.opts.success ? initial.opts.data.machines : []);
  const [error, setError] = useState(errOf(initial?.card));
  const [assignee, setAssignee] = useState('');
  const [currentMachine, setCurrentMachine] = useState('');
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
  useLoadEffect(load, initial);

  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else setError('');
    await load();
    return r.success;
  };

  return (
    <div className="space-y-4 p-4">
      <TemplateHeader
        screen={SCREEN.id}
        title={SCREEN.title}
        help={SCREEN.help}
        sub="Daily job card to the maintenance person from the PM templates + breakdown tickets. Start / end each task – time taken against the planned time gives the efficiency."
      >
        <label><span className={labelCls}>Date</span><input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </TemplateHeader>
      <FormError error={error && !ticketForm && !closeForm && !tplForm ? error : ''} />

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-bold text-slate-900">Daily job card – {date}</h2>
        {!card?.card ? (
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <span className="text-slate-500">No job card for this date.</span>
            {canEdit && (
              <>
                <input className="rounded border border-slate-200 px-2 py-1" placeholder={card?.maintenancePerson ?? 'Maintenance person (pending input)'} value={assignee} onChange={(e) => setAssignee(e.target.value)} />
                {/* R109: machine entry first – the card is made only after this answer. */}
                <label className="flex items-center gap-1">
                  <span className="text-slate-600">Currently working on which machine?</span>
                  <select className="rounded border border-slate-200 px-2 py-1" value={currentMachine} onChange={(e) => setCurrentMachine(e.target.value)}>
                    <option value="">–</option>
                    <option value="NONE">None – free</option>
                    {machines.map((m) => {
                      const busyBy = card && !card.card && 'machines' in card ? card.machines.find((x) => x.id === m.id)?.busyBy : null;
                      return <option key={m.id} value={m.id}>{m.code}{busyBy ? ` – under work by ${busyBy}` : ''}</option>;
                    })}
                  </select>
                </label>
                <Button type="button" size="sm" disabled={!currentMachine} onClick={() => void run(generateJobCardAction({ date, assignee, currentMachine }))}>Create job card</Button>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="mb-2 text-xs">
              To: <b>{card.card.assignee}</b> · {card.card.status === 'DONE' ? 'All done' : 'Open'} · efficiency{' '}
              <b>{card.card.efficiency.pct !== null ? `${card.card.efficiency.pct}%` : '–'}</b> ({card.card.efficiency.stdMinutes} std min / {card.card.efficiency.actualMinutes} actual min)
            </p>
            <TemplateTable
              dense
              exportName={`maintenance-job-card-${date}`}
              searchPlaceholder="Search task, machine"
              empty="Nothing due today."
              tiles={[
                { key: 'open', label: 'Open', tone: 'due' },
                { key: 'done', label: 'Done', tone: 'ok' },
                { key: 'notdone', label: 'Not done', tone: 'blocked' },
                { key: 'BREAKDOWN', label: 'Breakdown tasks', tone: 'blocked' },
              ]}
              rootLabel="All tasks"
              columns={[
                { key: 'task', label: 'Task', filter: false },
                { key: 'machine', label: 'Machine' },
                { key: 'kind', label: 'Type' },
                { key: 'planned', label: 'Planned time (min)', align: 'right' },
                { key: 'start', label: 'Start' },
                { key: 'end', label: 'End' },
                { key: 'taken', label: 'Time taken (min)', align: 'right' },
                { key: 'eff', label: 'Efficiency %', align: 'right' },
                { key: 'status', label: 'Done / Not done' },
                { key: 'remark', label: 'Remark', filter: false },
                { key: 'photo', label: 'Photo', sort: false, filter: false, noExport: true },
              ]}
              rows={card.card.lines.map((l) => {
                const eff = l.done && l.actualMinutes && l.stdMinutes ? Math.round((l.stdMinutes / l.actualMinutes) * 100) : null;
                const status = l.done ? 'Done' : l.notDone ? 'Not done' : l.startedAt ? 'In progress' : 'Open';
                return {
                  id: l.id,
                  tags: [l.done ? 'done' : l.notDone ? 'notdone' : 'open', l.kind],
                  tone: l.notDone ? 'blocked' : undefined,
                  values: { task: l.task, machine: l.machine, kind: l.kind, planned: l.stdMinutes, start: time(l.startedAt), end: time(l.finishedAt), taken: l.actualMinutes, eff, status, remark: l.remarks, photo: l.photoName },
                  cells: {
                    kind: <span className={l.kind === 'BREAKDOWN' ? 'font-bold text-rose-700' : ''}>{l.kind}</span>,
                    eff: eff === null ? '–' : <span className={eff < 70 ? 'font-semibold text-rose-700' : eff < 100 ? 'text-amber-700' : 'text-emerald-700'}>{eff}%</span>,
                    status: <StatusPill status={status} tone={l.done ? 'ok' : l.notDone ? 'blocked' : 'due'} />,
                    photo: l.photoKey ? (
                      <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(l.photoKey)}`} target="_blank" rel="noreferrer">photo</a>
                    ) : canEdit ? (
                      <label className="cursor-pointer text-blue-700 hover:underline">
                        add
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const fd = new FormData();
                            fd.set('id', String(l.id));
                            fd.set('photo', f);
                            await run(jobLinePhotoAction(fd));
                          }}
                        />
                      </label>
                    ) : (
                      '–'
                    ),
                  },
                  action: canEdit ? (
                    <span className="whitespace-nowrap">
                      {!l.done && !l.startedAt && <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => void run(updateJobLineAction(l.id, { action: 'start' }))}>Start</button>}
                      {!l.done && l.startedAt && <button type="button" className="mr-2 text-emerald-700 hover:underline" onClick={() => { const r = prompt('Remark (optional)') ?? ''; void run(updateJobLineAction(l.id, { action: 'finish', remarks: r })); }}>End – done</button>}
                      {!l.done && (
                        <button type="button" className="mr-2 text-slate-600 hover:underline" onClick={() => { const m = prompt('Minutes taken?'); if (m) void run(updateJobLineAction(l.id, { action: 'manual', actualMinutes: m })); }}>Done (type min)</button>
                      )}
                      {!l.done && (
                        <button type="button" className="mr-2 text-rose-700 hover:underline" onClick={() => { const r = prompt('Not done – remark (why)?'); if (r) void run(updateJobLineAction(l.id, { action: 'notdone', remarks: r })); }}>Not done</button>
                      )}
                      {l.done && <button type="button" className="text-slate-600 hover:underline" onClick={() => void run(updateJobLineAction(l.id, { action: 'reopen' }))}>Reopen</button>}
                    </span>
                  ) : undefined,
                };
              })}
            />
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
        <TemplateTable
          dense
          exportName="breakdown-tickets"
          searchPlaceholder="Search ticket, machine, reason"
          empty="No open breakdowns."
          columns={[
            { key: 'ticket', label: 'Ticket' },
            { key: 'machine', label: 'Machine' },
            { key: 'from', label: 'From' },
            { key: 'hours', label: 'Hours down', align: 'right' },
            { key: 'reason', label: 'Reason', filter: false },
            { key: 'priority', label: 'Priority' },
            { key: 'assigned', label: 'Assigned' },
            { key: 'status', label: 'Status' },
            { key: 'action', label: 'Action / root cause', filter: false },
          ]}
          rows={tickets.map((t) => ({
            id: t.id,
            values: { ticket: t.ticketNo, machine: t.machine, from: t.fromAt.slice(0, 16).replace('T', ' '), hours: t.hours, reason: `${t.reason}${t.source === 'HOURLY' ? ' (hourly entry)' : ''}`, priority: t.priority ?? '–', assigned: t.assignedTo ?? '–', status: t.status, action: [t.actionTaken, t.rootCause].filter(Boolean).join(' / ') || '–' },
            cells: { status: <StatusPill status={t.status} tone={t.status === 'CLOSED' ? 'ok' : 'blocked'} /> },
            action:
              canEdit && t.status !== 'CLOSED' ? (
                <span className="whitespace-nowrap">
                  <button type="button" className="mr-2 text-blue-700 hover:underline" onClick={() => { const a = prompt('Assign to (maintenance person)?', t.assignedTo ?? card?.maintenancePerson ?? ''); if (a) void run(assignTicketAction(t.id, { assignedTo: a })); }}>Assign</button>
                  <button type="button" className="text-emerald-700 hover:underline" onClick={() => setCloseForm({ id: t.id, actionTaken: '', rootCause: '', sparesUsed: '' })}>Close</button>
                </span>
              ) : undefined,
          }))}
        />
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">PM templates by machine type</h2>
          {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setTplForm({ machineType: 'ALL', task: '', frequencyDays: '1', stdMinutes: '10', active: true })}>Add task</Button>}
        </div>
        <TemplateTable
          dense
          exportName="pm-templates"
          searchPlaceholder="Search machine type, task"
          columns={[
            { key: 'type', label: 'Machine type' },
            { key: 'task', label: 'Task', filter: false },
            { key: 'every', label: 'Every (days)', align: 'right' },
            { key: 'std', label: 'Planned time (min)', align: 'right' },
            { key: 'active', label: 'Active' },
          ]}
          rows={tpls.map((t) => ({
            id: t.id,
            values: { type: t.machineType, task: t.task, every: t.frequencyDays, std: t.stdMinutes, active: t.active ? 'Yes' : 'No' },
            tone: t.active ? undefined : 'neutral',
            action: canEdit ? <button type="button" className="text-blue-700 hover:underline" onClick={() => setTplForm({ id: t.id, machineType: t.machineType, task: t.task, frequencyDays: String(t.frequencyDays), stdMinutes: String(t.stdMinutes), active: t.active })}>Edit</button> : undefined,
          }))}
        />
        <p className="mt-1 text-[11px] text-slate-500">Machine type = the machine&apos;s operation (CROPPING, SHEARING, PUNCHING, BENDING, WELDING …) or equipment type; ALL applies to every machine.</p>
      </section>

      {ticketForm && (
        <Modal title="Raise breakdown ticket" onClose={() => setTicketForm(null)}>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2"><span className={labelCls}>Machine</span>
              <select className={fieldCls} value={ticketForm.machineId} onChange={(e) => setTicketForm({ ...ticketForm, machineId: e.target.value })}>
                <option value="">Choose…</option>
                {machines.map((m) => {
                  // One open ticket per machine (server rule): an open one is shown and cannot be picked.
                  const open = tickets.find((t) => t.machineId === m.id && !t.toAt);
                  return <option key={m.id} value={m.id} disabled={!!open}>{m.code}{open ? ` – open ticket ${open.ticketNo} (close it in the list)` : ''}</option>;
                })}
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
