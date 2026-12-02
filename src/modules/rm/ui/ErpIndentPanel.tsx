'use client';

import { useCallback, useEffect, useState } from 'react';
import { erpIndentProgressAction, setErpIndentNoAction } from '@/app/actions/rm';
import { ERP_STATUS_LABEL, type ErpLineStatus } from '@/lib/rm/erpLink';
import type { ErpIndentProgress } from '../server/erpLink';
import { Badge, Card, type Tone } from './parts';

const TONE: Record<ErpLineStatus, Tone> = { PO_PENDING: 'red', PART_PO: 'amber', GRN_PENDING: 'amber', PART_GRN: 'blue', RECEIVED: 'green' };
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
const th = 'border-b border-slate-200 px-2 py-1 text-left text-[11px] font-semibold uppercase text-slate-600';
const td = 'border-b border-slate-100 px-2 py-1 text-xs text-slate-800';

/** Issued indent ↔ ERP (Lighthouse) indent CIND no.: PO / GRN progress per ERP line (Puja 01-12-2026). */
export function ErpIndentPanel({ indentId, canEdit }: { indentId: number; canEdit: boolean }) {
  const [p, setP] = useState<ErpIndentProgress | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await erpIndentProgressAction(indentId);
    if (r.success) {
      setP(r.data);
      setValue(r.data.erpIndentNo ?? '');
    } else setError(r.error);
  }, [indentId]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    setError('');
    const r = await setErpIndentNoAction(indentId, value);
    setBusy(false);
    if (!r.success) setError(r.error);
    await load();
  };

  return (
    <Card title="ERP indent (Lighthouse) – PO / GRN progress">
      <div className="flex flex-wrap items-center gap-2 p-3 text-xs">
        <span className="font-semibold text-slate-700">ERP indent no. (CIND)</span>
        {canEdit ? (
          <>
            <input className="rounded border border-slate-300 px-2 py-1 text-xs" placeholder="CIND89/25-26" value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="button" disabled={busy} className="rounded bg-blue-700 px-2 py-1 font-semibold text-white disabled:opacity-50" onClick={() => void save()}>
              Save
            </button>
          </>
        ) : (
          <span>{p?.erpIndentNo ?? '–'}</span>
        )}
        {error && <span className="text-rose-700">{error}</span>}
        {p?.erpIndentNo && !p.found && <span className="text-amber-800">No ERP lines for {p.erpIndentNo} yet (Power BI feed).</span>}
      </div>
      {p && p.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr>
                <th className={th}>ERP item</th>
                <th className={th}>Our sections</th>
                <th className={`${th} text-right`}>Indent kg (app)</th>
                <th className={`${th} text-right`}>ERP qty</th>
                <th className={`${th} text-right`}>PO qty</th>
                <th className={`${th} text-right`}>Balance to PO</th>
                <th className={`${th} text-right`}>GRN qty</th>
                <th className={`${th} text-right`}>Balance to GRN</th>
                <th className={th}>Required</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((r, i) => (
                <tr key={i} className={r.overdue ? 'bg-rose-50' : ''}>
                  <td className={td}>
                    {r.item}
                    {r.poNos.length > 0 && <div className="text-[10px] text-slate-500">{r.poNos.join(', ')}</div>}
                  </td>
                  <td className={td}>{r.sections.join(', ') || '–'}</td>
                  <td className={`${td} text-right`}>{num(r.rmKg)}</td>
                  <td className={`${td} text-right`}>
                    {num(r.erpQty)} {r.uom ?? ''}
                  </td>
                  <td className={`${td} text-right`}>{num(r.poQty)}</td>
                  <td className={`${td} text-right font-semibold`}>{num(r.balToPo)}</td>
                  <td className={`${td} text-right`}>{num(r.grnQty)}</td>
                  <td className={`${td} text-right font-semibold`}>{num(r.balToGrn)}</td>
                  <td className={`${td} ${r.overdue ? 'font-bold text-rose-800' : ''}`}>{fmt(r.requireDate)}</td>
                  <td className={td}>
                    <Badge tone={TONE[r.status]}>{ERP_STATUS_LABEL[r.status]}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
