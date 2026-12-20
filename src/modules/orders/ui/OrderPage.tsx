'use client';

import { isAdminRole } from '@/lib/auth/session';
import { SupplyHoldNote } from '@/modules/assembly/ui/SupplyHoldNote';
import { canOpenOrderTab } from '@/lib/auth/permissions';
import { factoryOrderHref, factoryOrderLabel } from '@/lib/orders/worksOrder';
import { SupplyHoldsTab } from '@/modules/exceptions/ui/SupplyHoldsTab';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ORDER_GROUPS, filterRows, groupOf, nextAction, splitSections, type OrderGroup, type OrderSectionDef } from '@/lib/orders/orderLayout';
import { useRouter, useSearchParams } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { opsActions, type OrderTab } from '@/lib/opsSlice';
import { useAppDispatch, useAppSelector } from '@/lib/store';
import { deleteOrderAction, getOrderAction, orderSectionCountsAction, uploadPoCopyAction } from '@/app/actions/orders';
import { BomTab } from '@/modules/bom/ui/BomTab';
import { BomRegisterPanel } from '@/modules/bomRegister/ui/BomRegisterPanel';
import { OrderMarksPanel } from '@/modules/orders/ui/OrderMarksPanel';
import { BomRegisterDrawings } from '@/modules/bomRegister/ui/BomRegisterDrawings';
import { DrawingCapturePanel } from '@/modules/drawingCapture/ui/DrawingCapturePanel';
import { QapTab } from '@/modules/qap/ui/QapTab';
import { QaComplianceTab } from '@/modules/qa/ui/QaComplianceTab';
import { ApprovalRegisterTab } from '@/modules/approvals/ui/ApprovalRegisterTab';
import { MailThreadsTab } from '@/modules/orderMails/ui/MailThreadsTab';
import { RegisterTable } from '@/modules/registers/ui/RegisterTable';
import type { RegisterKey } from '@/modules/registers/columns';
import { OrderSummaryTab } from '@/modules/overview/ui/OrderSummaryTab';
import { IndentTab } from '@/modules/rm/ui/IndentTab';
import { MappingTab } from '@/modules/drawingmap/ui/MappingTab';
import { ReceiptTab } from '@/modules/rm/ui/ReceiptTab';
import { OrderProductionTab } from '@/modules/production/ui/OrderProductionTab';
import { BillingTab } from '@/modules/billing/ui/BillingTab';
import type { OrderDetail } from '../server/query';
import { HOLD_STATUS, ORDER_STATUSES } from '../columns';
import { OrderPoTab } from '@/modules/poIntake/ui/OrderPoTab';
import { ChangeDocket } from './ChangeDocket';
import { CancelOrder } from './CancelOrder';
import { clientLabel, orderRefFlags, projectRef } from '@/lib/orders/clientRef';
import { blockReasons, isPoAwaitedNo, PROVISIONAL_LABEL } from '@/lib/orders/poAwaited';
import { InspectionCallsPanel } from '@/modules/inspection/ui/InspectionCallsPanel';
import { NominationsPanel } from '@/modules/inspection/ui/NominationsPanel';
import { ParentReworks, ReworkPanel } from '@/modules/rework/ui/ReworkPanel';
import { REWORK_ORDER_STATUSES } from '../columns';
import { RequestCancelButtons } from '@/modules/approvalRequests/ui/RequestCancelButtons';
import { SetupTab } from '@/modules/orderExec/ui/SetupTab';
import { OrderOverviewTiles } from './OrderOverviewTiles';
import { RepositoryTab } from './RepositoryTab';
import { BomChip, refreshBomStatus } from '@/components/BomChip';
import { dmy } from '@/modules/orderExec/ui/shared';
import { DriveTab, ExecPlanTab, FinancialTab, InspPlanTab, LdCreditTab, OrderIndentTiles, OrderLogisticsTab, PendingTab } from '@/modules/orderExec/ui/OrderTabs';

