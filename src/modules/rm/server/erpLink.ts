import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { linkErpIndent, normErpIndentNo, type ErpLinkRow } from '@/lib/rm/erpLink';

// ERP indent link of an RM indent (Puja 01-12-2026): RmIndent.erpIndentNo (CIND...) -> erp_indent_lines
// + erp_po_lines (src/lib/rm/erpLink.ts).

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const n = (v: { toNumber(): number } | null | undefined) => (v ? v.toNumber() : null);

export interface ErpIndentProgress {
  indentId: number;
  indentNo: string;
  status: string;
  erpIndentNo: string | null;
  /** ERP lines found for the CIND no. */
  found: boolean;
  rows: ErpLinkRow[];
}

type IndentRef = { id: number; indentNo: string; status: string; erpIndentNo: string | null; lines: { sectionKey: string; sectionLabel: string | null; wtKg: { toNumber(): number } | null }[] };

async function progressOf(ind: IndentRef, today: string): Promise<ErpIndentProgress> {
  const base = { indentId: ind.id, indentNo: ind.indentNo, status: ind.status, erpIndentNo: ind.erpIndentNo };
  if (!ind.erpIndentNo) return { ...base, found: false, rows: [] };
  const [erp, po] = await Promise.all([
    prisma.erpIndentLine.findMany({ where: { indentNo: { equals: ind.erpIndentNo, mode: 'insensitive' } }, orderBy: { id: 'asc' } }),
    prisma.erpPoLine.findMany({ where: { indentNo: { equals: ind.erpIndentNo, mode: 'insensitive' } }, orderBy: { id: 'asc' } }),
  ]);
  const rows = linkErpIndent(
    ind.lines.map((l) => ({ sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, wtKg: n(l.wtKg) ?? 0 })),
    erp.map((e) => ({ itemName: e.itemName, uom: e.uom, indentQty: n(e.indentQty), poQty: n(e.poQty), balToPo: n(e.balToPo), requireDate: ymd(e.requireDate) })),
    po.map((p) => ({ poNo: p.poNo, itemName: p.itemName, poQty: n(p.poQty), grnQty: n(p.grnQty) })),
    today,
  );
  return { ...base, found: erp.length > 0, rows };
}

export async function erpIndentProgress(indentId: number): Promise<ErpIndentProgress> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, indentNo: true, status: true, erpIndentNo: true, lines: { select: { sectionKey: true, sectionLabel: true, wtKg: true } } } });
  if (!ind) throw new UserError('Indent not found.');
  return progressOf(ind, new Date().toISOString().slice(0, 10));
}

/** Set the ERP indent no. (CIND...) on an issued indent. Logged in edit_logs. */
export async function setErpIndentNo(indentId: number, value: unknown, user: { id?: number | null; name: string }) {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, status: true, erpIndentNo: true } });
  if (!ind) throw new UserError('Indent not found.');
  if (ind.status !== 'ISSUED') throw new UserError('The ERP indent no. is set on an issued indent.');
  const v = normErpIndentNo(String(value ?? ''));
  if (v && !/^[A-Z0-9][A-Z0-9/\-_.]{2,40}$/.test(v)) throw new UserError('Enter the ERP indent no. as in Lighthouse, e.g. CIND89/25-26.');
  if ((ind.erpIndentNo ?? null) === v) return { ok: true };
  await prisma.$transaction([
    prisma.rmIndent.update({ where: { id: indentId }, data: { erpIndentNo: v } }),
    prisma.editLog.create({ data: { tableName: 'rm_indents', recordId: indentId, fieldName: 'erp_indent_no', oldValue: ind.erpIndentNo, newValue: v, userId: user.id ?? null, userName: user.name } }),
  ]);
  return { ok: true };
}

export interface ErpOverdueRow {
  indentId: number;
  indentNo: string;
  orderId: number;
  po: string | null;
  erpIndentNo: string;
  item: string;
  uom: string | null;
  balToPo: number;
  balToGrn: number;
  requireDate: string;
}

/** Cockpit: ERP indent lines of issued indents past their required date with a balance to PO / GRN. */
export async function erpIndentOverdue(today: string): Promise<ErpOverdueRow[]> {
  const inds = await prisma.rmIndent.findMany({
    where: { status: 'ISSUED', erpIndentNo: { not: null } },
    select: { id: true, indentNo: true, status: true, erpIndentNo: true, orderId: true, order: { select: { poNumber: true } }, lines: { select: { sectionKey: true, sectionLabel: true, wtKg: true } } },
  });
  const out: ErpOverdueRow[] = [];
  for (const ind of inds) {
    const p = await progressOf(ind, today);
    for (const r of p.rows)
      if (r.overdue && (r.balToPo > 0 || r.balToGrn > 0))
        out.push({ indentId: ind.id, indentNo: ind.indentNo, orderId: ind.orderId, po: ind.order.poNumber, erpIndentNo: ind.erpIndentNo!, item: r.item, uom: r.uom, balToPo: r.balToPo, balToGrn: r.balToGrn, requireDate: r.requireDate! });
  }
  return out;
}
