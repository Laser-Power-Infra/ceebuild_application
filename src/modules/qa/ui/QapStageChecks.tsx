'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls } from '@/components/Modal';
import { getOrderQapParamsAction, listInstrumentsAction } from '@/app/actions/qa';
import { can } from '@/lib/auth/permissions';
import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
import { limitLabel } from '@/lib/qa/qapParams';
import { QAP_WORK_STAGE_LABEL, lineStatus, linesForStage, stageSummary, type QapCheckState, type QapWorkStage } from '@/lib/qa/qapStage';
import type { OrderParamsView } from '@/modules/qap/server/params';
import { RecordModal, type Instrument, type Line } from './QapParamsPanel';

const STATE_LABEL: Record<QapCheckState, string> = { PENDING: 'Pending', OK: 'OK', OUT_OF_LIMIT: 'Out of limit (NCR)' };
const STATE_CLS: Record<QapCheckState, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  OK: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  OUT_OF_LIMIT: 'bg-rose-50 text-rose-800 border-rose-200',
};

export interface StageLot {
  lotType: QaLotType;
  id: number;
}

/**
 * QAP checks at the point of work (RM inward, production / fab lot, galvanising receive): only the
 * order's QAP lines of that stage, their status on the lot in hand (pending / OK / out of limit) and the
 * QA tab's entry form pre-filled with the lot. Same server actions as the QA tab (limits -> NCR F-10).
 * `button` = a "QAP checks" button opening the panel in a modal (table rows); else the panel inline.
 */
export function QapStageChecks({ orderId, stage, role, lots = [], button = false, title }: { orderId: number; stage: QapWorkStage; role: string; lots?: StageLot[]; button?: boolean; title?: string }) {
  const [open, setOpen] = useState(!button);
  if (button)
    return (
      <>
        <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 underline" onClick={() => setOpen(true)}>
          <ClipboardCheck className="h-3.5 w-3.5" /> QAP checks
        </button>
        {open && (
          <Modal title={title ?? `QAP checks – ${QAP_WORK_STAGE_LABEL[stage]}`} onClose={() => setOpen(false)} wide>
            <Panel orderId={orderId} stage={stage} role={role} lots={lots} />
          </Modal>
        )}
      </>
    );
  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <p className="px-4 pt-3 text-sm font-bold text-slate-700">{title ?? `QAP checks – ${QAP_WORK_STAGE_LABEL[stage]}`}</p>
      <Panel orderId={orderId} stage={stage} role={role} lots={lots} />
    </div>
  );
}

