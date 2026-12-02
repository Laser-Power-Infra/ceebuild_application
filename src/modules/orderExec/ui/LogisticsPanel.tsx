'use client';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import {
  addQuoteAction,
  addTrackingUpdateAction,
  approveQuoteAction,
  createVehicleIndentAction,
  deleteVehicleIndentAction,
  dispatchChecksAction,
  listVehicleIndentsAction,
  ownVehicleDaysAction,
  packingTicksAction,
  saveTrackingAction,
  tickBundleAction,
  updateVehicleIndentAction,
} from '@/app/actions/orderExec';
import { MOVEMENT_LABEL, MOVEMENT_TYPES } from '@/lib/orderExec/logistics';
import type { DispatchCheckRow } from '../server/logistics';
import { Badge, Card, dmy, inputCls, rs, run, useLoad } from './shared';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import { LogisticsExtras } from './LogisticsExtras';

const STATUS_TONE: Record<string, string> = { REQUESTED: 'grey', QUOTED: 'amber', APPROVED: 'blue', ASSIGNED: 'blue', DONE: 'green', CANCELLED: 'grey' };

/**
 * Logistics (spec 7C): vehicle indents for every movement, transporter quotes vs freight master (Puja
 * approves), own vehicle trips, dispatch tracking + package count / invoice checks, bundle ticks.
 * With `orderId`: one order; without: all (Orders → Logistics).
 */
