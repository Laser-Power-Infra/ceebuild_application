'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { can } from '@/lib/auth/permissions';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { addBreakdownAction, closeBreakdownAction, deleteBreakdownAction, machineDetailsAction, updateMachineDetailsAction } from '@/app/actions/machineDetails';
import type { MachineDetailView } from '../server/machineDetails';

type Data = { months: string[]; machines: MachineDetailView[] };
const ist = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ') : '');
const nowLocal = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);

/** Manpower, processes, capacity and breakdown log per machine, with downtime hours per month. */
export function MachineDetailsPanel({ role }: { role: string }) {
  const isAdmin = can(role, 'machines.edit');
  const canLog = can(role, 'machines.status');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [bd, setBd] = useState({ fromAt: nowLocal(), toAt: '', reason: '', actionTaken: '' });
  const [closeAt, setCloseAt] = useState<Record<number, { toAt: string; actionTaken: string }>>({});

  const load = useCallback(async () => {
    const r = await machineDetailsAction();
    if (r.success) setData(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (p: Promise<{ success: boolean; error?: string }>) => {
    const r = await p;
    if (!r.success) setError(r.error ?? 'Failed');
    else {
      setError('');
      await load();
    }
    return r.success;
  };
  const toggle = (m: MachineDetailView) => {
    if (open === m.id) return setOpen(null);
    setOpen(m.id);
    setEdit({
      operatorsPerShift: m.operatorsPerShift === null ? '' : String(m.operatorsPerShift),
      helpersPerShift: m.helpersPerShift === null ? '' : String(m.helpersPerShift),
      processes: m.processes.join(', '),
      capacityQty: m.capacityQty === null ? '' : String(m.capacityQty),
      capacityUnit: m.capacityUnit ?? '',
    });
    setBd({ fromAt: nowLocal(), toAt: '', reason: '', actionTaken: '' });
  };

  if (!data) return error ? <FormError error={error} /> : null;
  const totals = Object.fromEntries(data.months.map((k) => [k, data.machines.reduce((s, m) => s + (m.downtime[k] ?? 0), 0)]));
  return (
    <Card title="Manpower, processes, capacity and breakdowns">
      <p className="mb-2 text-xs text-slate-500">
        Item 32 (pending from Samrat: machine status of 20 machines, manpower, process and breakdown values). Downtime = breakdown hours per month (IST); an open breakdown counts until now.
      </p>
      <FormError error={error} />
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
              {['Machine', 'Status', 'Operators / shift', 'Helpers / shift', 'Processes', 'Capacity', ...data.months.map((m) => `Down h ${m}`), ''].map((h) => <th key={h} className="whitespace-nowrap px-2 py-1.5 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.machines.map((m) => (
              <Fragment key={m.id}>
                <tr className={`border-b border-slate-100 align-top ${m.active ? '' : 'text-slate-400'}`}>
                  <td className="px-2 py-1"><b>{m.code}</b> {m.name}</td>
                  <td className="px-2 py-1">{m.down ? <Badge tone="red">Breakdown</Badge> : m.machineStatus ?? ''}</td>
                  <td className="px-2 py-1 text-right">{m.operatorsPerShift ?? <span className="text-amber-700">–</span>}</td>
                  <td className="px-2 py-1 text-right">{m.helpersPerShift ?? ''}</td>
                  <td className="px-2 py-1">{m.processes.join(', ') || <span className="text-slate-400">{m.operation}</span>}</td>
                  <td className="px-2 py-1">{m.capacityQty !== null ? `${fmtNum(m.capacityQty, 2)} ${m.capacityUnit ?? ''}` : m.capacityText ?? ''}</td>
                  {data.months.map((k) => <td key={k} className={`px-2 py-1 text-right tabular-nums ${m.downtime[k] ? 'font-semibold text-rose-700' : 'text-slate-400'}`}>{m.downtime[k] ? fmtNum(m.downtime[k], 1) : '0'}</td>)}
                  <td className="px-2 py-1"><button type="button" className="text-blue-700 underline" onClick={() => toggle(m)}>{open === m.id ? 'Hide' : 'Details'}</button></td>
                </tr>
                {open === m.id && (
                  <tr className="bg-slate-50/60">
                    <td colSpan={7 + data.months.length} className="px-4 py-2">
                      {isAdmin && (
                        <form
                          className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-6"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            await run(updateMachineDetailsAction(m.id, edit));
                          }}
                        >
                          <input aria-label="Operators per shift" className={fieldCls} placeholder="Operators / shift" value={edit.operatorsPerShift} onChange={(e) => setEdit({ ...edit, operatorsPerShift: e.target.value })} />
                          <input aria-label="Helpers per shift" className={fieldCls} placeholder="Helpers / shift" value={edit.helpersPerShift} onChange={(e) => setEdit({ ...edit, helpersPerShift: e.target.value })} />
                          <input aria-label="Processes" className={fieldCls} placeholder="Processes (comma separated)" value={edit.processes} onChange={(e) => setEdit({ ...edit, processes: e.target.value })} />
                          <input aria-label="Capacity" className={fieldCls} placeholder="Capacity (number)" value={edit.capacityQty} onChange={(e) => setEdit({ ...edit, capacityQty: e.target.value })} />
                          <input aria-label="Capacity unit" className={fieldCls} placeholder="Unit (kg/shift, holes/h, max mm)" value={edit.capacityUnit} onChange={(e) => setEdit({ ...edit, capacityUnit: e.target.value })} />
                          <Button type="submit" variant="outline">Save master</Button>
                        </form>
                      )}
                      <h4 className="mb-1 text-xs font-bold text-slate-700">Breakdown log</h4>
                      {canLog && (
                        <form
                          className="mb-2 grid grid-cols-2 gap-2 md:grid-cols-5"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (await run(addBreakdownAction(m.id, bd))) setBd({ fromAt: nowLocal(), toAt: '', reason: '', actionTaken: '' });
                          }}
                        >
                          <input aria-label="From" type="datetime-local" className={fieldCls} value={bd.fromAt} onChange={(e) => setBd({ ...bd, fromAt: e.target.value })} />
                          <input aria-label="To" type="datetime-local" className={fieldCls} value={bd.toAt} onChange={(e) => setBd({ ...bd, toAt: e.target.value })} title="Blank = still down" />
                          <input aria-label="Reason" className={fieldCls} placeholder="Reason" value={bd.reason} onChange={(e) => setBd({ ...bd, reason: e.target.value })} />
                          <input aria-label="Action taken" className={fieldCls} placeholder="Action taken" value={bd.actionTaken} onChange={(e) => setBd({ ...bd, actionTaken: e.target.value })} />
                          <Button type="submit" variant="outline">Log breakdown</Button>
                        </form>
                      )}
                      {m.breakdowns.length === 0 ? (
                        <p className="text-slate-500">No breakdown in the last months.</p>
                      ) : (
                        <table className="text-xs">
                          <thead><tr className="text-left text-slate-500">{['From', 'To', 'Hours', 'Reason', 'Action', 'By', ''].map((h) => <th key={h} className="px-2">{h}</th>)}</tr></thead>
                          <tbody>
                            {m.breakdowns.map((b) => {
                              const c = closeAt[b.id] ?? { toAt: nowLocal(), actionTaken: b.actionTaken ?? '' };
                              return (
                                <tr key={b.id}>
                                  <td className="px-2">{ist(b.fromAt)}</td>
                                  <td className="px-2">{b.toAt ? ist(b.toAt) : <Badge tone="red">still down</Badge>}</td>
                                  <td className="px-2 text-right">{fmtNum(b.hours, 1)}</td>
                                  <td className="px-2">{b.reason}</td>
                                  <td className="px-2">{b.actionTaken ?? ''}</td>
                                  <td className="px-2">{b.createdByName ?? ''}</td>
                                  <td className="px-2 whitespace-nowrap">
                                    {!b.toAt && canLog && (
                                      <span className="inline-flex gap-1">
                                        <input aria-label="Back in service at" type="datetime-local" className="rounded border border-slate-300 px-1" value={c.toAt} onChange={(e) => setCloseAt({ ...closeAt, [b.id]: { ...c, toAt: e.target.value } })} />
                                        <input aria-label="Action taken" className="w-32 rounded border border-slate-300 px-1" placeholder="Action" value={c.actionTaken} onChange={(e) => setCloseAt({ ...closeAt, [b.id]: { ...c, actionTaken: e.target.value } })} />
                                        <button type="button" className="text-blue-700 underline" onClick={() => void run(closeBreakdownAction(b.id, c))}>Close</button>
                                      </span>
                                    )}
                                    {isAdmin && <button type="button" className="ml-2 text-rose-700 underline" onClick={() => { if (confirm('Delete this breakdown?')) void run(deleteBreakdownAction(b.id)); }}>Delete</button>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            <tr className="border-t border-slate-300 font-semibold">
              <td className="px-2 py-1" colSpan={6}>Total downtime (h)</td>
              {data.months.map((k) => <td key={k} className="px-2 py-1 text-right">{fmtNum(totals[k], 1)}</td>)}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
