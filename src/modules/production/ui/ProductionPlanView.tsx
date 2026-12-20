'use client';

import { isAdminRole } from '@/lib/auth/session';
import { PartMark } from '@/modules/assembly/ui/PartMark';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Printer, RefreshCw, Trash2 } from 'lucide-react';
import { Kpi, fmtNum } from '@/components/ServerTable';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { latestLink } from '@/lib/drawingmap/links';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { DrawingNoLink } from '@/modules/drawingmap/ui/DrawingLink';
import {
  bookJobLineAction,
  closeCardAction,
  generateProductionPlanAction,
  markStockShortAction,
  orderProductionPlanAction,
  releaseLineHoldAction,
  replanProductionAction,
  scheduleJobAction,
  setMarkOperationsAction,
  startOptionsAction,
  startProductionAction,
} from '@/app/actions/production';
import type { StartOption } from '../jobTypes';
import { EMPTY_LABOUR, LabourPicker, labourMissing } from './LabourPicker';
import { RequestApprovalButton } from '@/modules/approvalRequests/ui/RequestApprovalButton';
import { SubstitutionRequestButton } from '@/modules/approvalRequests/ui/SubstitutionRequestButton';
import { can } from '@/lib/auth/permissions';
import { FEATURE_KINDS, FEATURE_LABELS } from '@/lib/planning/jobSteps';
import { Badge, Card, Notice, type Tone } from '@/modules/rm/ui/parts';
import { JOB_STATUS_LABELS, type JobLineView, type JobStatus, type JobView, type ProductionPlanView as PlanView } from '../jobTypes';
import { McTag } from '@/modules/orders/ui/McTag';
import { useOrderMc } from '@/modules/orders/ui/useOrderMc';
import { cutFilterOn, cutFilterOptions, cutMatch, cutMatchAny, cutSecKey, resolveCutFilter, sectionOnly, shownOf, type CutRow } from '@/lib/factory/cutFilter';
import { CutFilterBar } from '@/modules/factory/ui/CutFilterBar';
import { useCutFilter } from '@/modules/factory/ui/useCutFilter';
import { worksOrderNo } from '@/lib/orders/worksOrder';

