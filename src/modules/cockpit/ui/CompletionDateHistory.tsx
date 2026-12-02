'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { can } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { deleteRevisedDateAction, orderCompletionAction, recordRevisedDateAction } from '@/app/actions/completionDates';
import type { CompletionLotView, OrderCompletionView } from '../server/completionHistory';

const dmy = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
const TONE: Record<string, string> = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-slate-500' };
const DAY = 86400000;
const t = (s: string) => new Date(`${s}T00:00:00Z`).getTime();

/** Small step chart of the expected date per snapshot (y) over the snapshot date (x), due date dashed. */
function ShiftChart({ lot }: { lot: CompletionLotView }) {
  const pts = lot.shifts;
  if (pts.length < 2) return null;
  const W = 280;
  const H = 70;
  const xs = pts.map((p) => t(p.snapDate));
  const ys = [...pts.map((p) => t(p.forecastDate)), ...(lot.due ? [t(lot.due)] : [])];
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys) - DAY, Math.max(...ys) + DAY];
  const X = (v: number) => 4 + ((v - x0) / Math.max(DAY, x1 - x0)) * (W - 8);
  const Y = (v: number) => H - 4 - ((v - y0) / Math.max(DAY, y1 - y0)) * (H - 8);
  let d = '';
  pts.forEach((p, i) => {
    const x = X(t(p.snapDate));
    const y = Y(t(p.forecastDate));
    d += i === 0 ? `M${x},${y}` : `H${x}V${y}`;
  });
  d += `H${W - 4}`;
  return (
    <svg width={W} height={H} className="shrink-0" role="img" aria-label="Shift of the expected completion date over time">
      {lot.due && <line x1={4} x2={W - 4} y1={Y(t(lot.due))} y2={Y(t(lot.due))} stroke="#94a3b8" strokeDasharray="4 3" />}
      <path d={d} fill="none" stroke="#2563eb" strokeWidth={2} />
      {pts.map((p) => (
        <circle key={p.snapDate} cx={X(t(p.snapDate))} cy={Y(t(p.forecastDate))} r={2.5} fill="#2563eb">
          <title>{`${dmy(p.snapDate)}: expected ${dmy(p.forecastDate)}`}</title>
        </circle>
      ))}
    </svg>
  );
}

/**
 * Order Overview (GAPS_m14 WP1): expected completion date per lot with its shift over time (daily
 * snapshots) and the revised dates told to the client. Recording one closes the cockpit action
 * "inform client of revised date" while it covers the forecast.
 */
