'use client';

import { useCallback, useEffect, useState } from 'react';
import { applyRegisterValueAction, registerOrderViewAction } from '@/app/actions/bomRegister';
import { drawingHref } from '@/lib/bomRegister/parse';
import type { RegisterOrderView } from '@/modules/bomRegister/server/view';

const f = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? '–' : Number(n.toFixed(d)).toLocaleString('en-IN'));
const dmyhm = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function DrawingLinks({ ids, page, label }: { ids: number[]; page?: number | null; label: string }) {
  if (!ids.length) return <span className="text-slate-400">–</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <a key={id} href={drawingHref(id, page)} target="_blank" rel="noreferrer" className="text-blue-700 underline">
          {label} #{id}
          {page ? ` p${page}` : ''}
        </a>
      ))}
    </span>
  );
}

/**
 * Order › BOM: the BOM Register (Google Sheet – rule 251) beside the app BOM, matched by mark. Amber = the
 * register's approved length / qty per set differs from the app BOM, or its check says UPDATE / confirm / not checked.
 * "Apply approved value" (Admin): old vs new, then confirm – one line at a time, through Fix line.
 */
export function BomRegisterPanel({ orderId, onChanged }: { orderId: number; onChanged?: () => void }) {
  const [v, setV] = useState<RegisterOrderView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState(true);

  const load = useCallback(async () => {
    const r = await registerOrderViewAction(orderId);
    if (r.success) {
      setV(r.data);
      setErr(null);
    } else setErr(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (id: number) => {
    setBusy(true);
    setMsg(null);
    const r = await applyRegisterValueAction(orderId, id);
    setBusy(false);
    setAsk(null);
    setMsg(r.success ? { ok: true, text: r.data } : { ok: false, text: r.error });
    if (r.success) {
      await load();
      onChanged?.();
    }
  };

  if (err) return <p className="rounded bg-rose-50 px-2 py-1 text-xs text-rose-800">BOM Register: {err}</p>;
  if (!v) return <p className="text-xs text-slate-500">Loading the BOM Register…</p>;
  const amber = v.rows.filter((r) => r.amber).length;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 text-xs" id="bom-register">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} className="font-semibold text-slate-800">
          {open ? '▾' : '▸'} BOM Register (Google Sheet)
        </button>
        <span className="text-slate-500">
          {v.state ?? `${v.rows.length} row(s) for this order${amber ? ` · ${amber} to check (amber)` : ''}${v.syncedAt ? ` · last synced ${dmyhm(v.syncedAt)}` : ' · not synced yet'}`}
        </span>
        {v.sheetHref && (
          <a href={v.sheetHref} target="_blank" rel="noreferrer" className="ml-auto rounded border border-blue-700 bg-blue-600 px-3 py-1 font-semibold text-white">
            Open BOM Register
          </a>
        )}
      </div>
      {msg && <p className={`mb-2 rounded px-2 py-1 ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{msg.text}</p>}
      {open && !v.state && (
        <>
          {(v.onlyInRegister.length > 0 || v.onlyInApp.length > 0) && (
            <div className="mb-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-900">
              <b>Mismatch</b>
              {v.onlyInRegister.length > 0 && <div>In the register, not on the app BOM: {v.onlyInRegister.join(', ')}</div>}
              {v.onlyInApp.length > 0 && <div>On the app BOM, not in the register: {v.onlyInApp.join(', ')}</div>}
            </div>
          )}
          {v.rows.length === 0 ? (
            <p className="text-slate-500">No register rows for this order.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600">
                    {['Mark', 'Section', 'App length', 'App qty/set', 'Approved length', 'Approved qty/set', 'Approved drg', 'Production drg', 'Legacy drg', 'Register check', 'Balance qty / wt kg', ''].map((h, i) => (
                      <th key={i} className="border-b border-slate-200 px-2 py-1 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((r) => (
                    <tr key={r.id} className={r.amber ? 'bg-amber-50' : ''}>
                      <td className="border-b border-slate-100 px-2 py-1 font-semibold">{r.reg.mark}</td>
                      <td className="border-b border-slate-100 px-2 py-1">{r.reg.section ?? '–'}</td>
                      <td className={`border-b border-slate-100 px-2 py-1 ${r.lengthDiffers ? 'font-semibold text-amber-800' : ''}`}>{r.app ? f(r.app.lengthMm, 0) : <span className="text-slate-400">not on BOM</span>}</td>
                      <td className={`border-b border-slate-100 px-2 py-1 ${r.qtyDiffers ? 'font-semibold text-amber-800' : ''}`}>{r.app ? f(r.app.qtyPerSet, 3) : '–'}</td>
                      <td className="border-b border-slate-100 px-2 py-1">{f(r.reg.approvedLengthMm, 0)}</td>
                      <td className="border-b border-slate-100 px-2 py-1">{f(r.reg.approvedQtyPerSet, 3)}</td>
                      <td className="border-b border-slate-100 px-2 py-1">
                        <DrawingLinks ids={r.reg.approvedDrgIds} label="Approved" />
                      </td>
                      <td className="border-b border-slate-100 px-2 py-1">
                        <DrawingLinks ids={r.reg.prodDrgIds} page={r.reg.pdPage} label="PD" />
                      </td>
                      <td className="border-b border-slate-100 px-2 py-1">
                        {r.reg.legacyDrawingUrl ? (
                          <a href={r.reg.legacyDrawingUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                            {r.reg.legacyDrawingLabel ?? 'Legacy'}
                          </a>
                        ) : (
                          <span className="text-slate-400">–</span>
                        )}
                      </td>
                      <td className={`border-b border-slate-100 px-2 py-1 ${r.checkAttention ? 'text-amber-900' : 'text-slate-600'}`}>{r.reg.checkVsApproved ?? '–'}</td>
                      <td className="border-b border-slate-100 px-2 py-1 whitespace-nowrap">
                        {f(r.reg.balanceQty, 2)} / {f(r.reg.balanceWtKg, 1)}
                      </td>
                      <td className="border-b border-slate-100 px-2 py-1">
                        {v.canApply && r.apply && r.app && (
                          <>
                            {ask === r.id ? (
                              <span className="flex flex-col gap-1 rounded border border-amber-400 bg-white p-1">
                                {r.apply.lengthMm !== undefined && (
                                  <span>
                                    Length {f(r.app.lengthMm, 0)} → <b>{f(r.apply.lengthMm, 0)}</b> mm
                                  </span>
                                )}
                                {r.apply.qtyPerSet !== undefined && (
                                  <span>
                                    Qty/set {f(r.app.qtyPerSet, 3)} → <b>{f(r.apply.qtyPerSet, 3)}</b>
                                  </span>
                                )}
                                <span className="flex gap-1">
                                  <button type="button" disabled={busy} onClick={() => void apply(r.id)} className="rounded bg-amber-600 px-2 py-0.5 font-semibold text-white disabled:opacity-50">
                                    {busy ? 'Applying…' : 'Confirm'}
                                  </button>
                                  <button type="button" disabled={busy} onClick={() => setAsk(null)} className="rounded border border-slate-300 px-2 py-0.5">
                                    Cancel
                                  </button>
                                </span>
                              </span>
                            ) : (
                              <button type="button" onClick={() => setAsk(r.id)} className="whitespace-nowrap rounded border border-amber-600 px-2 py-0.5 font-semibold text-amber-800">
                                Apply approved value
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-1 text-slate-500">The app fills only its own columns of the register; the validation columns come from the weekly check. Nothing in the sheet changes the BOM by itself – an approved value reaches the BOM only by Apply (Admin, one line, logged as a Fix line).</p>
        </>
      )}
    </section>
  );
}