// Sub-sections of the order page, in business-process order: plan -> make -> inspect/galvanise -> ship -> bill.
// Puja 01-12-2026 (msg 9 §2) + UI templates rev 1 ORD-01: 9 tabs (src/lib/orders/orderLayout.ts ORDER_GROUPS) – each entry is one
// sub-section of its `group` (default: Documents). To add a section: add ONE line here and its render line below.
const TABS: OrderSectionDef<OrderTab>[] = [
  { key: 'summary', label: 'Summary & still needs', group: 'overview', alwaysShow: true },
  { key: 'pending', label: 'Pending', group: 'pending', alwaysShow: true },
  { key: 'holds', label: 'Holds (supply – client confirmation)', group: 'pending' },
  { key: 'setup', label: 'Order set-up / contract review', group: 'overview', alwaysShow: true },
  { key: 'financial', label: 'Financial status', group: 'financial', alwaysShow: true },
  // Puja 05-12-2026: every document of the contract in folders / tiles (first in Documents).
  { key: 'repository', label: 'All documents (folders)', group: 'documents', alwaysShow: true },
  { key: 'po', label: 'PO details', group: 'documents', alwaysShow: true },
  { key: 'drive', label: 'Drive folders', group: 'documents', alwaysShow: true },
  { key: 'bom', label: 'BOM', group: 'documents', alwaysShow: true },
  { key: 'mapping', label: 'Drawings & mapping', group: 'documents' },
  { key: 'qap', label: 'QAP', group: 'documents', alwaysShow: true },
  { key: 'approvals', label: 'Documents for approval', group: 'documents' },
  { key: 'mails', label: 'Mail threads', group: 'mails', alwaysShow: true },
  { key: 'quotation', label: 'Quotation lines', group: 'documents' },
  { key: 'indent', label: 'RM Indent', group: 'indents', alwaysShow: true },
  { key: 'receipt', label: 'RM Receipt (lengths) & Cutting Plan', group: 'indents' },
  { key: 'purchase', label: 'Indents by section', group: 'indents' },
  { key: 'execplan', label: 'Execution plan', group: 'production', alwaysShow: true },
  // User 04-12-2026: the Production tab of the order page is always visible (empty state when no cards yet).
  { key: 'production', label: 'Production cards', group: 'production', alwaysShow: true },
  { key: 'stage', label: 'Stage inspection', group: 'production' },
  { key: 'galv', label: 'Galvanising', group: 'production' },
  { key: 'qa', label: 'QA records & compliance', group: 'production', alwaysShow: true },
  { key: 'inspplan', label: 'Inspection plan', group: 'inspplan', alwaysShow: true },
  { key: 'inspection', label: 'Inspection / MC', group: 'inspplan' },
  { key: 'di', label: 'DI', group: 'dispatch' },
  { key: 'dispatch', label: 'Dispatch', group: 'dispatch' },
  { key: 'logistics', label: 'Logistics', group: 'dispatch', alwaysShow: true },
  { key: 'billing', label: 'Billing & Collection', group: 'dispatch' },
  { key: 'ldcredit', label: 'LD & credit', group: 'financial', alwaysShow: true },
];
const REGISTER_TABS: OrderTab[] = ['stage', 'galv', 'inspection', 'di', 'dispatch'];
/** Steps of a rework order: its own steps, then the normal execution steps (no BOM / RM / billing). */
const REWORK_STEPS: readonly string[] = [
  ...REWORK_ORDER_STATUSES.filter((x) => x !== 'Rework – cancelled'),
  'In production',
  'Stage inspected',
  'At galvanising',
  'Galvanised',
  'Inspected',
  'DI issued',
  'Part dispatched',
  'Dispatched',
];

/**
 * `factory` (rule 241, Puja 11-12-2026): a Factory / QC login – header and tabs show the works order no. (WO-<id>) only,
 * no party / PO / docket / project / State; the Client inspection and Dispatch tabs keep the party (their own panels).
 * `poAwaited`: the order was booked before the client PO (read on the server before the PO no. is replaced).
 */
