/**
 * Backward record of everything already supplied (user 05-12-2026, last 2 years): for each supplied order, each
 * register mark is tied to its BOM line, its indent (ERP CIND / app indent / old stock), the production done per
 * process (app entries backfilled where the register shows more) and the purchase in (ERP PO / GRN lines of the
 * indent, Tally purchase by PO ref). Pure rules; the loader is scripts/backfill_supplied.ts (dry run first).
 */
import { sectionMatches } from '@/lib/finance/reconcile';

/** Register process column → app production operation (galvanising / annealing / segregation / sale are not production entries). */
export const OP_OF: Record<string, string> = {
  CUTTING: 'CROPPING',
  PUNCHING: 'PUNCHING',
  DRILLING: 'DRILLING',
  NOTCHING: 'NOTCHING',
  BENDING: 'BENDING',
  HIT_BENDING: 'BENDING',
  WELDING: 'WELDING',
  THREADING: 'THREADING',
  MARKING: 'NUMBERING',
};

export const BACKFILL_TAG = 'Backfill – supplied (legacy register)';

type Q = { nos: number | null | 'TBC'; kg: number | null | 'TBC' } | undefined;
const n = (q: Q) => (q && typeof q.nos === 'number' && q.nos > 0 ? q.nos : 0);

export interface BackfillEntry {
  operation: string;
  pcs: number;
  /** Register nos and app nos it was compared with. */
  registerNos: number;
  appNos: number;
}

/**
 * Production to backfill for one mark: per app operation, register nos − app nos when positive. "TBC" (#N/A in the
 * sheet) is never backfilled. App ahead of the register = nothing to do (the app is the source of truth).
 */
export function entriesToBackfill(processDone: Record<string, Q> | null | undefined, appDone: Map<string, number>): { entries: BackfillEntry[]; tbc: string[] } {
  const byOp = new Map<string, number>();
  const tbc: string[] = [];
  for (const [proc, q] of Object.entries(processDone ?? {})) {
    const op = OP_OF[proc];
    if (!op) continue;
    if (q && (q.nos === 'TBC')) {
      tbc.push(proc);
      continue;
    }
    byOp.set(op, Math.max(byOp.get(op) ?? 0, n(q)));
  }
  const entries: BackfillEntry[] = [];
  for (const [op, reg] of byOp) {
    const app = appDone.get(op) ?? 0;
    if (reg > app) entries.push({ operation: op, pcs: reg - app, registerNos: reg, appNos: app });
  }
  return { entries, tbc };
}

export interface ErpPoRow { poNo: string | null; indentNo: string | null; party: string | null; itemName: string | null; rate: number | null; poQty: number | null; grnQty: number | null; orderDate: string | null }

export interface PurchaseIn { poNo: string | null; supplier: string | null; item: string | null; rate: number | null; poQty: number | null; grnQty: number | null; date: string | null; basis: string }

