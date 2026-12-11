'use client';

import { useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { cellTone, type CellOrder } from '@/lib/planning/machineDays';
import type { MachineDayPlan } from '@/modules/production/server/machineDays';
import { OPERATION_LABELS, isOperation } from '@/lib/planning/machines';
import { AlertTable, type AlertColumn } from '@/components/ui/AlertTable';
import { McTag } from '@/modules/orders/ui/McTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { MarksWithPriority } from '@/modules/production/ui/MarkPriorityBadge';
import { factoryOrderHref } from '@/lib/orders/worksOrder';

const dmy = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dow = (d: string) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
const n0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const mt = (kg: number) => `${(Math.round(kg / 100) / 10).toLocaleString('en-IN')} MT`;
const amt = (v: number, unit: string) => (unit === 'kg' ? mt(v) : `${n0(v)} ${unit}`);
type NoWeightRow = MachineDayPlan['noWeight'][number];
const NO_WEIGHT_COLS: AlertColumn<NoWeightRow>[] = [
  // `po` = the works order no. (WO-29) – built by the server for the factory (rule 241).
  { key: 'po', header: 'Works order', sortable: true },
  { key: 'markNo', header: 'Mark', sortable: true, render: (x) => <span className="font-semibold">{x.markNo}</span> },
  { key: 'op', header: 'Stage', sortable: true, value: (x) => (isOperation(x.op) ? OPERATION_LABELS[x.op] : x.op) },
];
const TONE = { red: 'bg-rose-100 text-rose-900', amber: 'bg-amber-50 text-amber-900', none: '' } as const;

/** Machine plan – next 5 days (Puja 06-12-2026): machines × working days, load vs capacity; click a cell for its orders. */
export function MachineDaysPage({ data, error, machinesHref = null, settingsHref = null }: { data: MachineDayPlan | null; error: string; machinesHref?: string | null; settingsHref?: string | null }) {
  const [open, setOpen] = useState<{ title: string; orders: CellOrder[] } | null>(null);
  // Manufacturing clearance (Puja 10-12-2026): every order in the 5-day load, MC shown – never taken out of the load.
  const planOrders = new Map((data?.machines ?? []).flatMap((m) => [...m.cells.flatMap((c) => c.orders), ...m.after.orders]).map((o) => [o.orderId, o.po]));
  const mc = useOrderMc([...planOrders.keys()]);
  if (!data) return <div className="p-4 text-sm text-rose-700">{error || 'Loading…'}</div>;
  const n = data.days.length;
  const noMc = [...planOrders].filter(([id]) => mc.has(id) && mc.get(id)!.state !== 'MC');
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-3 text-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Machine plan – next {n} days</h1>
        <a className="text-sm text-blue-700 underline" href="/production/plan">Release cards (daily plan) →</a>
        <a className="text-sm text-blue-700 underline" href="/planning/master-plan">Master production plan →</a>
      </div>
      <p className="text-sm text-slate-600">
        Capacity check only – nothing is saved; cards still come from the daily plan. Day 1 = {dmy(data.days[0])} (tomorrow, Sunday off). Open pieces of every validated BOM go through each mark&apos;s route in order priority
        (High first, then due date); what does not fit a machine on a day waits for the next day; a stage takes the previous stage&apos;s pieces {data.stageLagDays === 0 ? 'the same day' : `${data.stageLagDays} working day(s) later`}.
        Red = over 100 % (work rolls to the next day), amber = over 85 %.
      </p>
      {noMc.length > 0 && (
        <p className="text-xs text-rose-800">
          In this load without a manufacturing clearance (shown only, not held back):{' '}
          {noMc.map(([id, po]) => (
            <span key={id} className="mr-2 whitespace-nowrap">
              <a className="text-blue-700 underline" href={factoryOrderHref(id)}>{po}</a> <McTag mc={mc.get(id)} orderId={id} />
            </span>
          ))}
        </p>
      )}
      {!data.machines.length ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">No machine with a capacity and no open work to assess.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="p-2">Machine · capacity / day</th>
                {data.days.map((d, i) => (
                  <th key={d} className="p-2">
                    Day {i + 1}
                    <div className="font-normal normal-case">
                      {dow(d)} {dmy(d)}
                    </div>
                  </th>
                ))}
                <th className="p-2">After {n} days</th>
              </tr>
            </thead>
            <tbody>
              {data.machines.map((m) => (
                <tr key={m.id} className="border-t border-slate-100 align-top">
                  <td className="p-2">
                    <div className="font-semibold">
                      {m.code} <span className="font-normal text-slate-600">{m.name}</span>
                    </div>
                    <div className="text-slate-600">{m.opLabel}</div>
                    <div className="tabular-nums">{amt(m.capPerDay, m.unit)} / day</div>
                    <div className="text-[10px] text-slate-500" title={m.why}>
                      {m.source === 'SETTING' ? 'from Execution settings' : 'machine master'}
                    </div>
                  </td>
                  {m.cells.map((c, i) => {
                    const tone = cellTone(c.pct);
                    return (
                      <td key={i} className={`p-0 ${TONE[tone]}`}>
                        <button
                          type="button"
                          className="block w-full p-2 text-left tabular-nums hover:bg-blue-50/60 disabled:cursor-default"
                          disabled={!c.orders.length}
                          onClick={() => setOpen({ title: `${m.code} · Day ${i + 1} (${dmy(data.days[i])})`, orders: c.orders })}
                        >
                          <div className="font-semibold">{c.pct === null ? '–' : `${c.pct}%`}</div>
                          <div>
                            {amt(c.load, m.unit)} / {amt(c.cap, m.unit)}
                          </div>
                          {m.unit !== 'kg' && c.kg > 0 && <div className="text-slate-500">{mt(c.kg)}</div>}
                          {m.unit === 'kg' && c.pcs > 0 && <div className="text-slate-500">{n0(c.pcs)} pcs</div>}
                          {c.waiting > 0 && <div className="text-rose-700">+{amt(c.waiting, m.unit)} waiting</div>}
                          {c.orders.length > 0 && <div className="text-blue-700 underline">{c.orders.length} order(s)</div>}
                        </button>
                      </td>
                    );
                  })}
                  <td className="p-0">
                    <button
                      type="button"
                      className="block w-full p-2 text-left tabular-nums hover:bg-blue-50/60 disabled:cursor-default"
                      disabled={!m.after.orders.length}
                      onClick={() => setOpen({ title: `${m.code} · after ${n} days`, orders: m.after.orders })}
                    >
                      {m.after.load > 0 ? (
                        <>
                          <div className="font-semibold">{amt(m.after.load, m.unit)}</div>
                          <div className="text-slate-600">{m.after.days} day(s) of capacity</div>
                          <div className="text-blue-700 underline">{m.after.orders.length} order(s)</div>
                        </>
                      ) : (
                        <span className="text-emerald-700">all done</span>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <div className="rounded-xl border border-blue-200 bg-white p-3">
          <div className="mb-2 flex items-center">
            <h2 className="mr-auto text-sm font-semibold">{open.title} – orders</h2>
            <button type="button" className="text-sm text-slate-600 underline" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
          <table className="min-w-full text-xs">
            <thead className="text-left text-[11px] uppercase text-slate-500">
              <tr>
                <th className="p-1">Works order</th>
                <th className="p-1">Marks</th>
                <th className="p-1">Pieces</th>
                <th className="p-1">Weight</th>
              </tr>
            </thead>
            <tbody>
              {open.orders.map((o) => (
                <tr key={o.orderId} className="border-t border-slate-100">
                  <td className="p-1">
                    <a className="text-blue-700 underline" href={factoryOrderHref(o.orderId)}>
                      {o.po}
                    </a>
                    <div><McTag mc={mc.get(o.orderId)} orderId={o.orderId} /></div>
                    <div className="mt-0.5"><BomChip orderId={o.orderId} /></div>
                  </td>
                  <td className="p-1"><MarksWithPriority marks={o.marks} prio={o.prio} /></td>
                  <td className="p-1 tabular-nums">{n0(o.pcs)}</td>
                  <td className="p-1 tabular-nums">{o.kg > 0 ? `${n0(o.kg)} kg` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.noWeight.length > 0 && (
        <AlertTable
          tone="amber"
          title={`No unit weight – not loaded on kg-rated machines: ${data.noWeight.length} mark / stage line${data.noWeight.length === 1 ? '' : 's'}`}
          rows={data.noWeight}
          columns={NO_WEIGHT_COLS}
          defaultSort={{ key: 'po', dir: 'asc' }}
          exportName="machine_plan_no_unit_weight"
        />
      )}
      {(data.noCapacity.length > 0 || data.skipped.length > 0 || data.draftBoms.length > 0) && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          {data.noCapacity.map((x) => (
            <div key={x.op}>
              Not assessed – {x.label}: no working machine and no capacity in Execution settings ({n0(x.pcs)} pcs{x.kg > 0 ? `, ${mt(x.kg)}` : ''}, {x.orders} order(s)).
            </div>
          ))}
          {data.noCapacity.length > 0 && (
            <div>
              Fix: {machinesHref ? <a className="font-semibold text-blue-700 underline" href={machinesHref}>Machine master →</a> : 'machine master (Admin)'}
              {settingsHref ? <> · <a className="font-semibold text-blue-700 underline" href={settingsHref}>Execution settings →</a></> : null}
            </div>
          )}
          {data.skipped.map((x) => (
            <div key={x.code}>
              Left out – {x.code} {x.name}: {x.reason}.
            </div>
          ))}
          {data.draftBoms.length > 0 && <div>BOM not validated – not in the load: {data.draftBoms.length} order(s). <a className="font-semibold text-blue-700 underline" href="/factory/production-plan?tab=bom">Validate BOMs →</a></div>}
        </div>
      )}
    </div>
  );
}
