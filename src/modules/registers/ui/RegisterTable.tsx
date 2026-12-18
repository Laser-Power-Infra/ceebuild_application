'use client';

import { isAdminRole } from '@/lib/auth/session';
import { BomChip } from '@/components/BomChip';
import { canEditRegister } from '@/lib/auth/permissions';
import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ServerTable, Kpi, fmtNum } from '@/components/ServerTable';
import { Button } from '@/components/ui/button';
import type { DataColumn } from '@/components/data-table/types';
import { deleteRegisterEntryAction, listRegisterAction, listRegisterFacetAction, updateSecurityStatusAction } from '@/app/actions/registers';
import { REGISTER_KPIS, REGISTER_LABELS, registerColumns, type RegisterKey, type RegisterRow } from '../columns';
import { RegisterForm } from './RegisterForm';
import { CopiesCell } from './CopyUpload';
import { KantaRecordCell } from '@/modules/factory/ui/KantaSlips';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/** Cross-order columns that name the client (rule 241): not on the factory / QC registers. */
const PARTY_COLS = new Set(['client', 'state', 'projectRef']);

/**
 * One register as a server-paged table: per order (orderId) or across all orders. `factory` (Quality registers – stage
 * inspection and galvanising, rule 241 Puja 11-12-2026): the order by its works order no. (WO-<id>, link to its QC view),
 * no client / state / project columns; the inspection / DI / dispatch registers keep the party.
 */