/** Purchase in of a mark: ERP PO lines of its indent for its section (CIND + section), else of the indent only (flagged). */
export function purchaseFor(indentNo: string | null, sectionKey: string | null, rows: ErpPoRow[]): { lines: PurchaseIn[]; note: string | null } {
  if (!indentNo) return { lines: [], note: 'No ERP indent on the register line' };
  const norm = (s: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const mine = rows.filter((r) => norm(r.indentNo) === norm(indentNo));
  if (!mine.length) return { lines: [], note: `No ERP PO line for indent ${indentNo}` };
  const sec = sectionKey ? mine.filter((r) => sectionMatches(r.itemName, sectionKey)) : [];
  const use = sec.length ? sec : mine;
  return {
    lines: use.map((r) => ({ poNo: r.poNo, supplier: r.party, item: r.itemName, rate: r.rate, poQty: r.poQty, grnQty: r.grnQty, date: r.orderDate, basis: sec.length ? 'indent + section' : 'indent only (section not matched)' })),
    note: sec.length ? null : `Section ${sectionKey ?? '–'} not found on the PO lines of ${indentNo} – all lines of the indent listed`,
  };
}

/** Status of one supplied mark in the backward record. */
export function markStatus(m: { hasOrder: boolean; bomPieceId: number | null; indentKind: string; indentNo: string | null; appIndent: boolean; purchaseLines: number; backfill: number }): string[] {
  const out: string[] = [];
  if (!m.hasOrder) out.push('No app order');
  if (!m.bomPieceId) out.push('BOM line missing');
  if (m.indentKind === 'NONE') out.push('No indent');
  else if (m.indentKind === 'INDENT' && !m.purchaseLines) out.push('Purchase in not found');
  if (m.indentKind === 'INDENT' && m.indentNo && !m.appIndent) out.push('ERP indent not linked to an app indent');
  if (m.backfill) out.push(`${m.backfill} production entr${m.backfill === 1 ? 'y' : 'ies'} to backfill`);
  return out;
}

/** A legacy figure that fails the rules, with the figure the rules give (shown highlighted; the legacy row is never changed). */
export interface Correction { field: string; legacy: number; corrected: number; rule: string }

/**
 * Absurd-figure check of one register mark (user 05-12-2026): nos done at a stage cannot exceed the required nos
 * (+ tolerance) nor the nos of the stage before; kg must equal nos × unit weight within tolerance. A failing figure is
 * replaced by the rule figure: nos capped at the lower bound, kg = nos × unit weight. Never a guess from nothing –
 * without required nos / unit weight the figure is only flagged.
 */
export function sanityCorrect(processDone: Record<string, Q>, reqNos: number | null, unitKg: number | null, tolPct: number): { fixed: Record<string, { nos: number | null; kg: number | null }>; corrections: Correction[]; flags: string[] } {
  const ORDER = ['CUTTING', 'PUNCHING', 'DRILLING', 'NOTCHING', 'BENDING', 'HIT_BENDING', 'WELDING', 'THREADING', 'MARKING', 'PACKING', 'SEGREGATION', 'READY_FOR_SALE', 'SALE'];
  const fixed: Record<string, { nos: number | null; kg: number | null }> = {};
  const corrections: Correction[] = [];
  const flags: string[] = [];
  const cap = reqNos && reqNos > 0 ? Math.floor(reqNos * (1 + tolPct / 100)) : null;
  let prev: number | null = null;
  for (const k of [...ORDER, ...Object.keys(processDone).filter((x) => !ORDER.includes(x))]) {
    const q = processDone[k];
    if (!q) continue;
    let nos = typeof q.nos === 'number' ? q.nos : null;
    let kg = typeof q.kg === 'number' ? q.kg : null;
    if (nos !== null && nos < 0) {
      corrections.push({ field: `${k} nos`, legacy: nos, corrected: 0, rule: 'negative pieces' });
      nos = 0;
    }
    if (nos !== null && cap !== null && nos > cap) {
      corrections.push({ field: `${k} nos`, legacy: nos, corrected: Math.round(reqNos!), rule: `more than required ${reqNos} (+${tolPct} %)` });
      nos = Math.round(reqNos!);
    }
    // Cutting is the first stage; later production stages cannot exceed the stage before (bought / stock pieces aside).
    if (nos !== null && prev !== null && k !== 'CUTTING' && ORDER.indexOf(k) > 0 && ORDER.indexOf(k) <= ORDER.indexOf('MARKING') && nos > prev * (1 + tolPct / 100)) {
      flags.push(`${k} ${nos} > stage before ${prev}`);
    }
    if (nos !== null && unitKg && unitKg > 0) {
      const exp = Math.round(nos * unitKg * 1000) / 1000;
      if (kg !== null && exp > 0 && Math.abs(kg - exp) / exp > tolPct / 100) {
        corrections.push({ field: `${k} kg`, legacy: kg, corrected: exp, rule: `nos ${nos} × unit ${unitKg} kg` });
        kg = exp;
      }
    } else if (kg !== null && nos !== null && nos > 0 && !unitKg) flags.push(`${k} kg not checked – no unit weight`);
    fixed[k] = { nos, kg };
    if (nos !== null && ORDER.indexOf(k) <= ORDER.indexOf('MARKING')) prev = nos;
  }
  return { fixed, corrections, flags };
}

/**
 * Production date of a backfilled mark (Puja 05-12-2026: "if dates of production are given, mark accordingly; if not
 * given, the fallback plan I shall give"). The only production date the register holds is the job card's actual
 * return date (fabrication job completed). Planning date, target date, dispatch date and today are NOT production
 * dates: without the actual return date the mark was supplied from very old stock (Puja 05-12-2026 fallback): no production
 * entry is booked and no contractor labour cost is charged to it against any contractor bill.
 */
export const PRODUCTION_DATE_HELD = 'Very old stock – no production date; no contractor labour cost (Puja 05-12-2026)';
export function productionDateOf(line: { jobActualReturnDate: string | null }): { date: string | null; basis: 'JOB_ACTUAL_RETURN' | 'OLD_STOCK' } {
  const d = line.jobActualReturnDate && /^\d{4}-\d{2}-\d{2}/.test(line.jobActualReturnDate) ? line.jobActualReturnDate.slice(0, 10) : null;
  return d ? { date: d, basis: 'JOB_ACTUAL_RETURN' } : { date: null, basis: 'OLD_STOCK' };
}

/**
 * Date and labour of a backward production entry (Puja 06-12-2026: "purane kaam ki entry bnani h just backward mapping
 * logic se, scrap declare ni krenge"; supersedes the 05-12 "very old stock – nothing booked" fallback):
 *  - job card with its actual return date → that date (labour not stated, as the job card);
 *  - no job card (before job cards, "random process") → the order's first dispatch date, labour LEGACY (no contractor
 *    labour cost); no dispatch → not dated;
 *  - job card without a return date → not dated (listed, nothing booked).
 * No scrap is booked by a backward entry: RM − pieces made stays as accumulated stock.
 */
export type BackfillBasis = 'JOB_ACTUAL_RETURN' | 'BEFORE_JOB_CARDS' | 'NOT_DATED';
export const BACKFILL_BASIS_LABEL: Record<BackfillBasis, string> = {
  JOB_ACTUAL_RETURN: 'Job card actual return date',
  BEFORE_JOB_CARDS: 'Before job cards – first dispatch date of the order, no labour cost (Puja 06-12-2026)',
  NOT_DATED: 'Not dated – job card without a return date / no dispatch; nothing booked',
};
const isoDay = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
export function backfillDateOf(line: { jobAllocatedDate: string | null; jobActualReturnDate: string | null; firstDispatch: string | null }): { date: string | null; basis: BackfillBasis; labourBy: 'LEGACY' | null } {
  const ret = isoDay(line.jobActualReturnDate);
  if (ret) return { date: ret, basis: 'JOB_ACTUAL_RETURN', labourBy: null };
  if (!isoDay(line.jobAllocatedDate)) {
    const d = isoDay(line.firstDispatch);
    return d ? { date: d, basis: 'BEFORE_JOB_CARDS', labourBy: 'LEGACY' } : { date: null, basis: 'NOT_DATED', labourBy: null };
  }
  return { date: null, basis: 'NOT_DATED', labourBy: null };
}
