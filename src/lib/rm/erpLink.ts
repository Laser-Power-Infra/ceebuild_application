// ERP (Lighthouse) indent link of an issued RM indent (Puja 01-12-2026, Addendum 4). Pure functions
// (tests/erpLink.test.ts). The issued indent carries the ERP indent no. (CIND...); its ERP lines
// (erp_indent_lines: item, qty, PO qty, balance to PO, required date) and the PO lines raised
// against it (erp_po_lines: PO qty, GRN qty) give, per ERP line: PO qty, balance to PO, GRN qty,
// balance to GRN and a status. ERP items are usually section families ("MS FLAT", "MS ANGLE"), so
// the app's indent lines are matched by family (FLAT / ANGLE / CHANNEL / ROD / PIPE), else by the
// exact section key.

import { familyOf } from '@/lib/costing/calc';
import { sectionKey } from '@/lib/bom/parse';

export interface ErpIndentRow {
  itemName: string | null;
  uom: string | null;
  indentQty: number | null;
  poQty: number | null;
  balToPo: number | null;
  /** yyyy-mm-dd */
  requireDate: string | null;
}
export interface ErpPoRow {
  poNo: string | null;
  itemName: string | null;
  poQty: number | null;
  grnQty: number | null;
}
export interface RmLineRef {
  sectionKey: string;
  sectionLabel: string | null;
  wtKg: number;
}
export type ErpLineStatus = 'PO_PENDING' | 'PART_PO' | 'GRN_PENDING' | 'PART_GRN' | 'RECEIVED';
export interface ErpLinkRow {
  item: string;
  uom: string | null;
  /** App indent sections matched to this ERP line, and their indent weight (kg). */
  sections: string[];
  rmKg: number;
  erpQty: number;
  poQty: number;
  balToPo: number;
  grnQty: number;
  balToGrn: number;
  poNos: string[];
  requireDate: string | null;
  status: ErpLineStatus;
  /** Required date passed and a balance (to PO or GRN) is left. */
  overdue: boolean;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const SIZED = /\d+\s*X\s*\d+/;

/** ERP item name -> RM family (FLAT / ANGLE / CHANNEL / ROD / PIPE), else its section key. */
export function erpItemKey(name: string | null | undefined): string | null {
  const n = String(name ?? '').toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  if (/(DIE|BLADE|CUTTING|SCANNER|CUTTER|MACHINE|DRILL)/.test(n)) return sectionKey(n);
  if (/\b(FLAT|STRIP)\b/.test(n)) return SIZED.test(n) ? (sectionKey(n) ?? 'FLAT') : 'FLAT';
  if (/\bANGLE\b/.test(n)) return SIZED.test(n) ? (sectionKey(n) ?? 'ANGLE') : 'ANGLE';
  if (/\b(CHANNEL|ISMC)\b/.test(n)) return SIZED.test(n) ? (sectionKey(n) ?? 'CHANNEL') : 'CHANNEL';
  if (/\b(ROUND|ROD|RB)\b/.test(n)) return 'ROD';
  if (/\b(PIPE|TUBE)\b/.test(n)) return 'PIPE';
  return sectionKey(n);
}

export function erpLineStatus(erpQty: number, poQty: number, grnQty: number): ErpLineStatus {
  const eps = 1e-6;
  if (poQty <= eps) return 'PO_PENDING';
  if (poQty < erpQty - eps) return 'PART_PO';
  if (grnQty <= eps) return 'GRN_PENDING';
  if (grnQty < poQty - eps) return 'PART_GRN';
  return 'RECEIVED';
}

export const ERP_STATUS_LABEL: Record<ErpLineStatus, string> = {
  PO_PENDING: 'PO pending',
  PART_PO: 'Part PO',
  GRN_PENDING: 'GRN pending',
  PART_GRN: 'Part GRN',
  RECEIVED: 'Received',
};

/** One row per ERP indent line, with the app sections it covers and the PO / GRN progress. */
export function linkErpIndent(rm: RmLineRef[], erp: ErpIndentRow[], po: ErpPoRow[], today: string): ErpLinkRow[] {
  const rmFam = (k: string) => familyOf(k) ?? k;
  const up = (s: string | null) => String(s ?? '').trim().toUpperCase();
  return erp.map((e) => {
    const key = erpItemKey(e.itemName);
    const fam = key ? (familyOf(key) ?? key) : null;
    const matched = key ? rm.filter((l) => l.sectionKey === key || rmFam(l.sectionKey) === key || rmFam(l.sectionKey) === fam) : [];
    const sameItem = po.filter((p) => up(p.itemName) === up(e.itemName));
    const erpQty = e.indentQty ?? 0;
    const poQty = e.poQty ?? sameItem.reduce((a, p) => a + (p.poQty ?? 0), 0);
    const balToPo = e.balToPo ?? erpQty - poQty;
    const grnQty = sameItem.reduce((a, p) => a + (p.grnQty ?? 0), 0);
    const balToGrn = Math.max(0, poQty - grnQty);
    const status = erpLineStatus(erpQty, poQty, grnQty);
    return {
      item: e.itemName ?? '–',
      uom: e.uom,
      sections: [...new Set(matched.map((l) => l.sectionLabel ?? l.sectionKey))],
      rmKg: r3(matched.reduce((a, l) => a + l.wtKg, 0)),
      erpQty: r3(erpQty),
      poQty: r3(poQty),
      balToPo: r3(Math.max(0, balToPo)),
      grnQty: r3(grnQty),
      balToGrn: r3(balToGrn),
      poNos: [...new Set(sameItem.map((p) => p.poNo).filter((x): x is string => !!x))],
      requireDate: e.requireDate,
      status,
      overdue: !!e.requireDate && e.requireDate < today && status !== 'RECEIVED',
    };
  });
}

/** "CIND 89/25-26" / "cind89/25-26" -> "CIND89/25-26". */
export function normErpIndentNo(s: string | null | undefined): string | null {
  const t = String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return t || null;
}
