'use client';

import { useEffect, useState } from 'react';
import { Plus, Shuffle, X } from 'lucide-react';
import { fmtNum } from '@/components/ServerTable';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { hasAnyRole } from '@/lib/auth/session';
import { lotAllocationOptionsAction, reallocateLotAction, resetLotAllocationAction } from '@/app/actions/rm';
import { ALLOC_BASIS_LABELS, type LotAllocShare } from '../columns';
import { Badge, type Tone } from './parts';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';

// "Allocated to" per received lot (Puja 06-12-2026): order (PO no.), bars, kg, basis; Re-allocate = bars per order + Free.

const BASIS_TONE: Record<string, Tone> = { INDENT: 'green', PRIORITY: 'blue', MANUAL: 'amber', FREE: 'slate', COUNTED: 'green' };

/** Admin / Factory may re-allocate a lot. */
export const canReallocate = (role: string | null | undefined) => hasAnyRole(role, ['Admin', 'Production']);

/**
 * `factory` (rule 241, Puja 11-12-2026): on a factory screen – or the order page of a Factory / QC login – the order is
 * its works order no. (WO-29) and the link opens its factory side; the office order page keeps the PO no.
 */
export function AllocatedTo({ allocations, factory = false }: { allocations: LotAllocShare[] | undefined; factory?: boolean }) {
  if (!allocations?.length) return <span className="text-xs text-slate-400">–</span>;
  return (
    <span className="flex flex-col gap-0.5 text-xs">
      {allocations.map((a, i) => (
        <span key={`${a.orderId ?? 'F'}-${a.basis}-${i}`} className="whitespace-nowrap">
          {a.orderId ? (
            <a href={factory ? factoryOrderHref(a.orderId) : `/orders/${a.orderId}`} className="font-semibold text-blue-700 hover:underline">
              {factory ? worksOrderNo(a.orderId) : a.poNumber /* party-ok: office order page only (factory = WO no.) */}
            </a>
          ) : (
            <strong>Free stock</strong>
          )}
          {` · ${fmtNum(a.bars, 0)} bars · ${fmtNum(a.kg, 0)} kg `}
          <Badge tone={BASIS_TONE[a.basis] ?? 'slate'}>{ALLOC_BASIS_LABELS[a.basis] ?? a.basis}</Badge>
        </span>
      ))}
    </span>
  );
}

type Opts = { lotId: number; sectionKey: string; lengthMm: number; bars: number; kgPerBar: number; current: LotAllocShare[]; orders: { id: number; poNumber: string; client: string | null }[] };
type Draft = { orderId: string; bars: string };

export function ReallocateButton({ lotId, label, onDone, factory = false }: { lotId: number; label: string; onDone: () => void; factory?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="inline-flex items-center gap-1 rounded px-1 text-[11px] font-semibold text-blue-700 hover:underline" onClick={() => setOpen(true)}>
        <Shuffle className="h-3 w-3" /> Re-allocate
      </button>
      {open && (
        <ReallocateModal
          lotId={lotId}
          label={label}
          factory={factory}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onDone();
          }}
        />
      )}
    </>
  );
}

