'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Card } from '@/modules/rm/ui/parts';
import { entryLinesAction, entryMachinesAction, saveEntryAction } from '@/app/actions/dailyPlan';
import { OPERATIONS } from '@/lib/planning/machines';
import type { EntryLine, EntryMachine } from '@/modules/production/dailyPlanTypes';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Production cards – entry per step, in one flow (Puja 07-12-2026: "mere har card k against entry option do, alag se
 * ni chahie, single flow m access do user ko har step k against entry krne ka"). Every open card line (draft and
 * released plans) with every step of its route; a step with pieces ready takes the qty, machine and who did it right
 * here (same saveEntry as Production Entry – same checks, same log).
 */
export function CardStepEntry({ canEdit }: { canEdit: boolean }) {
  const [lines, setLines] = useState<EntryLine[] | null>(null);
  const [machines, setMachines] = useState<EntryMachine[]>([]);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [head, setHead] = useState({ date: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10), shift: 'A', operatorName: '', labourBy: 'INHOUSE' });
  // Cutting: material from a new bar, old stock or an offcut (Puja 07-12-2026: Satya's pieces cut from offcuts). Offcut = old stock + remark.
  const [src, setSrc] = useState<Record<string, string>>({});
  const [qty, setQty] = useState<Record<string, string>>({});
  const [mach, setMach] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    void entryLinesAction({ operations: OPERATIONS.filter((o) => o !== 'OTHER') }).then((r) => (r.success ? setLines(r.data) : setError(r.error)));
  }, []);
  useEffect(() => {
    load();
    void entryMachinesAction().then((r) => (r.success ? setMachines(r.data) : null));
  }, [load]);

  // Card -> line -> steps (route order as returned).
  const cards = useMemo(() => {
    const t = q.trim().toUpperCase();
    const m = new Map<string, Map<number, EntryLine[]>>();
    for (const l of lines ?? []) {
      if (t && ![l.cardNo, worksOrderNo(l.orderId), l.markNo, l.partCode ?? '', l.sectionLabel ?? ''].some((s) => s.toUpperCase().includes(t))) continue;
      const c = m.get(l.cardNo) ?? new Map<number, EntryLine[]>();
      c.set(l.cardLineId, [...(c.get(l.cardLineId) ?? []), l]);
      m.set(l.cardNo, c);
    }
    return [...m.entries()];
  }, [lines, q]);

  const save = async (s: EntryLine) => {
    const k = `${s.cardLineId}|${s.operation}`;
    const machineId = Number(mach[k] || s.machineId || 0);
    if (!machineId) return setError(`${s.cardNo} ${s.markNo} ${s.opLabel}: choose the machine.`);
    if (!head.operatorName.trim()) return setError('Fill "Production done by" (who did it) at the top.');
    setBusy(k);
    setError('');
    const from = s.isCut ? (src[k] ?? '') : '';
    const r = await saveEntryAction({ cardLineId: s.cardLineId, operation: s.operation, machineId, qty: qty[k], date: head.date, shift: head.shift, operatorName: head.operatorName, labourBy: head.labourBy, materialSource: from === 'OFFCUT' ? 'OLD_STOCK' : from || undefined, remark: from === 'OFFCUT' ? 'Cut from offcut' : '', device: 'factory/production' });
    setBusy(null);
    if (!r.success) return setError(r.error);
    setMsg(`${s.cardNo} · ${s.markNo} · ${s.opLabel}: ${qty[k]} pcs saved.`);
    setQty((x) => ({ ...x, [k]: '' }));
    load();
  };

  return (
    <Card title="Production cards – entry per step">
      <div className="mb-2 flex flex-wrap items-end gap-2 text-xs">
        <label className="flex flex-col">
          Date
          <input type="date" className={`${fieldCls} py-1`} value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} />
        </label>
        <label className="flex flex-col">
          Shift
          <select className={`${fieldCls} py-1`} value={head.shift} onChange={(e) => setHead({ ...head, shift: e.target.value })}>
            {['A', 'B', 'C'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          Production done by
          <input className={`${fieldCls} w-48 py-1`} placeholder="operator / worker name" value={head.operatorName} onChange={(e) => setHead({ ...head, operatorName: e.target.value })} />
        </label>
        <label className="flex flex-col">
          Labour
          <select className={`${fieldCls} py-1`} value={head.labourBy} onChange={(e) => setHead({ ...head, labourBy: e.target.value })}>
            <option value="INHOUSE">In-house</option>
            <option value="CONTRACTOR">Contractor</option>
          </select>
        </label>
        <input className={`${fieldCls} ml-auto w-56 py-1`} placeholder="Search card / WO no. / mark / section" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {msg && <p className="mb-2 rounded bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">{msg}</p>}
      <FormError error={error} />
      {lines === null ? (
        <p className="text-xs text-slate-500">Loading cards…</p>
      ) : cards.length === 0 ? (
        <p className="text-xs text-slate-500">No open production card lines.</p>
      ) : (
        <div className="space-y-3">
          {cards.map(([cardNo, byLine]) => (
            <div key={cardNo} className="rounded-lg border border-slate-200 p-2">
              <div className="mb-1 text-sm font-bold">
                {cardNo} <span className="font-normal text-slate-500">{[...byLine.values()][0][0].sectionLabel} · {[...byLine.values()][0][0].cardDate}</span>
              </div>
              <table className="min-w-full text-xs">
                <tbody>
                  {[...byLine.entries()].map(([lineId, steps]) => (
                    <tr key={lineId} className="border-t align-top">
                      <td className="w-56 p-1">
                        <b>{steps[0].partNo ? `${steps[0].partNo} · ` : ''}{steps[0].markNo}</b> <span className="text-slate-500">{worksOrderNo(steps[0].orderId)}</span>
                        <div className="text-slate-500">
                          {steps[0].cutLengthMm} mm · {steps[0].plannedPcs} pcs{steps[0].partCode ? ` · part ${steps[0].partCode}` : ''}
                        </div>
                        {/* After cutting every mark goes on with its own part drawing (Puja 07-12-2026). */}
                        {steps[0].partDrawingFileId ? (
                          <a className="text-blue-700 underline" href={`/api/drawings/open?id=${steps[0].partDrawingFileId}&mark=${encodeURIComponent(steps[0].markNo)}`} target="_blank" rel="noreferrer">
                            part drawing
                          </a>
                        ) : (
                          <span className="text-amber-700">no part drawing</span>
                        )}
                        {/* Rule 216: the combined drawing is a reference only – the link above opens the mark's per-mark sheet. */}
                        {steps[0].partDrawingRef && <div className="text-[11px] text-slate-500">{steps[0].partDrawingRef}</div>}
                      </td>
                      <td className="p-1">
                        <div className="flex flex-wrap gap-2">
                          {steps.map((s) => {
                            const k = `${s.cardLineId}|${s.operation}`;
                            const opts = machines.filter((m) => m.operation === s.operation);
                            const done = s.made >= s.plannedPcs;
                            return (
                              <div key={k} className={`rounded border px-2 py-1 ${done ? 'border-emerald-200 bg-emerald-50' : s.ready > 0 ? 'border-blue-200 bg-blue-50' : 'border-slate-200 bg-slate-50'}`}>
                                <div className="font-semibold">
                                  {s.opLabel} <span className="font-normal">{s.made}/{s.plannedPcs}</span>
                                </div>
                                {done ? (
                                  <div className="text-emerald-700">done</div>
                                ) : s.ready > 0 ? (
                                  canEdit ? (
                                    <div className="mt-1 flex items-center gap-1">
                                      <select className={`${fieldCls} w-24 py-0.5`} value={mach[k] ?? String(s.machineId ?? '')} onChange={(e) => setMach({ ...mach, [k]: e.target.value })}>
                                        <option value="">machine</option>
                                        {(opts.length ? opts : machines).map((m) => (
                                          <option key={m.id} value={m.id}>
                                            {m.code}
                                          </option>
                                        ))}
                                      </select>
                                      {s.isCut && (
                                        <select className={`${fieldCls} w-24 py-0.5`} title="Material cut from" value={src[k] ?? ''} onChange={(e) => setSrc({ ...src, [k]: e.target.value })}>
                                          <option value="">from card bar</option>
                                          <option value="NEW_BAR">new bar</option>
                                          <option value="OLD_STOCK">old stock</option>
                                          <option value="OFFCUT">offcut</option>
                                        </select>
                                      )}
                                      <input className={`${fieldCls} w-16 py-0.5`} type="number" min={1} max={s.ready} placeholder={`≤ ${s.ready}`} value={qty[k] ?? ''} onChange={(e) => setQty({ ...qty, [k]: e.target.value })} />
                                      <Button size="sm" disabled={busy === k || !qty[k]} onClick={() => void save(s)}>
                                        Save
                                      </Button>
                                    </div>
                                  ) : (
                                    <div className="text-blue-800">{s.ready} ready</div>
                                  )
                                ) : (
                                  <div className="text-slate-500">after {s.prevOp ?? 'previous step'}</div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500">Each step takes only pieces done at the previous step. Saved here = a Production Entry on the card (same checks and log); draft cards (validation pending) included.</p>
    </Card>
  );
}