export function CompletionDateHistory({ orderId, role }: { orderId: number; role: string }) {
  const canEdit = can(role, 'orders.edit');
  const [view, setView] = useState<OrderCompletionView | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<CompletionLotView | null>(null);

  const load = useCallback(() => {
    void orderCompletionAction(orderId).then((r) => (r.success ? setView(r.data) : setError(r.error)));
  }, [orderId]);
  useEffect(load, [load]);

  if (!view) return error ? <p className="text-xs text-red-700">{error}</p> : null;
  if (!view.lots.length && !view.revised.length) return null;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Expected completion date – history</h2>
      {view.lots.map((l) => (
        <div key={l.lotKey} className="flex flex-col gap-2 border-t border-slate-100 pt-2 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <b className="text-slate-800">{l.lot}</b>
            <span>
              Expected <b className={TONE[l.status] ?? ''}>{dmy(l.forecast)}</b> · due {dmy(l.due)}
              {l.slipDays !== null && l.slipDays > 0 ? ` · ${l.slipDays} d late` : ''}
              {l.stage ? ` · ${l.stage}` : ''}
            </span>
            {l.told && <span className="text-slate-600">Told to client: {dmy(l.told)}</span>}
            {l.informOpen && <span className="font-semibold text-red-700">Inform client of revised date</span>}
            {canEdit && (
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAdding(l)}>
                <Plus /> Revised date told to client
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-4">
            <ShiftChart lot={l} />
            <table className="text-xs">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="pr-3 font-medium">On</th>
                  <th className="pr-3 font-medium">Expected</th>
                  <th className="pr-3 font-medium">Shift</th>
                  <th className="pr-3 font-medium">Slip</th>
                  <th className="font-medium">Stage</th>
                </tr>
              </thead>
              <tbody>
                {[...l.shifts].reverse().map((p) => (
                  <tr key={p.snapDate}>
                    <td className="pr-3">{dmy(p.snapDate)}</td>
                    <td className="pr-3">{dmy(p.forecastDate)}</td>
                    <td className={`pr-3 ${p.shiftDays && p.shiftDays > 0 ? 'text-red-700' : p.shiftDays && p.shiftDays < 0 ? 'text-emerald-700' : ''}`}>
                      {p.shiftDays === null ? '–' : p.shiftDays > 0 ? `+${p.shiftDays} d` : `${p.shiftDays} d`}
                    </td>
                    <td className="pr-3">{p.slipDays === null ? '–' : `${p.slipDays} d`}</td>
                    <td>{p.stage ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {view.revised.length > 0 && (
        <div className="border-t border-slate-100 pt-2">
          <h3 className="mb-1 text-xs font-semibold text-slate-700">Revised dates given to the client</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="pr-3 font-medium">Lot</th>
                <th className="pr-3 font-medium">Revised date</th>
                <th className="pr-3 font-medium">Informed on</th>
                <th className="pr-3 font-medium">Forecast / due then</th>
                <th className="pr-3 font-medium">Ref mail</th>
                <th className="pr-3 font-medium">Told to</th>
                <th className="pr-3 font-medium">By</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {view.revised.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="pr-3">{r.lotLabel ?? r.lotKey}</td>
                  <td className="pr-3 font-semibold">{dmy(r.revisedDate)}</td>
                  <td className="pr-3">{dmy(r.informedOn)}</td>
                  <td className="pr-3">
                    {dmy(r.forecastAtTime)} / {dmy(r.dueAtTime)}
                  </td>
                  <td className="max-w-[16rem] break-words pr-3">
                    {r.refMail && /^https?:\/\//.test(r.refMail) ? (
                      <a className="text-blue-700 underline" href={r.refMail} target="_blank" rel="noreferrer">
                        mail
                      </a>
                    ) : (
                      (r.refMail ?? '–')
                    )}
                    {r.remarks ? <div className="text-slate-500">{r.remarks}</div> : null}
                  </td>
                  <td className="pr-3">{r.toldTo ?? '–'}</td>
                  <td className="pr-3">{r.toldByName}</td>
                  <td>
                    {canEdit && (
                      <button
                        type="button"
                        aria-label="Remove entry"
                        className="text-slate-400 hover:text-red-700"
                        onClick={async () => {
                          const reason = window.prompt('Reason for removing this entry?');
                          if (!reason) return;
                          const res = await deleteRevisedDateAction(r.id, reason);
                          if (!res.success) return setError(res.error);
                          load();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormError error={error} />
      {adding && (
        <RevisedDateDialog
          orderId={orderId}
          lot={adding}
          today={view.today}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            load();
          }}
        />
      )}
    </section>
  );
}

function RevisedDateDialog({ orderId, lot, today, onClose, onSaved }: { orderId: number; lot: CompletionLotView; today: string; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({ revisedDate: lot.forecast > today ? lot.forecast : '', informedOn: today, refMail: '', toldTo: '', remarks: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const f = (k: keyof typeof d, label: string, type = 'text', help?: string) => (
    <div>
      <label className={labelCls} htmlFor={`rd-${k}`}>{label}</label>
      <input id={`rd-${k}`} type={type} className={fieldCls} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
      {help && <p className="mt-1 text-[11px] text-slate-500">{help}</p>}
    </div>
  );
  return (
    <Modal title={`Revised date told to client – ${lot.lot}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          setError('');
          const r = await recordRevisedDateAction(orderId, { ...d, lotKey: lot.lotKey, lotLabel: lot.lot });
          setSaving(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <p className="text-xs text-slate-600">
          Expected {dmy(lot.forecast)} · due {dmy(lot.due)}. Recording the date closes the cockpit action until the forecast moves past it.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {f('revisedDate', 'Revised date given to the client', 'date')}
          {f('informedOn', 'Informed on', 'date')}
        </div>
        {f('refMail', 'Ref mail', 'text', 'Gmail link or subject / date of the mail to the client.')}
        {f('toldTo', 'Told to (client contact)')}
        {f('remarks', 'Remarks')}
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