export function LogisticsPanel({ orderId, role }: { orderId?: number; role: string }) {
  const money = can(role, 'money.view');
  const canIndent = can(role, 'vehicle.indent');
  const canEdit = can(role, 'logistics.edit');
  const canApprove = can(role, 'logistics.approve');
  const [showDone, setShowDone] = useState(false);
  const [moveTile, setMoveTile] = useState<string | null>(null);
  const vis = useLoad(() => listVehicleIndentsAction({ orderId, open: !showDone }), [orderId, showDone]);
  const disp = useLoad(() => dispatchChecksAction({ orderId }), [orderId]);
  const own = useLoad(() => ownVehicleDaysAction(), []);
  const ticks = useLoad(() => (orderId ? packingTicksAction(orderId) : Promise.resolve({ success: true, data: [] } as Awaited<ReturnType<typeof packingTicksAction>>)), [orderId]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [f, setF] = useState({ movementType: 'DISPATCH', weightMt: '', longestM: '', packages: '', fromPlace: 'Dhulagarh works', toPlace: '', toState: '', requiredDate: '', tripDate: '', orderIdText: '', remarks: '' });
  const [quote, setQuote] = useState<Record<number, { transporter: string; amount: string }>>({});

  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>, ok?: (d: T) => void) => {
    const e = await run(p, async (d) => {
      ok?.(d);
      await Promise.all([vis.reload(), disp.reload(), own.reload(), ticks.reload()]);
    });
    setErr(e);
  };

  return (
    <div className="flex flex-col gap-4 py-3">
      <FormError error={err || vis.error || disp.error} />
      {msg && <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{msg}</p>}

      {canIndent && (
        <Card title="New vehicle indent – every movement">
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <select className={inputCls} value={f.movementType} onChange={(e) => setF({ ...f, movementType: e.target.value })} aria-label="Movement">
              {MOVEMENT_TYPES.map((m) => (
                <option key={m} value={m}>{MOVEMENT_LABEL[m]}</option>
              ))}
            </select>
            <input className={`${inputCls} w-24`} placeholder="Weight MT" value={f.weightMt} onChange={(e) => setF({ ...f, weightMt: e.target.value })} />
            <input className={`${inputCls} w-28`} placeholder="Longest piece m" value={f.longestM} onChange={(e) => setF({ ...f, longestM: e.target.value })} />
            <input className={`${inputCls} w-20`} placeholder="Packages" value={f.packages} onChange={(e) => setF({ ...f, packages: e.target.value })} />
            <input className={`${inputCls} w-36`} placeholder="From" value={f.fromPlace} onChange={(e) => setF({ ...f, fromPlace: e.target.value })} />
            <input className={`${inputCls} w-36`} placeholder="To" value={f.toPlace} onChange={(e) => setF({ ...f, toPlace: e.target.value })} />
            <input className={`${inputCls} w-28`} placeholder="To state" value={f.toState} onChange={(e) => setF({ ...f, toState: e.target.value })} />
            {!orderId && <input className={`${inputCls} w-24`} placeholder="Order id" value={f.orderIdText} onChange={(e) => setF({ ...f, orderIdText: e.target.value })} />}
            <label>
              Required <input type="date" className={inputCls} value={f.requiredDate} onChange={(e) => setF({ ...f, requiredDate: e.target.value })} />
            </label>
            <label>
              Trip <input type="date" className={inputCls} value={f.tripDate} onChange={(e) => setF({ ...f, tripDate: e.target.value })} />
            </label>
            <Button
              size="sm"
              onClick={() =>
                act(createVehicleIndentAction({ ...f, orderId: orderId ?? (f.orderIdText || null) }), (r) =>
                  setMsg(`${r.indentNo}: ${r.vehicle.count > 1 ? `${r.vehicle.count} × ` : ''}${r.vehicle.label}${r.vehicle.ownVehicle ? ' (own vehicle)' : ''} – ${r.vehicle.why}${r.credit ? ` · credit check: ${r.credit.result}${r.credit.reasons.length ? ` – ${r.credit.reasons.join(' ')}` : ''}` : ''}`),
                )
              }
            >
              Raise indent
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Vehicle type is chosen from weight and the longest piece (no trailers). Own 1.5 MT vehicle: max {own.data?.max ?? 2} trips a day
            {own.data?.days.length ? ` – booked: ${own.data.days.map((d) => `${dmy(d.date)} ${d.trips}`).join(', ')}` : ''}.
          </p>
        </Card>
      )}

      <Card
        title="Vehicle indents"
        right={
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> include done / cancelled
          </label>
        }
      >
        {!orderId && (
          <TemplateTiles
            className="mb-3"
            page="Logistics"
            money={money}
            active={moveTile}
            onSelect={setMoveTile}
            tiles={MOVEMENT_TYPES.map((m) => {
              const list = (vis.data ?? []).filter((v) => v.movementType === m);
              return { key: m, label: MOVEMENT_LABEL[m], count: list.length, kg: list.reduce((a, v) => a + v.weightMt * 1000, 0), rs: list.reduce((a, v) => a + (v.approvedAmount ?? 0), 0) || null, tone: list.some((v) => v.status === 'QUOTED') ? 'amber' : list.length ? 'blue' : 'grey' };
            })}
          />
        )}
        <TemplateTable
          exportName="vehicle_indents"
          empty={vis.data ? 'No vehicle indent.' : 'Loading…'}
          actionLabel="Vehicle details"
          columns={[
            { key: 'indent', label: 'Indent' },
            { key: 'movement', label: 'Movement type', filter: 'select' },
            { key: 'order', label: 'Order' },
            { key: 'route', label: 'From/To' },
            { key: 'weight', label: 'Weight (MT)', align: 'right' },
            { key: 'longest', label: 'Longest length (m)', align: 'right' },
            { key: 'vehicle', label: 'Vehicle type (auto, no trailers)', filter: 'select' },
            { key: 'dates', label: 'Required / trip' },
            { key: 'status', label: 'Status', filter: 'select' },
            ...(money ? [{ key: 'quotes', label: 'Transporter quotes vs freight master', sort: false } as const] : []),
            { key: 'approval', label: 'Puja approval', filter: 'select' },
          ]}
          rows={(vis.data ?? [])
            .filter((v) => !moveTile || v.movementType === moveTile)
            .map((v) => ({
              key: String(v.id),
              tone: v.status === 'QUOTED' ? 'amber' : v.status === 'DONE' ? 'green' : undefined,
              values: {
                indent: v.indentNo,
                movement: v.movementLabel,
                order: v.poNumber,
                route: `${v.fromPlace ?? '–'} → ${v.toPlace ?? '–'}${v.toState ? ` (${v.toState})` : ''}`,
                weight: v.weightMt,
                longest: v.longestM,
                vehicle: v.vehicleType,
                dates: v.requiredDate,
                status: v.status,
                quotes: v.quotes.map((q) => `${q.transporter} ${q.amount}`).join('; '),
                approval: v.approvedByName ? `Approved by ${v.approvedByName}` : v.ownVehicle ? 'Own vehicle' : v.quotes.length ? 'Pending' : 'No quote yet',
              },
              cells: {
                indent: <span className="font-semibold">{v.indentNo}</span>,
                order: v.poNumber ? <a className="text-blue-700 underline" href={`/orders/${v.orderId}`}>{v.poNumber}</a> : '–',
                weight: (
                  <span>
                    {v.weightMt}
                    {v.packages ? <div className="text-[11px] text-slate-500">{v.packages} pkgs</div> : null}
                  </span>
                ),
                vehicle: (
                  <span>
                    {v.vehicleType} {v.ownVehicle && <Badge tone="blue">own</Badge>}
                    <div className="text-slate-500">{v.remarks}</div>
                  </span>
                ),
                dates: (
                  <span>
                    req {dmy(v.requiredDate)}
                    <br />
                    trip {dmy(v.tripDate)}
                  </span>
                ),
                status: <Badge tone={STATUS_TONE[v.status]}>{v.status}</Badge>,
                approval: v.approvedByName ? <Badge tone="green">Approved – {v.approvedByName}</Badge> : v.ownVehicle ? <Badge tone="blue">Own vehicle</Badge> : <Badge tone={v.quotes.length ? 'amber' : 'grey'}>{v.quotes.length ? 'Pending – Puja' : 'No quote yet'}</Badge>,
                quotes: (
                  <div>
                    {v.quotes.map((q) => (
                      <div key={q.id} className="flex flex-wrap items-center gap-1">
                        {q.transporter} {rs(q.amount)}
                        {q.masterAmount !== null && <span className="text-slate-500">(master {rs(q.masterAmount)})</span>}
                        {q.flag === 'ABOVE' && <Badge tone="red">+{q.variancePct}%</Badge>}
                        {q.flag === 'NO_MASTER' && <Badge tone="amber">no master</Badge>}
                        {q.status === 'SELECTED' && <Badge tone="green">approved</Badge>}
                        {canApprove && q.status === 'QUOTED' && !['DONE', 'CANCELLED'].includes(v.status) && (
                          <button type="button" className="text-blue-700 underline" onClick={() => act(approveQuoteAction(q.id))}>
                            approve
                          </button>
                        )}
                      </div>
                    ))}
                    {canEdit && !v.ownVehicle && !['DONE', 'CANCELLED', 'ASSIGNED'].includes(v.status) && (
                      <div className="mt-1 flex gap-1">
                        <input className={`${inputCls} w-24`} placeholder="Transporter" value={quote[v.id]?.transporter ?? ''} onChange={(e) => setQuote({ ...quote, [v.id]: { transporter: e.target.value, amount: quote[v.id]?.amount ?? '' } })} />
                        <input className={`${inputCls} w-20`} placeholder="Rs" value={quote[v.id]?.amount ?? ''} onChange={(e) => setQuote({ ...quote, [v.id]: { transporter: quote[v.id]?.transporter ?? '', amount: e.target.value } })} />
                        <button type="button" className="text-blue-700 underline" onClick={() => act(addQuoteAction(v.id, quote[v.id] ?? {}), () => setQuote({ ...quote, [v.id]: { transporter: '', amount: '' } }))}>
                          add
                        </button>
                      </div>
                    )}
                  </div>
                ),
              },
              action: (
                <div className="text-xs">
                  <VehicleDetails v={v} disabled={!canIndent} onSave={(input) => act(updateVehicleIndentAction(v.id, input))} />
                  {canEdit && v.status !== 'CANCELLED' && (
                    <button type="button" className="mt-1 text-rose-700 underline" onClick={() => window.confirm(`Cancel ${v.indentNo}?`) && act(deleteVehicleIndentAction(v.id))}>
                      cancel
                    </button>
                  )}
                </div>
              ),
            }))}
        />
      </Card>

      <Card title="Dispatch rules">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-700">
          <li>No dispatch without invoice.</li>
          <li>Packing list by mark; supervisor ticks bundles.</li>
          <li>Tracking email to consignee: vehicle, driver, LR, packages, invoice/e-way, ETA, daily updates.</li>
          <li>Packages count must match invoice/challan/LR/e-way.</li>
          <li>Gate arrival time recorded (detention); truck photo at loading; POD package shortfall opens a complaint.</li>
        </ul>
      </Card>

      <Card title="Dispatches: invoice, packages count, tracking">
        {!disp.data?.length ? (
          <p className="text-sm text-slate-500">No dispatch{orderId ? ' on this order' : ' in the last 60 days'}.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {disp.data.map((d) => (
              <DispatchRow key={d.dispatchId} d={d} canEdit={canEdit} onSave={(input) => act(saveTrackingAction(d.dispatchId, input))} onUpdate={(tid, input) => act(addTrackingUpdateAction(tid, input), (r) => setMsg(`Tracking mail ${r.status === 'DRAFT' ? 'drafted (auto-send off)' : r.status.toLowerCase().replace('_', ' ')}`))} showPo={!orderId} />
            ))}
          </div>
        )}
      </Card>

      {/* WP11 r3: gate arrival / detention / truck photo, delay + POD shortfall, transporter bills trip-wise */}
      {vis.data && disp.data && <LogisticsExtras role={role} indents={vis.data} dispatches={disp.data} allOrders={!orderId} />}

      {orderId && (
        <Card title="Packing list – bundles loaded (supervisor ticks)">
          {!ticks.data?.length ? (
            <p className="text-sm text-slate-500">No packing list on this order.</p>
          ) : (
            ticks.data.map((l) => (
              <div key={l.id} className="mb-3">
                <p className="mb-1 text-xs font-semibold">
                  {l.listNo} ({l.sourceType}) · {l.summary.complete}/{l.summary.bundles} bundles complete {l.summary.allTicked && <Badge tone="green">all loaded</Badge>}
                </p>
                <div className="flex flex-wrap gap-1">
                  {l.lines.map((x) => (
                    <label key={x.id} className={`flex items-center gap-1 rounded border px-2 py-1 text-xs ${x.ticked ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'}`} title={x.tickedBy ? `ticked by ${x.tickedBy}` : ''}>
                      <input type="checkbox" checked={x.ticked} disabled={!can(role, 'bundle.tick')} onChange={(e) => act(tickBundleAction(x.id, e.target.checked))} />
                      {x.bundleNo ? `${x.bundleNo}: ` : ''}
                      {x.partNo ? `${x.partNo} ` : ''}
                      {x.markNo} × {x.pieces}
                    </label>
                  ))}
                </div>
              </div>
            ))
          )}
        </Card>
      )}
    </div>
  );
}