export function OrderPage({ initial, role, factory = false, poAwaited }: { initial: OrderDetail; role: string; factory?: boolean; poAwaited?: boolean }) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const storedTab = useAppSelector((s) => s.ops.orderTab);
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  // Bumped when an inspection call result adds an Inspection / MC register entry.
  const [inspTick, setInspTick] = useState(0);
  // Role rules (src/lib/auth/permissions.ts): e.g. Production has no PO details, billing or quotation lines.
  const tabs = TABS.filter((t) => canOpenOrderTab(role, t.key));
  const tab = tabs.some((t) => t.key === storedTab) ? storedTab : 'summary';
  const group: OrderGroup = groupOf(tabs.find((t) => t.key === tab) ?? { group: 'overview' });
  // Record counts per sub-section: empty ones fold under "show empty" (null = not loaded yet: show all).
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // Status and totals change with BOM and register entries.
  const reloadOrder = useCallback(async () => {
    const r = await getOrderAction(order.id);
    if (r.success && r.data) setOrder(r.data);
    const c = await orderSectionCountsAction(order.id);
    if (c.success) setCounts(c.data);
    refreshBomStatus(order.id);
  }, [order.id]);

  useEffect(() => {
    void orderSectionCountsAction(order.id).then((c) => c.success && setCounts(c.data));
  }, [order.id]);

  // Deep links (flags, alerts) open a tab with ?tab=<key>.
  // Re-read on every ?tab= change (the journey steps above the tabs link here; App Preview 03-12-2026).
  const wantedTab = useSearchParams()?.get('tab') ?? null;
  useEffect(() => {
    const match = TABS.find((t) => t.key === wantedTab && canOpenOrderTab(role, t.key));
    if (match) dispatch(opsActions.setOrderTab(match.key));
  }, [dispatch, role, wantedTab]);

  const refFlags = orderRefFlags(order);
  const step = ORDER_STATUSES.indexOf(order.status as (typeof ORDER_STATUSES)[number]);
  // The hold is a pause, not a step: shown in the bar only while the order is on hold.
  // Rework orders (Puja 30-11) show their rework steps; PO orders never do.
  const rework = order.orderType === 'REWORK';
  const steps = ORDER_STATUSES.map((s, i) => ({ s, i }))
    .filter(({ s }) => s !== HOLD_STATUS || order.status === HOLD_STATUS)
    .filter(({ s }) => (rework ? REWORK_STEPS.includes(s) || s === order.status : !REWORK_ORDER_STATUSES.includes(s)));
  // One line: current stage + next action (the one primary button); the full history opens on click.
  const next = order.cancelStatus ? null : nextAction(order.status, (k) => tabs.some((t) => t.key === k));
  const allCounts: Record<string, number> | null = counts ? { ...counts, quotation: order.lines.length } : null;
  const goTo = (k: OrderTab) => {
    dispatch(opsActions.setOrderTab(k));
    setShowEmpty(false);
  };
  const openGroup = (g: OrderGroup) => {
    const { shown } = splitSections(tabs, g, allCounts, [next?.section]);
    const first = shown[0] ?? tabs.find((t) => groupOf(t) === g);
    if (first) goTo(first.key);
  };
  const { shown: subShown, empty: subEmpty } = splitSections(tabs, group, allCounts, [next?.section, tab]);
  const groupsShown = ORDER_GROUPS.filter((g) => tabs.some((t) => groupOf(t) === g.key));
  // Red flags, all at the top.
  const flags: { key: string; text: string; tone: 'red' | 'amber'; onClick?: () => void }[] = [];
  if (order.cancelStatus === 'SUPPLY_HISTORY')
    flags.push({
      key: 'history',
      tone: 'amber',
      text: factory ? 'Supply history (from Tally) – fully supplied and closed; no balance' : `Supply history (from Tally) – old PO made from the Tally sales${order.supplyHistory ? ` of ref ${order.supplyHistory.ref}` : ''}; fully supplied and closed (Tally invoices count as dispatched, no balance); not in live pending orders or delivery risk${order.supplyHistory?.tallySoNo ? ` · Tally SO ${order.supplyHistory.tallySoNo}` : ''}${order.supplyHistory?.mcNo ? ` · MC ${order.supplyHistory.mcNo}${order.supplyHistory.mcDate ? ` dt ${order.supplyHistory.mcDate}` : ''}` : ''}${order.supplyHistory?.poDateSource ? ` · PO date: ${order.supplyHistory.poDateSource}` : ''}`,
    });
  else if (order.cancelStatus)
    flags.push({
      key: 'cancel',
      tone: order.cancelStatus === 'CLOSED' ? 'amber' : 'red',
      text: `${order.cancelStatus === 'SUPERSEDED' ? (factory ? 'Superseded by a later order' : `Superseded by PO ${order.replacedByPo ?? '–'}`) : order.cancelStatus === 'SHORT_CLOSED' ? 'Short-closed' : order.cancelStatus === 'CLOSED' ? 'Closed (complete)' : 'Cancelled'} on ${order.cancelDate ?? '–'}${order.cancelReason ? ` · ${order.cancelReason.replace(/_/g, ' ').toLowerCase()}` : ''}${order.cancelNote ? ` · ${order.cancelNote}` : ''} · by ${order.cancelledByName ?? '–'}`,
    });
  if (!order.cancelStatus && order.cancelledMt) flags.push({ key: 'partcancel', tone: 'amber', text: `Partly cancelled: ${order.cancelledMt} MT taken off this order (Quoted MT is the balance).` });
  // Rule 235: a balance moved to another order (replaced_by_order_id without a cancel status) – no open quantity here.
  if (!order.cancelStatus && order.replacedByPo) flags.push({ key: 'balmoved', tone: 'amber', text: `Balance moved to ${factory ? 'another order' : `PO ${order.replacedByPo}`} – no open quantity on this order (stock is not offered to it); what was supplied stays here.` });
  if (order.onHold)
    flags.push({ key: 'hold', tone: 'amber', text: `${HOLD_STATUS}${order.holdReason ? `: ${order.holdReason}` : ''} (open PO details to release)`, onClick: canOpenOrderTab(role, 'po') ? () => goTo('po') : undefined });
  if (!order.state && !factory) flags.push({ key: 'state', tone: 'red', text: 'State missing' });
  // Backlog 3.10 (Puja 08-12-2026): an order booked before the client's PO – its lines are provisional.
  if (poAwaited ?? isPoAwaitedNo(order.poNumber)) flags.push({ key: 'poawaited', tone: 'amber', text: `${PROVISIONAL_LABEL}: planned, indented and produced on provisional lines; dispatch / invoice after the fresh PO is applied (box above)` });
  if (refFlags.projectMissing && !factory) flags.push({ key: 'project', tone: 'red', text: 'Project ref. missing' });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        {factory ? (
          // Rule 241 (Puja 11-12-2026): Factory / QC login – the works order no. only (no party / PO / docket / project / State).
          <div>
            <p className="text-xs font-bold text-slate-500">
              <a href={factoryOrderHref(order.id)} className="hover:underline">Works order</a> / {factoryOrderLabel({ id: order.id, orderType: order.orderType, parentOrderId: order.parentOrderId })}
            </p>
            <h1 className="text-xl font-semibold text-slate-900">
              {rework && <span className="mr-2 rounded bg-violet-600 px-2 py-0.5 align-middle text-xs font-bold text-white">Rework</span>}
              {factoryOrderLabel({ id: order.id, orderType: order.orderType, parentOrderId: order.parentOrderId })}
            </h1>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              Due {dmy(order.deliveryDue)} · <BomChip orderId={order.id} /> · <a href={factoryOrderHref(order.id)} className="text-blue-700 underline">Part list, drawings &amp; production order</a>
            </p>
          </div>
        ) : (
        <div>
          <p className="text-xs font-bold text-slate-500">
            <a href="/orders" className="hover:underline">Orders</a> / {rework ? `Rework ${order.poNumber}` : `PO ${order.poNumber}`}
          </p>
          <h1 className="text-xl font-semibold text-slate-900">
            {rework ? (
              <>
                <span className="mr-2 rounded bg-violet-600 px-2 py-0.5 align-middle text-xs font-bold text-white">Rework</span>
                {order.poNumber} (PO {order.parentPo ?? '–'})
              </>
            ) : (
              <>PO {order.poNumber}</>
            )}{' '}
            <span className="text-base font-bold text-slate-500">
              ·{' '}
              {order.poCopy ? (
                // Client name with (State – project ref · PO dt) opens the client's PO copy.
                <a
                  href={`/api/orders/${order.id}/po-copy`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-700 underline hover:text-sky-900"
                  title={`Open the client PO copy: ${order.poCopy.fileName} (attached ${dmy(order.poCopy.attachedOn)})`}
                >
                  {clientLabel(order)}
                </a>
              ) : (
                clientLabel(order)
              )}
            </span>
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            State: {order.state ?? <span className="rounded bg-rose-100 px-1.5 font-semibold text-rose-800">State missing</span>}
            {' · '}Project ref.:{' '}
            {refFlags.projectMissing ? <span className="rounded bg-rose-100 px-1.5 font-semibold text-rose-800">Project ref. missing</span> : (projectRef(order) ?? '–')}
            {/* Puja 10-12-2026: the order's latest BOM (status + link) in the header. */}
            {' · '}
            <BomChip orderId={order.id} />
          </p>
          <p className="text-xs text-slate-500">
            PO date {dmy(order.poDate)}
            {!order.poCopy && !rework && canOpenOrderTab(role, 'po') && (
              <span className="ml-1 rounded bg-amber-100 px-1.5 font-semibold text-amber-800">{order.supplyHistory?.poCopyPending ? 'PO copy pending – upload gradually' : 'PO copy not attached'}</span>
            )}
            {!order.poCopy && !rework && canOpenOrderTab(role, 'po') && <PoCopyUpload orderId={order.id} onDone={reloadOrder} />}
            {' · '}docket {order.docketNo ?? '–'}
            {order.utility ? ` · ${order.utility}` : ''} · created by {order.createdByName ?? '–'}
            {order.remarks ? ` · ${order.remarks}` : ''}
          </p>
        </div>
        )}
        <div className="flex-1" />
        {/* One primary action per screen (Puja 01-12-2026): the rest sits under "More". */}
        <details className="relative self-center">
          <summary className="cursor-pointer list-none rounded-md border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
            More <ChevronDown className="inline h-3.5 w-3.5" />
          </summary>
          <div className="absolute right-0 z-20 mt-1 flex w-56 flex-col gap-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            {/* Rule 241: the planning register and legacy sheets carry the PO / party – not for a Factory / QC login. */}
            {!factory && (
              <>
                <a
                  href={`/orders/${order.id}/register`}
                  className="rounded px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  title="Samrat's planning register (snapshot 28-11-2026) for this order, read-only"
                >
                  Planning register
                </a>
                <a
                  href={`/orders/${order.id}/legacy`}
                  className="rounded px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  title="Past data of this PO from the legacy sheets (dispatches, stages, job cards, movements), read-only"
                >
                  Legacy history
                </a>
              </>
            )}
            {isAdminRole(role) && <CancelOrder order={order} onChanged={reloadOrder} />}
            {role === 'Production' && !order.cancelStatus && <RequestCancelButtons orderId={order.id} />}
            {isAdminRole(role) && (
              <Button
                variant="destructive"
                onClick={async () => {
                  if (!window.confirm(`Delete order PO ${order.poNumber} with its BOM and all register entries? A snapshot stays in the audit log.`)) return;
                  const r = await deleteOrderAction(order.id);
                  if (r.success) router.push('/orders');
                  else setError(r.error);
                }}
              >
                <Trash2 /> Delete order
              </Button>
            )}
          </div>
        </details>
      </div>
      <FormError error={error} />

      {flags.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Red flags">
          {flags.map((f) => (
            <li key={f.key}>
              <button
                type="button"
                disabled={!f.onClick}
                onClick={f.onClick}
                className={`w-full rounded-lg border px-3 py-2 text-left text-xs font-bold disabled:cursor-default ${f.tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-400 bg-amber-50 text-amber-900'}`}
              >
                {f.text}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs" aria-label="Order stage">
        <button type="button" onClick={() => setShowHistory((x) => !x)} aria-expanded={showHistory} className="flex items-center gap-1 font-semibold text-slate-600 hover:text-slate-900" title="Show the stage history">
          {showHistory ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          Stage:
        </button>
        <span className={`rounded-full px-2.5 py-0.5 font-bold ${order.status === HOLD_STATUS ? 'bg-amber-500 text-white' : 'bg-blue-600 text-white'}`}>{order.status}</span>
        {next && (
          <>
            <span className="text-slate-500">Next:</span>
            {next.section ? (
              <Button size="sm" onClick={() => goTo(next.section as OrderTab)}>
                {next.label}
              </Button>
            ) : (
              <span className="font-semibold text-slate-800">{next.label}</span>
            )}
          </>
        )}
      </div>
      {showHistory && (
      <ol className="flex flex-wrap gap-1" aria-label="Order status history">
        {steps.map(({ s, i }) => (
          <li
            key={s}
            aria-current={i === step ? 'step' : undefined}
            className={`rounded-full px-3 py-1 text-[11px] font-bold ${i < step ? 'bg-emerald-100 text-emerald-800' : i === step ? (s === HOLD_STATUS ? 'bg-amber-500 text-white' : 'bg-blue-600 text-white') : 'bg-slate-100 text-slate-500'}`}
          >
            {s}
          </li>
        ))}
      </ol>
      )}

      {!order.onHold && order.jobStatus && order.jobStatus !== 'INDENT_DRAFTED' && order.jobStatus !== 'DISPATCHED' && (
        <button
          type="button"
          onClick={() => canOpenOrderTab(role, 'po') && dispatch(opsActions.setOrderTab('po'))}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs text-slate-700"
        >
          Indent job: {order.jobNote?.split(/\r?\n/)[0]}
        </button>
      )}

      {rework && <ReworkPanel orderId={order.id} role={role} onChanged={reloadOrder} />}
      {!rework && order.reworks.length > 0 && <ParentReworks orderId={order.id} role={role} />}

      <div role="tablist" aria-label="Order sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {groupsShown.map((g) => (
          <button
            key={g.key}
            role="tab"
            type="button"
            aria-selected={group === g.key}
            onClick={() => openGroup(g.key)}
            className={`-mb-px shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold ${group === g.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {g.label}
          </button>
        ))}
      </div>
      {(subShown.length > 1 || subEmpty.length > 0) && (
        <div className="flex flex-wrap items-center gap-1" aria-label="Sub-sections">
          {[...subShown, ...(showEmpty ? subEmpty : [])].map((t) => (
            <button
              key={t.key}
              type="button"
              aria-current={tab === t.key ? 'true' : undefined}
              onClick={() => dispatch(opsActions.setOrderTab(t.key))}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${tab === t.key ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'} ${subEmpty.includes(t) ? 'italic' : ''}`}
            >
              {t.label}
              {allCounts?.[t.key] ? <span className="ml-1 tabular-nums opacity-70">{allCounts[t.key]}</span> : null}
            </button>
          ))}
          {subEmpty.length > 0 && (
            <button type="button" onClick={() => setShowEmpty((x) => !x)} className="px-2 text-xs text-slate-500 underline" aria-expanded={showEmpty}>
              {showEmpty ? 'hide empty' : `+ ${subEmpty.length} empty`}
            </button>
          )}
        </div>
      )}
      {group === 'overview' && (
        <div className="flex flex-wrap gap-3">
          {/* Tile rule (Puja 06-12-2026): each figure opens the tab whose lines add up to it (quotation lines, BOM, dispatch register). */}
          <Kpi label="Quoted MT" value={fmtNum(order.quotedMt, 3)} href={tabs.some((t) => t.key === 'quotation') ? `/orders/${order.id}?tab=quotation` : undefined} />
          <Kpi label="BOM MT" value={fmtNum(order.bomMt, 3)} href={tabs.some((t) => t.key === 'bom') ? `/orders/${order.id}?tab=bom` : undefined} />
          <Kpi label="Dispatched MT" value={fmtNum(order.dispatchedMt, 3)} tone="green" href={tabs.some((t) => t.key === 'dispatch') ? `/orders/${order.id}?tab=dispatch` : undefined} />
        </div>
      )}
      {group === 'overview' && (
        <OrderOverviewTiles
          orderId={order.id}
          role={role}
          quotedMt={order.quotedMt}
          bomMt={order.bomMt}
          dispatchedMt={order.dispatchedMt}
          onOpen={(k) => tabs.some((t) => t.key === k) && goTo(k as OrderTab)}
        />
      )}
      {group === 'overview' && <OrderMarksPanel orderId={order.id} onOpenBom={tabs.some((t) => t.key === 'bom') ? () => goTo('bom' as OrderTab) : undefined} />}

      <div role="tabpanel">
        {tab === 'summary' && <OrderSummaryTab order={order} role={role} onChanged={reloadOrder} />}
        {tab === 'po' && isAdminRole(role) && (
          <div className="mb-3">
            <ChangeDocket orderId={order.id} docketNo={order.docketNo} client={order.client} onChanged={reloadOrder} />
          </div>
        )}
        {tab === 'po' && <OrderPoTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'bom' && (
          <div className="flex flex-col gap-4">
            <BomRegisterPanel orderId={order.id} onChanged={reloadOrder} />
            <DrawingCapturePanel orderId={order.id} role={role} />
            <BomTab orderId={order.id} role={role} quotedMt={order.quotedMt} onChanged={reloadOrder} />
          </div>
        )}
        {tab === 'qap' && <QapTab orderId={order.id} role={role} />}
        {tab === 'qa' && <QaComplianceTab orderId={order.id} role={role} />}
        {tab === 'holds' && <SupplyHoldsTab orderId={order.id} role={role} />}
        {tab === 'mails' && <MailThreadsTab orderId={order.id} role={role} />}
        {tab === 'mapping' && <BomRegisterDrawings orderId={order.id} />}
        {tab === 'mapping' && <MappingTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'approvals' && <ApprovalRegisterTab orderId={order.id} role={role} />}
        {tab === 'indent' &&<IndentTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'receipt' && <ReceiptTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'production' && <OrderProductionTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'inspection' && (
          <InspectionCallsPanel
            orderId={order.id}
            role={role}
            onChanged={() => {
              setInspTick((n) => n + 1);
              reloadOrder();
            }}
          />
        )}
        {tab === 'inspection' && <NominationsPanel orderId={order.id} role={role} />}
        {(tab === 'dispatch' || tab === 'di') && <SupplyHoldNote orderId={order.id} context="dispatch" />}
        {(tab === 'dispatch' || tab === 'billing') && (poAwaited ?? isPoAwaitedNo(order.poNumber)) && (
          <p className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900" role="status">
            {blockReasons(tab === 'billing' ? 'INVOICE' : 'DISPATCH', { poAwaited: true, poLines: 1 }).map((r) => `${r.text} To clear: ${r.clears}`).join(' ')}
          </p>
        )}
        {REGISTER_TABS.includes(tab) && (
          <RegisterTable key={tab === 'inspection' ? `${tab}-${inspTick}` : tab} register={tab as RegisterKey} orderId={order.id} role={role} onChanged={reloadOrder} />
        )}
        {tab === 'billing' && <BillingTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'quotation' && <QuotationLines order={order} />}
        {tab === 'pending' && <PendingTab orderId={order.id} onOpen={(k) => tabs.some((t) => t.key === k) && goTo(k as OrderTab)} />}
        {tab === 'setup' && (
          <>
            <a href={`/orders/${order.id}/setup`} className="text-xs text-blue-700 underline">
              Open set-up / contract review on its own page
            </a>
            <SetupTab orderId={order.id} role={role} onChanged={reloadOrder} />
          </>
        )}
        {tab === 'financial' && <FinancialTab orderId={order.id} />}
        {tab === 'drive' && <DriveTab orderId={order.id} role={role} />}
        {tab === 'repository' && <RepositoryTab orderId={order.id} />}
        {tab === 'purchase' && <OrderIndentTiles orderId={order.id} />}
        {tab === 'execplan' && <ExecPlanTab orderId={order.id} />}
        {tab === 'inspplan' && <InspPlanTab orderId={order.id} />}
        {tab === 'logistics' && <OrderLogisticsTab orderId={order.id} role={role} />}
        {tab === 'ldcredit' && <LdCreditTab orderId={order.id} role={role} />}
      </div>
    </div>
  );
}

