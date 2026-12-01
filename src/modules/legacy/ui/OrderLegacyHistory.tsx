'use client';

import { useState } from 'react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { HIST_VIEWS } from '../historyViews';
import { LegacyHistoryTable } from './LegacyHistoryTable';

const ORDER_TABS = ['dispatch', 'stage', 'jobCards', 'jwOpening', 'movements', 'orders'];

/** Legacy history of one app order (linked by PO no): read-only, from the past Ceebuild sheets. */
export function OrderLegacyHistory({
  orderId,
  poNumber,
  counts,
  isAdmin,
}: {
  orderId: number;
  poNumber: string;
  counts: { orders: number; dispatch: number; dispatch_mt: number | null; lines: number; cards: number; ob: number } | undefined;
  isAdmin: boolean;
}) {
  const views = HIST_VIEWS.filter((v) => ORDER_TABS.includes(v.key)).sort((a, b) => ORDER_TABS.indexOf(a.key) - ORDER_TABS.indexOf(b.key));
  const [tab, setTab] = useState(views[0].key);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <a href={`/orders/${orderId}`} className="text-xs text-sky-700 underline">
          ← Order {poNumber}
        </a>
        <h1 className="text-xl font-semibold text-slate-900">Legacy history – {poNumber}</h1>
        <p className="text-xs text-slate-500">
          Past data of this PO from the old Ceebuild sheets (S1 movement, S4 planning register, derived workbook), linked by PO no. Read-only: new
          entries are made in the app (Daily Production Entry, registers).
        </p>
      </div>
      {!counts?.orders ? (
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500">No legacy history for this PO (it is not in the past sheets).</div>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <Kpi label="Planning lines" value={fmtNum(counts.lines, 0)} />
            <Kpi label="Dispatch lines" value={fmtNum(counts.dispatch, 0)} />
            <Kpi label="Dispatched MT (legacy)" value={fmtNum(counts.dispatch_mt ?? 0, 3)} />
            <Kpi label="Job cards" value={fmtNum(counts.cards, 0)} />
            <Kpi label="JW opening lines (prov.)" value={fmtNum(counts.ob, 0)} />
          </div>
          <div className="flex flex-wrap gap-1 border-b border-slate-200">
            {views.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => setTab(v.key)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === v.key ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {v.label}
              </button>
            ))}
          </div>
          <LegacyHistoryTable key={tab} viewKey={tab} isAdmin={isAdmin} orderId={orderId} />
        </>
      )}
    </div>
  );
}
