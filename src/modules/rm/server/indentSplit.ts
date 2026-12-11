import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { audit } from './common';
import { splitIndentLine, splitProblem, splitRequestProblem, stockRowProblem, SPLITTABLE_KINDS } from '@/lib/planning/indentSplit';

// Part of an indent line from store stock (Puja 08-12-2026 brief PART F: "allow assigning a part of a bar line and
// splitting an indent line so only N bars of a line are set 'From stock'"; backlog 3.10). The factory / purchase asks
// through a STOCK_ASSIGN approval request (the existing stock-assign path, payload.indentLineId); Puja approves – this
// request is never auto-approved. On approval applyStockAssign reserves the N bars of the store row to the order
// (IND-<order>-STOCK, the row split when only some bars go) and applyIndentLineSplit splits the line: N bars From stock,
// the rest stays to order. Totals kept (src/lib/planning/indentSplit.ts), every change in edit_logs.

const keyOf = (s: string) => s.toUpperCase().replace(/\s+/g, '');

export interface SplitOptionLine {
  id: number;
  section: string;
  barLengthMm: number;
  bars: number;
  bufferBars: number;
  wtKg: number | null;
  orderedToKind: string;
  forMark: string | null;
  problem: string | null;
  candidates: { stockId: number; qty: number; location: string | null; kind: string; note: string | null }[];
}

export interface SplitOptions {
  indentId: number;
  indentNo: string;
  status: string;
  orderId: number;
  poNumber: string;
  lines: SplitOptionLine[];
  requests: { id: number; lineId: number; status: string; summary: string; requestedByName: string | null; createdAt: string; result: string | null }[];
}

/** Open lines of the indent with the free store rows of the same section and bar length that could supply them. */
export async function indentSplitOptions(indentId: number): Promise<SplitOptions> {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, indentNo: true, status: true, orderId: true, lines: { orderBy: { id: 'asc' } } } });
  if (!ind) throw new UserError('Indent not found.');
  const order = await prisma.order.findUnique({ where: { id: ind.orderId }, select: { poNumber: true } });
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  const keys = [...new Set(ind.lines.map((l) => l.sectionKey))];
  const [rows, held, reqs] = await Promise.all([
    keys.length ? prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null, notToCut: null }, orderBy: [{ lengthMm: 'asc' }, { id: 'asc' }] }) : Promise.resolve([]),
    heldStockIds(),
    prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', orderId: ind.orderId }, orderBy: { id: 'desc' }, take: 100 }),
  ]);
  const heldSet = new Set(held);
  const lineIds = new Set(ind.lines.map((l) => l.id));
  const requests = reqs
    .filter((r) => lineIds.has(Number((r.payload as Record<string, unknown> | null)?.indentLineId)))
    .map((r) => ({ id: r.id, lineId: Number((r.payload as Record<string, unknown> | null)?.indentLineId), status: r.status, summary: r.summary ?? '', requestedByName: r.requestedByName, createdAt: r.requestedAt.toISOString(), result: r.result }));
  const lines: SplitOptionLine[] = ind.lines
    .filter((l) => (SPLITTABLE_KINDS as readonly string[]).includes(l.orderedToKind))
    .map((l) => {
      // A Draft indent is never offered against stock (Puja 11-12-2026): "Issue the indent first".
      const problem = splitRequestProblem({ bars: l.bars, bufferBars: l.bufferBars, wtKg: l.wtKg == null ? null : Number(l.wtKg), orderedToKind: l.orderedToKind, indentStatus: ind.status }, 1);
      const candidates = rows
        .filter((r) => !heldSet.has(r.id) && keyOf(r.sectionKey) === keyOf(l.sectionKey) && r.lengthMm === l.barLengthMm)
        .map((r) => ({ stockId: r.id, qty: r.qty, location: r.location, kind: r.kind, note: r.note }));
      return { id: l.id, section: l.sectionLabel ?? l.sectionKey, barLengthMm: l.barLengthMm, bars: l.bars, bufferBars: l.bufferBars, wtKg: l.wtKg == null ? null : Number(l.wtKg), orderedToKind: l.orderedToKind, forMark: l.forMark, problem, candidates };
    });
  return { indentId: ind.id, indentNo: ind.indentNo, status: ind.status, orderId: ind.orderId, poNumber: order?.poNumber ?? String(ind.orderId), lines, requests };
}