const TONE: Record<JobStatus, Tone> = { NOT_STARTED: 'slate', IN_PROGRESS: 'blue', DONE: 'green', ON_HOLD: 'amber' };
const SRC: Record<JobView['sourceType'], string> = { STOCK: 'Store stock', RECEIPT: 'RM receipt', NEW_RM: 'New RM' };
const today = () => new Date().toISOString().slice(0, 10);
/** The approved drawing has an uploaded sheet (else the link would open "No file has been uploaded"). */
const hasApprovedFile = (plan: PlanView, drawingNo: string) => (plan.drawings.approvedFiles ?? []).includes(drawingKey(drawingNo));
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Printable job card for the factory: what to pull, how to cut, holes by size, next operations, remnant. */
function printJobCard(plan: PlanView, jobs: JobView[]) {
  const w = window.open('', '_blank');
  if (!w) return;
  const rows = jobs
    .filter((j) => j.sourceType !== 'NEW_RM')
    .map((j) => {
      const lines = j.lines
        .map(
          (l) =>
            `<tr><td>${l.partNo ? `<b>${esc(l.partNo)}</b> · ` : ''}${esc(l.markNo)}<br><small>${l.drawingNo ? (hasApprovedFile(plan, l.drawingNo) ? `<a href="${esc(window.location.origin + latestLink('APPROVED', l.drawingNo))}">${esc(l.drawingNo)}</a>` : `${esc(l.drawingNo)} <b style="color:#b91c1c">(approved drawing not available)</b>`) : ''} ${l.drawingRev ? `rev ${esc(l.drawingRev)}` : ''} ${esc(l.memberName ?? '')}</small></td><td>${l.lengthMm ?? ''}</td><td>${l.piecesPlanned}</td><td>${l.steps
              .filter((s) => s.key !== 'CUT')
              .map((s) => `${esc(s.label)}: ${s.perPiece}/pc = ${s.planned}`)
              .join('<br>')}</td><td>${l.holdReason ? `<b>HOLD:</b> ${esc(l.holdReason)}` : ''}</td></tr>`,
        )
        .join('');
      return `<h3>${esc(j.jobNo)} · ${esc(SRC[j.sourceType])}: ${esc(j.sourceRef)}${j.location ? ` · location ${esc(j.location)}` : ''}</h3>
        <p>${esc(j.sectionLabel)} · pull <b>${j.bars - j.barsPulled}</b> bar(s) of ${j.barLengthMm} mm · pattern <b>${j.pattern.join(' + ')}</b> · ${j.cutsPerBar} cut(s)/bar, ${j.cutsPlanned} total · ${esc(j.cutMethod)} · remnant ${j.remnantMm >= 300 ? `${j.remnantMm} mm → return to store` : `${j.scrapMm} mm scrap`}${j.plannedDate ? ` · planned ${j.plannedDate} shift ${j.shift ?? ''}` : ''}</p>
        <table><tr><th>Mark / drawing</th><th>Length</th><th>Pcs</th><th>Operations (from drawing)</th><th></th></tr>${lines}</table>`;
    })
    .join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Job card ${esc(worksOrderNo(plan.orderId))}</title><style>body{font:12px Arial;margin:16px}table{border-collapse:collapse;width:100%;margin-bottom:12px}td,th{border:1px solid #999;padding:3px 5px;text-align:left;vertical-align:top}h3{margin:14px 0 2px}p{margin:2px 0 6px}</style></head><body><h2>Ceebuild – Job card · ${esc(worksOrderNo(plan.orderId))}</h2><p>Printed ${new Date().toLocaleString('en-IN')} · sequence: cutting → punching/drilling → notching/bending → welding → numbering</p>${rows || '<p>No job with material in hand.</p>'}<script>window.print()</script></body></html>`);
  w.document.close();
}

export function ProductionPlanView({ orderId, role, onChanged }: { orderId: number; role: string; onChanged?: () => void }) {
  const canEdit = can(role, 'production.edit');
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState<'source' | 'drawing'>('source');
  const [showDone, setShowDone] = useState(false);
  const [booking, setBooking] = useState<{ job: JobView; line: JobLineView } | null>(null);
  const [ops, setOps] = useState<PlanView['heldMarks'][number] | null>(null);
  const [allHeld, setAllHeld] = useState(false);
  // Manufacturing clearance of the order (Puja 10-12-2026) above its cutting jobs – shown, never a block.
  const mc = useOrderMc([orderId]);
  // Deep link from the machine load (?mark=): show that mark's lines.
  const [markFilter, setMarkFilter] = useState('');
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get('mark');
    if (m) setMarkFilter(m.toUpperCase());
  }, []);

  const load = useCallback(async () => {
    const r = await orderProductionPlanAction(orderId);
    if (r.success) setPlan(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const generate = async (replan: boolean) => {
    if (replan && !window.confirm('Re-plan reserved bars? Every reservation without a job card / booking is planned again (Admin-approved re-plan).')) return;
    setBusy(true);
    setError('');
    const r = replan ? await replanProductionAction(orderId) : await generateProductionPlanAction(orderId);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setNotice(`${replan ? 'Re-planned' : 'Reserved'}: ${r.data.fromStock} pcs from store stock, ${r.data.fromReceipts} pcs from RM received; ${r.data.pendingNewRm} pcs pending new RM (${r.data.kept} reservation(s) kept).`);
    await load();
    onChanged?.();
  };

  // Section / cut-length filter (Puja 10-12-2026): same fsec / flen as the other cutting lists, in memory on the plan.
  const [cutRaw, setCut] = useCutFilter();
  const jobSec = (j: JobView) => j.sectionLabel || j.sectionKey;
  const cutRows = useMemo<CutRow[]>(
    () =>
      plan
        ? [
            ...plan.jobs.flatMap((j) => (j.lines.length ? j.lines.map((l) => ({ section: jobSec(j), lengthMm: l.lengthMm })) : [{ section: jobSec(j), lengthMm: null }])),
            ...plan.coverage.map((c) => ({ section: c.sectionLabel, lengthMm: c.lengthMm })),
            ...plan.notToBeCut.map((n) => ({ section: n.section || n.sectionKey, lengthMm: null })),
          ]
        : [],
    [plan],
  );
  const cut = useMemo(() => resolveCutFilter(cutRaw, cutRows), [cutRaw, cutRows]);
  const cutOn = cutFilterOn(cut);

  const [rows, rowsBeforeCut] = useMemo(() => {
    if (!plan) return [[], []];
    const flat = plan.jobs.flatMap((j) => j.lines.map((l) => ({ job: j, line: l })));
    const byMark = markFilter ? flat.filter((x) => x.line.markNo.toUpperCase().includes(markFilter)) : flat;
    const base = showDone || markFilter ? byMark : byMark.filter((x) => x.line.status !== 'DONE');
    const shown = cutOn ? base.filter((x) => cutMatch(cut, jobSec(x.job), x.line.lengthMm)) : base;
    // Pending first; done at the bottom.
    const rank = (s: JobStatus) => (s === 'DONE' ? 2 : s === 'ON_HOLD' ? 1 : 0);
    const sorted = [...shown].sort((a, b) => {
      if (group === 'drawing') return (a.line.drawingNo ?? '').localeCompare(b.line.drawingNo ?? '') || a.line.markNo.localeCompare(b.line.markNo) || rank(a.line.status) - rank(b.line.status);
      return rank(a.line.status) - rank(b.line.status) || a.job.id - b.job.id;
    });
    return [sorted, base];
  }, [plan, group, showDone, markFilter, cutOn, cut]);

  if (!plan) return <p className="text-sm text-slate-500">{error || 'Loading production plan…'}</p>;
  const s = plan.summary;
  const jobMatches = (j: JobView) => cutMatchAny(cut, jobSec(j), j.lines.map((l) => l.lengthMm));
  const jobById = new Map(plan.jobs.map((j) => [j.id, j]));
  const shownJobs = cutOn ? plan.jobs.filter(jobMatches) : plan.jobs;
  const shownCards = cutOn ? plan.cards.filter((c) => { const j = jobById.get(c.jobId); return !!j && jobMatches(j); }) : plan.cards;
  const shownCoverage = cutOn ? plan.coverage.filter((c) => cutMatch(cut, c.sectionLabel, c.lengthMm)) : plan.coverage;
  const shownNotCut = cutOn ? plan.notToBeCut.filter((n) => cutMatch(sectionOnly(cut), n.section || n.sectionKey, null)) : plan.notToBeCut;
  const cutOpts = cutFilterOptions(cutRows, cut);

  return (
    <div className="flex flex-col gap-4">
      {mc.has(orderId) && (
        <p className="text-xs text-slate-700">
          Manufacturing clearance: <McTag mc={mc.get(orderId)} orderId={orderId} />
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Kpi label="Pieces done / total" value={`${fmtNum(s.piecesDone, 0)} / ${fmtNum(s.piecesTotal, 0)}`} tone="green" />
        <Kpi label="Cuts done / total" value={`${fmtNum(s.cutsDone, 0)} / ${fmtNum(s.cutsTotal, 0)}`} />
        {s.holes.map((h) => (
          <Kpi key={h.label} label={`${h.label} done / total`} value={`${fmtNum(h.done, 0)} / ${fmtNum(h.planned, 0)}`} />
        ))}
        <Kpi label="Stock lines used / part / not pulled" value={`${s.stockLines.fullyUsed} / ${s.stockLines.partlyUsed} / ${s.stockLines.notPulled}`} />
        <Kpi label="Pcs from stock / RM received" value={`${fmtNum(s.piecesFromStock, 0)} / ${fmtNum(s.piecesFromReceipts, 0)}`} />
        <Kpi label="Pending from new RM" value={fmtNum(s.piecesPendingNewRm, 0)} tone={s.piecesPendingNewRm ? 'red' : undefined} />
        <Kpi label="Marks on hold" value={fmtNum(s.marksOnHold, 0)} tone={s.marksOnHold ? 'red' : undefined} />
      </div>
      {s.piecesTotal === 0 && (
        <p className="text-xs text-slate-600">
          No job card on this order. Pieces booked another way (back-entry, galvanising IN, from stock) show in Overview › Order quantity &amp; marks (Made / Galvanised).
        </p>
      )}
      <FormError error={error} />
      {notice && <Notice tone="green">{notice}</Notice>}

      {(cutRows.length > 0 || cutOn) && (
        <div className="rounded-lg border border-slate-200 bg-white px-3 pt-2">
          <CutFilterBar
            sections={cutOpts.sections}
            lengths={cutOpts.lengths}
            sec={cut.sec}
            len={cut.len}
            count={`${shownOf(rows.length, rowsBeforeCut.length, 'job lines')} · ${shownOf(shownCards.length, plan.cards.length, 'job cards')}`}
            onPick={setCut}
            textClass="text-xs"
          />
        </div>
      )}

      {canEdit && <StartProductionCard sec={cut.sec} onStarted={async (msg) => { setNotice(msg); await load(); onChanged?.(); }} />}

      <Card title={`Job cards (${shownCards.filter((c) => c.status === 'IN_PROGRESS').length} in progress${cutOn ? ` · ${shownOf(shownCards.length, plan.cards.length, 'cards')} – section filter` : ''})`}>
        {shownCards.length === 0 ? (
          <p className="text-sm text-slate-600">{cutOn && plan.cards.length ? 'No job card of this section / cut length.' : 'No job card yet. Start production on reserved bars above.'}</p>
        ) : (
          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                {['Card', 'Job', 'Bars', 'Machine', 'Started', 'Status', ''].map((h) => (
                  <th key={h} className="px-2 py-1 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shownCards.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-2 py-1">
                    <a className="font-semibold text-blue-700 underline" href={`/job-card/${c.id}`} target="_blank" rel="noreferrer">
                      {c.cardNo}
                    </a>
                    {c.combinedNo && c.combinedNo !== c.cardNo && <span className="ml-1 text-slate-500">(combined card {c.combinedNo})</span>}
                  </td>
                  <td className="px-2 py-1">{c.jobNo}</td>
                  <td className="px-2 py-1">{c.bars}</td>
                  <td className="px-2 py-1">{c.machineCode ?? '–'}</td>
                  <td className="px-2 py-1">{new Date(c.startedAt).toLocaleString('en-IN')} · {c.startedBy ?? ''}</td>
                  <td className="px-2 py-1">
                    <Badge tone={c.status === 'IN_PROGRESS' ? 'blue' : 'slate'}>{c.status === 'IN_PROGRESS' ? 'In progress' : 'Closed'}</Badge>
                    {c.closeNote ? <span className="ml-1 text-slate-500">{c.closeNote}</span> : null}
                  </td>
                  <td className="px-2 py-1">
                    {canEdit && c.status === 'IN_PROGRESS' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const note = window.prompt('Close this job card (done or part-done)? Note:');
                          if (note === null) return;
                          const r = await closeCardAction(c.id, note);
                          if (!r.success) setError(r.error);
                          else setNotice(r.data.barsBack ? `${r.data.barsBack} bar(s) not pulled stay reserved on the plan.` : 'Job card closed.');
                          await load();
                        }}
                      >
                        Close
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card
        title="Production plan (stock → member, cuts and drawing operations)"
        actions={
          <div className="flex flex-wrap gap-2">
            {/* With the section filter on, the jobs shown are printed (each job with all its bar's cuts). */}
            <Button variant="outline" onClick={() => printJobCard(plan, shownJobs)} disabled={!shownJobs.length}>
              <Printer /> {cutOn ? 'Print plan (this section)' : 'Print plan'}
            </Button>
            {canEdit && (
              <Button onClick={() => void generate(false)} disabled={busy}>
                <RefreshCw /> {busy ? 'Planning…' : plan.jobs.length ? 'Reserve new material' : 'Generate plan'}
              </Button>
            )}
            {isAdminRole(role) && plan.jobs.length > 0 && (
              <Button variant="outline" onClick={() => void generate(true)} disabled={busy}>
                Re-plan (Admin)
              </Button>
            )}
            {!isAdminRole(role) && canEdit && plan.jobs.length > 0 && <RequestApprovalButton type="REPLAN" orderId={orderId} label="Request re-plan" size="default" />}
            {!isAdminRole(role) && canEdit && <SubstitutionRequestButton orderId={orderId} />}
          </div>
        }
      >
        <p className="mb-2 text-xs text-slate-500">
          Store stock (offcuts and spare bars) first, then accepted RM lots, then new RM. Operations of each mark come from its approved drawing; a mark without drawing detail is
          held, never assumed. Re-generate keeps jobs that already have bookings. {plan.generatedAt ? `Made ${new Date(plan.generatedAt).toLocaleString('en-IN')} by ${plan.generatedBy ?? '–'}.` : ''}
        </p>
        {plan.heldMarks.length > 0 && (
          <Notice tone="amber">
            {plan.heldMarks.length} drawing mark(s) held – enter their operations from the approved drawing:{' '}
            {(allHeld ? plan.heldMarks : plan.heldMarks.slice(0, 40)).map((h) => (
              <button key={`${h.drawingNo}|${h.drawingMark}`} type="button" className="mr-2 underline" disabled={!h.drawingId || !canEdit} onClick={() => setOps(h)} title={h.reason}>
                {h.drawingNo}/{h.drawingMark}
              </button>
            ))}
            {plan.heldMarks.length > 40 && (
              <button type="button" className="font-semibold underline" onClick={() => setAllHeld((x) => !x)}>
                {allHeld ? 'show fewer' : `show all ${plan.heldMarks.length}`}
              </button>
            )}
          </Notice>
        )}
        {s.machineHours.length > 0 && (
          <p className="my-2 text-xs text-slate-600">
            Machine load: {s.machineHours.map((m) => `${m.op} ${m.machineCode ?? '(no machine)'} ${m.hours} h`).join(' · ')}
          </p>
        )}
        <div className="my-2 flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1">
            Group by
            <select className="rounded border border-slate-300 px-1 py-0.5" value={group} onChange={(e) => setGroup(e.target.value as 'source' | 'drawing')}>
              <option value="source">Source stock line</option>
              <option value="drawing">Order / drawing</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done lines
          </label>
          <label className="flex items-center gap-1">
            Mark
            <input aria-label="Filter by mark" className="w-28 rounded border border-slate-300 px-1 py-0.5" value={markFilter} onChange={(e) => setMarkFilter(e.target.value.toUpperCase())} placeholder="all" />
          </label>
        </div>
        {plan.jobs.length === 0 ? (
          <p className="text-sm text-slate-600">No plan yet. Click Generate plan (needs a ✓ Correct BOM).</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>
                  {['Job / source', 'Bar & pattern', 'Mark / drawing', 'Len', 'Pieces plan | cut | pending', 'Operations plan | done', 'Status', 'Last update', ''].map((h) => (
                    <th key={h} className="px-2 py-1 font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ job, line }) => (
                  <tr key={line.id} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-1">
                      <strong>{job.jobNo}</strong>
                      <div className="text-slate-500">{SRC[job.sourceType]}</div>
                      <div className="max-w-[14rem] text-slate-500">{job.sourceRef}</div>
                      {job.nablFlag && <span className="whitespace-nowrap rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">NABL TEST TO BE ARRANGED</span>}
                      {job.location && <div className="text-slate-500">at {job.location}</div>}
                    </td>
                    <td className="px-2 py-1">
                      {job.barLengthMm ? (
                        <>
                          <div>
                            {job.sectionLabel} · {job.barLengthMm} mm × {job.bars} (pulled {job.barsPulled})
                          </div>
                          <div className="font-semibold">{job.pattern.join(' + ')}</div>
                          <div className="text-slate-500">
                            {job.cutsPerBar} cut/bar · cuts {job.cutsDone}/{job.cutsPlanned} · {job.cutMethod} · {job.remnantMm ? `remnant ${job.remnantMm} → store` : `scrap ${job.scrapMm} mm`}
                          </div>
                          {canEdit && <ScheduleCell job={job} onSaved={load} />}
                        </>
                      ) : (
                        <span className="text-slate-500">{job.sectionLabel} · material to come</span>
                      )}
                    </td>
                    <td className="px-2 py-1">
                      <div className="font-semibold"><PartMark markNo={line.markNo} partNo={line.partNo} /></div>
                      {line.partCode && <div className="text-[11px] text-indigo-700">Part {line.partCode}</div>}
                      <DrawingLinks orderId={plan.orderId} mark={line.markNo} drawings={plan.drawings} />
                      <div className="text-slate-500">
                        {line.drawingNo && !hasApprovedFile(plan, line.drawingNo) ? (
                          <>
                            {line.drawingNo}{' '}
                            <a href="/admin/drawings" className="font-semibold text-rose-700 underline" title="No sheet uploaded for this approved drawing – upload it in the Approved Drawing Library">
                              Approved drawing not available – upload
                            </a>
                          </>
                        ) : (
                          <DrawingNoLink drawingNo={line.drawingNo} orderId={orderId} />
                        )}{' '}
                        {line.drawingRev ? `rev ${line.drawingRev}` : ''} · {line.memberName ?? ''}
                      </div>
                    </td>
                    <td className="px-2 py-1 tabular-nums">{line.lengthMm}</td>
                    <td className="px-2 py-1 tabular-nums">
                      {line.piecesPlanned} | {line.piecesCut} | {line.piecesPlanned - line.piecesCut}
                    </td>
                    <td className="px-2 py-1">
                      {line.steps
                        .filter((st) => st.key !== 'CUT')
                        .map((st) => (
                          <div key={st.key} className={st.done >= st.planned ? 'text-emerald-700' : ''}>
                            {st.label}: {st.done}/{st.planned}
                            {st.machineCode ? <span className="text-slate-400"> · {st.machineCode}{st.hours ? ` ${st.hours} h` : ''}</span> : null}
                          </div>
                        ))}
                    </td>
                    <td className="px-2 py-1">
                      <Badge tone={TONE[line.status]}>{JOB_STATUS_LABELS[line.status]}</Badge>
                      {line.holdReason && <div className="mt-0.5 max-w-[14rem] text-amber-800">{line.holdReason}</div>}
                    </td>
                    <td className="px-2 py-1 text-slate-500">{line.lastUpdate ? `${line.lastUpdate.date} ${line.lastUpdate.shift} · ${line.lastUpdate.by ?? ''}` : '–'}</td>
                    <td className="px-2 py-1">
                      {canEdit && !line.holdReason && line.status !== 'DONE' && plan.cards.some((c) => c.jobId === job.id && c.status === 'IN_PROGRESS') && (
                        <Button size="sm" variant="outline" onClick={() => setBooking({ job, line })}>
                          Book
                        </Button>
                      )}
                      {canEdit && job.sourceType === 'STOCK' && job.lines[0]?.id === line.id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const found = window.prompt(`Stock short? Bars actually found in store for ${job.sourceRef}:`);
                            if (found === null) return;
                            const r = await markStockShortAction(job.id, found);
                            if (!r.success) setError(r.error);
                            else setNotice('Stock corrected; the reservation was released and the plan re-reserved what it could.');
                            await load();
                          }}
                        >
                          Stock short
                        </Button>
                      )}
                      {isAdminRole(role) && line.holdReason && /review/.test(line.holdReason) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const remark = window.prompt('Pieces on the old drawing revision checked? Remark:');
                            if (!remark) return;
                            const r = await releaseLineHoldAction(line.id, remark);
                            if (!r.success) setError(r.error);
                            await load();
                          }}
                        >
                          Release
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="BOM items: reserved bars vs balance">
        <details>
          <summary className="cursor-pointer text-xs text-slate-600">
            {shownCoverage.filter((c) => c.balance > 0).length} of {shownCoverage.length} BOM items not fully covered by reserved bars{cutOn ? ' (section filter)' : ''} (show)
          </summary>
          <div className="mt-2 max-h-96 overflow-auto">
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>{['Mark', 'Section', 'Length', 'Required', 'Covered', 'Balance', 'Reserved on'].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
              </thead>
              <tbody>
                {shownCoverage.map((c) => (
                  <tr key={`${c.markNo}|${c.lengthMm}`} className="border-t border-slate-100">
                    <td className="px-2 py-1">{c.markNo}</td>
                    <td className="px-2 py-1">{c.sectionLabel}</td>
                    <td className="px-2 py-1">{c.lengthMm}</td>
                    <td className="px-2 py-1">{c.required}</td>
                    <td className="px-2 py-1 text-emerald-700">{c.covered}</td>
                    <td className={`px-2 py-1 ${c.balance ? 'font-semibold text-rose-700' : ''}`}>{c.balance}</td>
                    <td className="px-2 py-1 text-slate-500">{c.refs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </Card>

      <Card title={`Not to be cut (${shownNotCut.reduce((a, n) => a + n.nos, 0)} bars with no planned job${cutOn ? ' – section filter' : ''})`}>
        {shownNotCut.length === 0 ? (
          <p className="text-sm text-slate-600">All material of these sections is reserved.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-slate-500">Leave these in store. Any change in their use only through a re-plan approved by Admin.</p>
            <table className="min-w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>{['Source', 'Section', 'Length (mm)', 'Nos', 'Location', 'Why', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
              </thead>
              <tbody>
                {shownNotCut.map((n) => (
                  <tr key={`${n.source}|${n.lengthMm}`} className="border-t border-slate-100">
                    <td className="px-2 py-1">{n.source}</td>
                    <td className="px-2 py-1">{n.section}</td>
                    <td className="px-2 py-1">{n.lengthMm}</td>
                    <td className="px-2 py-1">{n.nos}</td>
                    <td className="px-2 py-1">{n.location ?? '–'}</td>
                    <td className="px-2 py-1">{n.reason}</td>
                    <td className="px-2 py-1">
                      {canEdit && !isAdminRole(role) && (
                        <RequestApprovalButton type="NOT_TO_BE_CUT" orderId={orderId} label="Request use" payload={{ source: n.source, section: n.section, sectionKey: n.sectionKey, lengthMm: n.lengthMm, nos: n.nos }} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Card>

      {booking && (
        <BookingModal
          job={booking.job}
          line={booking.line}
          onClose={() => setBooking(null)}
          onSaved={async () => {
            setBooking(null);
            await load();
            onChanged?.();
          }}
        />
      )}
      {ops && ops.drawingId && (
        <OperationsModal
          orderId={orderId}
          held={ops}
          onClose={() => setOps(null)}
          onSaved={async (n) => {
            setOps(null);
            setNotice(`Operations saved from the drawing; ${n} job line(s) updated.`);
            await load();
          }}
        />
      )}
    </div>
  );
}

/** Start production: section → bar length (reserved bars only) → nos; shows every job of that length, then makes the job card(s). */
function StartProductionCard({ sec, onStarted }: { sec?: string | null; onStarted: (msg: string) => void }) {
  const [opts, setOpts] = useState<StartOption[] | null>(null);
  const [section, setSection] = useState('');
  const [len, setLen] = useState('');
  const [nos, setNos] = useState('');
  const [machine, setMachine] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void startOptionsAction().then((r) => (r.success ? setOpts(r.data) : setError(r.error)));
  }, []);
  // Section filter of the cutting lists (Puja 10-12-2026): its section is picked here too (a free choice after that).
  useEffect(() => {
    if (!opts) return;
    const hit = sec ? opts.find((o) => cutSecKey(o.sectionLabel || o.sectionKey) === sec) : null;
    setSection(hit ? hit.sectionKey : '');
    setLen('');
  }, [sec, opts]);
  const sections = [...new Map((opts ?? []).map((o) => [o.sectionKey, o.sectionLabel])).entries()];
  const lengths = (opts ?? []).filter((o) => o.sectionKey === section);
  const chosen = lengths.find((o) => String(o.barLengthMm) === len);
  return (
    <Card title="Start production (reserved bars only)">
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="flex flex-col">
          Section
          <select className="rounded border border-slate-300 px-1 py-1" value={section} onChange={(e) => { setSection(e.target.value); setLen(''); }}>
            <option value="">Choose…</option>
            {sections.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="flex flex-col">
          Bar length
          <select className="rounded border border-slate-300 px-1 py-1" value={len} onChange={(e) => setLen(e.target.value)} disabled={!section}>
            <option value="">Choose…</option>
            {lengths.map((o) => <option key={o.barLengthMm} value={o.barLengthMm}>{o.barLengthMm} mm ({o.freeBars} reserved, free)</option>)}
          </select>
        </label>
        <label className="flex flex-col">
          Nos taken up now
          <input className="w-24 rounded border border-slate-300 px-1 py-1" inputMode="numeric" value={nos} onChange={(e) => setNos(e.target.value)} />
        </label>
        <label className="flex flex-col">
          Machine
          <input className="w-24 rounded border border-slate-300 px-1 py-1" value={machine} onChange={(e) => setMachine(e.target.value)} placeholder="e.g. UP-1" />
        </label>
        <Button
          disabled={busy || !chosen}
          onClick={async () => {
            setBusy(true);
            setError('');
            const r = await startProductionAction({ sectionKey: section, barLengthMm: len, nos, machineCode: machine });
            setBusy(false);
            if (!r.success) return setError(r.error);
            for (const c of r.data.cards) window.open(`/job-card/${c.id}`, '_blank');
            onStarted(`Started: ${r.data.cards.map((c) => `${c.cardNo} (${c.jobNo}, ${worksOrderNo(c.orderId)}, ${c.bars} bars${c.holdLines ? `, ${c.holdLines} line(s) on hold` : ''})`).join('; ')}.`);
            const o = await startOptionsAction();
            if (o.success) setOpts(o.data);
          }}
        >
          Start &amp; print job card
        </Button>
      </div>
      {opts && opts.length === 0 && <p className="mt-2 text-xs text-slate-600">No reserved bars free to start. Unplanned bars are NOT TO BE CUT.</p>}
      {chosen && (
        <div className="mt-2 text-xs">
          <p className="mb-1 text-slate-600">Planned use of {chosen.barLengthMm} mm bars (all open orders, oldest order first):</p>
          <ul className="list-disc pl-5">
            {chosen.jobs.map((j) => (
              <li key={j.jobId}>
                <b>{j.jobNo}</b> {worksOrderNo(j.orderId)} · {j.freeBars} bar(s) · {j.pattern.join(' + ')}{j.remnantMm ? ` · remnant ${j.remnantMm}` : ''} · {j.marks.join(', ')}{j.location ? ` · at ${j.location}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <FormError error={error} />
    </Card>
  );
}

function ScheduleCell({ job, onSaved }: { job: JobView; onSaved: () => void }) {
  const [d, setD] = useState(job.plannedDate ?? '');
  const [sh, setSh] = useState(job.shift ?? '');
  const save = async (nd: string, ns: string) => {
    await scheduleJobAction(job.id, { plannedDate: nd, shift: ns });
    onSaved();
  };
  return (
    <div className="mt-1 flex items-center gap-1">
      <input type="date" aria-label="Planned date" className="rounded border border-slate-300 px-1 py-0.5" value={d} onChange={(e) => { setD(e.target.value); void save(e.target.value, sh); }} />
      <select aria-label="Shift" className="rounded border border-slate-300 px-1 py-0.5" value={sh} onChange={(e) => { setSh(e.target.value); void save(d, e.target.value); }}>
        <option value="">Shift</option>
        <option value="A">A</option>
        <option value="B">B</option>
        <option value="C">C</option>
      </select>
    </div>
  );
}

function BookingModal({ job, line, onClose, onSaved }: { job: JobView; line: JobLineView; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(today());
  const [shift, setShift] = useState('A');
  const [cut, setCut] = useState('');
  const [steps, setSteps] = useState<Record<string, string>>({});
  const [bars, setBars] = useState('');
  const [rem, setRem] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [labour, setLabour] = useState(EMPTY_LABOUR);
  return (
    <Modal title={`Book: ${job.jobNo} · ${line.markNo}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const lm = labourMissing(labour);
          if (lm) return setError(lm);
          setSaving(true);
          const r = await bookJobLineAction(line.id, { date, shift, piecesCut: cut, stepsDone: steps, barsPulled: bars, remnantsReturned: rem, remarks, ...labour });
          setSaving(false);
          if (r.success) onSaved();
          else setError(r.error);
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="bk-d">Date</label>
            <input id="bk-d" type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="bk-s">Shift</label>
            <select id="bk-s" className={fieldCls} value={shift} onChange={(e) => setShift(e.target.value)}>
              <option>A</option>
              <option>B</option>
              <option>C</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="bk-c">Pieces cut (pending {line.piecesPlanned - line.piecesCut})</label>
            <input id="bk-c" inputMode="numeric" className={fieldCls} value={cut} onChange={(e) => setCut(e.target.value)} />
          </div>
          {job.barLengthMm ? (
            <div>
              <label className={labelCls} htmlFor="bk-b">Bars pulled (left {job.bars - job.barsPulled})</label>
              <input id="bk-b" inputMode="numeric" className={fieldCls} value={bars} onChange={(e) => setBars(e.target.value)} />
            </div>
          ) : null}
          {line.steps
            .filter((st) => st.key !== 'CUT')
            .map((st) => (
              <div key={st.key}>
                <label className={labelCls} htmlFor={`bk-${st.key}`}>
                  {st.label} done (pending {st.planned - st.done})
                </label>
                <input id={`bk-${st.key}`} inputMode="numeric" className={fieldCls} value={steps[st.key] ?? ''} onChange={(e) => setSteps((x) => ({ ...x, [st.key]: e.target.value }))} />
              </div>
            ))}
          {job.remnantMm >= 300 && (
            <div>
              <label className={labelCls} htmlFor="bk-r">Remnants returned ({job.remnantMm} mm)</label>
              <input id="bk-r" inputMode="numeric" className={fieldCls} value={rem} onChange={(e) => setRem(e.target.value)} />
            </div>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="bk-m">Remarks</label>
          <input id="bk-m" maxLength={500} className={fieldCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </div>
        <LabourPicker value={labour} onChange={setLabour} idPrefix="bk" />
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Book'}</Button>
        </div>
      </form>
    </Modal>
  );
}

type Row = { kind: string; diaMm: string; count: string; bendAngle: string; note: string };
const emptyRow = (): Row => ({ kind: 'HOLE', diaMm: '', count: '', bendAngle: '', note: '' });

function OperationsModal({ orderId, held, onClose, onSaved }: { orderId: number; held: PlanView['heldMarks'][number]; onClose: () => void; onSaved: (n: number) => void }) {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  return (
    <Modal title={`Operations from drawing ${held.drawingNo} · mark ${held.drawingMark}`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          const r = await setMarkOperationsAction(orderId, held.drawingId, held.drawingMark, rows);
          setSaving(false);
          if (r.success) onSaved(r.data.updated);
          else setError(r.error);
        }}
      >
        <p className="text-xs text-slate-600">Enter each operation exactly as the approved drawing shows it, in the drawing&apos;s sequence (count per piece). Nothing is assumed.</p>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[9rem_5rem_5rem_5rem_1fr_auto] items-end gap-2">
            <select aria-label="Operation" className={fieldCls} value={r.kind} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, kind: e.target.value } : y)))}>
              {FEATURE_KINDS.map((k) => (
                <option key={k} value={k}>{FEATURE_LABELS[k]}</option>
              ))}
            </select>
            <input aria-label="Dia mm" placeholder="Ø mm" className={fieldCls} value={r.diaMm} disabled={r.kind !== 'HOLE'} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, diaMm: e.target.value } : y)))} />
            <input aria-label="Count per piece" placeholder="Nos/pc" className={fieldCls} value={r.count} disabled={r.kind === 'NONE'} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, count: e.target.value } : y)))} />
            <input aria-label="Bend angle" placeholder="Angle°" className={fieldCls} value={r.bendAngle} disabled={r.kind !== 'BEND'} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, bendAngle: e.target.value } : y)))} />
            <input aria-label="Note" placeholder="Note (what is welded to what, slot size…)" className={fieldCls} value={r.note} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
            <button type="button" aria-label="Remove" className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <Button type="button" variant="outline" onClick={() => setRows((x) => [...x, emptyRow()])}>
          <Plus /> Add operation
        </Button>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>Save from drawing</Button>
        </div>
      </form>
    </Modal>
  );
}

/** In-app links to the auto production drawing of a mark and the item assembly drawing (latest revision). */
export function DrawingLinks({ orderId, mark, drawings }: { orderId: number; mark: string; drawings: PlanView['drawings'] }) {
  const part = drawings.parts[mark.trim().toUpperCase()];
  if (!part && !drawings.assembly) return null;
  return (
    <div className="flex gap-2 text-[11px]">
      {part && (
        <a className="text-blue-700 underline" href={`/api/generated-drawings/part?orderId=${orderId}&mark=${encodeURIComponent(mark)}`} target="_blank" rel="noreferrer">
          part drg
        </a>
      )}
      {drawings.assembly && (
        <a className="text-blue-700 underline" href={`/api/generated-drawings/${drawings.assembly}`} target="_blank" rel="noreferrer">
          assembly drg
        </a>
      )}
    </div>
  );
}
