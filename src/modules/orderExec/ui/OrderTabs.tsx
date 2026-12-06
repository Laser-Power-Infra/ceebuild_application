'use client';
import { StageTiles } from './StageTiles';

import { useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { Kpi } from '@/components/ServerTable';
import { OrderProfitView } from '@/modules/finance/ui/OrderProfitView';
import {
  ackOutsideEditAction,
  addLdEventAction,
  deleteLdEventAction,
  driveFoldersAction,
  listCreditChecksAction,
  listRemindersAction,
  markDelayedNotifiedAction,
  orderExecutionPlanAction,
  orderInspectionPlanAction,
  orderLdAction,
  orderPendingAction,
  orderSectionTilesAction,
  requestDriveFoldersAction,
  runCreditCheckAction,
} from '@/app/actions/orderExec';
import { DELAY_LABEL } from '@/lib/orderExec/ldCredit';
import { Badge, Card, dmy, inputCls, kg, rs, run, td, th, useLoad } from './shared';
import { LogisticsPanel } from './LogisticsPanel';

const TONE: Record<string, string> = { red: 'red', amber: 'amber', grey: 'grey', green: 'green' };

/** Overview → Pending: every open point of the order. */
export function PendingTab({ orderId, onOpen }: { orderId: number; onOpen: (tab: string) => void }) {
  const { data, error } = useLoad(() => orderPendingAction(orderId), [orderId]);
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  return (
    <div className="py-3">
      {data.length === 0 ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Nothing pending on this order.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {data.map((p) => (
            <li key={p.key}>
              <button type="button" disabled={!p.tab} onClick={() => p.tab && onOpen(p.tab)} className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:bg-slate-50">
                <Badge tone={TONE[p.tone]}>{p.area}</Badge>
                <span>{p.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Overview → Financial status: cost / profit (finance module) + LD exposure + credit. */
export function FinancialTab({ orderId }: { orderId: number }) {
  const ld = useLoad(() => orderLdAction(orderId), [orderId]);
  const e = ld.data?.exposure;
  return (
    <div className="flex flex-col gap-4 py-3">
      {e && (
        <div className="flex flex-wrap gap-3">
          <Kpi label="Delivery" value={DELAY_LABEL[e.status]} tone={e.status === 'DELAYED' ? 'red' : e.status === 'AT_RISK' ? 'amber' : undefined} />
          <Kpi label="Forecast delay" value={`${e.delayDays} d`} />
          <Kpi label="LD exposure" value={rs(e.amount)} tone={e.amount ? 'red' : undefined} />
          <Kpi label="LD deducted" value={rs(ld.data?.ldDeducted)} />
        </div>
      )}
      <OrderProfitView orderId={orderId} />
    </div>
  );
}

/** Documents → Drive folders (11 fixed sub-folders, outside edits flagged). */
export function DriveTab({ orderId, role }: { orderId: number; role: string }) {
  const { data, error, setError, reload } = useLoad(() => driveFoldersAction(orderId), [orderId]);
  const [note, setNote] = useState('');
  const canEdit = can(role, 'setup.edit');
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  return (
    <div className="flex flex-col gap-3 py-3">
      <FormError error={error} />
      <Card
        title="Order documents in Google Drive"
        right={
          canEdit && (
            <Button size="sm" variant="outline" onClick={async () => setError(await run(requestDriveFoldersAction(orderId), async (r) => (setNote(r.note), await reload())))}>
              Create folders
            </Button>
          )
        }
      >
        <p className="mb-2 text-xs text-slate-500">
          Shared anyone-with-link EDITOR; master copies and locked final PDFs stay in the app. {data.enabled ? 'Creation through n8n is ON.' : 'Creation through n8n is OFF (Execution settings) – folders are listed only.'}
        </p>
        {note && <p className="mb-2 text-xs text-blue-800">{note}</p>}
        <table className="min-w-full">
          <thead>
            <tr>
              {['Folder', 'Status', 'Link', 'Last change in Drive', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.folders.map((f) => (
              <tr key={f.key} className="border-t border-slate-100">
                <td className={td}>{f.name}</td>
                <td className={td}>
                  <Badge tone={f.status === 'CREATED' ? 'green' : f.status === 'REQUESTED' ? 'amber' : 'grey'}>{f.status}</Badge>
                </td>
                <td className={td}>{f.driveUrl ? <a className="text-blue-700 underline" href={f.driveUrl} target="_blank" rel="noreferrer">open</a> : '–'}</td>
                <td className={td}>
                  {f.lastSeenModifiedAt ? `${dmy(f.lastSeenModifiedAt)}${f.lastModifiedBy ? ` · ${f.lastModifiedBy}` : ''}` : '–'}
                  {f.outsideEdit && <span className="ml-2"><Badge tone="red">Edited outside the app</Badge></span>}
                </td>
                <td className={td}>
                  {f.outsideEdit && canEdit && (
                    <button type="button" className="text-xs underline" onClick={async () => setError(await run(ackOutsideEditAction(orderId, f.key), reload))}>
                      checked – clear flag
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** Production & Quality → Execution plan: priority, forecast stage by stage, weights. */
export function ExecPlanTab({ orderId }: { orderId: number }) {
  const { data, error } = useLoad(() => orderExecutionPlanAction(orderId), [orderId]);
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  const f = data.forecast;
  return (
    <div className="flex flex-col gap-4 py-3">
      <StageTiles orderId={orderId} />
      <div className="flex flex-wrap gap-3">
        <Kpi label="Plan rank (Puja)" value={data.rank ?? '–'} />
        <Kpi label="Priority" value={data.priority ?? 'auto'} />
        <Kpi label="Due" value={dmy(f?.due)} />
        <Kpi label="Forecast" value={dmy(f?.forecast)} tone={f?.status === 'red' ? 'red' : f?.status === 'amber' ? 'amber' : undefined} />
        <Kpi label="Production cards" value={data.cards} href={`/orders/${orderId}?tab=production`} />
      </div>
      <Card title="Weights">
        <div className="flex flex-wrap gap-6 text-sm">
          <span>BOM {kg(data.kg.bom)}</span>
          <span>Cut {kg(data.kg.cut)}</span>
          <span>Galv out {kg(data.kg.galvOut)}</span>
          <span>Galv in {kg(data.kg.galvIn)}</span>
          <span>Dispatched {kg(data.kg.dispatched)}</span>
        </div>
      </Card>
      <Card title="Forecast stage by stage (Home cockpit forecast)">
        {f?.steps.length ? (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Stage', 'Days', 'Ends', 'Basis'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.steps.map((s) => (
                <tr key={s.stage} className={`border-t border-slate-100 ${f.stage === s.stage ? 'bg-rose-50' : ''}`}>
                  <td className={td}>{s.stage}</td>
                  <td className={td}>{s.days}</td>
                  <td className={td}>{dmy(s.end)}</td>
                  <td className={`${td} text-xs text-slate-600`}>{s.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">No forecast (no due date, or the order is complete).</p>
        )}
        <p className="mt-2 text-xs text-slate-500">Rank and priority are set on Factory → Master Production Plan.</p>
      </Card>
    </div>
  );
}

/** Production & Quality → Inspection plan. */
export function InspPlanTab({ orderId }: { orderId: number }) {
  const { data, error } = useLoad(() => orderInspectionPlanAction(orderId), [orderId]);
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  return (
    <div className="flex flex-col gap-4 py-3">
      <div className="flex flex-wrap gap-3">
        <Kpi label="QAP required" value={data.qapRequired === null ? 'not set' : data.qapRequired ? 'Yes' : 'No'} tone={data.qapRequired === null ? 'amber' : undefined} />
        {data.qapNotRequired && <Kpi label="Standard MQP (annexed)" value="Open" href={`/orders/${orderId}/standard-mqp`} />}
        <Kpi label="QAP" value={data.qap ? `${data.qap.status} (rev ${data.qap.rev})` : '–'} tone={data.qapRequired && data.qap?.status !== 'APPROVED' ? 'amber' : undefined} />
        <Kpi label="Inspection load" value={data.inspectionLoadMt ? `${data.inspectionLoadMt} MT / call` : 'not set'} />
        <Kpi label="BOM MT" value={data.bomMt} href={`/orders/${orderId}?tab=bom`} />
        <Kpi label="Calls planned / raised" value={`${data.plannedCalls ?? '–'} / ${data.calls.length}`} href={`/orders/${orderId}?tab=inspection`} />
        <Kpi label="Inspection forecast" value={dmy(data.forecastInspection?.end)} />
      </div>
      <Card title="Inspection calls">
        {data.calls.length ? (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Call no.', 'Call date', 'Proposed', 'Status'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.calls.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className={td}>{c.callNo ?? 'draft'}</td>
                  <td className={td}>{dmy(c.callDate)}</td>
                  <td className={td}>{dmy(c.proposedDate)}</td>
                  <td className={td}>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">No inspection call yet (raise it under Inspection / MC).</p>
        )}
        <p className="mt-2 text-xs text-slate-500">{data.forecastInspection?.note}</p>
      </Card>
    </div>
  );
}

/** Material → Indent tiles by section for this order (received / ordered-pending / to order). */
export function OrderIndentTiles({ orderId }: { orderId: number }) {
  const { data, error } = useLoad(() => orderSectionTilesAction(orderId), [orderId]);
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  return <SectionTiles tiles={data} />;
}

export function SectionTiles({ tiles }: { tiles: { sectionKey: string; label: string; requiredKg: number; receivedKg: number; orderedPendingKg: number; toOrderKg: number; orders: number }[] }) {
  if (!tiles.length) return <p className="py-3 text-sm text-slate-500">No issued RM indent.</p>;
  return (
    <div className="grid gap-2 py-3 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map((t) => {
        const pct = (n: number) => `${t.requiredKg ? Math.round((n / t.requiredKg) * 100) : 0}%`;
        return (
          <div key={t.sectionKey} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <p className="font-semibold text-slate-800">{t.label}</p>
            <p className="text-slate-500">{kg(t.requiredKg)} · {t.orders} order(s)</p>
            <div className="my-1 flex h-2 overflow-hidden rounded bg-slate-100" aria-hidden>
              <div className="bg-emerald-500" style={{ width: pct(t.receivedKg) }} />
              <div className="bg-amber-400" style={{ width: pct(t.orderedPendingKg) }} />
              <div className="bg-rose-400" style={{ width: pct(t.toOrderKg) }} />
            </div>
            <p>
              <span className="text-emerald-700">received {kg(t.receivedKg)}</span> · <span className="text-amber-700">ordered {kg(t.orderedPendingKg)}</span> · <span className="text-rose-700">to order {kg(t.toOrderKg)}</span>
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** Dispatch & Billing → Logistics (vehicle indents, tracking, package / invoice checks, bundle ticks). */
export function OrderLogisticsTab({ orderId, role }: { orderId: number; role: string }) {
  return <LogisticsPanel orderId={orderId} role={role} />;
}

/** Dispatch & Billing → LD & credit. */
export function LdCreditTab({ orderId, role }: { orderId: number; role: string }) {
  const ld = useLoad(() => orderLdAction(orderId), [orderId]);
  const checks = useLoad(() => listCreditChecksAction({ orderId }), [orderId]);
  const rem = useLoad(() => listRemindersAction({ orderId }), [orderId]);
  const canEdit = can(role, 'credit.edit');
  const [f, setF] = useState({ kind: 'DELAY', date: '', reason: '', clientCaused: false, days: '', evidence: '', amount: '', proposedDate: '' });
  const [err, setErr] = useState('');
  const d = ld.data;
  const reloadAll = async () => {
    await ld.reload();
    await checks.reload();
  };
  if (!d) return <div className="py-6 text-sm text-slate-500">{ld.error || 'Loading…'}</div>;
  const e = d.exposure;
  return (
    <div className="flex flex-col gap-4 py-3">
      <FormError error={err} />
      <div className="flex flex-wrap gap-3">
        <Kpi label="Contract date" value={dmy(d.dueDate)} />
        <Kpi label="Forecast" value={dmy(d.forecastDate)} />
        <Kpi label="Status" value={DELAY_LABEL[e.status]} tone={e.status === 'DELAYED' ? 'red' : e.status === 'AT_RISK' ? 'amber' : undefined} />
        <Kpi label="Delay (net of client days)" value={`${e.delayDays} d (${e.netDelayDays} d)`} />
        <Kpi label="LD exposure" value={rs(e.amount)} tone={e.amount ? 'red' : undefined} />
        <Kpi label="LD deducted" value={rs(d.ldDeducted)} />
      </div>
      <p className="text-xs text-slate-500">
        {e.note}
        {d.usedDefault ? ' · LD clause not fully readable – default rate / cap from Execution settings used (pending input)' : ''} · clause: {d.clause || 'none'}
      </p>
      {e.status === 'DELAYED' && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-900">
          DELAYED – forecast {e.delayDays} days after the contract date. {d.delayedNotifiedAt ? `Management notified ${dmy(d.delayedNotifiedAt)}.` : 'Management not yet notified.'}
          {!d.delayedNotifiedAt && canEdit && (
            <Button size="sm" variant="outline" onClick={async () => setErr(await run(markDelayedNotifiedAction(orderId), reloadAll))}>
              Mark notified
            </Button>
          )}
        </div>
      )}

      <Card title="Delay reasons, LD deducted, extension letter">
        {d.events.length > 0 && (
          <table className="mb-3 min-w-full">
            <thead>
              <tr>
                {['Date', 'Kind', 'Reason / amount', 'Client-caused', 'Days', 'Evidence', ''].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.events.map((x) => (
                <tr key={x.id} className="border-t border-slate-100">
                  <td className={td}>{dmy(x.date)}</td>
                  <td className={td}>{x.kind}</td>
                  <td className={`${td} max-w-md`}>
                    {x.kind === 'DEDUCTION' ? rs(x.amount) : x.reason}
                    {x.letterText && (
                      <details>
                        <summary className="cursor-pointer text-xs text-blue-700">extension letter draft</summary>
                        <pre className="whitespace-pre-wrap text-xs">{x.letterText}</pre>
                      </details>
                    )}
                  </td>
                  <td className={td}>{x.clientCaused ? 'Yes' : ''}</td>
                  <td className={td}>{x.days ?? ''}</td>
                  <td className={td}>{x.evidence ?? ''}</td>
                  <td className={td}>
                    {canEdit && (
                      <button type="button" className="text-xs text-rose-700 underline" onClick={async () => setErr(await run(deleteLdEventAction(x.id), ld.reload))}>
                        remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="DELAY">Delay reason</option>
              <option value="DEDUCTION">LD deducted by client</option>
              <option value="EXTENSION_LETTER">Draft extension letter</option>
            </select>
            <input type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label="Date" />
            {f.kind === 'DELAY' && (
              <>
                <input className={`${inputCls} w-64`} placeholder="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={f.clientCaused} onChange={(e) => setF({ ...f, clientCaused: e.target.checked })} /> client-caused
                </label>
                <input className={`${inputCls} w-16`} placeholder="Days" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />
                <input className={`${inputCls} w-48`} placeholder="Evidence (mail / letter ref)" value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} />
              </>
            )}
            {f.kind === 'DEDUCTION' && <input className={`${inputCls} w-32`} placeholder="Amount Rs" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />}
            {f.kind === 'EXTENSION_LETTER' && (
              <label>
                Proposed date <input type="date" className={inputCls} value={f.proposedDate} onChange={(e) => setF({ ...f, proposedDate: e.target.value })} />
              </label>
            )}
            <Button
              size="sm"
              onClick={async () => {
                const e2 = await run(addLdEventAction(orderId, f), async () => {
                  setF({ ...f, reason: '', days: '', evidence: '', amount: '' });
                  await ld.reload();
                });
                setErr(e2);
              }}
            >
              Add
            </Button>
          </div>
        )}
      </Card>

      <Card
        title="Client credit checks"
        right={
          canEdit && (
            <>
              <Button size="sm" variant="outline" onClick={async () => setErr(await run(runCreditCheckAction({ stage: 'ACCEPTANCE', orderId }), reloadAll))}>
                Check at acceptance
              </Button>
              <Button size="sm" variant="outline" onClick={async () => setErr(await run(runCreditCheckAction({ stage: 'DISPATCH', orderId }), reloadAll))}>
                Check before dispatch
              </Button>
            </>
          )
        }
      >
        {checks.data?.length ? (
          <table className="min-w-full">
            <thead>
              <tr>
                {['When', 'Stage', 'Result', 'Reasons', 'Status'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {checks.data.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className={td}>{dmy(c.createdAt)}</td>
                  <td className={td}>{c.stage}</td>
                  <td className={td}>
                    <Badge tone={c.result === 'HOLD' ? 'red' : 'green'}>{c.result}</Badge>
                  </td>
                  <td className={`${td} whitespace-pre-wrap text-xs`}>{c.reasons ?? ''}</td>
                  <td className={td}>
                    {c.status}
                    {c.decidedByName ? ` · ${c.decidedByName}: ${c.remark ?? ''}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">No credit check yet. Holds are decided by Puja on Billing → Credit control.</p>
        )}
      </Card>

      <Card title="Collection reminders">
        {rem.data?.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {rem.data.map((r) => (
              <li key={r.id}>
                {r.invoiceNo} · {r.stage} on {dmy(r.dueOn)} · balance {rs(r.balance)} · {r.status}
                {r.escalateTo ? ` · escalate to ${r.escalateTo}` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No reminder due.</p>
        )}
      </Card>
    </div>
  );
}
