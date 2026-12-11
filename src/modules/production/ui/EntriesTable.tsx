'use client';

import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import type { DataColumn } from '@/components/data-table/types';
import { deleteEntryAction, listEntriesAction, listEntriesFacetAction } from '@/app/actions/production';
import { entryColumns, type EntriesMeta, type EntryRow } from '../columns';
import { EntryForm } from './EntryForm';
import { AutoEntryForm } from './AutoEntryForm';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';

/** Daily production entries, for one order (orderId) or across all orders. */
export function EntriesTable({ orderId, role, onChanged }: { orderId?: number; role: string; onChanged?: () => void }) {
  const canEdit = can(role, 'productionEntry.edit'); // shop floor only, never office (05-12-2026)
  const [adding, setAdding] = useState<false | 'auto' | 'mark'>(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const scope = useMemo(() => (orderId ? { orderId: String(orderId) } : undefined), [orderId]);

  const changed = () => {
    setReload((n) => n + 1);
    onChanged?.();
  };

  const columns = useMemo(() => {
    const cols: DataColumn<EntryRow>[] = entryColumns(!orderId).map((c) =>
      c.key === 'poNumber'
        ? { ...c, render: (r: EntryRow) => <a className="font-semibold text-blue-700 hover:underline" href={factoryOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</a> }
        : c.key === 'autoMapped'
          ? {
              ...c,
              render: (r: EntryRow) =>
                r.autoMapped === 'Auto-mapped' ? (
                  <span title={`Mapped from production entry #${r.logId} (machine + section + cut length); order, mark and weight are read-only – changes are in the audit log`} className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-800">
                    Auto-mapped
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">Manual</span>
                ),
            }
          : c,
    );
    if (isAdminRole(role)) {
      cols.push({
        key: '_delete',
        label: '',
        kind: 'text',
        width: 50,
        render: (r) => (
          <button
            type="button"
            aria-label="Delete entry"
            className="rounded p-1 text-slate-400 hover:text-rose-600"
            onClick={async (e) => {
              e.stopPropagation();
              if (!window.confirm(`Delete ${r.pieces} pcs of ${r.markNo} on ${r.machineCode} (${r.entryDate})? It stays in the audit log.`)) return;
              const res = await deleteEntryAction(r.id);
              if (res.success) changed();
              else setNotice({ tone: 'red', text: res.error });
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        ),
      });
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, role]);

  return (
    <div className="flex flex-col gap-3">
      {notice && (
        <div role="status" className={`rounded-lg border px-3 py-2 text-xs font-semibold ${notice.tone === 'red' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          {notice.text}
        </div>
      )}
      <ServerTable<EntryRow, EntriesMeta>
        tableId={`production:${orderId ?? 'all'}`}
        columns={columns}
        rowId={(r) => String(r.id)}
        scope={scope}
        reloadToken={reload}
        fetchPage={listEntriesAction}
        fetchFacet={listEntriesFacetAction}
        searchPlaceholder="Search mark, machine, operator, WO no."
        header={({ meta, total }) => (
          <div className="flex flex-wrap gap-3">
            <Kpi label="Entries" value={fmtNum(total, 0)} />
            <Kpi label="Pieces (filtered)" value={fmtNum(meta?.pieces, 0)} />
            <Kpi label="Pieces today" value={fmtNum(meta?.piecesToday, 0)} tone="green" />
            <Kpi label="MT cut (filtered)" value={fmtNum((meta?.cutKg ?? 0) / 1000, 3)} />
          </div>
        )}
        toolbar={
          canEdit ? (
            <div className="flex gap-2">
              <Button onClick={() => setAdding('auto')}>
                <Plus /> Add production
              </Button>
              <Button variant="outline" onClick={() => setAdding('mark')} title="Older entry by mark no (operations outside the plan)">
                By mark
              </Button>
            </div>
          ) : (
            <span className="text-xs text-slate-500">Sign in to add production</span>
          )
        }
      />
      {adding === 'auto' && (
        <AutoEntryForm
          orderId={orderId}
          role={role}
          onClose={() => setAdding(false)}
          onSaved={(text) => {
            setAdding(false);
            setNotice({ tone: 'green', text });
            changed();
          }}
        />
      )}
      {adding === 'mark' && (
        <EntryForm
          orderId={orderId}
          onClose={() => setAdding(false)}
          onSaved={(text) => {
            setAdding(false);
            setNotice({ tone: 'green', text });
            changed();
          }}
        />
      )}
    </div>
  );
}
