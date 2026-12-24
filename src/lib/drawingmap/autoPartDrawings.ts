// Backlog 1.9 (Puja 08/09-12-2026): "Part drawings auto-generated once RM is indented and received (manual button
// stays)". Pure rules of the automatic path; the server side is src/modules/drawingmap/server/autoPartDrawings.ts
// (runner, status, daily job) and autoPartDrawingsHook.ts (the one-line hooks in the save code).
//  - Triggers (after the save has committed, never inside it): indent ISSUED, PO placed on indent lines, RM lot
//    allocated to an order (rm_lot_allocations), stock allocated / approved / reserved to an order, BOM confirmed
//    (✓ Correct), RM received. Each names the order(s) it is about; only THOSE orders are run.
//  - Same rules as the Maintenance job PART_DRAWINGS_1012 (src/lib/drawingmap/partDrawingsJob.ts): order live and in
//    the RM scope (src/lib/bom/rmScope.ts), assembly drawings only where views are tagged, part-drawing gate after the
//    assembly drawing approval, a mark with a current drawing never drawn again, section / cut length / hole pattern
//    missing = "cannot generate" with the reason (never guessed). Standard IS end holes are NEVER assumed here (the
//    job's standardHoles option stays off on the automatic path). No AI.
//  - One "Validate part drawings of <PO>: N marks" task per order for Satya: created when none is open, refreshed
//    (title / count) when one is open, never a second one.
// Tests: tests/autoPartDrawings.test.ts.
import { RULE_ORDERED_BY } from '@/lib/rm/stockToIndents';
import { markAction, taskPlan, type MarkFacts } from './partDrawingsJob';

/** edit_logs / admin_tasks / drawing files written by the automatic path carry this name. */
export const AUTO_PD_BY = 'system:auto-part-drawings';
/** Daily safety net (scheduled_jobs.job_key). */
export const AUTO_PD_SCHEDULER_JOB = 'part-drawings-auto';
/** Last run per order (status line on the order's Drawings & mapping tab). */
export const AUTO_PD_TABLE = 'order_auto_part_drawings';
export const AUTO_PD_MIGRATION = '20261216130500_part_drawings_auto';

export type AutoPdTrigger = 'INDENT_ISSUED' | 'PO_PLACED' | 'LOT_ALLOCATED' | 'STOCK_ALLOCATED' | 'BOM_CONFIRMED' | 'RM_RECEIVED' | 'DAILY' | 'DEFAULT_DRAWINGS';

export const AUTO_PD_TRIGGER_LABEL: Record<AutoPdTrigger, string> = {
  INDENT_ISSUED: 'indent issued',
  PO_PLACED: 'PO placed on the indent',
  LOT_ALLOCATED: 'RM lot allocated',
  STOCK_ALLOCATED: 'stock allocated',
  BOM_CONFIRMED: 'BOM confirmed',
  RM_RECEIVED: 'RM received',
  DAILY: 'daily check',
  DEFAULT_DRAWINGS: 'drawing details taken from the same docket / client / legacy',
};

// ------------------------------------------------------------------ trigger decision

export interface PoLineFact {
  orderId: number | null;
  /** rm_indents.status of the line's indent. */
  indentStatus?: string | null;
  orderedToKind?: string | null;
  orderRef?: string | null;
  orderedByName?: string | null;
}

/** What happened (the save code only says this; which orders run is decided here). */
export type AutoPdEvent =
  | { kind: 'INDENT_ISSUED'; orderId: number | null }
  | { kind: 'PO_PLACED'; lines: PoLineFact[] }
  /** Lot shares after the rm_lot_allocations rebuild; changedOrders = orders whose share changed (all when omitted). */
  | { kind: 'LOT_ALLOCATED'; shares: { orderId: number | null; bars: number; kg?: number | null }[]; changedOrders?: number[] }
  /** stock_allocations PENDING / APPROVED, or store bars RESERVED to the order (stock assign). */
  | { kind: 'STOCK_ALLOCATED'; orderId: number | null; status: string }
  | { kind: 'BOM_CONFIRMED'; orderId: number | null; status?: string | null }
  | { kind: 'RM_RECEIVED'; orderId: number | null };

const okId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
const uniq = (xs: (number | null | undefined)[]) => [...new Set(xs.filter(okId))];

