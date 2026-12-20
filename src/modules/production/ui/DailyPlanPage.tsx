'use client';

import { isAdminRole } from '@/lib/auth/session';
import { BomChip, BomChips } from '@/components/BomChip';
import { PartMark } from '@/modules/assembly/ui/PartMark';
import { NO_FILTERS, PlanFilterBar, PlanTabs, filterDrafts, filterRows, type BoardFilters, type BoardTab } from './PlanBoard';
import { barsForOrder, nestPieces, planPrefill, scrapTone, type SmRow } from '@/lib/planning/stockMissing';
import { MoreList } from '@/components/MoreList';
import { FreeCutPanel, MapToOrderButton } from './MapToOrder';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  clearExceptionAction,
  closePlanAction,
  dayReportAction,
  entryMachinesAction,
  generateCardsAction,
  listExceptionsAction,
  listPlansAction,
  planOptionsAction,
  releasePlanAction,
  savePlanAction,
  setMarkRouteAction,
  setOperationMachineAction,
  setOrderPriorityAction,
  validateCardAction,
} from '@/app/actions/dailyPlan';
import { can } from '@/lib/auth/permissions';
import { factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';
import { qrSvg } from '@/lib/qr';
import { entryUrl } from '@/lib/planning/prodStages';
import { overrideCardDrawingAction } from '@/app/actions/approvedDrawings';
import { ApprovedDrawingCell } from '@/modules/drawingmap/ui/ApprovedDrawingCell';
import { isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { cardBarGroups } from '@/lib/planning/cutNextStep';
import type { DayReport, EntryMachine, ExceptionRow, LotDecisionRow, PlanOptions, PlanView } from '../dailyPlanTypes';
import { LotDecisions, ReceiptPlanPanel } from './ReceiptPlan';
import { lotsAwaitingDecisionAction } from '@/app/actions/dailyPlan';
import { nextWorkingDay } from '@/lib/planning/receiptPlan';
import { errOf, isFresh, okOr, useLoadEffect } from '@/lib/ui/initial';
import { cardJobContextAction, setCardJobAction } from '@/app/actions/dailyPlan';
import { CardJobBar, StageJob, type CardJobContext } from './CardJob';
import { McTag } from '@/modules/orders/ui/McTag';
import { ProvisionalTag } from '@/modules/orders/ui/ProvisionalTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { cutFilterOn, cutFilterOptions, cutMatch, cutMatchAny, resolveCutFilter, sectionOnly, shownOf, withCutFilter, type CutFilter, type CutRow } from '@/lib/factory/cutFilter';
import { CutFilterBar } from '@/modules/factory/ui/CutFilterBar';
import { useCutFilter } from '@/modules/factory/ui/useCutFilter';

// Daily Plan (Puja / Admin every morning) -> production cards -> release (Puja build guide 01-12-2026).
// Production role: view cards, machine plan and reports. No money / rates on this screen.

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const kg = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
const tm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '–');
const field = 'h-10 rounded border border-slate-300 bg-white px-2 text-sm';
const btn = 'h-10 rounded px-3 text-sm font-semibold disabled:opacity-50';

type Line = { item: string; sectionKey: string; barLengthMm: string; qtyBars: string; remarks: string; orderId?: number };
const EMPTY: Line = { item: '', sectionKey: '', barLengthMm: '', qtyBars: '', remarks: '' };
/** Only the saved fields go to the server (orderId only narrows the bar choice on screen). */
const toSave = (ls: Line[]) => ls.filter((l) => l.sectionKey).map(({ item, sectionKey, barLengthMm, qtyBars, remarks }) => ({ item, sectionKey, barLengthMm, qtyBars, remarks }));

/** First data of the screen, read by the server page for `date` (the plan date the screen opens on). */
export type DailyPlanInitial = { date: string; opts: Awaited<ReturnType<typeof planOptionsAction>>; plans: Awaited<ReturnType<typeof listPlansAction>>; machines: Awaited<ReturnType<typeof entryMachinesAction>>; flags: Awaited<ReturnType<typeof listExceptionsAction>>; lotFlags: Awaited<ReturnType<typeof lotsAwaitingDecisionAction>>; jobCtx: Awaited<ReturnType<typeof cardJobContextAction>> };

export function DailyPlanPage({
  role,
  initial,
  cut: cutInitial,
  board,
  boardRows,
}: {
  role: string;
  initial?: DailyPlanInitial;
  /** Section / cut-length filter from the URL (fsec / flen, Puja 10-12-2026). */
  cut?: CutFilter;
  /** The server-drawn machine-type board, shown under the filter bar (it filters by the same fsec). */
  board?: React.ReactNode;
  /** Sections of the board's card lines (for the dropdown). */
  boardRows?: CutRow[];
}) {
  const admin = isAdminRole(role);
  // One section filter for the tab: the client lists below filter at once; the URL change redraws the board too.
  const [cut, setCut] = useCutFilter(cutInitial ?? null, true);
  const [receiptRows, setReceiptRows] = useState<{ rows: CutRow[]; groups: { section: string; lengths: number[] }[] }>({ rows: [], groups: [] });
  const shop = can(role, 'production.edit');
  const [qrLine, setQrLine] = useState<number | null>(null);
  const editRoute = (planId: number, orderId: number, markNo: string, current: string[]) => {
    const v = window.prompt(
      `Process route of mark ${markNo} (stage codes in order, cutting first):\nCROPPING / SHEARING, PUNCHING, DRILLING, NOTCHING, BENDING, WELDING, ANNEALING, THREADING, NUMBERING (= marking)\nType AUTO to go back to the drawing / register route.`,
      current.join(', '),
    );
    if (v === null) return;
    const reason = v.trim().toUpperCase() === 'AUTO' ? '' : (window.prompt('Reason (optional)') ?? '');
    void run(setMarkRouteAction({ orderId, markNo, route: v, reason, planId }), (x) => `${x.markNo}: route ${x.route ? x.route.join(' → ') : 'back to drawing / register'}${x.regenerated ? ` – cards of ${x.regenerated} regenerated` : ' – applies to the next cards'}.`);
  };
  const [tab, setTab] = useState<'plan' | 'report' | 'flags'>('plan');
  // Puja 06-12-2026: plans are made for tomorrow (next working day, Sunday off).
  const [date, setDate] = useState(() => initial?.date ?? nextWorkingDay(today()));
  const [mode, setMode] = useState<'normal' | 'receipts'>('normal');
  const [lotFlags, setLotFlags] = useState<LotDecisionRow[]>(okOr(initial?.lotFlags, []));
  const say = useCallback((tone: 'red' | 'green' | 'amber', text: string) => setMsg({ tone, text }), []);
  const [opts, setOpts] = useState<PlanOptions | null>(okOr(initial?.opts, null));
  const [plans, setPlans] = useState<PlanView[]>(okOr(initial?.plans, []));
  const [machines, setMachines] = useState<EntryMachine[]>(okOr(initial?.machines, []));
  const [lines, setLines] = useState<Line[]>([{ ...EMPTY }]);
  const [editing, setEditing] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tone: 'red' | 'green' | 'amber'; text: string } | null>(() => {
    const text = errOf(initial?.plans) || errOf(initial?.opts);
    return text ? { tone: 'red', text } : null;
  });
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<DayReport | null>(null);
  const [flags, setFlags] = useState<ExceptionRow[]>(okOr(initial?.flags, []));
  // Report range + order filter (default: the plan date only).
  const [rTo, setRTo] = useState('');
  const [rOrder, setROrder] = useState('');
  // Page filter bar + board tab (user 04-12-2026): filters the New plan sections and the 4-tab table.
  const [bf, setBf] = useState<BoardFilters>(NO_FILTERS);
  const [boardTab, setBoardTab] = useState<BoardTab>('PLAN');
  const allLots = opts?.lots ?? [];
  // User 05-12-2026: once a row is added to the plan it is no longer offered in Plan now (no double planning) – rows
  // in the New plan lines and in today's saved draft plans (item = works order no. + section, rule 241) are left out.
  const planned = useMemo(() => {
    const k = new Set<string>();
    for (const l of lines) if (l.sectionKey && l.item) k.add(`${l.item}|${l.sectionKey}`);
    for (const p of plans) if (p.status === 'DRAFT') for (const l of p.lines) if (l.item) k.add(`${l.item}|${l.sectionKey}`);
    return k;
  }, [lines, plans]);
  // Section / cut-length filter (Puja 10-12-2026): options = the sections and cut lengths on this tab (board card lines,
  // section rows to plan, the plan's cards, the receipt plan's groups); filtered in memory.
  const openLengths = (r: SmRow) => (r.pieces ?? []).filter((p) => p.open > 0).map((p) => p.lengthMm);
  const cutRows = useMemo<CutRow[]>(
    () => [
      ...(boardRows ?? []),
      ...allLots.flatMap((r): CutRow[] => (openLengths(r).length ? openLengths(r).map((lengthMm) => ({ section: r.section || r.sectionKey, lengthMm })) : [{ section: r.section || r.sectionKey, lengthMm: null }])),
      ...plans.flatMap((p): CutRow[] => [
        ...p.cards.flatMap((c): CutRow[] => (c.lines.length ? c.lines.map((l) => ({ section: c.sectionLabel, lengthMm: l.cutLengthMm })) : [{ section: c.sectionLabel, lengthMm: null }])),
        ...p.lines.map((l) => ({ section: l.sectionLabel, lengthMm: null })),
      ]),
      ...(mode === 'receipts' ? receiptRows.rows : []),
    ],
    [boardRows, allLots, plans, mode, receiptRows],
  );
  const cutF = useMemo(() => resolveCutFilter(cut, cutRows), [cut, cutRows]);
  const cutOn = cutFilterOn(cutF);
  const cutOpts = useMemo(() => cutFilterOptions(cutRows, cutF), [cutRows, cutF]);
  const lotsBase = useMemo(() => filterRows(allLots, bf).filter((r) => !(r.tab === 'PLAN' && planned.has(`${worksOrderNo(r.orderId)}|${r.sectionKey}`))), [allLots, bf, planned]);
  const lots = useMemo(() => (cutOn ? lotsBase.filter((r) => cutMatchAny(cutF, r.section || r.sectionKey, openLengths(r))) : lotsBase), [lotsBase, cutOn, cutF]);
  // Cards of each plan with an open line of the section / length; plan lines (bars) by section only.
  const shownPlans = useMemo(
    () =>
      plans.map((p) => {
        const cards = cutOn ? p.cards.filter((c) => cutMatchAny(cutF, c.sectionLabel, c.lines.map((l) => l.cutLengthMm))) : p.cards;
        const lines = cutOn ? p.lines.filter((l) => cutMatch(sectionOnly(cutF), l.sectionLabel, null)) : p.lines;
        const cardNos = new Set(cards.map((c) => c.cardNo));
        return { p, cards, lines, machinePlan: cutOn ? p.machinePlan.filter((m) => cardNos.has(m.cardNo)) : p.machinePlan };
      }),
    [plans, cutOn, cutF],
  );
  const visiblePlans = cutOn ? shownPlans.filter((x) => x.cards.length || x.lines.length) : shownPlans;
  const nCards = plans.reduce((t, p) => t + p.cards.length, 0);
  const nCardsShown = shownPlans.reduce((t, x) => t + x.cards.length, 0);
  const nGroupsShown = receiptRows.groups.filter((g) => cutMatchAny(cutF, g.section, g.lengths)).length;
  const cutCount =
    mode === 'receipts'
      ? shownOf(nGroupsShown, receiptRows.groups.length, 'cutting groups (received material)')
      : `${shownOf(nCardsShown, nCards, 'cards')} (${date.split('-').reverse().join('-')}) · ${shownOf(lots.length, lotsBase.length, 'section rows to plan')}`;
  const drafts = useMemo(() => filterDrafts(opts?.draftBomRows ?? [], bf), [opts, bf]);
  const planKeys = useMemo(() => new Set(lots.filter((r) => r.tab === 'PLAN').map((r) => r.sectionKey)), [lots]);
  // Manufacturing clearance per order (Puja 10-12-2026): shown on the priority list and the card lines, never a block.
  const mc = useOrderMc([...(opts?.priorities ?? []).map((p) => p.orderId), ...plans.flatMap((p) => p.cards.flatMap((c) => c.lines.map((l) => l.orderId)))]);

  const load = useCallback(() => {
    void planOptionsAction().then((r) => (r.success ? setOpts(r.data) : setMsg({ tone: 'red', text: r.error })));
    void listPlansAction(date).then((r) => (r.success ? setPlans(r.data) : setMsg({ tone: 'red', text: r.error })));
    void entryMachinesAction().then((r) => r.success && setMachines(r.data));
    void listExceptionsAction(false).then((r) => r.success && setFlags(r.data));
    void lotsAwaitingDecisionAction().then((r) => r.success && setLotFlags(r.data));
  }, [date]);
  useLoadEffect(load, initial);
  // The machine-type board above is drawn on the server; its forms (release selected cards, section → machine) redirect
  // back here with fresh `initial` data: take it when it is for the date on screen (the first render already used it).
  const firstInitial = useRef(initial);
  useEffect(() => {
    if (!initial || initial === firstInitial.current || initial.date !== date) return;
    if (initial.opts.success) setOpts(initial.opts.data);
    if (initial.plans.success) setPlans(initial.plans.data);
    if (initial.machines.success) setMachines(initial.machines.data);
    if (initial.flags.success) setFlags(initial.flags.data);
    if (initial.lotFlags.success) setLotFlags(initial.lotFlags.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  const router = useRouter();
  useEffect(() => {
    if (tab === 'report') void dayReportAction({ from: date, to: rTo || date, orderId: rOrder || null }).then((r) => (r.success ? setReport(r.data) : setMsg({ tone: 'red', text: r.error })));
  }, [tab, date, rTo, rOrder]);
  const release = (p: PlanView) => {
    const pending = p.cards.filter((c) => !c.validated).map((c) => c.cardNo);
    let reason: string | undefined;
    if (pending.length) {
      const v = window.prompt(`Not validated by Tanmay: ${pending.join(', ')}.\nAdmin override – reason for releasing without his validation (logged):`);
      if (!v || !v.trim()) return;
      reason = v.trim();
    }
    void run(releasePlanAction(p.id, reason), (x) => `${x.planNo} released: ${x.operations} machine operation(s) logged.${x.validationOverride.length ? ` Released without validation of ${x.validationOverride.join(', ')} (override logged).` : ''}${x.outsideCards.length ? ` Outside job-work card(s): ${x.outsideCards.join(', ')}.` : ''}`);
  };

  const run = async <T,>(p: Promise<{ success: true; data: T } | { success: false; error: string }>, ok: (d: T) => string) => {
    setBusy(true);
    setMsg(null);
    const r = await p;
    setBusy(false);
    if (!r.success) return setMsg({ tone: 'red', text: r.error }), null;
    setMsg({ tone: 'green', text: ok(r.data) });
    load();
    router.refresh(); // the server-drawn machine-type board above shows the new card / plan state too
    return r.data;
  };

  // Job allocation per card stage (Puja 07-12-2026): who may allocate + contractor list, loaded once.
  const [jobCtx, setJobCtx] = useState<CardJobContext | null>(okOr(initial?.jobCtx, null));
  useEffect(() => {
    if (!isFresh(initial)) void cardJobContextAction().then((r) => r.success && setJobCtx(r.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setJob = (cardId: number, opId: number | null, to: string, contractorPartyId: number | null, what: string) =>
    void run(setCardJobAction({ cardId, opId, to, contractorPartyId }), (x) => (x.changed ? `${what}: job to ${x.label}${opId ? '' : ` (${x.changed} of ${x.stages} stage(s) changed)`}.` : `${what}: already ${x.label}.`));

  const setLine = (i: number, k: keyof Line, v: string) =>
    setLines((ls) => ls.map((l, j) => (j !== i ? l : { ...l, [k]: v, ...(k === 'sectionKey' ? { barLengthMm: '', orderId: undefined } : {}) })));

  const save = async () => {
    const d = await run(savePlanAction({ planId: editing, date, lines: toSave(lines) }), (x) => `Draft ${x.planNo} saved.`);
    if (d) setEditing(d.planId);
  };
  const saveAndGenerate = async () => {
    const d = await run(savePlanAction({ planId: editing, date, lines: toSave(lines) }), (x) => `Draft ${x.planNo} saved.`);
    if (!d) return;
    setEditing(d.planId);
    await run(generateCardsAction(d.planId), (x) => `${x.cards} card(s) generated for ${x.planNo}.${x.warnings.length ? ' ' + x.warnings.join(' ') : ''}${x.notes.length ? ' ' + x.notes.join(' ') : ''}`);
  };
  // "+ Add to today's plan" from a Plan now row: section, bar length (order's indented lengths) and bars pre-filled.
  const addFromRow = (r: SmRow) => {
    const sec = opts?.sections.find((x) => x.sectionKey === r.sectionKey);
    const pf = planPrefill(r, barsForOrder(r.bars, r.indentedLengths, r.orderId), sec?.kgPerM ?? null);
    const line: Line = { item: worksOrderNo(r.orderId), sectionKey: r.sectionKey, barLengthMm: pf ? String(pf.barLengthMm) : '', qtyBars: pf ? String(pf.bars) : '', remarks: '', orderId: r.orderId };
    setLines((ls) => [...ls.filter((l) => l.sectionKey), line]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const edit = (p: PlanView) => {
    setEditing(p.id);
    setLines(p.lines.map((l) => ({ item: l.item ?? '', sectionKey: l.sectionKey, barLengthMm: String(l.barLengthMm), qtyBars: String(l.qtyBars), remarks: l.remarks ?? '' })));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
    {(cutRows.length > 0 || cutOn) && (
      <section className="rounded border bg-white px-3 pt-2" aria-label="Section filter">
        <CutFilterBar sections={cutOpts.sections} lengths={cutOpts.lengths} sec={cutF.sec} len={cutF.len} count={cutCount} onPick={setCut} textClass="text-xs" />
      </section>
    )}
    {board}
    <div className="mx-auto max-w-6xl space-y-4 p-3 text-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">Daily Plan &amp; Production Cards</h1>
        <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
        {(['plan', 'report', 'flags'] as const).map((t) => (
          <button key={t} className={`${btn} ${tab === t ? 'bg-blue-600 text-white' : 'bg-slate-100'}`} onClick={() => setTab(t)}>
            {t === 'plan' ? 'Plan & cards' : t === 'report' ? 'Machine day report' : `Flags to Puja (${flags.length + lotFlags.length})`}
          </button>
        ))}
        <a className="text-sm text-blue-700 underline" href={withCutFilter('/factory/machine-plan', cutF)}>Machine plan – next 5 days →</a>
        <a className="text-sm text-blue-700 underline" href="/production/daily">Production Entry →</a>
      </div>
      {msg && <div className={`rounded p-2 text-sm ${msg.tone === 'red' ? 'bg-red-50 text-red-800' : msg.tone === 'amber' ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-800'}`}>{msg.text}</div>}

      {tab === 'plan' && (
        <div className="flex flex-wrap gap-1">
          <button className={`${btn} ${mode === 'normal' ? 'bg-slate-700 text-white' : 'bg-slate-100'}`} onClick={() => setMode('normal')}>Plan by section</button>
          <button className={`${btn} ${mode === 'receipts' ? 'bg-slate-700 text-white' : 'bg-slate-100'}`} onClick={() => setMode('receipts')}>Plan from received material</button>
        </div>
      )}
      {tab === 'plan' && mode === 'receipts' && <ReceiptPlanPanel admin={admin} msg={say} cut={cutF} onCutRows={setReceiptRows} onCards={(d) => (setDate(d), setMode('normal'), load(), router.refresh())} />}

      {tab === 'plan' && mode === 'normal' && (
        <>
          {opts && <PlanFilterBar rows={allLots} drafts={opts.draftBomRows ?? []} f={bf} setF={setBf} shown={lots.length + drafts.length} total={allLots.length + (opts.draftBomRows ?? []).length} />}
          {admin && (
            <section className="rounded border bg-white p-3">
              <h2 className="mb-2 font-semibold">{editing ? `Edit draft #${editing}` : 'New plan'} – {date}</h2>
              {opts && opts.sections.length === 0 && <p className="text-sm text-amber-800">No section has open BOM balance (validated BOMs of open orders).</p>}
              <div className="space-y-2">
                {lines.map((l, i) => {
                  const s = opts?.sections.find((x) => x.sectionKey === l.sectionKey);
                  const b = s?.bars.find((x) => String(x.lengthMm) === l.barLengthMm);
                  const kgLine = s?.kgPerM && l.barLengthMm && l.qtyBars ? Number(l.qtyBars) * (Number(l.barLengthMm) / 1000) * s.kgPerM : null;
                  return (
                    <div key={i} className="grid grid-cols-1 gap-2 rounded border border-slate-200 p-2 md:grid-cols-[1fr_1.5fr_1.3fr_0.6fr_1fr_auto]">
                      <input className={field} placeholder="Item (optional)" value={l.item} onChange={(e) => setLine(i, 'item', e.target.value)} />
                      <select className={field} value={l.sectionKey} onChange={(e) => setLine(i, 'sectionKey', e.target.value)}>
                        <option value="">Section (Plan now – bars to plan from)</option>
                        {opts?.sections.filter((x) => planKeys.has(x.sectionKey) || x.sectionKey === l.sectionKey).map((x) => (
                          <option key={x.sectionKey} value={x.sectionKey}>
                            {x.label} – {x.openPieces} pcs{x.openKg !== null ? ` / ${kg(x.openKg)} kg` : ''}
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const row = l.orderId ? allLots.find((r) => r.orderId === l.orderId && r.sectionKey === l.sectionKey) : null;
                        const offered = row ? barsForOrder(row.bars, row.indentedLengths, row.orderId) : (s?.bars ?? []).filter((x) => x.available > 0);
                        if (s && !offered.length)
                          return (
                            <span className="flex h-10 items-center text-xs font-semibold text-rose-700">
                              No bar –&nbsp;<button className="underline" onClick={() => setBoardTab('MISSING')}>see Missing tab</button>
                            </span>
                          );
                        return (
                          <select className={field} value={l.barLengthMm} onChange={(e) => setLine(i, 'barLengthMm', e.target.value)} disabled={!s}>
                            <option value="">{row ? `Bar length (indented for ${worksOrderNo(row.orderId)})` : 'Bar length (in stock / reserved)'}</option>
                            {offered.map((x) => (
                              <option key={x.lengthMm} value={x.lengthMm}>
                                {x.lengthMm} mm – {x.available} available ({x.source})
                              </option>
                            ))}
                          </select>
                        );
                      })()}
                      <input className={field} inputMode="numeric" placeholder="Bars" value={l.qtyBars} onChange={(e) => setLine(i, 'qtyBars', e.target.value.replace(/\D/g, ''))} />
                      <input className={field} placeholder="Remarks / CUT 3x1476+17x75" title="Type CUT 3x1476+17x75 to fix how every bar of this line is cut; else the app nests the bars" value={l.remarks} onChange={(e) => setLine(i, 'remarks', e.target.value)} />
                      <button className={`${btn} bg-slate-100`} onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [{ ...EMPTY }]))}>✕</button>
                      {s && (
                        <div className="text-xs text-slate-600 md:col-span-6">
                          Open BOM balance: <b>{s.openPieces} pcs</b>{s.openKg !== null && <> / {kg(s.openKg)} kg</>} ({s.orders.join(', ')}) · lengths <MoreList items={s.lengths.map((x) => `${x.lengthMm}×${x.open}`)} limit={8} />
                          {b && <> · bars available <b>{b.available}</b> of {b.nos}</>}
                          {kgLine !== null && <> · plan ≈ <b>{kg(kgLine)} kg</b></>}
                          {(() => {
                            // Scrap of the picked bar for this order's open lengths (user 05-12-2026).
                            const row = l.orderId ? allLots.find((r) => r.orderId === l.orderId && r.sectionKey === l.sectionKey) : null;
                            const pieces = row?.pieces ?? s.lengths.map((x) => ({ lengthMm: x.lengthMm, open: x.open }));
                            if (!l.barLengthMm) return null;
                            const n = nestPieces(pieces, [{ lengthMm: Number(l.barLengthMm), available: Number(l.qtyBars) || 1 }], opts?.kerfMm ?? 0, opts?.minOffcutMm ?? 0);
                            const t = scrapTone(n.scrapPct);
                            return <> · <span className={t === 'green' ? 'text-green-700' : t === 'amber' ? 'text-amber-700' : t === 'red' ? 'font-semibold text-rose-700' : ''}>{n.text}{n.remnantMm ? ` · remnant to offcut ${n.remnantMm} mm` : ''}</span></>;
                          })()}
                          {b && Number(l.qtyBars) > b.available && <span className="ml-2 font-semibold text-red-700">more bars than available</span>}
                          {s.openKg !== null && kgLine !== null && kgLine > s.openKg * 1.05 && <span className="ml-2 font-semibold text-amber-700">more than the open BOM balance</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className={`${btn} bg-slate-100`} onClick={() => setLines((ls) => [...ls, { ...EMPTY }])}>+ Add line</button>
                <button className={`${btn} bg-slate-700 text-white`} disabled={busy} onClick={save}>Save draft</button>
                <button className={`${btn} bg-blue-600 text-white`} disabled={busy} onClick={saveAndGenerate}>Generate cards</button>
                {editing && <button className={`${btn} bg-slate-100`} onClick={() => (setEditing(null), setLines([{ ...EMPTY }]))}>New plan</button>}
              </div>
            </section>
          )}

          {opts && (
            <PlanTabs
              rows={lots}
              drafts={drafts}
              tab={boardTab}
              setTab={setBoardTab}
              admin={admin}
              vendorChoices={opts.vendorChoices ?? []}
              onAdd={addFromRow}
              onVendorChanged={(text, ok) => setMsg({ tone: ok ? 'green' : 'red', text })}
              onBomValidated={(text, ok) => (setMsg({ tone: ok ? 'green' : 'red', text }), ok && load())}
            />
          )}

          {opts && opts.priorities.length > 0 && (
            <details className="rounded border bg-white p-3 text-sm" open={admin}>
              <summary className="cursor-pointer font-semibold">Order priority ({opts.priorities.filter((p) => p.priority === 'HIGH').length} High) – the plan fills bars and machines in this order</summary>
              <table className="mt-2 w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Works order</th><th>Due</th><th>Open pcs</th><th>Open kg</th><th>Priority</th><th>Basis</th></tr></thead>
                <tbody>
                  {opts.priorities.map((p) => (
                    <tr key={p.orderId} className="border-t align-top">
                      <td className="p-1"><a className="text-blue-700 underline" href={factoryOrderHref(p.orderId)}>{worksOrderNo(p.orderId)}</a> <McTag mc={mc.get(p.orderId)} orderId={p.orderId} /> <BomChip orderId={p.orderId} /></td>
                      <td>{p.deliveryDue ?? '–'}</td>
                      <td>{p.openPieces}</td>
                      <td>{kg(p.openKg)}</td>
                      <td>
                        {admin ? (
                          <select
                            className={`rounded border px-1 ${p.priority === 'HIGH' ? 'bg-red-50 font-semibold text-red-800' : p.priority === 'LOW' ? 'bg-slate-50 text-slate-600' : ''}`}
                            value={p.source === 'MANUAL' ? p.priority : 'AUTO'}
                            disabled={busy}
                            onChange={(e) => {
                              const v = e.target.value;
                              const why = v === 'AUTO' ? '' : (window.prompt(`Reason for ${worksOrderNo(p.orderId)} = ${v}`) ?? '');
                              void run(setOrderPriorityAction(p.orderId, v, why), (x) => `${worksOrderNo(p.orderId)}: priority ${x.priority === 'AUTO' ? 'back to auto' : x.priority}. Regenerate draft cards to apply.`);
                            }}
                          >
                            <option value="AUTO">Auto ({p.source === 'AUTO' ? p.label : 'from due / forecast'})</option>
                            <option value="HIGH">High</option>
                            <option value="NORMAL">Normal</option>
                            <option value="LOW">Low</option>
                          </select>
                        ) : (
                          <b className={p.priority === 'HIGH' ? 'text-red-700' : ''}>{p.label}</b>
                        )}
                        {p.source === 'MANUAL' && <span className="ml-1 text-slate-500">(set)</span>}
                      </td>
                      <td className="text-slate-500">{p.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}

          {plans.length === 0 && <p className="text-sm text-slate-500">No plan for {date}.</p>}
          {cutOn && plans.length > visiblePlans.length && <p className="text-sm text-slate-500">{plans.length - visiblePlans.length} plan(s) for {date} have no card of this section / cut length (section filter).</p>}
          {visiblePlans.map(({ p, cards: pCards, lines: pLines, machinePlan: pMachinePlan }) => (
            <section key={p.id} className="space-y-3 rounded border bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto font-semibold">
                  {p.planNo} · <span className={p.status === 'RELEASED' ? 'text-green-700' : p.status === 'DRAFT' ? 'text-amber-700' : 'text-slate-500'}>{p.status}</span>
                  <span className="ml-2 text-xs font-normal text-slate-500">by {p.createdBy ?? '–'}{p.releasedAt && ` · released by ${p.releasedBy} ${new Date(p.releasedAt).toLocaleString('en-IN')}`}</span>
                  {p.validationOverride && <span className="ml-2 rounded bg-amber-50 px-1 text-xs font-normal text-amber-800" title={p.validationOverride.reason ?? ''}>released without Satya&apos;s validation – override by {p.validationOverride.by}: {p.validationOverride.reason}</span>}
                </h2>
                {admin && p.status === 'DRAFT' && (
                  <>
                    <button className={`${btn} bg-slate-100`} onClick={() => edit(p)}>Edit lines</button>
                    {p.cards.some((c) => c.ops.some((o) => o.made > 0)) ? (
                  <span className="self-center text-xs font-semibold text-amber-800" title="Production is already entered on a card of this plan – regenerating would lose it">Regenerate: not possible (production entered) – make a new plan</span>
                ) : (
                  <button className={`${btn} bg-slate-100`} disabled={busy} onClick={() => run(generateCardsAction(p.id), (x) => `${x.cards} card(s) generated.${x.warnings.length ? ' ' + x.warnings.join(' ') : ''}${x.notes.length ? ' ' + x.notes.join(' ') : ''}`)}>Regenerate cards</button>
                )}
                    <button className={`${btn} bg-green-600 text-white`} disabled={busy || !p.cards.length} onClick={() => release(p)}>
                      Release{p.cards.some((c) => !c.validated) ? ` (${p.cards.filter((c) => c.validated).length}/${p.cards.length} validated)` : ''}
                    </button>
                    {/* Backlog 3.10: never a silent disabled button. */}
                    {!p.cards.length && <span className="self-center text-xs font-semibold text-amber-800">Release needs cards – Generate / Regenerate cards first.</span>}
                    <button className={`${btn} bg-red-50 text-red-700`} disabled={busy} onClick={() => confirm('Discard this draft?') && run(closePlanAction(p.id), () => 'Draft discarded.')}>Discard</button>
                  </>
                )}
                {admin && p.status === 'RELEASED' && <button className={`${btn} bg-slate-100`} disabled={busy} onClick={() => confirm('Close the plan? Open card lines go back to open BOM balance.') && run(closePlanAction(p.id), () => 'Plan closed.')}>Close plan</button>}
                {p.cards.length > 0 && <a className={`${btn} inline-flex items-center bg-slate-100`} href={`/api/production/cards/pdf?plan=${p.id}`} target="_blank" rel="noreferrer">Print cards</a>}
              </div>
              {cutOn && pCards.length < p.cards.length && (
                <p className="text-xs text-amber-800">
                  Section filter: {shownOf(pCards.length, p.cards.length, 'cards')} shown. Release / Print cards still act on the whole plan (all {p.cards.length} cards); use each card&apos;s print link for one card.
                </p>
              )}
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-600"><tr><th className="p-1">#</th><th>Item</th><th>Section</th><th>Bar mm</th><th>Bars</th><th>Kg</th><th>Source</th><th>Remarks</th></tr></thead>
                <tbody>{pLines.map((l) => <tr key={l.id} className="border-t"><td className="p-1">{l.lineNo}</td><td>{l.item ?? ''}</td><td>{l.sectionLabel}</td><td>{l.barLengthMm}</td><td>{l.qtyBars}</td><td>{kg(l.qtyKg)}</td><td className="text-xs">{l.source}</td><td className="text-xs">{l.remarks}</td></tr>)}</tbody>
              </table>
              {pCards.map((c) => (
                <div key={c.id} className="rounded border border-slate-200 p-2">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <b className="text-base">{c.cardNo}</b>
                    <span>{c.sectionLabel} · bar {c.barLengthMm} mm · {c.barsUsed} bar(s) · {c.pieces} pcs · scrap {c.scrapPct}% ({c.scrapMm} mm/bar)</span>
                    <span className="text-xs text-slate-500">{c.status}</span>
                    {c.material && (
                      <span className="w-full text-xs text-slate-700">
                        <b>Material:</b> {c.material.material} · <b>Location:</b> {c.material.location} · <b>Received from:</b> {c.material.receivedFrom}
                      </span>
                    )}
                    {/* Puja 10-12-2026: BOM of every order on the card (status + link). */}
                    <BomChips orders={c.lines.map((l) => ({ orderId: l.orderId }))} />
                    {c.validated ? (
                      <span className="rounded bg-green-50 px-2 py-0.5 text-xs text-green-800" title={c.validated.note ?? ''}>
                        Validated by {c.validated.by} · {new Date(c.validated.at).toLocaleString('en-IN')}
                        {shop && p.status === 'DRAFT' && <button className="ml-2 underline" disabled={busy} onClick={() => confirm(`Take back the validation of ${c.cardNo}?`) && run(validateCardAction(c.id, true), (x) => `${x.cardNo}: validation taken back.`)}>undo</button>}
                      </span>
                    ) : p.status === 'DRAFT' ? (
                      shop ? (
                        <button className="rounded bg-green-600 px-2 py-0.5 text-xs font-semibold text-white" disabled={busy} onClick={() => run(validateCardAction(c.id, false, ''), (x) => `${x.cardNo} validated by ${x.validatedBy}.`)}>Validate (Satya)</button>
                      ) : (
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Not validated by Tanmay</span>
                      )
                    ) : null}
                    {c.lines.some((l) => !isApprovedForProduction(l.approved)) &&
                      (c.drawingOverride ? (
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800" title={c.drawingOverride.reason ?? ''}>
                          Approved drawing missing – released on override by {c.drawingOverride.by} ({new Date(c.drawingOverride.at).toLocaleString('en-IN')}): {c.drawingOverride.reason}
                        </span>
                      ) : (
                        <span className="rounded bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                          Approved drawing not available – cannot be released
                          {admin && p.status === 'DRAFT' && (
                            <button
                              className="ml-2 rounded bg-rose-600 px-2 py-0.5 text-white"
                              disabled={busy}
                              onClick={() => {
                                const why = window.prompt(`Override for ${c.cardNo}: reason for releasing without the approved drawing?`);
                                if (why && why.trim()) run(overrideCardDrawingAction(c.id, why), () => `${c.cardNo}: override recorded.`);
                              }}
                            >
                              Admin override
                            </button>
                          )}
                        </span>
                      ))}
                    {/* Release gates shown before Release (releasePlan): drawing validation per mark and a machine per operation. */}
                    {p.status === 'DRAFT' && c.lines.some((l) => l.drawingGate) && (
                      <span className="rounded bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                        Drawing not validated – {[...new Set(c.lines.filter((l) => l.drawingGate).map((l) => `${l.markNo}: ${l.drawingGate}`))].slice(0, 3).join('; ')} –{' '}
                        <a className="underline" href="/factory/drawing-validation">validate →</a>
                      </span>
                    )}
                    {p.status === 'DRAFT' && c.ops.some((o) => !o.machineId) && (
                      <span className="rounded bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                        No machine for {c.ops.filter((o) => !o.machineId).map((o) => o.opLabel).join(', ')} – choose it on the card below before Release
                      </span>
                    )}
                    <CardJobBar card={c} ctx={jobCtx} editable={!!jobCtx?.canEdit && c.status !== 'CLOSED' && p.status !== 'CLOSED'} busy={busy} onSet={setJob} />
                    {/* Puja 07-12-2026: entry against the card right where it is shown (pre-filled Production Entry). */}
                    <a className="ml-auto font-semibold text-blue-700 underline" href={entryUrl('', { card: c.cardNo })}>Production entry →</a>
                    <a className="text-blue-700 underline" href={`/api/production/cards/pdf?card=${c.id}`} target="_blank" rel="noreferrer">print</a>
                  </div>
                  <div className="mt-1 text-xs text-slate-700">
                    Pattern bar by bar (cut length × pcs per bar [WO mark] → next step after cutting):
                    {/* Puja 10-12-2026: hole count / dia or the next stage against every cut (src/lib/planning/cutNextStep.ts). */}
                    {cardBarGroups(c).map((g) => (
                      <div key={g.firstBar} className="ml-2">
                        <b>{g.head}</b> {g.scrapPct !== null && <span className="text-slate-500">scrap {g.scrapMm} mm ({g.scrapPct}%)</span>}
                        {g.cuts.map((x, k) => (
                          <div key={k} className="ml-4">
                            {x.lengthMm} × {x.qty} {x.tag}
                            {x.next && <span className="font-semibold text-slate-900"> → {x.next}</span>}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                  <table className="mt-2 w-full text-xs">
                    <thead className="bg-slate-50 text-left text-slate-600"><tr><th className="p-1">Works order</th><th>Mark</th><th>Part code</th><th>BOM line</th><th>Cut mm</th><th>Pcs</th><th>Kg</th><th>Route</th><th>Drawing</th><th>Priority</th><th>Entry / QR</th></tr></thead>
                    <tbody>
                      {c.lines.map((l) => (
                        <tr key={l.id} className="border-t align-top">
                          <td className="p-1">{worksOrderNo(l.orderId)}<ProvisionalTag /* party-ok: provisional check only, the PO is not shown */ po={l.poNumber} /> <McTag mc={mc.get(l.orderId)} orderId={l.orderId} /></td>
                          <td className="font-semibold"><PartMark markNo={l.markNo} partNo={l.partNo} hold={l.supplyHold} /><div className="font-normal text-slate-500">{l.member}</div></td>
                          <td>{l.partCode ?? '–'}</td>
                          <td>#{l.bomLineId}</td>
                          <td>{l.cutLengthMm}</td>
                          <td>{l.plannedPcs}</td>
                          <td>{kg(l.kg)}</td>
                          <td>
                            {l.route.map((r) => `${r.label}${l.made[r.op] ? ` ${l.made[r.op]}/${l.plannedPcs}` : ''}`).join(' → ')}
                            {l.routeSource === 'EDITED' && <span className="ml-1 rounded bg-blue-50 px-1 text-blue-800">edited</span>}
                            {shop && p.status === 'DRAFT' && <button className="ml-1 text-blue-700 underline" onClick={() => editRoute(p.id, l.orderId, l.markNo, l.route.map((r) => r.op))}>edit route</button>}
                            {l.outsideProcess && <div className="font-semibold text-violet-700">→ outside job work after cutting: {l.outsideProcess} (<a className="underline" href="/production/outside">card at release</a>)</div>}{l.routeHold && <div className="text-amber-700">{l.routeHold}</div>}</td>
                          <td>
                            {l.partDrawingFileId ? <a className="text-blue-700 underline" href={`/api/drawings/open?id=${l.partDrawingFileId}&mark=${encodeURIComponent(l.markNo)}`} target="_blank" rel="noreferrer">part drg</a> : <span className="text-amber-700">no part drg</span>}
                            {/* Rule 216: the mark's link opens its per-mark sheet; the combined drawing is a reference only. */}
                            {l.partDrawingRef && <div className="text-[11px] text-slate-500">{l.partDrawingRef}</div>}
                            <ApprovedDrawingCell a={l.approved} />
                          </td>
                          <td className="text-slate-500">{l.priority === 'HIGH' && <b className="text-red-700">High · </b>}{l.priorityNote}</td>
                          <td>
                            <a className="mr-2 font-semibold text-blue-700 underline" href={entryUrl('', { card: c.cardNo, line: l.id })} title="Production Entry for this line (pre-filled)">Entry</a>
                            <button className="text-blue-700 underline" onClick={() => setQrLine(qrLine === l.id ? null : l.id)}>{qrLine === l.id ? 'hide' : 'QR'}</button>
                            {qrLine === l.id && (
                              <a href={entryUrl(window.location.origin, { card: c.cardNo, line: l.id })} target="_blank" rel="noreferrer" className="mt-1 block" title="Production Entry for this line">
                                <span dangerouslySetInnerHTML={{ __html: qrSvg(entryUrl(window.location.origin, { card: c.cardNo, line: l.id }), 140) }} />
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs">
                    {c.ops.map((o) => (
                      <span key={o.id} className="rounded bg-slate-100 px-2 py-1">
                        {o.sequence}. {o.opLabel}:{' '}
                        {admin && p.status === 'DRAFT' ? (
                          <select className="rounded border px-1" value={o.machineId ?? ''} onChange={(e) => run(setOperationMachineAction(o.id, e.target.value), (x) => `${c.cardNo} ${o.opLabel} → ${x.machineCode}`)}>
                            <option value="">choose</option>
                            {machines.filter((m) => m.operation === o.operation).map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
                          </select>
                        ) : (
                          <b>{o.machineCode ?? '–'}</b>
                        )}{' '}
                        {o.made}/{o.plannedPcs} pcs · {kg(o.plannedKg)} kg
                        <StageJob card={c} op={o} ctx={jobCtx} editable={!!jobCtx?.canEdit && c.status !== 'CLOSED' && p.status !== 'CLOSED'} busy={busy} onSet={setJob} />
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {pMachinePlan.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm font-semibold">Machine plan ({pMachinePlan.length})</summary>
                  <table className="mt-1 w-full text-xs">
                    <thead className="bg-slate-50 text-left"><tr><th className="p-1">Machine</th><th>Card</th><th>Seq</th><th>Operation</th><th>Planned pcs</th><th>Planned kg</th></tr></thead>
                    <tbody>{pMachinePlan.map((m, k) => <tr key={k} className="border-t"><td className="p-1 font-semibold">{m.machineCode}</td><td>{m.cardNo}</td><td>{m.sequence}</td><td>{m.opLabel}</td><td>{m.plannedPcs}</td><td>{kg(m.plannedKg)}</td></tr>)}</tbody>
                  </table>
                </details>
              )}
            </section>
          ))}
        </>
      )}

      {tab === 'report' && report && (
        <section className="space-y-3 rounded border bg-white p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-semibold">Machine-wise report – {report.from}{report.to !== report.from ? ` to ${report.to}` : ''}</h2>
            <label className="text-xs">to <input type="date" className={field} value={rTo || date} min={date} onChange={(e) => setRTo(e.target.value)} /></label>
            <select className={field} value={rOrder} onChange={(e) => setROrder(e.target.value)}>
              <option value="">All orders</option>
              {(opts?.priorities ?? []).map((o) => <option key={o.orderId} value={o.orderId}>{worksOrderNo(o.orderId)}</option>)}
            </select>
            <a className="text-blue-700 underline" href={`/api/production/entries/export?from=${report.from}&to=${report.to}${rOrder ? `&orderId=${rOrder}` : ''}`}>Excel</a>
            <a className="text-blue-700 underline" href="/production/daily/list">Entry list</a>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left"><tr><th className="p-1">Machine</th><th>Operation</th><th>Planned pcs</th><th>Made pcs</th><th>Planned kg</th><th>Made kg</th><th>First</th><th>Last</th><th>Longest gap</th><th>Entries</th></tr></thead>
            <tbody>{report.machines.map((m, k) => <tr key={k} className="border-t"><td className="p-1 font-semibold">{m.machineCode}</td><td>{m.operation}</td><td>{m.plannedPcs}</td><td>{m.madePcs}</td><td>{kg(m.plannedKg)}</td><td>{kg(m.madeKg)}</td><td>{tm(m.firstAt)}</td><td>{tm(m.lastAt)}</td><td>{m.idleGapMin} min</td><td>{m.entries}</td></tr>)}</tbody>
          </table>
          <h3 className="font-semibold">Cards (planned / made / balance per operation, bars)</h3>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left"><tr><th className="p-1">Card</th><th>Status</th><th>Operations</th><th>Bars plan</th><th>Bars used (est.)</th><th>Scrap plan</th></tr></thead>
            <tbody>{report.cards.map((c) => <tr key={c.cardNo} className="border-t"><td className="p-1">{c.cardNo}</td><td>{c.status}</td><td>{c.ops.map((o) => `${o.operation} ${o.made}/${o.planned} (bal ${o.balance})`).join(' · ')}</td><td>{c.barsUsed}</td><td>{c.barsConsumed}</td><td>{c.scrapPct}%</td></tr>)}</tbody>
          </table>
          <h3 className="font-semibold">Roll-up by order / mark</h3>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left"><tr><th className="p-1">Works order</th><th>Mark</th><th>BOM line</th><th>Planned</th><th>Cut</th><th>Last operation</th><th>Status</th></tr></thead>
            <tbody>{report.orders.map((o, k) => <tr key={k} className="border-t"><td className="p-1">{worksOrderNo(o.orderId)}</td><td>{o.markNo}</td><td>#{o.bomLineId}</td><td>{o.planned}</td><td>{o.cut}</td><td>{o.lastOp}</td><td>{o.status}</td></tr>)}</tbody>
          </table>
          <h3 className="font-semibold">Entries (server time)</h3>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left"><tr><th className="p-1">Date / shift</th><th>Time</th><th>Machine</th><th>Card</th><th>Mark</th><th>Operation</th><th>Qty</th><th>Source</th><th>Operator</th><th>Remark</th><th>By</th><th>Photo</th></tr></thead>
            <tbody>{report.entries.map((e) => <tr key={e.id} className={`border-t ${e.mapStatus === 'MANUAL' ? 'bg-amber-50' : e.unplanned ? 'bg-orange-50' : ''}`}><td className="p-1">{e.date} {e.shift}</td><td>{tm(e.at)}</td><td>{e.machineCode}</td><td>{e.cardNo ?? (e.mapStatus === 'MANUAL' ? 'to be mapped' : 'Other')}</td><td>{e.markNo ?? ''}</td><td>{e.operation}</td><td>{e.qty}</td><td>{e.source === 'OLD_STOCK' ? 'old stock' : e.source === 'NEW_BAR' ? 'new bar' : ''}</td><td>{e.operator}</td><td>{e.remark}</td><td>{e.by}</td><td>{e.photoKey && <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(e.photoKey)}`} target="_blank" rel="noreferrer">photo</a>}</td></tr>)}</tbody>
          </table>
        </section>
      )}

      {tab === 'flags' && (
        <section className="rounded border bg-white p-3 text-sm">
          <LotDecisions rows={lotFlags} admin={admin} onDone={(ok, text) => (setMsg({ tone: ok ? 'green' : 'red', text }), ok && load())} />
          <h2 className="mb-2 font-semibold">Flags to Puja (cut beyond the card / Other – short supply, map to its order)</h2>
          {flags.length === 0 && <p className="text-slate-500">No open flags.</p>}
          <table className="w-full text-xs">
            <tbody>
              {flags.map((f) => (
                <tr key={f.id} className="border-t align-top">
                  <td className="p-1">{new Date(f.createdAt).toLocaleString('en-IN')}</td>
                  <td className={f.kind === 'OVERRUN' ? 'font-semibold text-red-700' : 'font-semibold text-amber-700'}>{f.kind === 'OVERRUN' ? 'Beyond the card – short supply' : f.kind === 'UNPLANNED' ? 'Other – short supply, map to order' : f.kind}</td>
                  <td>{f.machineCode} · {f.operation}</td>
                  <td>{f.cardNo ?? ''} {f.sectionKey ?? ''} {f.lengthMm ? `${f.lengthMm} mm` : ''}</td>
                  <td>{f.pieces} pcs</td>
                  <td>{f.remark}</td>
                  <td className="whitespace-nowrap">
                    {(f.kind === 'OVERRUN' || f.kind === 'UNPLANNED') && f.pieces > 0 && (
                      <MapToOrderButton exceptionId={f.id} onDone={(m) => { setMsg({ tone: 'green', text: m }); load(); }} />
                    )}{' '}
                    {admin && <button className="text-blue-700 underline" onClick={() => { const n = prompt('Decision / note'); if (n) void run(clearExceptionAction(f.id, n), () => 'Flag cleared.'); }}>clear</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <FreeCutPanel admin={admin} onDone={(m) => { setMsg({ tone: 'green', text: m }); load(); }} />
        </section>
      )}
    </div>
    </>
  );
}