export function RegisterTable({ register, orderId, role, onChanged, factory = false }: { register: RegisterKey; orderId?: number; role: string; onChanged?: () => void; factory?: boolean }) {
  const canEdit = canEditRegister(role, register);
  const [adding, setAdding] = useState(false);
  // DI edit (Puja 18-12-2026): the row being edited.
  const [editing, setEditing] = useState<{ id: number; orderId: number } | null>(null);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'red' | 'amber'; text: string } | null>(null);

  const scope = useMemo(() => ({ register, ...(orderId ? { orderId: String(orderId) } : {}) }), [register, orderId]);
  const changed = () => {
    setReload((n) => n + 1);
    onChanged?.();
  };

  const columns = useMemo(() => {
    const cols: DataColumn<RegisterRow>[] = registerColumns(register, !orderId)
      .filter((c) => !(factory && PARTY_COLS.has(c.key)))
      .map((c) =>
        c.key === 'poNumber'
          ? factory
            ? {
                ...c,
                label: 'Order (WO no.)',
                filter: false,
                render: (r: RegisterRow) => (
                  <span className="flex flex-col items-start gap-0.5">
                    <a className="font-bold text-blue-700 hover:underline" href={`/factory/qc?order=${r.orderId}`}>{worksOrderNo(r.orderId)}</a>
                    <BomChip orderId={r.orderId} />
                  </span>
                ),
              }
            : {
                ...c,
                // Puja 10-12-2026: BOM status + link under the PO on every register line (dispatch, DI, inspection, galvanising …).
                render: (r: RegisterRow) => (
                  <span className="flex flex-col items-start gap-0.5">
                    <a className="font-bold text-blue-700 hover:underline" /* party-ok: office / inspection / dispatch registers */ href={`/orders/${r.orderId}`}>{r.poNumber}</a>
                    <BomChip orderId={r.orderId} />
                  </span>
                ),
              }
          : c,
      );
    if (register === 'dispatch' || register === 'invoice' || register === 'galv') {
      // Invoice / dispatch / galvanising challan copies (user 05-12-2026): open, or attach one (OCR read kept on the copy).
      cols.push({ key: '_copies', label: 'Copies', kind: 'text', width: 130, render: (r) => <CopiesCell register={register} entryId={r.id} canAttach={canEdit} /> });
    }
    if (register === 'dispatch' || register === 'galv') {
      // Rule 218 (Puja 10-12-2026): the entry's kanta slips (empty / loaded vehicle) next to its copies / loading photo; attach later.
      cols.push({
        key: '_kanta',
        label: 'Kanta slips',
        kind: 'text',
        width: 170,
        render: (r) =>
          register === 'dispatch' ? (
            <KantaRecordCell stage="DISPATCH" refKind="DISPATCH" refId={r.id} canEdit={canEdit} title="Kanta slips – dispatch" />
          ) : (
            <KantaRecordCell stage={r.direction === 'IN' ? 'GALV_IN' : 'GALV_OUT'} refKind="GALV_CHALLAN" refId={r.id} canEdit={canEdit} title={`Kanta slips – challan ${r.challanNo ?? ''}`} />
          ),
      });
    }
    if (register === 'dispatch' || register === 'invoice') {
      cols.push({ key: '_trace', label: 'Trace', kind: 'text', width: 90, render: (r) => <a className="text-xs font-semibold text-blue-700 hover:underline" href={`/execution/order-trace?order=${r.orderId}`} onClick={(e) => e.stopPropagation()}>BOM → dispatch</a> });
    }
    if (register === 'dispatch') {
      // QA dossier per consignment (one PDF: QAP, TC / NABL, records, closed NCRs, galvanizing, final, DCC).
      cols.push({
        key: '_dossier',
        label: 'QA dossier',
        kind: 'text',
        width: 110,
        render: (r) => (
          <a className="text-xs font-semibold text-blue-700 hover:underline" href={`/api/qa/dossier?dispatch=${r.id}`} onClick={(e) => e.stopPropagation()}>
            Download PDF
          </a>
        ),
      });
    }
    if (register === 'di' && canEdit) {
      cols.push({
        key: '_edit',
        label: '',
        kind: 'text',
        width: 50,
        render: (r) => (
          <button type="button" aria-label="Edit DI" title="Edit DI" className="rounded p-1 text-slate-400 hover:text-blue-700" onClick={(e) => { e.stopPropagation(); setEditing({ id: r.id, orderId: r.orderId }); }}>
            <Pencil className="h-4 w-4" />
          </button>
        ),
      });
    }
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
              if (!window.confirm('Delete this entry? It stays in the audit log.')) return;
              const res = await deleteRegisterEntryAction(register, r.id);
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
  }, [register, orderId, role, canEdit, factory]);

  return (
    <div className="flex flex-col gap-3">
      {notice && (
        <div role="alert" className={`rounded-lg border px-3 py-2 text-xs font-bold ${notice.tone === 'red' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
          {notice.text}
        </div>
      )}
      <ServerTable<RegisterRow, Record<string, number>>
        tableId={`register:${register}:${orderId ?? 'all'}`}
        columns={columns}
        rowId={(r) => String(r.id)}
        scope={scope}
        reloadToken={reload}
        fetchPage={listRegisterAction}
        fetchFacet={listRegisterFacetAction}
        onEdit={
          register === 'security' && canEdit
            ? async (row, column, value) => {
                if (column.key !== 'status') return false;
                const res = await updateSecurityStatusAction(row.id, value);
                if (!res.success) setNotice({ tone: 'red', text: res.error });
                else onChanged?.();
                return res.success;
              }
            : undefined
        }
        searchPlaceholder={`Search ${REGISTER_LABELS[register].toLowerCase()}`}
        header={({ meta, total }) => (
          <div className="flex flex-wrap gap-3">
            <Kpi label="Entries" value={fmtNum(total, 0)} />
            {REGISTER_KPIS[register].map((k) => (
              <Kpi key={k.key} label={k.label} value={fmtNum(meta?.[k.key], k.digits ?? 2)} tone={k.tone} />
            ))}
          </div>
        )}
        toolbar={
          orderId && canEdit ? (
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add {REGISTER_LABELS[register]} entry
            </Button>
          ) : orderId ? (
            <span className="text-xs text-slate-500">Sign in to add entries</span>
          ) : (
            <span className="text-xs text-slate-500">Add entries from an order&apos;s page</span>
          )
        }
      />
      {editing && (
        <RegisterForm
          register={register}
          orderId={editing.orderId}
          editId={editing.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            changed();
          }}
        />
      )}
      {adding && orderId && (
        <RegisterForm
          register={register}
          orderId={orderId}
          onClose={() => setAdding(false)}
          onSaved={(warning) => {
            setAdding(false);
            setNotice(warning ? { tone: 'amber', text: warning } : null);
            changed();
          }}
        />
      )}
    </div>
  );
}