/** A PO counts on an indent line: PO no. typed, or marked ordered to a supplier / local purchase by a person (not by the routing / split rule), on an indent that is not LEGACY / CANCELLED (rmScope PO_PLACED). */
export function poLineCounts(l: PoLineFact): boolean {
  const st = String(l.indentStatus ?? '').toUpperCase();
  if (st === 'LEGACY' || st === 'CANCELLED') return false;
  if (String(l.orderRef ?? '').trim()) return true;
  const kind = String(l.orderedToKind ?? '').toUpperCase();
  const by = String(l.orderedByName ?? '').trim();
  return (kind === 'SUPPLIER' || kind === 'LOCAL_PURCHASE') && !!by && !RULE_ORDERED_BY.includes(by);
}

/** Which orders an event triggers (none = no run). Never more than the orders the event is about. */
export function autoPdTargets(e: AutoPdEvent): { trigger: AutoPdTrigger; orderIds: number[] } {
  switch (e.kind) {
    case 'INDENT_ISSUED':
      return { trigger: 'INDENT_ISSUED', orderIds: uniq([e.orderId]) };
    case 'PO_PLACED':
      return { trigger: 'PO_PLACED', orderIds: uniq(e.lines.filter(poLineCounts).map((l) => l.orderId)) };
    case 'LOT_ALLOCATED': {
      const changed = e.changedOrders ? new Set(e.changedOrders) : null;
      const got = e.shares.filter((s) => okId(s.orderId) && (Number(s.bars) > 0 || Number(s.kg ?? 0) > 0) && (!changed || changed.has(s.orderId!)));
      return { trigger: 'LOT_ALLOCATED', orderIds: uniq(got.map((s) => s.orderId)) };
    }
    case 'STOCK_ALLOCATED':
      return { trigger: 'STOCK_ALLOCATED', orderIds: ['PENDING', 'APPROVED', 'RESERVED'].includes(String(e.status).toUpperCase()) ? uniq([e.orderId]) : [] };
    case 'BOM_CONFIRMED':
      return { trigger: 'BOM_CONFIRMED', orderIds: String(e.status ?? 'CORRECT').toUpperCase() === 'CORRECT' ? uniq([e.orderId]) : [] };
    case 'RM_RECEIVED':
      return { trigger: 'RM_RECEIVED', orderIds: uniq([e.orderId]) };
  }
}

// ------------------------------------------------------------------ per mark

export interface AutoMarkPlan {
  generate: string[];
  cannot: { mark: string; reason: string }[];
  waits: { mark: string; reason: string }[];
  has: string[];
  boughtOut: string[];
  /** Marks on a combined drawing only (rule 216): per-mark sheets made by perMarkSheetsForOrder. */
  perMark: string[];
}

/**
 * The job's markAction for every mark, with the standard IS end holes OFF (never assumed on the automatic path): a
 * mark with a current drawing is left alone, a bought-out line is skipped, data missing = cannot (reason), the
 * assembly-drawing gate = waits.
 */
export function planAutoMarks(marks: MarkFacts[]): AutoMarkPlan {
  const out: AutoMarkPlan = { generate: [], cannot: [], waits: [], has: [], boughtOut: [], perMark: [] };
  for (const f of marks) {
    const a = markAction(f, { standardHoles: false });
    if (a.action === 'GENERATE') out.generate.push(f.mark);
    else if (a.action === 'PER_MARK') out.perMark.push(f.mark);
    else if (a.action === 'CANNOT') out.cannot.push({ mark: f.mark, reason: a.reason });
    else if (a.action === 'WAIT') out.waits.push({ mark: f.mark, reason: a.reason });
    else if (a.action === 'HAS') out.has.push(f.mark);
    else out.boughtOut.push(f.mark);
  }
  return out;
}

const REASON_SHORT: [RegExp, string][] = [
  [/mark no\. missing/i, 'mark no. missing'],
  [/section missing/i, 'section missing'],
  [/cut length missing/i, 'cut length missing'],
  [/hole pattern not captured/i, 'hole pattern not captured'],
];

/** "hole pattern not captured 3, cut length missing 1" – the reasons of the marks that cannot be generated, counted. */
export function cannotSummary(reasons: string[]): string {
  const n = new Map<string, number>();
  for (const r of reasons) {
    const body = String(r).replace(/^cannot generate\s*[–-]\s*/i, '').replace(/;\s*also .*$/i, '');
    const parts = body.split(/;\s*/).filter(Boolean);
    const keys = new Set<string>();
    for (const p of parts) {
      const hit = REASON_SHORT.find(([re]) => re.test(p));
      keys.add(hit ? hit[1] : p.replace(/^not generated\s*[–-]\s*/i, 'not generated: ').slice(0, 80).replace(/[.\s]+$/, ''));
    }
    for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, c]) => `${k} ${c}`).join(', ');
}