/** Ask Puja: N bars of the indent line from the store row (one STOCK_ASSIGN request, never auto-approved). */
export async function requestIndentLineFromStock(input: { lineId: number; stockId: number; bars: number; reason?: string | null }, user: AuthUser) {
  const l = await prisma.rmIndentLine.findUnique({ where: { id: input.lineId }, include: { indent: { select: { id: true, indentNo: true, status: true, orderId: true } } } });
  if (!l) throw new UserError('Indent line not found.');
  const n = Number(input.bars);
  const p = splitRequestProblem({ bars: l.bars, bufferBars: l.bufferBars, wtKg: l.wtKg == null ? null : Number(l.wtKg), orderedToKind: l.orderedToKind, orderedToName: l.orderedToName, orderRef: l.orderRef, orderedBars: l.orderedBars, indentStatus: l.indent.status }, n);
  if (p) throw new UserError(p);
  const row = await prisma.rmStoreStock.findUnique({ where: { id: input.stockId } });
  if (!row) throw new UserError('Stock row not found.');
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  const held = (await heldStockIds()).includes(row.id);
  const rp = stockRowProblem({ sectionKey: l.sectionKey, barLengthMm: l.barLengthMm }, { ...row, held }, n);
  if (rp) throw new UserError(rp);
  const open = await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', orderId: l.indent.orderId, status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true, payload: true } });
  const same = open.find((r) => Number((r.payload as Record<string, unknown> | null)?.indentLineId) === l.id);
  if (same) throw new UserError(`A stock request for this indent line is already pending (#${same.id}).`);
  const order = await prisma.order.findUnique({ where: { id: l.indent.orderId }, select: { poNumber: true } });
  const section = l.sectionLabel ?? row.section;
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  const why = String(input.reason ?? '').trim();
  const r = await createApprovalRequest(
    {
      type: 'STOCK_ASSIGN',
      orderId: l.indent.orderId,
      reason: (why.length >= 5 ? why : `Indent ${l.indent.indentNo}: ${n} of ${l.bars} bar(s) ${section} ${l.barLengthMm} mm from store row #${row.id} (same section and bar length); the rest stays to order`).slice(0, 1000),
      payload: {
        source: 'STORE_OFFCUT',
        stockId: row.id,
        fromIndent: null,
        pcs: n,
        section,
        lengthMm: row.lengthMm,
        poNumber: order?.poNumber ?? String(l.indent.orderId),
        piecesPerBar: l.piecesPerBar,
        scrapPct: null,
        indentLineId: l.id,
        indentId: l.indent.id,
        indentNo: l.indent.indentNo,
        lineBars: l.bars,
      },
    },
    user,
  );
  await prisma.$transaction((tx) => audit(tx, user, 'rm_indent_lines', l.id, 'from_stock_requested', null, `${n} of ${l.bars} bar(s) from store row #${row.id} – approval request #${r.id} (Puja decides)`));
  return { id: r.id, message: `Sent to Puja (#${r.id}): ${n} of ${l.bars} bar(s) of the line from store row #${row.id}. The row is held from plans meanwhile; on approval the line is split (${n} From stock, ${l.bars - n} to order).` };
}

/**
 * On Puja's approval (inside applyStockAssign's transaction): the line gives `n` bars to stock – the whole line set From
 * stock, or split into the kept line (bars − n, its buffer) and a new From-stock line of n bars. Re-checked now; a line
 * that changed since the request (ordered, already split) refuses the approval with the reason.
 */
export async function applyIndentLineSplit(tx: Prisma.TransactionClient, lineId: number, n: number, ref: string, user: AuthUser): Promise<string> {
  const l = await tx.rmIndentLine.findUnique({ where: { id: lineId }, include: { indent: { select: { status: true, indentNo: true } } } });
  if (!l) throw new UserError('The indent line of this request is gone – ask again.');
  const input = { bars: l.bars, bufferBars: l.bufferBars, wtKg: l.wtKg == null ? null : Number(l.wtKg), orderedToKind: l.orderedToKind, orderedToName: l.orderedToName, orderRef: l.orderRef, orderedBars: l.orderedBars, indentStatus: l.indent.status };
  const p = splitProblem(input, n);
  if (p) throw new UserError(`The indent line changed since the request – ${p} Ask again.`);
  const s = splitIndentLine(input, n);
  const now = new Date();
  const stockFields = { orderedToKind: 'STOCK', orderedToName: null, orderRef: ref.slice(0, 100), orderDate: null, orderRate: null, orderRev: null, orderNote: 'From stock (approved) – backlog 3.10 split', orderedByName: user.name, orderedAt: now, vendorId: null, deliveryDate: null };
  if (s.whole) {
    await tx.rmIndentLine.update({ where: { id: l.id }, data: { ...stockFields, orderedBars: n } });
    await audit(tx, user, 'rm_indent_lines', l.id, 'ordered_kind', l.orderedToKind, `STOCK – all ${n} bar(s) (${ref})`);
    return `Indent ${l.indent.indentNo}: whole line (${n} bars) From stock.`;
  }
  await tx.rmIndentLine.update({ where: { id: l.id }, data: { bars: s.keep.bars, bufferBars: s.keep.bufferBars, wtKg: s.keep.wtKg, orderedBars: s.keep.orderedBars } });
  const created = await tx.rmIndentLine.create({
    data: {
      indentId: l.indentId,
      sectionKey: l.sectionKey,
      sectionLabel: l.sectionLabel,
      barLengthMm: l.barLengthMm,
      lineType: l.lineType,
      forMark: l.forMark,
      piecesPerBar: l.piecesPerBar,
      bars: s.stock.bars,
      bufferBars: 0,
      kgPerM: l.kgPerM,
      wtKg: s.stock.wtKg,
      ...stockFields,
      orderedBars: n,
    },
  });
  await audit(tx, user, 'rm_indent_lines', l.id, 'bars / buffer / wt_kg (split)', `${l.bars} / ${l.bufferBars} / ${l.wtKg ?? '–'}`, `${s.keep.bars} / ${s.keep.bufferBars} / ${s.keep.wtKg ?? '–'} – ${n} bar(s) to line #${created.id} From stock`);
  await audit(tx, user, 'rm_indent_lines', created.id, 'ALL_FIELDS', 'NONE (New Record)', `${n} bar(s) ${l.sectionLabel ?? l.sectionKey} ${l.barLengthMm} mm From stock, split from line #${l.id} (${ref})`);
  return `Indent ${l.indent.indentNo}: line split – ${n} bar(s) From stock (new line #${created.id}), ${s.keep.bars} to order.`;
}
