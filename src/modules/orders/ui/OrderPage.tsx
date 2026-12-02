'use client';

import { SupplyHoldNote } from '@/modules/assembly/ui/SupplyHoldNote';
import { canViewOrderTab } from '@/lib/auth/permissions';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { opsActions, type OrderTab } from '@/lib/opsSlice';
import { useAppDispatch, useAppSelector } from '@/lib/store';
import { deleteOrderAction, getOrderAction } from '@/app/actions/orders';
import { BomTab } from '@/modules/bom/ui/BomTab';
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
import { InspectionCallsPanel } from '@/modules/inspection/ui/InspectionCallsPanel';
import { ParentReworks, ReworkPanel } from '@/modules/rework/ui/ReworkPanel';
import { REWORK_ORDER_STATUSES } from '../columns';

// Business-process order: plan -> make -> inspect/galvanise -> ship -> bill.
const TABS: { key: OrderTab; label: string }[] = [
  { key: 'summary', label: 'Summary' },
  { key: 'po', label: 'PO details' },
  { key: 'bom', label: 'BOM' },
  { key: 'qap', label: 'QAP' },
  { key: 'mapping', label: 'Drawings & mapping' },
  { key: 'approvals', label: 'Documents for approval' },
  { key: 'mails', label: 'Mail threads' },
  { key: 'indent', label: 'RM Indent' },
  { key: 'receipt', label: 'RM Receipt (lengths) & Cutting Plan' },
  { key: 'production', label: 'Production' },
  { key: 'stage', label: 'Stage inspection' },
  { key: 'galv', label: 'Galvanising' },
  { key: 'qa', label: 'QA records & compliance' },
  { key: 'inspection', label: 'Inspection / MC' },
  { key: 'di', label: 'DI' },
  { key: 'dispatch', label: 'Dispatch' },
  { key: 'billing', label: 'Billing & Collection' },
  { key: 'quotation', label: 'Quotation lines' },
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

export function OrderPage({ initial, role }: { initial: OrderDetail; role: string }) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const storedTab = useAppSelector((s) => s.ops.orderTab);
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  // Bumped when an inspection call result adds an Inspection / MC register entry.
  const [inspTick, setInspTick] = useState(0);
  // Role rules (src/lib/auth/permissions.ts): e.g. Production has no PO details, billing or quotation lines.
  const tabs = TABS.filter((t) => canViewOrderTab(role, t.key));
  const tab = tabs.some((t) => t.key === storedTab) ? storedTab : 'summary';

  // Status and totals change with BOM and register entries.
  const reloadOrder = useCallback(async () => {
    const r = await getOrderAction(order.id);
    if (r.success && r.data) setOrder(r.data);
  }, [order.id]);

  // Deep links (flags, alerts) open a tab with ?tab=<key>.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab');
    const match = TABS.find((t) => t.key === wanted && canViewOrderTab(role, t.key));
    if (match) dispatch(opsActions.setOrderTab(match.key));
  }, [dispatch, role]);

  const refFlags = orderRefFlags(order);
  const step = ORDER_STATUSES.indexOf(order.status as (typeof ORDER_STATUSES)[number]);
  // The hold is a pause, not a step: shown in the bar only while the order is on hold.
  // Rework orders (Puja 30-11) show their rework steps; PO orders never do.
  const rework = order.orderType === 'REWORK';
  const steps = ORDER_STATUSES.map((s, i) => ({ s, i }))
    .filter(({ s }) => s !== HOLD_STATUS || order.status === HOLD_STATUS)
    .filter(({ s }) => (rework ? REWORK_STEPS.includes(s) || s === order.status : !REWORK_ORDER_STATUSES.includes(s)));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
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
            <span className="text-base font-bold text-slate-500">· {clientLabel(order)}</span>
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            State: {order.state ?? <span className="rounded bg-rose-100 px-1.5 font-semibold text-rose-800">State missing</span>}
            {' · '}Project ref.:{' '}
            {refFlags.projectMissing ? <span className="rounded bg-rose-100 px-1.5 font-semibold text-rose-800">Project ref. missing</span> : (projectRef(order) ?? '–')}
          </p>
          <p className="text-xs text-slate-500">
            PO date {order.poDate} · docket {order.docketNo ?? '–'}
            {order.utility ? ` · ${order.utility}` : ''} · created by {order.createdByName ?? '–'}
            {order.remarks ? ` · ${order.remarks}` : ''}
          </p>
        </div>
        <div className="flex-1" />
        <a
          href={`/orders/${order.id}/register`}
          className="self-center rounded-md border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          title="Samrat's planning register (snapshot 28-11-2026) for this order, read-only"
        >
          Planning register
        </a>
        <a
          href={`/orders/${order.id}/legacy`}
          className="self-center rounded-md border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          title="Past data of this PO from the legacy sheets (dispatches, stages, job cards, movements), read-only"
        >
          Legacy history
        </a>
        {role === 'Admin' && <CancelOrder order={order} onChanged={reloadOrder} />}
        {role === 'Admin' && (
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
      <FormError error={error} />

      <ol className="flex flex-wrap gap-1" aria-label="Order status">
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

      {order.cancelStatus && (
        <p role="status" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-900">
          {order.cancelStatus === 'SUPERSEDED' ? `Superseded by PO ${order.replacedByPo ?? '–'}` : 'Cancelled'} on {order.cancelDate ?? '–'}
          {order.cancelReason ? ` · ${order.cancelReason.replace(/_/g, ' ').toLowerCase()}` : ''}
          {order.cancelNote ? ` · ${order.cancelNote}` : ''} · by {order.cancelledByName ?? '–'}
        </p>
      )}
      {!order.cancelStatus && order.cancelledMt ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Partly cancelled: {order.cancelledMt} MT taken off this order (Quoted MT is the balance).</p>
      ) : null}
      {order.onHold && (
        <button
          type="button"
          onClick={() => canViewOrderTab(role, 'po') && dispatch(opsActions.setOrderTab('po'))}
          className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-left text-xs font-bold text-amber-900"
        >
          {HOLD_STATUS}{order.holdReason ? `: ${order.holdReason}` : ''} (open PO details to release)
        </button>
      )}
      {!order.onHold && order.jobStatus && order.jobStatus !== 'INDENT_DRAFTED' && (
        <button
          type="button"
          onClick={() => canViewOrderTab(role, 'po') && dispatch(opsActions.setOrderTab('po'))}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs text-slate-700"
        >
          Indent job: {order.jobNote?.split(/\r?\n/)[0]}
        </button>
      )}

      {rework && <ReworkPanel orderId={order.id} role={role} onChanged={reloadOrder} />}
      {!rework && order.reworks.length > 0 && <ParentReworks orderId={order.id} role={role} />}

      <div className="flex flex-wrap gap-3">
        <Kpi label="Quoted MT" value={fmtNum(order.quotedMt, 3)} />
        <Kpi label="BOM MT" value={fmtNum(order.bomMt, 3)} />
        <Kpi label="Dispatched MT" value={fmtNum(order.dispatchedMt, 3)} tone="green" />
      </div>

      <div role="tablist" aria-label="Order sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => dispatch(opsActions.setOrderTab(t.key))}
            className={`-mb-px shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold ${tab === t.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === 'summary' && <OrderSummaryTab order={order} role={role} onChanged={reloadOrder} />}
        {tab === 'po' && role === 'Admin' && (
          <div className="mb-3">
            <ChangeDocket orderId={order.id} docketNo={order.docketNo} client={order.client} onChanged={reloadOrder} />
          </div>
        )}
        {tab === 'po' && <OrderPoTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'bom' && (
          <div className="flex flex-col gap-4">
            <DrawingCapturePanel orderId={order.id} role={role} />
            <BomTab orderId={order.id} role={role} quotedMt={order.quotedMt} onChanged={reloadOrder} />
          </div>
        )}
        {tab === 'qap' && <QapTab orderId={order.id} role={role} />}
        {tab === 'qa' && <QaComplianceTab orderId={order.id} role={role} />}
        {tab === 'mails' && <MailThreadsTab orderId={order.id} role={role} />}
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
        {(tab === 'dispatch' || tab === 'di') && <SupplyHoldNote orderId={order.id} context="dispatch" />}
        {REGISTER_TABS.includes(tab) && (
          <RegisterTable key={tab === 'inspection' ? `${tab}-${inspTick}` : tab} register={tab as RegisterKey} orderId={order.id} role={role} onChanged={reloadOrder} />
        )}
        {tab === 'billing' && <BillingTab orderId={order.id} role={role} onChanged={reloadOrder} />}
        {tab === 'quotation' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <p className="px-4 pt-3 text-xs text-slate-500">Copied from docket {order.docketNo ?? '–'} when the order was created.</p>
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
                {order.lines.map((l) => (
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
          </div>
        )}
      </div>
    </div>
  );
}
