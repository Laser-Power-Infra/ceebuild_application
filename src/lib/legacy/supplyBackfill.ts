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
