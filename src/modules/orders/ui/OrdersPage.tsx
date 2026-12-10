'use client';

import { isAdminRole } from '@/lib/auth/session';
import { can, isMoneyKey, ordersScopeFor } from '@/lib/auth/permissions';
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import { listOrdersAction, listOrdersFacetAction } from '@/app/actions/orders';
import { ORDER_COLUMNS, type OrderRow, type OrdersMeta } from '../columns';
import { NewOrderDialog } from './NewOrderDialog';
import { NewReworkDialog } from '@/modules/rework/ui/NewReworkDialog';
import { clientLabel, orderRefFlags, projectRef } from '@/lib/orders/clientRef';
import { ReceivedPos } from './ReceivedPos';
import { OrderNeeds } from './OrderNeeds';
import { withBomColumn } from '@/components/BomChip';

const canEditRole = (role: string) => can(role, 'orders.edit');

export function OrdersPage({ role }: { role: string }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [reworking, setReworking] = useState(false);
  const [tableKey, setTableKey] = useState(0);
  const money = can(role, 'money.view');
  // Production: no Rs columns (the server sends them empty too).
  const columns = ORDER_COLUMNS.filter((c) => money || !isMoneyKey(c.key)).map((c) =>
    c.key === 'poNumber'
      ? {
          ...c,
          render: (r: OrderRow) =>
            r.orderType === 'REWORK' ? (
              // Puja 30-11: rework order = "Rework" tag with the parent PO no. in brackets.
              <a href={`/orders/${r.id}`} className="font-bold text-blue-700 hover:underline" title={r.poNumber}>
                <span className="mr-1 rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white">Rework</span>({r.parentPo ?? '–'})
              </a>
            ) : (
              <a href={`/orders/${r.id}`} className="font-bold text-blue-700 hover:underline">{r.poNumber}</a>
            ),
        }
      : c.key === 'client'
        ? {
            ...c,
            // Client (State – project ref · PO dt) opens the client's PO copy (roles with po.view only).
            render: (r: OrderRow) =>
              can(role, 'po.view') && r.orderType !== 'REWORK' ? (
                <a href={`/api/orders/${r.id}/po-copy`} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline" title={`Open the client PO copy · ${r.client ?? ''}`}>
                  {clientLabel(r)}
                </a>
              ) : (
                <span title={r.client ?? ''}>{clientLabel(r)}</span>
              ),
          }
        : c.key === 'state'
          ? { ...c, render: (r: OrderRow) => r.state ?? <MissingBadge>State missing</MissingBadge> }
          : c.key === 'projectRef'
            ? {
                ...c,
                render: (r: OrderRow) =>
                  orderRefFlags(r).projectMissing ? <MissingBadge>Project ref. missing</MissingBadge> : <span title={r.projectRef ?? ''}>{projectRef(r) ?? '–'}</span>,
              }
            : c,
  );
  // Puja 10-12-2026: BOM chip (status + link to the latest BOM) on every order line.
  const tableColumns = withBomColumn(columns, (r: OrderRow) => r.id, 'poNumber');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{ordersScopeFor(role) === 'production' ? 'My orders (in production)' : 'Orders'}</h1>
        <p className="text-xs text-slate-500">
          {ordersScopeFor(role) === 'production'
            ? 'Orders with a cutting / production job, a production card or a production entry.'
            : 'An order starts when an offer becomes a PO. Open an order for its BOM and execution registers.'}
        </p>
      </div>
      {can(role, 'po.view') && <ReceivedPos canEdit={canEditRole(role)} onCreated={() => setTableKey((k) => k + 1)} />}
      <OrderNeeds canEdit={canEditRole(role)} />
      <ServerTable<OrderRow, OrdersMeta>
        key={tableKey}
        tableId="orders"
        columns={tableColumns}
        rowId={(r) => String(r.id)}
        fetchPage={listOrdersAction}
        fetchFacet={listOrdersFacetAction}
        searchPlaceholder="Search PO, docket, client, state, project ref., status"
        header={({ meta, total }) => (
          <div className="flex flex-wrap gap-3">
            <Kpi label="Orders" value={fmtNum(total, 0)} />
            <Kpi label="Quoted MT" value={fmtNum(meta?.quotedMt, 1)} />
            <Kpi label="BOM MT" value={fmtNum(meta?.bomMt, 1)} />
            <Kpi label="Dispatched MT" value={fmtNum(meta?.dispatchedMt, 1)} tone="green" />
            {money && <Kpi label="Billed (Rs)" value={fmtNum(meta?.billedRs, 0)} />}
            {money && <Kpi label="Outstanding (Rs)" value={fmtNum(meta?.outstandingRs, 0)} tone="amber" />}
          </div>
        )}
        toolbar={
          canEditRole(role) ? (
            <div className="flex gap-2">
              {/* M15: an order is added by attaching the PO copy; typed entry stays for Admins (old POs, no copy). */}
              <Button onClick={() => router.push('/orders/new')}>
                <Plus /> Add order (attach PO)
              </Button>
              <Button variant="outline" onClick={() => setReworking(true)} title="Rework of an existing order: basis = the client's return / rejection mail">
                <Plus /> Add rework order
              </Button>
              {isAdminRole(role) && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  Manual entry
                </Button>
              )}
            </div>
          ) : (
            <span className="text-xs text-slate-500">{role === 'Guest' ? 'Sign in to create orders' : 'View only'}</span>
          )
        }
      />
      {reworking && <NewReworkDialog onClose={() => setReworking(false)} onCreated={(id) => router.push(`/orders/${id}`)} />}
      {creating && (
        <NewOrderDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => router.push(`/orders/${id}`)}
        />
      )}
    </div>
  );
}

function MissingBadge({ children }: { children: ReactNode }) {
  return <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">{children}</span>;
}
