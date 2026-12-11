'use client';

import { useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { McTag } from '@/modules/orders/ui/McTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';
import {
  addChecklistItemAction,
  addPurchaseFollowupAction,
  cancelProposalAction,
  clientCreditListAction,
  createProposalAction,
  decideCreditCheckAction,
  decideProposalAction,
  execSettingsAdminAction,
  generateRemindersAction,
  ldListAction,
  listCreditChecksAction,
  listRemindersAction,
  markReminderAction,
  masterPlanAction,
  purchaseOverviewAction,
  runContractReviewAllAction,
  runCreditCheckAction,
  saveClientCreditAction,
  saveVehicleTypeAction,
  setChecklistItemActiveAction,
  setPlanPriorityAction,
  setupListAction,
  updateContractStandardAction,
  updateExecSettingAction,
  updateProposalDeliveryAction,
} from '@/app/actions/orderExec';
import { PROCESSES, PROCESS_LABEL, daysOfCapacity } from '@/lib/orderExec/capacity';
import { DELAY_LABEL } from '@/lib/orderExec/ldCredit';
import { CATEGORY_LABEL, PURCHASE_CATEGORIES } from '@/lib/orderExec/purchase';
import { Badge, Card, dmy, inputCls, kg, rs, run, td, th, useLoad } from './shared';
import { SectionTiles } from './OrderTabs';
import { LogisticsPanel } from './LogisticsPanel';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { TemplateTable } from '@/components/ui/template/TemplateTable';
import type { TemplateTone } from '@/lib/ui/template';

const H = ({ title, sub }: { title: string; sub: string }) => (
  <div>
    <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
    <p className="text-xs text-slate-500">{sub}</p>
  </div>
);

// ------------------------------------------------------------------ /orders/setup
export function OrderSetupListPage({ role }: { role: string }) {
  const { data, error, setError, reload } = useLoad(() => setupListAction(), []);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [tile, setTile] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <H title="Order set-up / contract review" sub="Every open order: contract review (Accept / Reject / Deviation), Puja's approval, settings lock and kick-off (spec 7C)." />
      <FormError error={error} />
      {msg && <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{msg}</p>}
      {can(role, 'setup.approve') && (
        <div>
          <Button
            disabled={busy}
            onClick={async () => {
              if (!window.confirm('Build the contract review rows for every open order that has none yet? (Uses the PO already read by AI – no new AI calls.)')) return;
              setBusy(true);
              setError(await run(runContractReviewAllAction(), async (r) => (setMsg(`${r.done} reviews created, ${r.skipped} already had one, of ${r.orders} open orders.${r.failed.length ? ` Failed: ${r.failed.join('; ')}` : ''}`), await reload())));
              setBusy(false);
            }}
          >
            Run once for all open orders
          </Button>
        </div>
      )}
      <TemplateTiles
        page="Order set-up"
        active={tile}
        onSelect={setTile}
        tiles={SETUP_TILES.map((t) => ({ key: t.key, label: t.label, count: (data ?? []).filter(t.test).length, tone: t.tone }))}
      />
      <TemplateTable
        exportName="order_setup"
        empty={data ? 'No open orders.' : 'Loading…'}
        columns={[
          { key: 'po', label: 'PO' },
          { key: 'client', label: 'Client', filter: 'select' },
          { key: 'status', label: 'Stage', filter: 'select' },
          { key: 'due', label: 'Due' },
          { key: 'review', label: 'Review', filter: 'select' },
          { key: 'rows', label: 'Rows', align: 'right' },
          { key: 'deviations', label: 'Deviations', align: 'right' },
          { key: 'undecided', label: 'Undecided', align: 'right' },
          { key: 'drawings', label: 'Our drawings need client approval', filter: 'select' },
          { key: 'qap', label: 'QAP required', filter: 'select' },
          { key: 'locked', label: 'Settings locked', filter: 'select' },
          { key: 'kickoff', label: 'Kick-off', filter: 'select' },
        ]}
        rows={(data ?? [])
          .filter((r) => !tile || SETUP_TILES.find((t) => t.key === tile)!.test(r))
          .map((r) => ({
            key: String(r.orderId),
            tone: r.reviewStatus === 'RETURNED' ? 'red' : r.reviewStatus === 'SUBMITTED' ? 'amber' : undefined,
            values: {
              po: r.po,
              client: r.client,
              status: r.status,
              due: r.due,
              review: r.reviewStatus,
              rows: r.rows,
              deviations: r.deviations,
              undecided: r.undecided,
              drawings: r.drawingsNeedClientApproval === null ? '' : r.drawingsNeedClientApproval ? 'Yes' : 'No',
              qap: r.qapRequired === null ? '' : r.qapRequired ? 'Yes' : 'No',
              locked: r.locked ? 'Yes' : 'No',
              kickoff: r.kickoff ? 'Done' : '',
            },
            cells: {
              po: (
                <>
                  <a className="font-semibold text-blue-700 underline" href={`/orders/${r.orderId}/setup`}>{r.po}</a>
                  <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
                </>
              ),
              due: dmy(r.due),
              review: <Badge tone={r.reviewStatus === 'APPROVED' ? 'green' : r.reviewStatus === 'SUBMITTED' ? 'amber' : r.reviewStatus === 'RETURNED' ? 'red' : 'grey'}>{r.reviewStatus}</Badge>,
            },
            action: (
              <a className="whitespace-nowrap rounded-md border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-50" href={`/orders/${r.orderId}/setup`}>
                Open set-up
              </a>
            ),
          }))}
      />
    </div>
  );
}

