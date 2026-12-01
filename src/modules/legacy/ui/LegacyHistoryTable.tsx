'use client';

import { useMemo, useState } from 'react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { FormError } from '@/components/Modal';
import type { DataColumn } from '@/components/data-table/types';
import { listLegacyHistoryAction, listLegacyHistoryFacetAction, updateOpeningBalanceAction } from '@/app/actions/legacy';
import { histView, JW_OPENING_STATUSES } from '../historyViews';

type Row = Record<string, string | number | null>;

/** One legacy history view (read-only; the opening balance status / remarks are editable by an Admin). */
export function LegacyHistoryTable({ viewKey, isAdmin, orderId }: { viewKey: string; isAdmin: boolean; orderId?: number }) {
  const v = histView(viewKey)!;
  const [error, setError] = useState('');
  const editable = viewKey === 'jwOpening' && isAdmin;
  const columns = useMemo<DataColumn<Row>[]>(
    () =>
      v.cols.map((c) => {
        const col: DataColumn<Row> = { key: c.key, label: c.label, kind: c.kind, width: c.width, filter: c.filter, sortable: true, align: c.kind === 'number' ? 'right' : undefined };
        if (c.key === 'cardLink')
          col.render = (r) =>
            r.cardLink ? (
              <a href={String(r.cardLink)} target="_blank" rel="noreferrer" className="text-sky-700 underline">
                Job card
              </a>
            ) : null;
        if (editable && c.key === 'status') Object.assign(col, { edit: 'select', options: JW_OPENING_STATUSES, canEdit: () => true });
        if (editable && c.key === 'remarks') Object.assign(col, { edit: 'text', canEdit: () => true });
        return col;
      }),
    [v, editable],
  );
  const scope = useMemo(() => (orderId ? { orderId: String(orderId) } : undefined), [orderId]);
  return (
    <div className="flex flex-col gap-2">
      <FormError error={error} />
      <ServerTable<Row>
        tableId={`legacyHist_${viewKey}${orderId ? '_order' : ''}`}
        columns={columns}
        rowId={(r) => String(r._id)}
        scope={scope}
        fetchPage={(q) => listLegacyHistoryAction(viewKey, q)}
        fetchFacet={(key, q) => listLegacyHistoryFacetAction(viewKey, key, q)}
        searchPlaceholder="Search"
        onEdit={
          editable
            ? async (row, column, value) => {
                const r = await updateOpeningBalanceAction(row._id, column.key, value);
                if (!r.success) {
                  setError(r.error);
                  return false;
                }
                setError('');
                return true;
              }
            : undefined
        }
        header={({ total }) => (
          <div className="flex flex-wrap items-center gap-3">
            <Kpi label="Rows (filtered)" value={fmtNum(total, 0)} />
            <span className="max-w-4xl text-xs text-slate-500">{v.note}</span>
          </div>
        )}
      />
    </div>
  );
}