// ------------------------------------------------------------------ task for Satya

export type AutoTaskAction = 'CREATE' | 'REFRESH' | 'KEEP' | 'CLOSE' | 'NONE';

/**
 * The single open "Validate part drawings of <PO>: N marks" task: none open + something to validate = CREATE; open
 * with another count = REFRESH (title / details updated, never a second task); open with the same title = KEEP;
 * nothing to validate = an open one is CLOSED (24-12-2026: it stayed open with its old "N marks" on Puja's My tasks
 * after she had validated them – nobody closes it by hand since Satya left the validation on 18-12), none = NONE.
 */
export function autoTaskAction(i: { po: string; toValidate: number; open: { id: number; title: string } | null }): { action: AutoTaskAction; title: string } {
  const { title } = taskPlan({ po: i.po, toValidate: i.toValidate, openTaskId: null });
  if (i.toValidate <= 0) return { action: i.open ? 'CLOSE' : 'NONE', title: i.open?.title ?? title };
  if (!i.open) return { action: 'CREATE', title };
  return { action: i.open.title === title ? 'KEEP' : 'REFRESH', title };
}

// ------------------------------------------------------------------ run result / status

export interface AutoRunFacts {
  partsGenerated: number;
  adsGenerated: number;
  task: AutoTaskAction;
  /** Per-mark sheets made from a combined drawing (rule 216). */
  perMarkMade?: number;
}

/** Something was written (edit_logs) by the run: a drawing made or the task created / refreshed. A repeat run writes nothing. */
export function autoRunChanged(r: AutoRunFacts): boolean {
  return r.partsGenerated > 0 || r.adsGenerated > 0 || r.task === 'CREATE' || r.task === 'REFRESH' || r.task === 'CLOSE' || (r.perMarkMade ?? 0) > 0;
}

export interface AutoPdStatus {
  /** ISO time of the last run. */
  lastRunAt: string;
  trigger: string | null;
  inScope: boolean;
  generatedLast: number;
  generatedTotal: number;
  adsLast: number;
  cannot: number;
  cannotText: string | null;
  waits: number;
  toValidate: number;
  note: string | null;
  error: string | null;
}

/** generated_total after a run: the earlier total + what this run made (a repeat run adds 0). */
export function nextGeneratedTotal(prevTotal: number | null | undefined, generatedNow: number): number {
  return Math.max(0, Number(prevTotal) || 0) + Math.max(0, generatedNow);
}

/** dd-mm-yyyy hh:mm (IST). */
export function istStamp(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  if (Number.isNaN(d.getTime())) return '–';
  const s = d.toISOString();
  return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)} ${s.slice(11, 16)}`;
}

/** The one status line on the order's Drawings & mapping tab. */
export function autoPdStatusLine(s: AutoPdStatus | null, opts: { tableMissing?: boolean } = {}): { text: string; tone: 'slate' | 'green' | 'amber' | 'red' } {
  if (opts.tableMissing) return { text: `Auto part drawings: not set up yet (migration ${AUTO_PD_MIGRATION} is set up by the app on its next start).`, tone: 'amber' };
  if (!s) return { text: 'Auto part drawings: no run yet – runs when RM is indented / ordered / received / allocated or the BOM is confirmed, and daily.', tone: 'slate' };
  const when = `last run ${istStamp(s.lastRunAt)}${s.trigger ? ` (${AUTO_PD_TRIGGER_LABEL[s.trigger as AutoPdTrigger] ?? s.trigger.toLowerCase()})` : ''}`;
  if (!s.inScope) return { text: `Auto part drawings: ${when} · ${s.note ?? 'not in scope'} – nothing generated.`, tone: 'slate' };
  const parts = [
    `generated ${s.generatedTotal}${s.generatedLast ? ` (${s.generatedLast} in the last run)` : ''}`,
    `cannot generate ${s.cannot}${s.cannot && s.cannotText ? ` (${s.cannotText})` : ''}`,
  ];
  if (s.waits) parts.push(`${s.waits} wait for the assembly drawing approval`);
  if (s.adsLast) parts.push(`${s.adsLast} assembly drawing(s) made`);
  if (s.note) parts.push(s.note);
  if (s.error) parts.push(`error: ${s.error}`);
  return { text: `Auto part drawings: ${when} · ${parts.join(' · ')}`, tone: s.error ? 'red' : s.cannot || s.waits ? 'amber' : 'green' };
}