/** Quotation lines (copied from the docket): long lists collapsed to 10 rows, with search. */
function QuotationLines({ order }: { order: OrderDetail }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const { rows, matching } = filterRows(order.lines, q, (l) => `${l.itemName ?? ''} ${l.ourItemName ?? ''} ${l.uom ?? ''}`, 10, all);
  return (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
              <p className="flex-1 text-xs text-slate-500">Copied from docket {order.docketNo ?? '–'} when the order was created.</p>
              {order.lines.length > 10 && (
                <input className="rounded-md border border-slate-300 px-2 py-1 text-xs" placeholder="Search lines" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search quotation lines" />
              )}
            </div>
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  {['Item (party)', 'Our item', 'UOM', 'Qty', 'Price', 'Weight / piece'].map((h) => (
                    <th key={h} className="px-4 py-2 font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {order.lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">The docket had no item lines.</td>
                  </tr>
                )}
                {rows.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 align-top">
                    <td className="max-w-md px-4 py-2">{l.itemName}</td>
                    <td className="px-4 py-2">{l.ourItemName}</td>
                    <td className="px-4 py-2">{l.uom}</td>
                    <td className="px-4 py-2 tabular-nums">{l.qty}</td>
                    <td className="px-4 py-2 tabular-nums">{l.price}</td>
                    <td className="px-4 py-2">{l.weightPerPiece}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {matching > 10 && (
              <button type="button" className="px-4 py-2 text-xs font-semibold underline" onClick={() => setAll((x) => !x)} aria-expanded={all}>
                {all ? 'show first 10' : `show all ${matching} lines`}
              </button>
            )}
          </div>
  );
}

/** Upload slot for the client PO copy (Puja 06-12-2026: "PO copy pending – upload gradually"). */
function PoCopyUpload({ orderId, onDone }: { orderId: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <label className="ml-1 cursor-pointer rounded border border-slate-300 px-1.5 font-semibold text-sky-700 hover:bg-slate-50">
      {busy ? 'Uploading…' : 'Upload PO copy'}
      <input
        type="file"
        accept=".pdf,image/*"
        className="hidden"
        disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          const fd = new FormData();
          fd.set('file', f);
          const r = await uploadPoCopyAction(orderId, fd);
          setBusy(false);
          setMsg(r.success ? '' : r.error);
          if (r.success) onDone();
        }}
      />
      {msg && <span className="ml-1 text-rose-700">{msg}</span>}
    </label>
  );
}