function Panel({ orderId, stage, role, lots }: { orderId: number; stage: QapWorkStage; role: string; lots: StageLot[] }) {
  const canEdit = can(role, 'qa.edit');
  const [view, setView] = useState<OrderParamsView | null>(null);
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [error, setError] = useState('');
  const [lotKey, setLotKey] = useState(lots[0] ? `${lots[0].lotType}:${lots[0].id}` : '');
  const [recording, setRecording] = useState<Line | null>(null);

  const load = useCallback(async () => {
    const r = await getOrderQapParamsAction(orderId);
    if (!r.success) return setError(r.error);
    setView(r.data);
  }, [orderId]);
  useEffect(() => {
    void load();
    void listInstrumentsAction().then((r) => {
      if (r.success) setInstruments(r.data.map((i) => ({ instrumentNo: i.instrumentNo, name: i.name, dueDate: i.dueDate, active: i.active })));
    });
  }, [load]);

  const lot = useMemo(() => {
    if (!view || !lotKey) return null;
    const [t, id] = lotKey.split(':');
    const o = view.lotOptions.find((x) => x.lotType === t && x.id === Number(id));
    return { lotType: t as QaLotType, id: Number(id), label: o?.label ?? `${LOT_TYPE_LABEL[t as QaLotType] ?? t} #${id}`, marks: o?.marks ?? [] };
  }, [view, lotKey]);

  const rows = useMemo(() => {
    if (!view) return [];
    return linesForStage(view.lines, stage).map((l) => ({ line: l, st: lineStatus(l, view.counters, view.events, lot) }));
  }, [view, stage, lot]);

  if (!view) return <p className="px-4 py-3 text-sm text-slate-500">{error || 'Loading QAP checks...'}</p>;
  if (!view.set) return <p className="px-4 py-3 text-sm text-slate-600">This order has no QAP parameter set yet – load it on the order&apos;s QA tab (Quality → QAP parameters).</p>;
  if (!rows.length) return <p className="px-4 py-3 text-sm text-slate-600">No QAP line of this stage in {view.set.qapNo} Rev {view.set.rev}.</p>;
  const sum = stageSummary(rows.map((r) => r.st));

  return (
    <div className="space-y-2 px-4 pb-3 pt-1 text-sm">
      <FormError error={error} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500">{view.set.qapNo} Rev {view.set.rev}</span>
        {(['PENDING', 'OUT_OF_LIMIT', 'OK'] as const).map((s) => (
          <span key={s} className={`rounded border px-2 py-0.5 font-semibold ${STATE_CLS[s]}`}>{STATE_LABEL[s]}: {sum[s]}</span>
        ))}
        {lots.length > 1 && (
          <select className={`${fieldCls} h-8 max-w-sm py-1`} value={lotKey} onChange={(e) => setLotKey(e.target.value)} aria-label="Lot">
            {lots.map((l) => {
              const o = view.lotOptions.find((x) => x.lotType === l.lotType && x.id === l.id);
              return <option key={`${l.lotType}:${l.id}`} value={`${l.lotType}:${l.id}`}>{o?.label ?? `${LOT_TYPE_LABEL[l.lotType]} #${l.id}`}</option>;
            })}
          </select>
        )}
        {lots.length === 1 && lot && <span className="text-slate-600">Lot: <b>{lot.label}</b></span>}
        {!lots.length && <span className="text-slate-600">Whole order (record against the lot or the order with the mark)</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead className="text-left text-xs text-slate-500">
            <tr>{['Sl.', 'Component / characteristic', 'Parameters (limit / rule)', 'Against', 'Done / required', 'Status', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(({ line: l, st }) => (
              <tr key={l.sl} className={`border-t border-slate-100 align-top ${l.cRole === 'H' ? 'bg-amber-50/50' : ''}`}>
                <td className="px-2 py-1.5 font-semibold">{l.sl}</td>
                <td className="px-2 py-1.5 text-xs"><b>{l.component}</b><div className="text-slate-500">{l.characteristic}</div></td>
                <td className="px-2 py-1.5 text-xs text-slate-600">
                  {l.params.slice(0, 6).map((p) => (
                    <div key={p.code}>{p.name}{p.unit ? ` (${p.unit})` : ''}{limitLabel(p) ? <span className="text-slate-400"> · {limitLabel(p)}</span> : null}</div>
                  ))}
                  {l.params.length > 6 && <div className="text-slate-400">+{l.params.length - 6} more</div>}
                </td>
                <td className="px-2 py-1.5 text-xs">{LOT_TYPE_LABEL[l.lotType as QaLotType] ?? l.lotType}</td>
                <td className="px-2 py-1.5 text-xs">{st.required !== null ? `${st.done} / ${st.required}` : `${st.records} record${st.records === 1 ? '' : 's'}`}</td>
                <td className="px-2 py-1.5"><span className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${STATE_CLS[st.state]}`}>{STATE_LABEL[st.state]}{st.failed ? ` ×${st.failed}` : ''}</span></td>
                <td className="px-2 py-1.5 text-right">
                  {canEdit && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setRecording(l)}>
                      <ClipboardCheck className="mr-1 h-3.5 w-3.5" /> Record
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!canEdit && <p className="text-xs text-slate-500">Read only – QAP records are entered by QA (qa.edit).</p>}
      {recording && (
        <RecordModal
          orderId={orderId}
          line={recording}
          lotOptions={view.lotOptions}
          instruments={instruments}
          isAdmin={isAdminRole(role)}
          initial={lot && recording.lotType === lot.lotType ? { lotType: lot.lotType, lotId: lot.id } : null}
          onClose={() => setRecording(null)}
          onSaved={async () => {
            setRecording(null);
            await load();
          }}
        />
      )}
    </div>
  );
}