type VI = { status: string; vehicleNo: string | null; driverName: string | null; driverPhone: string | null; lrNo: string | null; tripDate: string | null };
function VehicleDetails({ v, onSave, disabled }: { v: VI; onSave: (input: Record<string, unknown>) => void; disabled: boolean }) {
  const [x, setX] = useState({ vehicleNo: v.vehicleNo ?? '', driverName: v.driverName ?? '', driverPhone: v.driverPhone ?? '', lrNo: v.lrNo ?? '', tripDate: v.tripDate ?? '' });
  if (disabled || ['DONE', 'CANCELLED'].includes(v.status)) return <span>{[v.vehicleNo, v.driverName, v.driverPhone, v.lrNo && `LR ${v.lrNo}`].filter(Boolean).join(' · ') || '–'}</span>;
  return (
    <div className="flex flex-wrap gap-1">
      <input className={`${inputCls} w-24`} placeholder="Vehicle no." value={x.vehicleNo} onChange={(e) => setX({ ...x, vehicleNo: e.target.value })} />
      <input className={`${inputCls} w-24`} placeholder="Driver" value={x.driverName} onChange={(e) => setX({ ...x, driverName: e.target.value })} />
      <input className={`${inputCls} w-24`} placeholder="Phone" value={x.driverPhone} onChange={(e) => setX({ ...x, driverPhone: e.target.value })} />
      <input className={`${inputCls} w-20`} placeholder="LR no." value={x.lrNo} onChange={(e) => setX({ ...x, lrNo: e.target.value })} />
      <input type="date" className={inputCls} value={x.tripDate} onChange={(e) => setX({ ...x, tripDate: e.target.value })} aria-label="Trip date" />
      <button type="button" className="text-blue-700 underline" onClick={() => onSave({ ...x, status: 'ASSIGNED' })}>
        assign
      </button>
      {v.status === 'ASSIGNED' && (
        <button type="button" className="text-emerald-700 underline" onClick={() => onSave({ status: 'DONE' })}>
          trip done
        </button>
      )}
    </div>
  );
}

