'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { closeStageCardAction, createStageCardAction, recordStageQtyAction, requestAllocationAction, stagePlanAction } from '@/app/actions/satya';
import { PLANNABLE_STAGES, stageDef, type Level, type PipelineStage } from '@/lib/satya/stages';
import type { ProductionData, StageCardView, StagePlanData } from '../types';

const kgf = (kg: number | null) => (kg === null ? '–' : `${Math.round(kg).toLocaleString('en-IN')} kg`);
const LEVEL: Record<Level, string> = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-rose-600', grey: 'bg-slate-300' };

function Bar({ pct, level }: { pct: number | null; level: Level }) {
  return (
    <div className="h-2 w-24 rounded bg-slate-100" title={pct === null ? 'not set' : `${pct}%`}>
      <div className={`h-2 rounded ${LEVEL[level]}`} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
    </div>
  );
}

export function ProductionStagesPage({ data, orderId }: { data: ProductionData; orderId: number | null }) {
  const router = useRouter();
  const [stage, setStage] = useState<PipelineStage | null>(null);
  const [msg, setMsg] = useState('');
  return (
    <div className="space-y-4">
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{msg}</div>}
      <Card title="Stage pipeline (kg waiting at each stage)">
        <div className="flex gap-2 overflow-x-auto">
          {data.pipeline.map((p, i) => (
            <button
              key={p.key}
              type="button"
              onClick={() => p.key !== 'READY' && setStage(stage === p.key ? null : p.key)}
              className={`flex min-w-[120px] flex-col items-start rounded-xl border px-3 py-2 text-left ${stage === p.key ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white hover:border-slate-400'}`}
            >
              <span className="text-[11px] font-semibold uppercase text-slate-500">
                {i + 1}. {p.label}
              </span>
              <span className="text-base font-bold text-slate-900">{kgf(p.kg)}</span>
              <span className="text-[11px] text-slate-500">{p.key === 'CUTTING' ? `${p.items} section(s)` : p.key === 'READY' ? 'ready, not dispatched' : `${p.items} line(s) ready`}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">Click a stage to plan it: only what is ready for that stage is shown. Qty recorded on a card moves the pieces to the next stage.</p>
      </Card>

      {stage && <PlanStage stage={stage} orderId={orderId} canEdit={data.canEdit} onDone={(t) => { setMsg(t); setStage(null); router.refresh(); }} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Machines today (plan vs made · capacity)">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                <th className="px-2 py-1">Machine</th>
                <th className="px-2 py-1 text-right">Plan</th>
                <th className="px-2 py-1 text-right">Made</th>
                <th className="px-2 py-1">%</th>
                <th className="px-2 py-1">Capacity</th>
              </tr>
            </thead>
            <tbody>
              {data.machines.map((m) => (
                <tr key={m.machineId} className="border-b border-slate-100">
                  <td className="px-2 py-1">
                    <span className="font-semibold">{m.code}</span> <span className="text-xs text-slate-500">{m.name}</span>
                  </td>
                  <td className="px-2 py-1 text-right">{kgf(m.plannedKg)}</td>
                  <td className="px-2 py-1 text-right">{kgf(m.madeKg)}</td>
                  <td className={`px-2 py-1 font-semibold ${m.level === 'red' ? 'text-rose-700' : 'text-slate-700'}`}>{m.pct === null ? '–' : `${m.pct}%`}</td>
                  <td className="px-2 py-1">
                    <Bar pct={m.capacityPct} level={m.capacityLevel} />
                    <span className="text-[10px] text-slate-500">{m.capacityKg ? `${kgf(m.loadKg)} / ${kgf(m.capacityKg)}` : 'capacity not set'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Needs attention">
          {data.attention.length ? (
            <ul className="space-y-2 text-sm">
              {data.attention.map((a, i) => (
                <li key={i} className="flex items-start gap-2">
                  <Badge tone={a.kind.startsWith('Machine') ? 'red' : 'amber'}>{a.kind}</Badge>
                  {a.href ? <Link className="text-blue-700 hover:underline" href={a.href}>{a.text}</Link> : <span>{a.text}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-emerald-700">Nothing needs attention.</p>
          )}
        </Card>
      </div>

      <Card title={`Open stage cards${orderId ? ' (this order)' : ''}`}>
        {data.cards.length ? data.cards.map((c) => <StageCardBox key={c.id} card={c} canEdit={data.canEdit} onDone={(t) => { setMsg(t); router.refresh(); }} />) : <p className="text-sm text-slate-500">No open stage cards.</p>}
      </Card>
    </div>
  );
}

function StageCardBox({ card, canEdit, onDone }: { card: StageCardView; canEdit: boolean; onDone: (t: string) => void }) {
  const [qty, setQty] = useState<Record<number, string>>({});
  const [rej, setRej] = useState<Record<number, string>>({});
  const [challan, setChallan] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isMachine = stageDef(card.stage).machine;
  return (
    <div className="mb-3 rounded-lg border border-slate-200 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-bold">{card.cardNo}</span>
        <Badge tone="blue">{stageDef(card.stage).label}</Badge>
        {card.machineCode && <span>Machine {card.machineCode}</span>}
        <span>
          Operator: {card.operatorName} ({card.operatorKind === 'CONTRACTOR' ? `contractor${card.contractor ? ` ${card.contractor}` : ''}` : 'in-house'})
        </span>
        <span className="text-slate-500">{kgf(card.doneKg)} / {kgf(card.plannedKg)}</span>
        {card.bill && (
          <span className="text-xs text-slate-600">
            Running bill: {kgf(card.bill.kg)}
            {card.bill.amountRs !== null ? ` · Rs ${card.bill.amountRs.toLocaleString('en-IN')}` : ''}
            {card.bill.unpricedKg ? ` (${kgf(card.bill.unpricedKg)} without rate contract)` : ''}
          </span>
        )}
        {card.stage === 'CUTTING' && card.planId && (
          <Link className="text-xs text-blue-700 underline" href="/production/plan">
            Daily plan: validate &amp; release the cards
          </Link>
        )}
        <div className="flex-1" />
        {canEdit && (
          <button
            type="button"
            className="text-xs text-slate-600 underline"
            onClick={async () => {
              const reason = window.prompt('Close this card (balance not to be made) – reason:');
              if (!reason) return;
              const r = await closeStageCardAction(card.id, reason, false);
              if (!r.success) setError(r.error);
              else onDone(`${card.cardNo} closed.`);
            }}
          >
            Close card
          </button>
        )}
      </div>
      {card.stage === 'GALVANISING' && canEdit && (
        <div className="mb-2 flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-700">IN challan no.</label>
          <input className={`${fieldCls} w-40 py-1`} value={challan} onChange={(e) => setChallan(e.target.value)} />
        </div>
      )}
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-left text-[11px] uppercase text-slate-500">
            <th className="px-2 py-1">Order</th>
            <th className="px-2 py-1">Mark</th>
            <th className="px-2 py-1">Part code</th>
            <th className="px-2 py-1">Section · length</th>
            <th className="px-2 py-1 text-right">Planned</th>
            <th className="px-2 py-1 text-right">Done</th>
            {canEdit && <th className="px-2 py-1">Record qty</th>}
          </tr>
        </thead>
        <tbody>
          {card.lines.map((l) => (
            <tr key={l.id} className="border-b border-slate-50">
              <td className="px-2 py-1">{l.poNumber}</td>
              <td className="px-2 py-1">{l.markNo}</td>
              <td className="px-2 py-1">{l.partCode ?? '–'}</td>
              <td className="px-2 py-1">
                {l.section ?? ''} {l.lengthMm ? `· ${l.lengthMm} mm` : ''}
              </td>
              <td className="px-2 py-1 text-right">{l.planned}</td>
              <td className="px-2 py-1 text-right">{l.done}</td>
              {canEdit && (
                <td className="px-2 py-1">
                  {l.done < l.planned ? (
                    <div className="flex items-center gap-1">
                      <input className={`${fieldCls} w-20 py-1`} type="number" min={1} max={l.planned - l.done} placeholder={card.stage === 'STAGE_INSPECTION' ? 'accepted' : 'qty'} value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} />
                      {card.stage === 'STAGE_INSPECTION' && <input className={`${fieldCls} w-20 py-1`} type="number" min={0} placeholder="rejected" value={rej[l.id] ?? ''} onChange={(e) => setRej({ ...rej, [l.id]: e.target.value })} />}
                      <Button
                        size="sm"
                        disabled={busy || !qty[l.id]}
                        onClick={async () => {
                          setBusy(true);
                          setError('');
                          const r = await recordStageQtyAction({ lineId: l.id, qty: Number(qty[l.id]), rejected: Number(rej[l.id] || 0), challanNo: challan });
                          setBusy(false);
                          if (!r.success) return setError(r.error);
                          onDone(`${card.cardNo} ${l.markNo}: ${qty[l.id]} recorded (${r.data.ref}).`);
                        }}
                      >
                        Save
                      </Button>
                    </div>
                  ) : (
                    <Badge tone="green">done</Badge>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {isMachine && <p className="mt-1 text-[11px] text-slate-500">Recorded qty is booked as a Production Entry on the card line (released production cards only).</p>}
      <FormError error={error} />
    </div>
  );
}

function PlanStage({ stage, orderId, canEdit, onDone }: { stage: PipelineStage; orderId: number | null; canEdit: boolean; onDone: (t: string) => void }) {
  const [data, setData] = useState<StagePlanData | null>(null);
  const [error, setError] = useState('');
  const [ticks, setTicks] = useState<Record<string, string>>({});
  const [bars, setBars] = useState<Record<string, string>>({});
  const [machineId, setMachineId] = useState('');
  const [kind, setKind] = useState<'INHOUSE' | 'CONTRACTOR'>(stage === 'GALVANISING' ? 'CONTRACTOR' : 'INHOUSE');
  const [operator, setOperator] = useState('');
  const [contractor, setContractor] = useState('');
  const [challan, setChallan] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setData(null);
    setTicks({});
    setBars({});
    void stagePlanAction(stage, orderId).then((r) => (r.success ? setData(r.data) : setError(r.error)));
  }, [stage, orderId]);
  const def = stageDef(stage);
  const machine = data?.machines.find((m) => String(m.id) === machineId) ?? null;
  const items = useMemo(() => (data?.items ?? []).filter((i) => !machine || !i.operation || i.operation === machine.operation), [data, machine]);
  const chosenKg = items.reduce((a, i) => a + (ticks[i.key] ? Number(ticks[i.key]) * (i.unitWtKg ?? 0) : 0), 0);
  if (!PLANNABLE_STAGES.includes(stage)) return null;
  const submit = async () => {
    setBusy(true);
    setError('');
    const r = await createStageCardAction({
      stage,
      machineId: Number(machineId) || null,
      operatorKind: kind,
      operatorName: operator,
      contractorPartyId: Number(contractor) || null,
      challanNo: challan,
      lines: Object.entries(ticks).filter(([, v]) => Number(v) > 0).map(([key, v]) => ({ key, pcs: Number(v) })),
      bars: Object.entries(bars).filter(([, v]) => Number(v) > 0).map(([k, v]) => ({ sectionKey: k.split('|')[0], barLengthMm: Number(k.split('|')[1]), qtyBars: Number(v) })),
    });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone(`Card ${r.data.cardNo} created${'planNo' in r.data && r.data.planNo ? ` (daily plan ${r.data.planNo}, ${r.data.cards} production card(s))` : ''}${r.data.warnings.length ? ` – ${r.data.warnings.join(' ')}` : ''}`);
  };
  return (
    <Card title={`Plan a stage – ${def.label}`}>
      {!data && !error && <p className="text-sm text-slate-500">Loading what is ready…</p>}
      {data && stage === 'CUTTING' && (
        <div className="mb-4 space-y-3">
          {data.startNow && data.startNow.allocations.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="mb-2 text-sm font-semibold text-emerald-800">
                Can start now from stock – {data.startNow.summary.mt} MT across {data.startNow.summary.orders} order(s)
              </div>
              <table className="min-w-full text-xs">
                <tbody>
                  {[...new Set(data.startNow.allocations.map((a) => a.orderId))].map((oid) => {
                    const list = data.startNow!.allocations.filter((a) => a.orderId === oid);
                    return (
                      <tr key={oid} className="border-b border-emerald-100 align-top">
                        <td className="px-2 py-1 font-semibold">{list[0].poNumber}</td>
                        <td className="px-2 py-1">{list.map((a) => `${a.markNo} ${a.pcs} pcs (${a.sourceKind.toLowerCase().replace('_', ' ')} ${a.sourceLengthMm} mm × ${a.bars})`).join('; ')}</td>
                        <td className="px-2 py-1 text-right">{kgf(list.reduce((s, a) => s + (a.kg ?? 0), 0))}</td>
                        <td className="px-2 py-1">
                          {canEdit && (
                            <button
                              type="button"
                              className="font-semibold text-emerald-800 underline"
                              onClick={async () => {
                                const r = await requestAllocationAction(oid, '');
                                if (!r.success) setError(r.error);
                                else onDone(`From-stock allocation for ${list[0].poNumber} sent to Puja (request #${r.data.requestId}).`);
                              }}
                            >
                              Ask Puja to allocate
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-1 text-[11px] text-emerald-800">After Puja&apos;s approval the bars are reserved to the order (Uncut assigned) and appear below. Physical verification pending until stock take.</p>
            </div>
          )}
          <div className="text-sm font-semibold text-slate-700">Uncut assigned stock: tick sections and bars to cut</div>
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                <th className="px-2 py-1">Section</th>
                <th className="px-2 py-1 text-right">Open pcs</th>
                <th className="px-2 py-1 text-right">Open kg</th>
                <th className="px-2 py-1">Orders</th>
                <th className="px-2 py-1">Bars (length · available → bars to cut)</th>
              </tr>
            </thead>
            <tbody>
              {data.cutting.map((s) => (
                <tr key={s.sectionKey} className="border-b border-slate-100 align-top">
                  <td className="px-2 py-1 font-semibold">{s.label}</td>
                  <td className="px-2 py-1 text-right">{s.openPieces}</td>
                  <td className="px-2 py-1 text-right">{kgf(s.openKg)}</td>
                  <td className="px-2 py-1 text-xs">{s.orders.join(', ')}</td>
                  <td className="px-2 py-1">
                    {s.bars.length ? (
                      s.bars.map((b) => (
                        <div key={b.lengthMm} className="flex items-center gap-2 text-xs">
                          <span className="w-40">
                            {b.lengthMm} mm · {b.available} ({b.source})
                          </span>
                          <input className={`${fieldCls} w-20 py-0.5`} type="number" min={0} max={b.available} value={bars[`${s.sectionKey}|${b.lengthMm}`] ?? ''} onChange={(e) => setBars({ ...bars, [`${s.sectionKey}|${b.lengthMm}`]: e.target.value })} />
                        </div>
                      ))
                    ) : (
                      <span className="text-xs text-rose-700">no bar in the plant</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && stage !== 'CUTTING' && (
        <div className="mb-4 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                <th className="px-2 py-1">Order</th>
                <th className="px-2 py-1">Mark</th>
                <th className="px-2 py-1">Part code</th>
                <th className="px-2 py-1">Section · length</th>
                {def.machine && <th className="px-2 py-1">Operation</th>}
                <th className="px-2 py-1 text-right">Ready</th>
                <th className="px-2 py-1 text-right">Kg</th>
                <th className="px-2 py-1">Pcs on card</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.key} className="border-b border-slate-100">
                  <td className="px-2 py-1">{i.poNumber}</td>
                  <td className="px-2 py-1">{i.markNo}</td>
                  <td className="px-2 py-1">{i.partCode ?? '–'}</td>
                  <td className="px-2 py-1">
                    {i.section}
                    {i.lengthMm ? ` · ${i.lengthMm} mm` : ''}
                    {i.note && <div className="text-[11px] text-slate-500">{i.note}</div>}
                  </td>
                  {def.machine && <td className="px-2 py-1 text-xs">{i.operation}</td>}
                  <td className="px-2 py-1 text-right">{i.ready}</td>
                  <td className="px-2 py-1 text-right">{kgf(i.readyKg)}</td>
                  <td className="px-2 py-1">
                    <div className="flex items-center gap-1">
                      <input type="checkbox" checked={!!ticks[i.key]} onChange={(e) => setTicks({ ...ticks, [i.key]: e.target.checked ? String(i.ready) : '' })} />
                      <input className={`${fieldCls} w-20 py-0.5`} type="number" min={0} max={i.ready} value={ticks[i.key] ?? ''} onChange={(e) => setTicks({ ...ticks, [i.key]: e.target.value })} />
                    </div>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr>
                  <td colSpan={8} className="px-2 py-6 text-center text-slate-500">
                    Nothing ready for {def.label.toLowerCase()}
                    {stage === 'GALVANISING' ? ' (only pieces cleared at hold point 4.1)' : ''}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {data && canEdit && (
        <div className="grid gap-3 rounded-lg bg-slate-50 p-3 md:grid-cols-4">
          {def.machine && (
            <div>
              <label className={labelCls}>Machine ({def.label.toLowerCase()})</label>
              <select className={fieldCls} value={machineId} onChange={(e) => setMachineId(e.target.value)}>
                <option value="">Choose…</option>
                {data.machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} {m.name} – load {m.capacityPct === null ? 'capacity not set' : `${m.capacityPct}%`}
                  </option>
                ))}
              </select>
              {machine && (
                <div className="mt-1 flex items-center gap-2">
                  <Bar pct={machine.capacityPct} level={machine.level} />
                  <span className="text-[10px] text-slate-500">{machine.capacityKg ? `${kgf(machine.loadKg)} + ${kgf(chosenKg)} / ${kgf(machine.capacityKg)}` : 'capacity not set in the machine master'}</span>
                </div>
              )}
            </div>
          )}
          {stage !== 'GALVANISING' && (
            <div>
              <label className={labelCls}>Operator</label>
              <select className={fieldCls} value={kind} onChange={(e) => setKind(e.target.value as 'INHOUSE' | 'CONTRACTOR')}>
                <option value="INHOUSE">In-house operator</option>
                <option value="CONTRACTOR">Contractor</option>
              </select>
            </div>
          )}
          {(kind === 'CONTRACTOR' || stage === 'GALVANISING') && (
            <div>
              <label className={labelCls}>{stage === 'GALVANISING' ? 'Galvaniser' : 'Contractor (master)'}</label>
              <select className={fieldCls} value={contractor} onChange={(e) => setContractor(e.target.value)}>
                <option value="">Choose…</option>
                {(stage === 'GALVANISING' ? data.galvanisers.map((g) => ({ ...g, ratePerKg: null })) : data.contractors).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.ratePerKg !== null ? ` (rate contract)` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>{stage === 'STAGE_INSPECTION' ? 'Inspector' : stage === 'GALVANISING' ? 'Sent by (name)' : 'Operator name'}</label>
            <input className={fieldCls} list="satya-operators" value={operator} onChange={(e) => setOperator(e.target.value)} />
            <datalist id="satya-operators">
              {data.operators.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          </div>
          {stage === 'GALVANISING' && (
            <div>
              <label className={labelCls}>OUT challan no.</label>
              <input className={fieldCls} value={challan} onChange={(e) => setChallan(e.target.value)} />
            </div>
          )}
          <div className="flex items-end">
            <Button disabled={busy} onClick={submit}>
              {busy ? 'Creating…' : 'Add to production card'}
            </Button>
          </div>
        </div>
      )}
      <FormError error={error} />
    </Card>
  );
}