function ReallocateModal({ lotId, label, factory, onClose, onSaved }: { lotId: number; label: string; factory: boolean; onClose: () => void; onSaved: () => void }) {
  const [opts, setOpts] = useState<Opts | null>(null);
  const [rows, setRows] = useState<Draft[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    void lotAllocationOptionsAction(lotId).then((r) => {
      if (!r.success) return setError(r.error);
      setOpts(r.data);
      const cur = new Map<string, number>();
      for (const c of r.data.current) cur.set(c.orderId === null ? 'FREE' : String(c.orderId), (cur.get(c.orderId === null ? 'FREE' : String(c.orderId)) ?? 0) + c.bars);
      if (!cur.has('FREE')) cur.set('FREE', 0);
      setRows([...cur].map(([orderId, bars]) => ({ orderId, bars: String(bars) })));
    });
  }, [lotId]);

  const total = rows.reduce((a, r) => a + (Number(r.bars) || 0), 0);
  const kgb = opts?.kgPerBar ?? 0;
  const set = (i: number, k: keyof Draft, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const used = new Set(rows.map((r) => r.orderId));

  const save = async () => {
    setSaving(true);
    setError('');
    const r = await reallocateLotAction(
      lotId,
      rows.map((x) => ({ orderId: x.orderId === 'FREE' ? null : x.orderId, bars: Number(x.bars) || 0 })),
      reason,
    );
    setSaving(false);
    if (!r.success) return setError(r.error);
    if (r.data.note) setNote(r.data.note);
    else onSaved();
  };
  const reset = async () => {
    setSaving(true);
    setError('');
    const r = await resetLotAllocationAction(lotId, reason);
    setSaving(false);
    if (!r.success) return setError(r.error);
    onSaved();
  };

  return (
    <Modal title={`Re-allocate lot: ${label}`} onClose={onClose} wide>
      {!opts && !error && <p className="text-sm text-slate-500">Loading…</p>}
      {opts && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-slate-600">
            {opts.bars} bars × {fmtNum(opts.lengthMm, 0)} mm · {fmtNum(kgb, 1)} kg/bar. Give the bars per order; what is left is Free stock. The total must be {opts.bars} bars.
            A manual split stays until it is changed again or set back to automatic.
          </p>
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="pb-1 font-semibold">Order</th>
                <th className="pb-1 text-right font-semibold">Bars</th>
                <th className="pb-1 text-right font-semibold">Kg</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="py-1 pr-2">
                    {r.orderId === 'FREE' ? (
                      <span className="text-sm font-semibold">Free stock</span>
                    ) : (
                      <select aria-label={`Row ${i + 1} order`} className={fieldCls} value={r.orderId} onChange={(e) => set(i, 'orderId', e.target.value)}>
                        <option value="">Choose order…</option>
                        {opts.orders.map((o) => (
                          <option key={o.id} value={String(o.id)} disabled={used.has(String(o.id)) && r.orderId !== String(o.id)}>
                            {factory ? worksOrderNo(o.id) : `${o.poNumber}${o.client ? ` · ${o.client}` : ''}` /* party-ok: office order page only (factory = WO no.) */}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="py-1 pr-2 text-right">
                    <input aria-label={`Row ${i + 1} bars`} inputMode="numeric" className={`${fieldCls} w-24 text-right`} value={r.bars} onChange={(e) => set(i, 'bars', e.target.value)} />
                  </td>
                  <td className="py-1 pr-2 text-right text-xs text-slate-600">{fmtNum((Number(r.bars) || 0) * kgb, 0)}</td>
                  <td className="py-1">
                    {!(r.orderId === 'FREE') && (
                      <button type="button" aria-label={`Remove row ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-slate-200 text-xs">
                <td className="py-1 font-semibold">Total</td>
                <td className={`py-1 pr-2 text-right font-semibold ${total === opts.bars ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {total} / {opts.bars}
                </td>
                <td className="py-1 pr-2 text-right">{fmtNum(total * kgb, 0)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <div>
            <Button type="button" variant="outline" onClick={() => setRows((rs) => [...rs.filter((x) => x.orderId !== 'FREE'), { orderId: '', bars: '0' }, ...rs.filter((x) => x.orderId === 'FREE')])}>
              <Plus /> Add order
            </Button>
          </div>
          <div>
            <label className={labelCls} htmlFor={`ra-why-${lotId}`}>Reason (goes to the Audit Log)</label>
            <input id={`ra-why-${lotId}`} maxLength={500} className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {note && <p className="text-xs text-amber-800">{note}</p>}
          <FormError error={error} />
          <div className="flex flex-wrap justify-end gap-2">
            {opts.current.some((c) => c.basis === 'MANUAL') && (
              <Button type="button" variant="outline" disabled={saving || !reason.trim()} onClick={() => void reset()}>
                Back to automatic
              </Button>
            )}
            <Button type="button" variant="outline" onClick={note ? onSaved : onClose}>
              {note ? 'Close' : 'Cancel'}
            </Button>
            {!note && (
              <Button type="button" disabled={saving || total !== opts.bars || !reason.trim() || rows.some((x) => x.orderId === '')} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            )}
          </div>
        </div>
      )}
      {!opts && <FormError error={error} />}
    </Modal>
  );
}
