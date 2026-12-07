'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Card } from '@/modules/rm/ui/parts';
import { DrawingLink, StatusPill, TemplateBreadcrumb, TemplateTable, TemplateTile, type TemplateRow } from '@/components/ui/templateF';
import type { TColumn, Tone } from '@/lib/ui/templateF';
import { closeStageCardAction, createStageCardAction, recordStageQtyAction, requestAllocationAction, stagePlanAction } from '@/app/actions/satya';
import { PLANNABLE_STAGES, stageDef, type Level, type PipelineStage } from '@/lib/satya/stages';
import type { ProductionData, StageCardView, StagePlanData } from '../types';
import { CardStepEntry } from './CardStepEntry';

const kgf = (kg: number | null) => (kg === null ? '–' : `${Math.round(kg).toLocaleString('en-IN')} kg`);
const LEVEL: Record<Level, string> = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-rose-600', grey: 'bg-slate-300' };
const LEVEL_TONE: Record<Level, Tone> = { green: 'ok', amber: 'due', red: 'blocked', grey: 'neutral' };

const SHARE_COLORS = ['#94a3b8', '#2563eb', '#0891b2', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#4f46e5', '#059669'];

/** Open orders by shop stage – share of the open MT (Puja 06-12-2026): one stacked bar + the figures. */
function StageShareCard({ share, pipeline }: { share: ProductionData['share']; pipeline: ProductionData['pipeline'] }) {
  const byKey = new Map(pipeline.map((p) => [p.key as string, p]));
  // Next step per stage (Puja 07-12-2026): ready now = make this stage's card; else pieces coming = make the card of the stage they wait for.
  const next = (key: string) => {
    const p = byKey.get(key);
    if (key === 'NOT_STARTED') return 'Plan it: click 1. Cutting below to make the cutting card';
    if (!p || p.key === 'READY') return '';
    if (p.kg > 0) return `Make ${p.label.toLowerCase()} card – ${mt(p.kg)} ready`;
    if (p.comingKg > 0) return `${mt(p.comingKg)} coming – make the ${(p.comingAfter ?? 'previous stage').toLowerCase()} card first`;
    return p.key === 'CUTTING' ? '' : 'Nothing on cards for this stage';
  };
  const mt = (kg: number) => `${(kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT`;
  const rows = share.rows.filter((r) => r.kg > 0);
  return (
    <Card title={`Open orders by shop stage – share of ${mt(share.openKg)} open`}>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No open MT with a BOM.</p>
      ) : (
        <>
          <div className="flex h-5 w-full overflow-hidden rounded" role="img" aria-label="Share of open MT by stage">
            {rows.map((r) => (
              <div key={r.key} title={`${r.label}: ${mt(r.kg)} (${r.pct}%)`} style={{ width: `${r.pct}%`, background: SHARE_COLORS[share.rows.indexOf(r) % SHARE_COLORS.length] }} />
            ))}
          </div>
          <table className="mt-2 w-full text-xs">
            <tbody>
              {share.rows.map((r, i) => (
                <tr key={r.key} className={r.kg ? '' : 'text-slate-400'}>
                  <td className="py-0.5 pr-2">
                    <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: SHARE_COLORS[i % SHARE_COLORS.length] }} />
                    {r.label}
                  </td>
                  <td className="py-0.5 pr-2 text-right tabular-nums">{mt(r.kg)}</td>
                  <td className="py-0.5 text-right font-semibold tabular-nums">{r.pct}%</td>
                  <td className={`py-0.5 pl-3 ${byKey.get(r.key)?.kg ? 'font-semibold text-blue-800' : 'text-slate-600'}`}>{next(r.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-slate-500">
            Open MT = BOM kg − dispatched of live orders with a BOM. Stage kg = waiting at that stage (Ready = made, not dispatched); the rest is not in production yet.
            {share.overBom ? ' The stages add up to more than the open BOM MT, so the shares are of the stages’ total.' : ''}
            {share.noBomOrders ? ` ${share.noBomOrders} open order(s) without a BOM are not in the chart.` : ''}
          </p>
        </>
      )}
    </Card>
  );
}

function Bar({ pct, level }: { pct: number | null; level: Level }) {
  return (
    <div className="h-2 w-24 rounded bg-slate-100" title={pct === null ? 'not set' : `${pct}%`}>
      <div className={`h-2 rounded ${LEVEL[level]}`} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
    </div>
  );
}

const MACHINE_COLS: TColumn[] = [
  { key: 'machine', label: 'Machine' },
  { key: 'plan', label: 'Plan kg', align: 'right', filter: false },
  { key: 'made', label: 'Made kg', align: 'right', filter: false },
  { key: 'pct', label: '%', align: 'right', filter: false },
  { key: 'operator', label: 'Operator' },
  { key: 'capacity', label: 'Capacity', filter: false },
];
const CARD_COLS: TColumn[] = [
  { key: 'cardNo', label: 'Card no.' },
  { key: 'order', label: 'Order' },
  { key: 'mark', label: 'Part code/mark' },
  { key: 'section', label: 'Section·length' },
  { key: 'pcs', label: 'Pcs', align: 'right', filter: false },
  { key: 'kg', label: 'Kg', align: 'right', filter: false },
  { key: 'stage', label: 'Stage' },
  { key: 'machine', label: 'Machine' },
  { key: 'operator', label: 'Operator' },
  { key: 'drawing', label: 'Drawing link', filter: false, sort: false, noExport: true },
  { key: 'date', label: 'Planned date' },
];

export function ProductionStagesPage({ data, orderId, initialStage = null }: { data: ProductionData; orderId: number | null; initialStage?: PipelineStage | null }) {
  const router = useRouter();
  const [stage, setStage] = useState<PipelineStage | null>(initialStage);
  const [msg, setMsg] = useState('');

  const cardsByStage = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data.cards) m.set(c.stage, (m.get(c.stage) ?? 0) + 1);
    return m;
  }, [data.cards]);
  const operatorsByMachine = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const c of data.cards) if (c.machineCode) m.set(c.machineCode, (m.get(c.machineCode) ?? new Set()).add(`${c.operatorName}${c.operatorKind === 'CONTRACTOR' ? ' (contractor)' : ''}`));
    return m;
  }, [data.cards]);

  const machineRows: TemplateRow[] = data.machines.map((m) => {
    const ops = [...(operatorsByMachine.get(m.code) ?? [])].join(', ');
    return {
      id: m.machineId,
      tone: m.level === 'red' ? 'blocked' : undefined,
      values: { machine: `${m.code} ${m.name}`, plan: Math.round(m.plannedKg), made: Math.round(m.madeKg), pct: m.pct, operator: ops, capacity: m.capacityPct },
      cells: {
        machine: (
          <span>
            <span className="font-semibold">{m.code}</span> <span className="text-xs text-slate-500">{m.name}</span>
          </span>
        ),
        plan: kgf(m.plannedKg),
        made: kgf(m.madeKg),
        pct: m.pct === null ? '–' : <span className={`font-semibold ${m.level === 'red' ? 'text-rose-700' : m.level === 'green' ? 'text-emerald-700' : 'text-slate-700'}`}>{m.pct}%</span>,
        operator: ops || '–',
        capacity: (
          <span className="inline-block">
            <Bar pct={m.capacityPct} level={m.capacityLevel} />
            <span className="text-[10px] text-slate-500">{m.capacityKg ? `${kgf(m.loadKg)} / ${kgf(m.capacityKg)}` : 'capacity not set'}</span>
          </span>
        ),
      },
    };
  });

  const cardRows: TemplateRow[] = data.cards.flatMap((c) =>
    c.lines.map((l) => ({
      id: `${c.id}-${l.id}`,
      tone: l.done >= l.planned ? ('ok' as const) : undefined,
      values: {
        cardNo: c.cardNo,
        order: l.poNumber,
        mark: `${l.partCode ? `${l.partCode} / ` : ''}${l.markNo}`,
        section: `${l.section ?? ''}${l.lengthMm ? ` · ${l.lengthMm} mm` : ''}`,
        pcs: l.planned,
        kg: l.unitWtKg ? Math.round(l.planned * l.unitWtKg) : null,
        stage: stageDef(c.stage).label,
        machine: c.machineCode ?? '',
        operator: `${c.operatorName}${c.operatorKind === 'CONTRACTOR' ? ` (contractor${c.contractor ? ` ${c.contractor}` : ''})` : ''}`,
        date: c.cardDate.slice(0, 10),
      },
      cells: {
        cardNo: <span className="font-semibold">{c.cardNo}</span>,
        pcs: `${l.done} / ${l.planned}`,
        drawing: <DrawingLink orderId={l.orderId} mark={l.markNo} />,
      },
      action: (
        <a href={`#card-${c.id}`} className="text-xs font-semibold text-blue-700 underline">
          Record qty
        </a>
      ),
    })),
  );

  return (
    <div className="space-y-4">
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{msg}</div>}
      <StageShareCard share={data.share} pipeline={data.pipeline} />
      <Card title="Stage pipeline (kg waiting · no. of cards)">
        <div className="flex flex-wrap gap-2">
          {data.pipeline.map((p, i) => {
            const n = cardsByStage.get(p.key) ?? 0;
            return (
              <TemplateTile
                key={p.key}
                small
                money={false}
                active={stage === p.key}
                onClick={p.key !== 'READY' ? () => setStage(stage === p.key ? null : p.key) : undefined}
                tile={{
                  key: p.key,
                  label: `${i + 1}. ${p.label}`,
                  kg: p.kg,
                  count: n,
                  countLabel: n === 1 ? 'card' : 'cards',
                  sub: p.key === 'CUTTING' ? `${p.items} section(s)` : p.key === 'READY' ? 'ready, not dispatched' : `${p.items} line(s) ready${p.comingKg > 0 ? ` · ${(p.comingKg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} MT coming after ${p.comingAfter ?? 'the previous stage'}` : ''}`,
                  tone: p.key === 'READY' ? 'ok' : p.kg > 0 ? 'info' : 'neutral',
                }}
              />
            );
          })}
        </div>
        <div className="mt-2">
          {stage ? (
            <TemplateBreadcrumb trail={[{ label: 'All stages', onClick: () => setStage(null) }, { label: `Plan ${stageDef(stage).label.toLowerCase()}` }]} onBack={() => setStage(null)} />
          ) : (
            <p className="text-xs text-slate-500">Click a stage to plan it: only what is ready for that stage is shown. Qty recorded on a card moves the pieces to the next stage.</p>
          )}
        </div>
      </Card>

      {stage && (
        <PlanStage
          stage={stage}
          orderId={orderId}
          canEdit={data.canEdit}
          onDone={(t) => {
            setMsg(t);
            setStage(null);
            router.refresh();
          }}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Machines today (plan vs made – red below 70 %)">
          <TemplateTable columns={MACHINE_COLS} rows={machineRows} exportName="Machines today" searchPlaceholder="Search machine / operator" dense empty="No machines planned today." />
        </Card>
        <Card title="Needs attention">
          {data.attention.length ? (
            <ul className="space-y-2 text-sm">
              {data.attention.map((a, i) => (
                <li key={i} className="flex items-start gap-2">
                  <StatusPill status={a.kind} tone={a.kind.startsWith('Machine') ? 'blocked' : 'due'} />
                  {a.href ? (
                    <Link className="text-blue-700 hover:underline" href={a.href}>
                      {a.text}
                    </Link>
                  ) : (
                    <span>{a.text}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-emerald-700">Nothing needs attention.</p>
          )}
          <p className="mt-2 text-[11px] text-slate-500">Unvalidated drawings · open flags · reassign requests awaiting Puja · machines behind plan.</p>
        </Card>
      </div>

      <CardStepEntry canEdit={data.canEdit} />

      <Card title={`Production cards – all open lines${orderId ? ' (this order)' : ''}`}>
        <TemplateTable columns={CARD_COLS} rows={cardRows} exportName="Production cards" searchPlaceholder="Search card, order, mark, machine, operator" actionLabel="Action" empty="No open stage cards." />
      </Card>

      <Card title={`Record qty on open cards${orderId ? ' (this order)' : ''}`}>
        {data.cards.length ? (
          data.cards.map((c) => (
            <StageCardBox
              key={c.id}
              card={c}
              canEdit={data.canEdit}
              onDone={(t) => {
                setMsg(t);
                router.refresh();
              }}
            />
          ))
        ) : (
          <p className="text-sm text-slate-500">No open stage cards.</p>
        )}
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
    <div id={`card-${card.id}`} className="mb-3 scroll-mt-20 rounded-lg border border-slate-200 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-bold">{card.cardNo}</span>
        <StatusPill status={stageDef(card.stage).label} tone="info" />
        {card.machineCode && <span>Machine {card.machineCode}</span>}
        <span>
          Operator: {card.operatorName} ({card.operatorKind === 'CONTRACTOR' ? `contractor${card.contractor ? ` ${card.contractor}` : ''}` : 'in-house'})
        </span>
        <span className="text-slate-500">Planned date {card.cardDate.slice(0, 10)}</span>
        <span className="text-slate-500">
          {kgf(card.doneKg)} / {kgf(card.plannedKg)}
        </span>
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
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-[11px] uppercase text-slate-500">
              <th className="px-2 py-1">Order</th>
              <th className="px-2 py-1">Mark</th>
              <th className="px-2 py-1">Part code</th>
              <th className="px-2 py-1">Section · length</th>
              <th className="px-2 py-1 text-right">Planned</th>
              <th className="px-2 py-1 text-right">Done</th>
              {canEdit && <th className="px-2 py-1 text-right">Record qty</th>}
            </tr>
          </thead>
          <tbody>
            {card.lines.map((l) => (
              <tr key={l.id} className="border-b border-slate-50">
                <td className="px-2 py-1">{l.poNumber}</td>
                <td className="px-2 py-1">
                  {l.markNo} <DrawingLink orderId={l.orderId} mark={l.markNo} />
                </td>
                <td className="px-2 py-1">{l.partCode ?? '–'}</td>
                <td className="px-2 py-1">
                  {l.section ?? ''} {l.lengthMm ? `· ${l.lengthMm} mm` : ''}
                </td>
                <td className="px-2 py-1 text-right">{l.planned}</td>
                <td className="px-2 py-1 text-right">{l.done}</td>
                {canEdit && (
                  <td className="px-2 py-1 text-right">
                    {l.done < l.planned ? (
                      <div className="flex items-center justify-end gap-1">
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
                      <StatusPill status="done" tone="ok" />
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isMachine && <p className="mt-1 text-[11px] text-slate-500">Recorded qty is booked as a Production Entry on the card line (released production cards only).</p>}
      {card.operatorKind === 'CONTRACTOR' && <p className="mt-1 text-[11px] text-slate-500">Contractor card: recorded qty builds the running bill.</p>}
      <FormError error={error} />
    </div>
  );
}

const READY_COLS = (machine: boolean): TColumn[] => [
  { key: 'order', label: 'Order' },
  { key: 'mark', label: 'Mark' },
  { key: 'partCode', label: 'Part code' },
  { key: 'section', label: 'Section · length' },
  ...(machine ? [{ key: 'operation', label: 'Operation' }] : []),
  { key: 'ready', label: 'Ready', align: 'right', filter: false },
  { key: 'kg', label: 'Kg', align: 'right', filter: false },
  { key: 'pick', label: 'Tick · pcs on card', filter: false, sort: false, noExport: true },
];
const CUT_COLS: TColumn[] = [
  { key: 'section', label: 'Section' },
  { key: 'pcs', label: 'Open pcs', align: 'right', filter: false },
  { key: 'kg', label: 'Open kg', align: 'right', filter: false },
  { key: 'orders', label: 'Orders', filter: false },
  { key: 'bars', label: 'Bars (length · available → bars to cut)', filter: false, sort: false },
];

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
  const picked = stage === 'CUTTING' ? Object.values(bars).some((v) => Number(v) > 0) : Object.values(ticks).some((v) => Number(v) > 0);
  // Template SAT-02: "Create card (blocked without machine and operator)".
  const missing = [
    !picked && 'tick rows',
    def.machine && !machineId && 'machine',
    !operator.trim() && (stage === 'STAGE_INSPECTION' ? 'inspector' : 'operator'),
    (kind === 'CONTRACTOR' || stage === 'GALVANISING') && !contractor && (stage === 'GALVANISING' ? 'galvaniser' : 'contractor'),
  ].filter(Boolean) as string[];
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
      lines: Object.entries(ticks)
        .filter(([, v]) => Number(v) > 0)
        .map(([key, v]) => ({ key, pcs: Number(v) })),
      bars: Object.entries(bars)
        .filter(([, v]) => Number(v) > 0)
        .map(([k, v]) => ({ sectionKey: k.split('|')[0], barLengthMm: Number(k.split('|')[1]), qtyBars: Number(v) })),
    });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone(`Card ${r.data.cardNo} created${'planNo' in r.data && r.data.planNo ? ` (daily plan ${r.data.planNo}, ${r.data.cards} production card(s))` : ''}${r.data.warnings.length ? ` – ${r.data.warnings.join(' ')}` : ''}`);
  };

  const readyRows: TemplateRow[] = items.map((i) => ({
    id: i.key,
    values: { order: i.poNumber, mark: i.markNo, partCode: i.partCode ?? '', section: `${i.section}${i.lengthMm ? ` · ${i.lengthMm} mm` : ''}`, operation: i.operation ?? '', ready: i.ready, kg: i.readyKg === null ? null : Math.round(i.readyKg) },
    cells: {
      mark: (
        <span>
          {i.markNo} <DrawingLink orderId={i.orderId} mark={i.markNo} />
        </span>
      ),
      section: (
        <span>
          {i.section}
          {i.lengthMm ? ` · ${i.lengthMm} mm` : ''}
          {i.note && <span className="block text-[11px] text-slate-500">{i.note}</span>}
        </span>
      ),
      kg: kgf(i.readyKg),
      pick: (
        <span className="flex items-center gap-1">
          <input type="checkbox" checked={!!ticks[i.key]} onChange={(e) => setTicks({ ...ticks, [i.key]: e.target.checked ? String(i.ready) : '' })} />
          <input className={`${fieldCls} w-20 py-0.5`} type="number" min={0} max={i.ready} value={ticks[i.key] ?? ''} onChange={(e) => setTicks({ ...ticks, [i.key]: e.target.value })} />
        </span>
      ),
    },
  }));
  const cutRows: TemplateRow[] = (data?.cutting ?? []).map((s) => ({
    id: s.sectionKey,
    tone: s.bars.length ? undefined : 'blocked',
    values: { section: s.label, pcs: s.openPieces, kg: s.openKg === null ? null : Math.round(s.openKg), orders: s.orders.join(', '), bars: s.bars.map((b) => `${b.lengthMm} mm × ${b.available}`).join(', ') },
    cells: {
      section: <span className="font-semibold">{s.label}</span>,
      kg: kgf(s.openKg),
      orders: <span className="text-xs">{s.orders.join(', ')}</span>,
      bars: s.bars.length ? (
        <span className="flex flex-col gap-1">
          {s.bars.map((b) => (
            <span key={b.lengthMm} className="flex items-center gap-2 text-xs">
              <span className="w-40">
                {b.lengthMm} mm · {b.available} ({b.source})
              </span>
              <input className={`${fieldCls} w-20 py-0.5`} type="number" min={0} max={b.available} value={bars[`${s.sectionKey}|${b.lengthMm}`] ?? ''} onChange={(e) => setBars({ ...bars, [`${s.sectionKey}|${b.lengthMm}`]: e.target.value })} />
            </span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-rose-700">no bar in the plant</span>
      ),
    },
  }));

  return (
    <Card title={`Plan a stage – ${def.label}`}>
      {!data && !error && <p className="text-sm text-slate-500">Loading what is ready…</p>}
      {data && stage === 'CUTTING' && (
        <div className="mb-4 space-y-3">
          {data.startNow && data.startNow.allocations.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="mb-2 text-sm font-semibold text-emerald-800">
                From open stock first – {data.startNow.summary.mt} MT across {data.startNow.summary.orders} order(s){' '}
                <Link href="/factory/from-stock" className="text-xs font-normal underline">
                  (Can start now from stock)
                </Link>
              </div>
              <div className="overflow-x-auto">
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
                                Approve allocation (Puja)
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-[11px] text-emerald-800">After Puja&apos;s approval the bars are reserved to the order (Uncut assigned) and appear below. Physical verification pending until stock take.</p>
            </div>
          )}
          <div className="text-sm font-semibold text-slate-700">Uncut assigned stock: tick sections and bars to cut</div>
          <TemplateTable columns={CUT_COLS} rows={cutRows} exportName="Ready for cutting" searchPlaceholder="Search section / order" empty="No uncut assigned stock." />
        </div>
      )}
      {data && stage !== 'CUTTING' && (
        <div className="mb-4">
          <TemplateTable
            columns={READY_COLS(def.machine)}
            rows={readyRows}
            exportName={`Ready for ${def.label}`}
            searchPlaceholder="Search order, mark, part code, section"
            empty={`Nothing ready for ${def.label.toLowerCase()}${stage === 'GALVANISING' ? ' (only lots cleared at hold point 4.1)' : ''}.`}
          />
        </div>
      )}
      {data && canEdit && (
        <div className="space-y-2 rounded-lg bg-slate-50 p-3">
          <div className="text-xs font-semibold uppercase text-slate-600">Add to production card</div>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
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
                    <StatusPill status={machine.capacityPct === null ? 'not set' : `${machine.capacityPct}%`} tone={LEVEL_TONE[machine.level]} />
                    <span className="text-[10px] text-slate-500">{machine.capacityKg ? `${kgf(machine.loadKg)} + ${kgf(chosenKg)} / ${kgf(machine.capacityKg)}` : 'capacity not set in the machine master'}</span>
                  </div>
                )}
              </div>
            )}
            {stage !== 'GALVANISING' && (
              <div>
                <label className={labelCls}>Operator type</label>
                <select className={fieldCls} value={kind} onChange={(e) => setKind(e.target.value as 'INHOUSE' | 'CONTRACTOR')}>
                  <option value="INHOUSE">In-house</option>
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
            <div className="flex flex-col justify-end gap-1">
              <Button disabled={busy || missing.length > 0} onClick={submit}>
                {busy ? 'Creating…' : 'Create card'}
              </Button>
              {missing.length > 0 && <span className="text-[11px] text-amber-800">Needs: {missing.join(', ')}</span>}
            </div>
          </div>
        </div>
      )}
      <FormError error={error} />
    </Card>
  );
}