/** Tiles of the set-up list (count per review state; click filters the table). */
const SETUP_TILES: { key: string; label: string; tone: TemplateTone; test: (r: { reviewStatus: string; kickoff: boolean; rows: number }) => boolean }[] = [
  { key: 'none', label: 'Review not run', tone: 'amber', test: (r) => r.rows === 0 },
  { key: 'draft', label: 'Draft / returned', tone: 'amber', test: (r) => r.rows > 0 && ['DRAFT', 'RETURNED', 'NOT STARTED'].includes(r.reviewStatus) },
  { key: 'submitted', label: 'Awaiting Puja', tone: 'blue', test: (r) => r.reviewStatus === 'SUBMITTED' },
  { key: 'approved', label: 'Approved – kick-off due', tone: 'amber', test: (r) => r.reviewStatus === 'APPROVED' && !r.kickoff },
  { key: 'kickoff', label: 'Kick-off done', tone: 'green', test: (r) => r.kickoff },
];

// ------------------------------------------------------------------ /planning/master-plan
export function MasterPlanPage({ role, initial, settingsHref = null }: { role: string; initial?: Awaited<ReturnType<typeof masterPlanAction>>; settingsHref?: string | null }) {
  const { data, error, setError, reload } = useLoad(() => masterPlanAction(), [], initial);
  // Manufacturing clearance per order (Puja 10-12-2026): MC no. + date or "MC pending", shown under the order.
  // Factory screen (rule 241, Puja 11-12-2026): orders by works order no. WO-<id> only – no client PO / client column.
  const mc = useOrderMc((data?.rows ?? []).map((r) => r.orderId));
  const admin = can(role, 'setup.approve');
  const money = can(role, 'money.view');
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  const set = async (orderId: number, input: Record<string, unknown>) => setError(await run(setPlanPriorityAction(orderId, input), reload));
  return (
    <div className="flex flex-col gap-4">
      <H title="Master production plan" sub="Order-wise plan with Puja's priority, combined capacity load by process / week and costed bottleneck options (spec 7C)." />
      <FormError error={error} />
      {data.pendingInputs.length > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Pending input (defaults used): {data.pendingInputs.join('; ')} – set them in Masters → Execution Settings.{settingsHref ? <> <a className="font-semibold text-blue-700 underline" href={settingsHref}>Execution settings →</a></> : ' (Admin)'}</p>
      )}
      <Card title="Orders in priority order">
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                {['Rank', 'Priority', 'Works order', 'Stage', 'Due', 'Forecast', 'Ordered', 'Balance', 'Process mix'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.orderId} className={`border-t border-slate-100 ${r.risk === 'red' ? 'bg-rose-50/60' : r.risk === 'amber' ? 'bg-amber-50/60' : ''}`}>
                  <td className={td}>
                    {admin ? <input key={r.rank ?? ''} className={`${inputCls} w-14`} defaultValue={r.rank ?? ''} onBlur={(e) => e.target.value !== String(r.rank ?? '') && set(r.orderId, { rank: e.target.value })} aria-label={`Rank ${worksOrderNo(r.orderId)}`} /> : (r.rank ?? '–')}
                  </td>
                  <td className={td}>
                    {admin ? (
                      <select className={inputCls} value={r.priority ?? ''} onChange={(e) => set(r.orderId, { priority: e.target.value })} aria-label={`Priority ${worksOrderNo(r.orderId)}`}>
                        <option value="">auto</option>
                        <option value="HIGH">High</option>
                        <option value="NORMAL">Normal</option>
                        <option value="LOW">Low</option>
                      </select>
                    ) : (
                      (r.priority ?? 'auto')
                    )}
                  </td>
                  <td className={td}>
                    <a className="text-blue-700 underline" href={factoryOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</a>
                    <div><McTag mc={mc.get(r.orderId)} orderId={r.orderId} /></div>
                    <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
                  </td>
                  <td className={`${td} text-xs`}>{r.status}</td>
                  <td className={td}>{dmy(r.due)}</td>
                  <td className={td}>
                    {dmy(r.forecast)}
                    {r.slipDays && r.slipDays > 0 ? <span className="ml-1 text-rose-700">+{r.slipDays} d</span> : null}
                  </td>
                  <td className={td}>{kg(r.orderedKg)}</td>
                  <td className={td}>{kg(r.balanceKg)}</td>
                  <td className={`${td} text-xs text-slate-600`}>
                    {r.routed
                      ? Object.entries(r.shares)
                          .filter(([, v]) => (v ?? 0) > 0)
                          .map(([k, v]) => `${PROCESS_LABEL[k as keyof typeof PROCESS_LABEL]} ${Math.round((v ?? 0) * 100)}%`)
                          .join(', ') || 'cutting only'
                      : 'no routing – cutting only'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={`Capacity load by process / week (kg; ${data.workDaysPerWeek} working days a week, this week = days left)`}>
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                <th className={th}>Process (kg/day)</th>
                {data.load.weeks.map((w, i) => (
                  <th key={w} className={th}>
                    wk {dmy(w)}
                    <div className="text-[10px] font-normal normal-case">{data.load.workDays[i]} working day(s)</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROCESSES.map((p) => (
                <tr key={p} className="border-t border-slate-100">
                  <td className={`${td} text-xs`}>
                    <span className="font-semibold">{PROCESS_LABEL[p]}</span> {Math.round(data.capacityKgDay[p]).toLocaleString('en-IN')}
                    <div className="text-[11px] text-slate-500">{data.capacitySource[p]}</div>
                  </td>
                  {data.load.cells[p].map((c, i) => {
                    const pct = c.capacityKg ? Math.round((c.loadKg / c.capacityKg) * 100) : null;
                    return (
                      <td key={i} className={`${td} text-xs tabular-nums ${c.overKg > 0 ? 'bg-rose-100 font-semibold text-rose-900' : (pct ?? 0) > 85 ? 'bg-amber-50' : ''}`}>
                        {Math.round(c.loadKg / 1000 * 10) / 10} / {Math.round(c.capacityKg / 1000 * 10) / 10} MT
                        <div className="text-[11px]">{pct === null ? (c.loadKg > 0 ? 'no working day' : '–') : `${pct}%`}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-600">Outside the weeks (not added into this week): MT and the working days of capacity it takes (kg ÷ kg/day).</p>
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                <th className={th}>Load</th>
                {PROCESSES.map((p) => (
                  <th key={p} className={th}>{PROCESS_LABEL[p]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {([
                ['Overdue backlog', data.load.backlog, data.load.backlogOrders, 'bg-rose-50/60'],
                ['No due date', data.load.noDue, data.load.noDueOrders, ''],
              ] as const).map(([label, kgs, n, tone]) => (
                <tr key={label} className={`border-t border-slate-100 ${tone}`}>
                  <td className={`${td} text-xs`}>
                    <span className="font-semibold">{label}</span>
                    <div className="text-[11px] text-slate-500">{n} order(s)</div>
                  </td>
                  {PROCESSES.map((p) => {
                    const d = daysOfCapacity(kgs[p], data.capacityKgDay[p]);
                    return (
                      <td key={p} className={`${td} text-xs tabular-nums`}>
                        {kgs[p] > 0 ? `${Math.round((kgs[p] / 1000) * 10) / 10} MT` : '–'}
                        {kgs[p] > 0 && <div className="text-[11px]">{d === null ? 'no capacity set' : `${d} day(s) of capacity`}</div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Bottlenecks – costed options">
        {!data.bottlenecks.length ? (
          <p className="text-sm text-slate-500">No process is overloaded in the plan horizon.</p>
        ) : (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Process', 'Week', 'Over capacity / backlog', 'Overtime', 'Extra shift', 'Outsource'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.bottlenecks.map((b) => (
                <tr key={`${b.process}${b.week ?? b.kind}`} className={`border-t border-slate-100 ${b.kind === 'BACKLOG' ? 'bg-rose-50/60' : ''}`}>
                  <td className={td}>{PROCESS_LABEL[b.process]}</td>
                  <td className={td}>{b.kind === 'BACKLOG' ? 'Overdue backlog' : dmy(b.week)}</td>
                  <td className={td}>{kg(b.overKg)}</td>
                  {b.options.map((o) => (
                    <td key={o.kind} className={`${td} text-xs ${o.cheapest ? 'bg-emerald-50 font-semibold' : ''} ${o.feasible ? '' : 'text-slate-400 line-through'}`}>
                      {money ? rs(o.costRs) : ''} {o.detail}
                      {o.cheapest && <div><Badge tone="green">cheapest</Badge></div>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ /logistics (LOG-01)
export function LogisticsPage({ role }: { role: string }) {
  return (
    <div className="flex flex-col gap-2">
      <H title="Logistics – vehicle indents" sub="Every movement: RM inward, galvanising out/in, job work, dispatch, scrap, GMD. Vehicle type is chosen from weight and longest length (no trailers); transporter quotes vs freight master; Puja approval." />
      <LogisticsPanel role={role} />
    </div>
  );
}

// ------------------------------------------------------------------ /billing/credit
export function CreditControlPage({ role }: { role: string }) {
  const clients = useLoad(() => clientCreditListAction(), []);
  const checks = useLoad(() => listCreditChecksAction({}), []);
  const rem = useLoad(() => listRemindersAction({ open: false }), []);
  const ld = useLoad(() => ldListAction(), []);
  const [err, setErr] = useState('');
  const [offer, setOffer] = useState({ partyName: '', amount: '' });
  const [msg, setMsg] = useState('');
  const admin = can(role, 'credit.approve');
  const canEdit = can(role, 'credit.edit');
  const reloadAll = async () => {
    await Promise.all([clients.reload(), checks.reload(), rem.reload()]);
  };
  return (
    <div className="flex flex-col gap-4">
      <H title="Credit control & LD exposure" sub="Client credit limit, actual payment days, A/B/C rating; checks at offer / acceptance / dispatch; collection reminders day 0/7/15/30 with escalation; LD exposure of open orders (spec 7D)." />
      <FormError error={err || clients.error} />
      {msg && <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{msg}</p>}

      <Card title="Credit holds awaiting Puja">
        {(checks.data ?? []).filter((c) => c.status === 'OPEN').length === 0 ? (
          <p className="text-sm text-slate-500">No open hold.</p>
        ) : (
          (checks.data ?? [])
            .filter((c) => c.status === 'OPEN')
            .map((c) => <HoldRow key={c.id} c={c} admin={admin} onDecide={async (approve, remark) => setErr(await run(decideCreditCheckAction(c.id, approve, remark), reloadAll))} />)
        )}
      </Card>

      <Card
        title="Clients"
        right={
          canEdit && (
            <div className="flex items-center gap-1 text-xs">
              <input className={`${inputCls} w-40`} placeholder="Client (offer check)" value={offer.partyName} onChange={(e) => setOffer({ ...offer, partyName: e.target.value })} />
              <input className={`${inputCls} w-24`} placeholder="Offer Rs" value={offer.amount} onChange={(e) => setOffer({ ...offer, amount: e.target.value })} />
              <Button size="sm" variant="outline" onClick={async () => setErr(await run(runCreditCheckAction({ stage: 'OFFER', ...offer }), async (r) => (setMsg(`Offer check: ${r.result}${r.reasons.length ? ` – ${r.reasons.join(' ')}` : ''}`), await reloadAll())))}>
                Check offer
              </Button>
            </div>
          )
        }
      >
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                {['Client', 'Billed', 'Outstanding', 'Overdue', 'Dues > hold days', 'Pay days', 'Rating', 'Credit limit', 'Proposed', 'Remarks', ''].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(clients.data ?? []).map((c) => (
                <ClientRow key={c.partyKey} c={c} admin={admin} onSave={async (input) => setErr(await run(saveClientCreditAction({ partyKey: c.partyKey, partyName: c.partyName, ...input }), clients.reload))} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">Credit limits are a pending input: the app proposes one from billing history (Execution settings CREDIT_LIMIT_PROPOSAL_MONTHS); Puja sets the limit.</p>
      </Card>

      <Card
        title="Collection reminders"
        right={
          canEdit && (
            <Button size="sm" variant="outline" onClick={async () => setErr(await run(generateRemindersAction(), async (r) => (setMsg(`${r.created} reminder(s) created.`), await rem.reload())))}>
              Create today’s reminders
            </Button>
          )
        }
      >
        {!rem.data?.length ? (
          <p className="text-sm text-slate-500">No reminders.</p>
        ) : (
          <table className="min-w-full">
            <thead>
              <tr>
                {['Due on', 'Client', 'Invoice', 'PO', 'Stage', 'Escalate to', 'Balance', 'Status', 'Draft'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rem.data.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className={td}>{dmy(r.dueOn)}</td>
                  <td className={td}>{r.client}</td>
                  <td className={td}>{r.invoiceNo}</td>
                  <td className={td}>
                    <a className="text-blue-700 underline" href={`/orders/${r.orderId}`}>{r.poNumber}</a>
                  </td>
                  <td className={td}>{r.stage}</td>
                  <td className={td}>{r.escalateTo ? <Badge tone={r.escalateTo === 'Management' ? 'red' : 'amber'}>{r.escalateTo}</Badge> : ''}</td>
                  <td className={td}>{rs(r.balance)}</td>
                  <td className={td}>
                    {r.status}
                    {r.status === 'DRAFT' && canEdit && (
                      <button type="button" className="ml-2 text-xs underline" onClick={async () => setErr(await run(markReminderAction(r.id, window.prompt('Note (who was called / mailed)') ?? ''), rem.reload))}>
                        done
                      </button>
                    )}
                  </td>
                  <td className={td}>
                    <details>
                      <summary className="cursor-pointer text-xs text-blue-700">text</summary>
                      <pre className="whitespace-pre-wrap text-xs">{r.draft}</pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="LD exposure – open orders">
        {!ld.data ? (
          <p className="text-sm text-slate-500">{ld.error || 'Loading…'}</p>
        ) : (
          <table className="min-w-full">
            <thead>
              <tr>
                {['PO', 'Client', 'Contract date', 'Forecast', 'Status', 'Delay', 'LD terms', 'Exposure', 'Deducted'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ld.data.map((o) => (
                <tr key={o.orderId} className="border-t border-slate-100">
                  <td className={td}>
                    <a className="text-blue-700 underline" href={`/orders/${o.orderId}?tab=ldcredit`}>{o.poNumber}</a>
                  </td>
                  <td className={td}>{o.client}</td>
                  <td className={td}>{dmy(o.dueDate)}</td>
                  <td className={td}>{dmy(o.forecastDate)}</td>
                  <td className={td}>
                    <Badge tone={o.exposure.status === 'DELAYED' ? 'red' : o.exposure.status === 'AT_RISK' ? 'amber' : 'grey'}>{DELAY_LABEL[o.exposure.status]}</Badge>
                  </td>
                  <td className={td}>{o.exposure.delayDays ? `${o.exposure.delayDays} d` : ''}</td>
                  <td className={`${td} text-xs`}>{o.clause ? `${o.ratePctWeek ?? '?'}%/wk cap ${o.maxPct ?? '?'}%${o.usedDefault ? ' (default)' : ''}` : 'no LD'}</td>
                  <td className={td}>{rs(o.exposure.amount)}</td>
                  <td className={td}>{o.ldDeducted ? rs(o.ldDeducted) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function HoldRow({ c, admin, onDecide }: { c: { id: number; stage: string; partyName: string | null; orderId: number | null; reasons: string | null; createdAt: string; createdByName: string | null }; admin: boolean; onDecide: (approve: boolean, remark: string) => void }) {
  const [remark, setRemark] = useState('');
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs">
      <Badge tone="red">{c.stage}</Badge>
      <span className="font-semibold">{c.partyName}</span>
      {c.orderId && <a className="text-blue-700 underline" href={`/orders/${c.orderId}?tab=ldcredit`}>order</a>}
      <span className="whitespace-pre-wrap">{c.reasons}</span>
      <span className="text-slate-500">{dmy(c.createdAt)} · {c.createdByName}</span>
      {admin && (
        <>
          <input className={`${inputCls} w-48`} placeholder="Remark" value={remark} onChange={(e) => setRemark(e.target.value)} />
          <Button size="sm" onClick={() => onDecide(true, remark)}>Approve</Button>
          <Button size="sm" variant="destructive" onClick={() => onDecide(false, remark)}>Reject</Button>
        </>
      )}
    </div>
  );
}

type ClientRowT = { partyKey: string; partyName: string; billed: number; outstanding: number; overdue: number; overdueOld: number; paymentDays: number | null; rating: string | null; ratingOverride: string | null; creditLimit: number | null; proposedLimit: number | null; overLimit: boolean; remarks: string | null };
function ClientRow({ c, admin, onSave }: { c: ClientRowT; admin: boolean; onSave: (input: Record<string, unknown>) => void }) {
  const [limit, setLimit] = useState(c.creditLimit?.toString() ?? '');
  const [ro, setRo] = useState(c.ratingOverride ?? '');
  const [rem, setRem] = useState(c.remarks ?? '');
  return (
    <tr className={`border-t border-slate-100 ${c.overLimit ? 'bg-rose-50' : ''}`}>
      <td className={`${td} font-semibold`}>{c.partyName}</td>
      <td className={td}>{rs(c.billed)}</td>
      <td className={td}>{rs(c.outstanding)}</td>
      <td className={td}>{c.overdue ? rs(c.overdue) : ''}</td>
      <td className={td}>{c.overdueOld ? <Badge tone="red">{rs(c.overdueOld)}</Badge> : ''}</td>
      <td className={td}>{c.paymentDays ?? '–'}</td>
      <td className={td}>
        {c.rating ? <Badge tone={c.rating === 'A' ? 'green' : c.rating === 'B' ? 'amber' : 'red'}>{c.rating}</Badge> : '–'}
        {admin && (
          <select className={`${inputCls} ml-1`} value={ro} onChange={(e) => setRo(e.target.value)} aria-label="Rating override">
            <option value="">auto</option>
            <option>A</option>
            <option>B</option>
            <option>C</option>
          </select>
        )}
      </td>
      <td className={td}>{admin ? <input className={`${inputCls} w-28`} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="pending" aria-label="Credit limit" /> : rs(c.creditLimit)}</td>
      <td className={`${td} text-xs text-slate-500`}>{rs(c.proposedLimit)}</td>
      <td className={td}>{admin ? <input className={`${inputCls} w-36`} value={rem} onChange={(e) => setRem(e.target.value)} aria-label="Remarks" /> : c.remarks}</td>
      <td className={td}>
        {admin && (
          <button type="button" className="text-xs text-blue-700 underline" onClick={() => onSave({ creditLimit: limit, ratingOverride: ro, remarks: rem })}>
            save
          </button>
        )}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------------ /planning/purchase
export function PurchasePage({ role }: { role: string }) {
  const { data, error, setError, reload } = useLoad(() => purchaseOverviewAction(), []);
  const canPropose = can(role, 'purchase.propose');
  const admin = can(role, 'purchase.approve');
  const [cat, setCat] = useState('');
  const [f, setF] = useState({ category: 'CONSUMABLE', itemType: '', vendorName: '', items: '', qtyText: '', value: '', promisedDate: '', remark: '' });
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  const type = (f.itemType || f.category).toUpperCase();
  const list = data.checklist[type] ?? [];
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>) => setError(await run(p, reload));
  return (
    <div className="flex flex-col gap-4">
      <H title="Purchase" sub="RM and all other items: combined indent tiles by section, supplier list by category, PO checklist by item type, every PO proposed for Puja's approval, delivery follow-up, vendor rating (spec 7C)." />
      <FormError error={error} />
      <Card title="RM – combined indent by section (all open orders)">
        <SectionTiles tiles={data.tiles} />
      </Card>

      {canPropose && (
        <Card title="Propose a PO (goes to Puja for approval)">
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <select className={inputCls} value={f.category} onChange={(e) => (setF({ ...f, category: e.target.value }), setTicks({}))} aria-label="Category">
              {PURCHASE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
              ))}
            </select>
            <input className={`${inputCls} w-40`} placeholder="Vendor" list="pp-vendors" value={f.vendorName} onChange={(e) => setF({ ...f, vendorName: e.target.value })} />
            <datalist id="pp-vendors">
              {data.suppliers.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
            <input className={`${inputCls} w-64`} placeholder="Items" value={f.items} onChange={(e) => setF({ ...f, items: e.target.value })} />
            <input className={`${inputCls} w-28`} placeholder="Qty" value={f.qtyText} onChange={(e) => setF({ ...f, qtyText: e.target.value })} />
            <input className={`${inputCls} w-28`} placeholder="Value Rs" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
            <label>
              Promised <input type="date" className={inputCls} value={f.promisedDate} onChange={(e) => setF({ ...f, promisedDate: e.target.value })} />
            </label>
          </div>
          <div className="mt-2 flex flex-col gap-1 text-xs">
            <span className="font-semibold text-slate-700">Checklist – {type}</span>
            {list.length ? (
              list.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input type="checkbox" checked={!!ticks[c]} onChange={(e) => setTicks({ ...ticks, [c]: e.target.checked })} /> {c}
                </label>
              ))
            ) : (
              <span className="text-slate-500">No checklist for this type (add one in Execution settings).</span>
            )}
          </div>
          <Button
            size="sm"
            className="mt-2"
            onClick={() =>
              act(
                createProposalAction({ ...f, checklist: ticks }).then((r) => {
                  if (r.success) {
                    setF({ ...f, items: '', qtyText: '', value: '', vendorName: '' });
                    setTicks({});
                  }
                  return r;
                }),
              )
            }
          >
            Propose PO
          </Button>
        </Card>
      )}

      <Card title="Purchase orders – approval and delivery follow-up">
        {!data.proposals.length ? (
          <p className="text-sm text-slate-500">No PO proposed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr>
                  {['No.', 'Category', 'Vendor', 'Items', 'Value', 'Status', 'Promised', 'Received / rejection', 'Follow-up'].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.proposals.map((p) => (
                  <tr key={p.id} className={`border-t border-slate-100 ${p.followUp === 'OVERDUE' ? 'bg-rose-50' : ''}`}>
                    <td className={td}>{p.proposalNo}</td>
                    <td className={td}>{p.category}</td>
                    <td className={td}>{p.vendorName}</td>
                    <td className={`${td} max-w-xs text-xs`}>
                      {p.items} {p.qtyText ? `· ${p.qtyText}` : ''}
                    </td>
                    <td className={td}>{rs(p.value)}</td>
                    <td className={td}>
                      <Badge tone={p.status === 'APPROVED' ? 'blue' : p.status === 'RECEIVED' ? 'green' : p.status === 'REJECTED' ? 'red' : 'amber'}>{p.status}</Badge>
                      {p.approvedByName && <div className="text-[11px] text-slate-500">{p.approvedByName}</div>}
                      {admin && p.status === 'PROPOSED' && (
                        <div className="mt-1 flex gap-2 text-xs">
                          <button type="button" className="text-emerald-700 underline" onClick={() => act(decideProposalAction(p.id, true, ''))}>approve</button>
                          <button type="button" className="text-rose-700 underline" onClick={() => act(decideProposalAction(p.id, false, window.prompt('Reason for rejecting') ?? ''))}>reject</button>
                        </div>
                      )}
                      {canPropose && p.status === 'PROPOSED' && (
                        <button type="button" className="text-xs text-slate-500 underline" onClick={() => act(cancelProposalAction(p.id))}>cancel</button>
                      )}
                    </td>
                    <td className={td}>
                      {dmy(p.promisedDate)}
                      {p.followUp && p.followUp !== 'RECEIVED' && <div><Badge tone={p.followUp === 'OVERDUE' ? 'red' : p.followUp === 'DUE_SOON' ? 'amber' : 'grey'}>{p.followUp.replace('_', ' ')}</Badge></div>}
                    </td>
                    <td className={`${td} text-xs`}>
                      {p.receivedDate ? `${dmy(p.receivedDate)} · rej ${p.rejectedPct ?? 0}%` : ''}
                      {canPropose && p.status === 'APPROVED' && (
                        <button
                          type="button"
                          className="text-blue-700 underline"
                          onClick={() => {
                            const d = window.prompt('Received on (yyyy-mm-dd)', new Date().toISOString().slice(0, 10));
                            if (!d) return;
                            const rej = window.prompt('Rejected % (0 if none)', '0') ?? '0';
                            void act(updateProposalDeliveryAction(p.id, { receivedDate: d, rejectedPct: rej }));
                          }}
                        >
                          mark received
                        </button>
                      )}
                    </td>
                    <td className={`${td} text-xs`}>
                      {p.followups.slice(0, 2).map((x) => (
                        <div key={x.id}>
                          {dmy(x.at)}: {x.note}
                          {x.nextDate ? ` (next ${dmy(x.nextDate)})` : ''}
                        </div>
                      ))}
                      {canPropose && ['APPROVED', 'PROPOSED'].includes(p.status) && (
                        <button
                          type="button"
                          className="text-blue-700 underline"
                          onClick={() => {
                            const note = window.prompt('Follow-up note');
                            if (note) void act(addPurchaseFollowupAction(p.id, { note, nextDate: window.prompt('Next follow-up (yyyy-mm-dd, optional)') ?? '' }));
                          }}
                        >
                          + follow-up
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Suppliers by category"
        right={
          <select className={inputCls} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category filter">
            <option value="">All categories</option>
            {PURCHASE_CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
            ))}
          </select>
        }
      >
        <table className="min-w-full">
          <thead>
            <tr>
              {['Supplier', 'Categories', 'State', 'Contact', 'Status', 'Purchases', 'On-time', 'Rejection', 'Rating'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.suppliers
              .filter((s) => !cat || s.categories.includes(cat))
              .map((s) => (
                <tr key={`${s.id ?? 'h'}-${s.name}`} className="border-t border-slate-100">
                  <td className={td}>{s.name}</td>
                  <td className={`${td} text-xs`}>{s.categories.join(', ') || '–'}</td>
                  <td className={td}>{s.state ?? ''}</td>
                  <td className={`${td} text-xs`}>{s.contact ?? ''}</td>
                  <td className={td}>
                    <Badge tone={s.approved ? 'green' : 'amber'}>{s.status}</Badge>
                  </td>
                  <td className={td}>{s.history}</td>
                  <td className={td}>{s.rating.onTimePct === null ? '–' : `${s.rating.onTimePct}%`}</td>
                  <td className={td}>{s.rating.avgRejectionPct === null ? '–' : `${s.rating.avgRejectionPct}%`}</td>
                  <td className={td}>{s.rating.grade ? <Badge tone={s.rating.grade === 'A' ? 'green' : s.rating.grade === 'B' ? 'amber' : 'red'}>{s.rating.grade}</Badge> : '–'}</td>
                </tr>
              ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">New vendors (AI suggestions, Admin only), vendor rating A–D and acceptance rules: see Purchase extras below.</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ /admin/exec-settings
export function ExecSettingsPage({ role }: { role: string }) {
  const { data, error, setError, reload } = useLoad(() => execSettingsAdminAction(), []);
  const admin = can(role, 'settings.edit');
  const [vt, setVt] = useState({ code: '', label: '', maxMt: '', maxLengthM: '', ownVehicle: false });
  const [cl, setCl] = useState({ itemType: 'RM', checkText: '' });
  if (!data) return <div className="py-6 text-sm text-slate-500">{error || 'Loading…'}</div>;
  const act = async <T,>(p: Promise<import('@/lib/actionResult').ActionResult<T>>) => setError(await run(p, reload));
  const groups = [...new Set(data.settings.map((s) => s.grp))];
  return (
    <div className="flex flex-col gap-4">
      <H title="Execution settings" sub="Thresholds for LD / credit, logistics, production plan, purchase; contract review standards; vehicle master; PO checklists. Amber = pending input (seeded default)." />
      <FormError error={error} />
      {groups.map((g) => (
        <Card key={g} title={g}>
          <table className="min-w-full">
            <tbody>
              {data.settings
                .filter((s) => s.grp === g)
                .map((s) => (
                  <tr key={s.key} className={`border-t border-slate-100 ${s.pendingInput ? 'bg-amber-50' : ''}`}>
                    <td className={`${td} text-xs`}>
                      {s.label}
                      <div className="text-[11px] text-slate-400">{s.key}</div>
                    </td>
                    <td className={td}>
                      <input key={s.value} className={`${inputCls} w-40`} defaultValue={s.value} disabled={!admin} onBlur={(e) => e.target.value !== s.value && act(updateExecSettingAction(s.key, e.target.value))} aria-label={s.key} />
                    </td>
                    <td className={`${td} text-xs text-slate-500`}>{s.pendingInput ? 'pending input' : s.updatedByName ? `${s.updatedByName} ${dmy(s.updatedAt)}` : ''}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      ))}

      <Card title="Contract review – our standard per parameter">
        <table className="min-w-full">
          <thead>
            <tr>
              {['Parameter', 'Our standard', 'Rule (TEXT, MAX:n, LD:rate:max, DATE_FORECAST)', 'Active'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.standards.map((s) => (
              <tr key={s.paramKey} className="border-t border-slate-100">
                <td className={td}>{s.label}</td>
                <td className={td}>
                  <input key={s.standardText} className={`${inputCls} w-96`} defaultValue={s.standardText} disabled={!admin} onBlur={(e) => e.target.value !== s.standardText && act(updateContractStandardAction(s.paramKey, { standardText: e.target.value }))} />
                </td>
                <td className={td}>
                  <input key={s.rule} className={`${inputCls} w-32`} defaultValue={s.rule} disabled={!admin} onBlur={(e) => e.target.value !== s.rule && act(updateContractStandardAction(s.paramKey, { rule: e.target.value }))} />
                </td>
                <td className={td}>
                  <input type="checkbox" checked={s.active} disabled={!admin} onChange={(e) => act(updateContractStandardAction(s.paramKey, { active: e.target.checked }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Vehicle master (no trailers)">
        <table className="min-w-full">
          <thead>
            <tr>
              {['Code', 'Label', 'Max MT', 'Max length m', 'Own', 'Active'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.vehicleTypes.map((v) => (
              <tr key={v.code} className={`border-t border-slate-100 ${v.pendingInput ? 'bg-amber-50' : ''}`}>
                <td className={td}>{v.code}</td>
                <td className={td}>{v.label}</td>
                <td className={td}>{v.maxMt}</td>
                <td className={td}>{v.maxLengthM}</td>
                <td className={td}>{v.ownVehicle ? 'Yes' : ''}</td>
                <td className={td}>
                  <input type="checkbox" checked={v.active} disabled={!admin} onChange={(e) => act(saveVehicleTypeAction({ ...v, active: e.target.checked }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {admin && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
            <input className={`${inputCls} w-28`} placeholder="Code (TRUCK-9MT)" value={vt.code} onChange={(e) => setVt({ ...vt, code: e.target.value })} />
            <input className={`${inputCls} w-40`} placeholder="Label" value={vt.label} onChange={(e) => setVt({ ...vt, label: e.target.value })} />
            <input className={`${inputCls} w-20`} placeholder="Max MT" value={vt.maxMt} onChange={(e) => setVt({ ...vt, maxMt: e.target.value })} />
            <input className={`${inputCls} w-24`} placeholder="Max length m" value={vt.maxLengthM} onChange={(e) => setVt({ ...vt, maxLengthM: e.target.value })} />
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={vt.ownVehicle} onChange={(e) => setVt({ ...vt, ownVehicle: e.target.checked })} /> own
            </label>
            <Button size="sm" variant="outline" onClick={() => act(saveVehicleTypeAction(vt))}>
              Save vehicle (pending inputs are confirmed when saved)
            </Button>
          </div>
        )}
      </Card>

      <Card title="PO checklist by item type">
        <ul className="flex flex-col gap-1 text-xs">
          {data.checklist.map((c) => (
            <li key={c.id} className={c.active ? '' : 'text-slate-400 line-through'}>
              <span className="font-semibold">{c.itemType}</span> · {c.checkText}
              {admin && (
                <button type="button" className="ml-2 underline" onClick={() => act(setChecklistItemActiveAction(c.id, !c.active))}>
                  {c.active ? 'switch off' : 'switch on'}
                </button>
              )}
            </li>
          ))}
        </ul>
        {admin && (
          <div className="mt-2 flex items-center gap-1 text-xs">
            <input className={`${inputCls} w-28`} placeholder="Item type" value={cl.itemType} onChange={(e) => setCl({ ...cl, itemType: e.target.value })} />
            <input className={`${inputCls} w-96`} placeholder="Check" value={cl.checkText} onChange={(e) => setCl({ ...cl, checkText: e.target.value })} />
            <Button size="sm" variant="outline" onClick={() => act(addChecklistItemAction(cl))}>
              Add
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