type DispatchView = DispatchCheckRow;
function DispatchRow({ d, canEdit, onSave, onUpdate, showPo }: { d: DispatchView; canEdit: boolean; onSave: (i: Record<string, unknown>) => void; onUpdate: (trackingId: number, i: Record<string, unknown>) => void; showPo: boolean }) {
  const t = d.tracking;
  const [x, setX] = useState({
    consigneeEmail: t?.consigneeEmail ?? '',
    driverName: t?.driverName ?? '',
    driverPhone: t?.driverPhone ?? '',
    transporter: t?.transporter ?? '',
    eta: t?.eta ?? '',
    packagesInvoice: t?.packagesInvoice?.toString() ?? '',
    packagesChallan: t?.packagesChallan?.toString() ?? '',
    packagesLr: t?.packagesLr?.toString() ?? '',
    packagesEway: t?.packagesEway?.toString() ?? '',
  });
  const [u, setU] = useState({ location: '', note: '', eta: '' });
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          {showPo && <a className="text-blue-700 underline" href={`/orders/${d.orderId}`}>{d.poNumber}</a>} Dispatch {dmy(d.dispatchDate)}
        </span>
        <span>Invoice {d.invoiceNo ?? '–'} · Vehicle {d.vehicleNo ?? '–'} · LR {d.lrNo ?? '–'} · E-way {d.ewayBillNo ?? '–'}</span>
        {d.invoiceProblem && <Badge tone="red">{d.invoiceProblem}</Badge>}
        <Badge tone={d.packages.ok ? 'green' : d.packages.missing.length === 4 ? 'grey' : 'red'}>{d.packages.missing.length === 4 ? 'Packages count not entered' : d.packages.text}</Badge>
        {t && <Badge tone={t.status === 'DELIVERED' ? 'green' : 'blue'}>{t.status === 'DELIVERED' ? `Delivered ${dmy(t.deliveredOn)}` : `In transit · ETA ${dmy(t.eta)}`}</Badge>}
      </div>
      {canEdit && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <input className={`${inputCls} w-44`} placeholder="Consignee email" value={x.consigneeEmail} onChange={(e) => setX({ ...x, consigneeEmail: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Transporter" value={x.transporter} onChange={(e) => setX({ ...x, transporter: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Driver" value={x.driverName} onChange={(e) => setX({ ...x, driverName: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Driver phone" value={x.driverPhone} onChange={(e) => setX({ ...x, driverPhone: e.target.value })} />
          <label>
            ETA <input type="date" className={inputCls} value={x.eta} onChange={(e) => setX({ ...x, eta: e.target.value })} />
          </label>
          <span className="ml-2 text-slate-500">Packages on:</span>
          {(['packagesInvoice', 'packagesChallan', 'packagesLr', 'packagesEway'] as const).map((k) => (
            <input key={k} className={`${inputCls} w-16`} placeholder={k.replace('packages', '')} value={x[k]} onChange={(e) => setX({ ...x, [k]: e.target.value })} aria-label={k} />
          ))}
          <Button size="sm" variant="outline" onClick={() => onSave(x)}>
            Save
          </Button>
          {t && t.status !== 'DELIVERED' && (
            <Button size="sm" variant="outline" onClick={() => onSave({ status: 'DELIVERED', deliveredOn: new Date().toISOString().slice(0, 10) })}>
              Delivered
            </Button>
          )}
        </div>
      )}
      {t && (
        <div className="mt-2">
          {t.updates.map((up) => (
            <details key={up.id} className="text-slate-600">
              <summary className="cursor-pointer">
                {dmy(up.date)} · {up.location ?? ''} {up.note ?? ''} · mail <Badge tone={up.mailStatus === 'SENT' ? 'green' : up.mailStatus === 'QUEUED' ? 'blue' : up.mailStatus === 'DRAFT' ? 'grey' : 'red'}>{up.mailStatus}</Badge>
              </summary>
              <pre className="whitespace-pre-wrap rounded bg-slate-50 p-2">{`${up.mailSubject ?? ''}\n\n${up.mailBody ?? ''}`}</pre>
            </details>
          ))}
          {canEdit && t.status !== 'DELIVERED' && (
            <div className="mt-1 flex flex-wrap gap-1">
              <input className={`${inputCls} w-36`} placeholder="Location" value={u.location} onChange={(e) => setU({ ...u, location: e.target.value })} />
              <input className={`${inputCls} w-48`} placeholder="Note" value={u.note} onChange={(e) => setU({ ...u, note: e.target.value })} />
              <input type="date" className={inputCls} value={u.eta} onChange={(e) => setU({ ...u, eta: e.target.value })} aria-label="New ETA" />
              <Button size="sm" variant="outline" onClick={() => onUpdate(t.id, u)}>
                {t.updates.length ? 'Add daily update' : 'Draft dispatch mail'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
