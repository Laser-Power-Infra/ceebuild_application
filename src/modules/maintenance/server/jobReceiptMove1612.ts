// RECEIPT_MOVE_1612 (Puja 16-12-2026 "update kro"): RM receipts booked on the wrong order moved to the order whose issued
// indent lines they belong to (546 bars of 15-12: RCV-261215-164948 on WO-17 and -2 on WO-11 -> Lanarsy PO 112, IND-2-4).
//  Box: receipt=<receipt no.> | <receipt no.>; order=WO-<id> or <PO no.>; reason=<text>
//  Dry run = every received row with the indent line it fits (length as ordered, never shorter, within the supply
//  tolerance); a row without a line, with QA records or with a decision by hand stops the move. Apply = receipt + rows on
//  the target order / indent / line, ordered length from the line, automatic decision and allocation run again, the old
//  orders' reservation re-run, and the draft cutting cards made. Undo = receipts, rows and allocation back from the copy.
import type { Client as PgClient } from 'pg';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const RECEIPT_MOVE_LABEL =
  'RM receipt booked on the wrong order → the order whose indent it belongs to (Puja 16-12-2026, 546 bars of 15-12 → Lanarsy IND-2-4): every received row must fit an open line of the target order\'s issued indent (length as ordered, never shorter, within the supply tolerance), no QA record, no decision by hand; apply moves the receipt and rows, runs decision + allocation again and makes the draft cutting cards; undo puts receipts, rows and allocation back';
export const RECEIPT_MOVE_INPUT_HELP = 'receipt=RCV-261215-164948 | RCV-261215-164948-2; order=WO-2; reason=lengths are the lines of IND-2-4 (Puja 16-12-2026)';

type Row = Record<string, unknown>;

export async function runReceiptMove1612(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const s = (k: string) => String(ctx.input?.[k] ?? '').trim();
  const nos = s('receipt').split('|').map((x) => x.trim().toUpperCase()).filter(Boolean);
  const reason = s('reason');
  const summary: Row[] = [{ Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written' }, { Item: 'Box', Value: ctx.inputText ?? '' }];
  const stop = (why: string, extra: JobReport = {}): JobReport => ({ Summary: [...summary, { Item: 'Result', Value: `Nothing done – ${why}` }], ...extra });
  if (!nos.length || !s('order') || reason.length < 5) return stop('give receipt, order and reason in the box');

  const { prisma } = await import('@/lib/prisma');
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { lineFor } = await import('@/lib/rm/receiptOrderPick');
  const { supplyLengthStatus } = await import('@/lib/rm/supplyLength');
  const { openIndentLines } = await import('@/modules/rm/server/openIndentLines');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { supplyStepMm } = await import('@/modules/rm/server/receiptWeight');
  const { worksOrderNo } = await import('@/lib/orders/worksOrder');

  const wo = /^WO-(\d+)$/i.exec(s('order'));
  const targets = (await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } })).filter((o) => (wo ? o.id === Number(wo[1]) : poNoKey(o.poNumber) === poNoKey(s('order'))));
  if (targets.length !== 1) return stop(`${targets.length ? 'more than one' : 'no'} live order ${s('order')}`);
  const target = targets[0];
  const receipts = await prisma.rmReceipt.findMany({ where: { receiptNo: { in: nos, mode: 'insensitive' } }, include: { lots: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } });
  const missing = nos.filter((n) => receipts.filter((r) => r.receiptNo.toUpperCase() === n).length !== 1);
  if (missing.length) return stop(`receipt not found exactly once: ${missing.join(', ')}`);
  if (receipts.some((r) => r.orderId === target.id)) return stop('a receipt is already on the target order');
  const lots = receipts.flatMap((r) => r.lots.filter((l) => l.decision !== 'DELETED').map((l) => ({ r, l })));
  const ids = lots.map((x) => x.l.id);
  const [settings, stepMm, qa, ncr, manual] = await Promise.all([
    getPlanSettings(),
    supplyStepMm().catch(() => 0),
    prisma.qaRecord.count({ where: { lotType: 'RM_LOT', lotId: { in: ids } } }),
    prisma.qaNcr.count({ where: { lotType: 'RM_LOT', lotId: { in: ids } } }),
    prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int n FROM rm_lot_allocations WHERE active AND basis = 'MANUAL' AND lot_id = ANY($1::int[])`, ids),
  ]);
  const lines = (await openIndentLines([...new Set(lots.map((x) => x.l.sectionKey))], ids)).filter((l) => l.orderId === target.id);
  const rows = lots.map(({ r, l }) => ({ r, l, line: lineFor({ sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, pcs: l.nos }, lines, settings.tolPlusMm, stepMm) }));
  const sheet: Row[] = rows.map(({ r, l, line }) => ({
    Receipt: r.receiptNo, 'Invoice no.': r.invoiceNo, Date: r.receiptDate.toISOString().slice(0, 10), Supplier: r.supplier, 'On order now': worksOrderNo(r.orderId), Section: l.sectionLabel ?? l.sectionKey, 'Received mm': l.measuredLengthMm, Bars: l.nos, Kg: l.wtKg?.toNumber() ?? null, 'Decision now': l.decision,
    'Indent line mm': line?.lengthMm ?? 'no line fits', 'Open bars on the line': line?.balance ?? null, 'More than open': line ? Math.max(0, l.nos - line.balance) : null,
  }));
  const bars = rows.reduce((a, x) => a + x.l.nos, 0);
  summary.push(
    { Item: 'Receipts', Value: receipts.map((r) => `${r.receiptNo} (${worksOrderNo(r.orderId)}, ${r.lots.length} rows)`).join(', ') },
    { Item: 'Target', Value: `${worksOrderNo(target.id)} – ${target.poNumber}` },
    { Item: 'Bars', Value: `${bars} bars, ${rows.filter((x) => x.line).reduce((a, x) => a + x.l.nos, 0)} fit an open indent line` },
  );
  const out = { 'Received rows': sheet };
  if (qa || ncr) return stop(`${qa} QA record(s) / ${ncr} NCR(s) on these rows`, out);
  if (rows.some((x) => x.l.overrideRemark)) return stop('a row was decided by hand – clear the decision first', out);
  if (manual[0]?.n) return stop('a row was re-allocated by hand', out);
  if (rows.some((x) => !x.line)) return stop('not every row fits a line of the target indent', out);
  const indentIds = [...new Set(rows.map((x) => x.line!.indentId))];
  if (indentIds.length !== 1) return stop('the rows belong to more than one indent', out);
  if (!apply) return { Summary: [...summary, { Item: 'Result', Value: 'Dry run – apply moves the receipts as shown' }], ...out };

  const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
  const { audit, lockOrder } = await import('@/modules/rm/server/common');
  const { remapOrder } = await import('@/modules/rm/server/receipts');
  const { allocateAndReserve, reserveOrders } = await import('@/modules/rm/server/lotAllocations');
  const oldOrders = [...new Set(receipts.map((r) => r.orderId))];
  await prisma.$transaction(
    async (tx) => {
      for (const id of [target.id, ...oldOrders].sort((a, b) => a - b)) await lockOrder(tx, id);
      for (const r of receipts) {
        await tx.rmReceipt.update({ where: { id: r.id }, data: { orderId: target.id, indentId: indentIds[0] } });
        await audit(tx, au, 'rm_receipts', r.id, 'MOVED (order / indent)', { orderId: r.orderId, indentId: r.indentId }, { orderId: target.id, indentId: indentIds[0], reason });
      }
      for (const { l, line } of rows) {
        await tx.rmReceiptLot.update({ where: { id: l.id }, data: { orderedLengthMm: line!.lengthMm, indentLineId: line!.lineId, lengthStatus: supplyLengthStatus(line!.lengthMm, l.measuredLengthMm, settings.tolPlusMm, stepMm).status, decision: 'PENDING', autoDecision: null, decisionReason: null } });
        await audit(tx, au, 'rm_receipt_lots', l.id, 'ordered length / indent line', { orderedLengthMm: l.orderedLengthMm, indentLineId: l.indentLineId }, { orderedLengthMm: line!.lengthMm, indentLineId: line!.lineId });
      }
      await remapOrder(tx, target.id);
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  const notes: string[] = [];
  const a = await allocateAndReserve(ids, au);
  if (a) notes.push(a);
  notes.push(...(await reserveOrders([target.id, ...oldOrders], au)));
  const after = await prisma.rmReceiptLot.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' }, select: { sectionLabel: true, sectionKey: true, measuredLengthMm: true, nos: true, decision: true, decisionReason: true } });
  const { cardsOfReceipt } = await import('@/modules/production/server/cardsOnReceipt');
  const cards = await cardsOfReceipt(receipts[0].id, au);
  summary.push({ Item: 'Result', Value: `${bars} bars moved to ${worksOrderNo(target.id)}` }, { Item: 'Cutting cards', Value: cards ?? '–' }, ...(notes.length ? [{ Item: 'Notes', Value: notes.join(' ') }] : []));
  return { Summary: summary, ...out, 'After the move': after.map((l) => ({ Section: l.sectionLabel ?? l.sectionKey, 'Received mm': l.measuredLengthMm, Bars: l.nos, Decision: l.decision, Reason: l.decisionReason })) };
}

/** Undo: receipts, received rows and allocation rows as in the run's copy. Draft cards stay – discard that plan by hand. */
export async function undoReceiptMove(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const ids = (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_receipts' AND field_name = 'MOVED (order / indent)' AND user_name = $1`, [runUser])).rows.map((x) => Number(x.id));
  const [br, bl, ba] = [bk('rm_receipts'), bk('rm_receipt_lots'), bk('rm_lot_allocations')];
  if (!ids.length || !br || !bl || !ba) return 'no receipt was moved';
  const cut = (await c.query(`SELECT 1 FROM production_entry e JOIN production_card k ON k.card_id = e.card_id JOIN daily_plan p ON p.plan_id = k.plan_id WHERE p.created_by = $1 LIMIT 1`, [runUser])).rowCount;
  if (cut) throw new Error('Production is already entered on the cards made by this run – it cannot be undone.');
  await c.query(`UPDATE rm_receipts x SET order_id = b.order_id, indent_id = b.indent_id FROM ${br} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids]);
  const n = (await c.query(`UPDATE rm_receipt_lots x SET ordered_length_mm = b.ordered_length_mm, indent_line_id = b.indent_line_id, length_status = b.length_status, decision = b.decision, auto_decision = b.auto_decision, decision_reason = b.decision_reason, mapping = b.mapping, debit_kg = b.debit_kg, debit_amount = b.debit_amount FROM ${bl} b WHERE x.id = b.id AND x.receipt_id = ANY($1::int[])`, [ids])).rowCount;
  await c.query(`DELETE FROM rm_lot_allocations WHERE lot_id IN (SELECT id FROM rm_receipt_lots WHERE receipt_id = ANY($1::int[])) AND id NOT IN (SELECT id FROM ${ba})`, [ids]);
  await c.query(`UPDATE rm_lot_allocations x SET active = b.active FROM ${ba} b WHERE x.id = b.id AND x.lot_id IN (SELECT id FROM rm_receipt_lots WHERE receipt_id = ANY($1::int[]))`, [ids]);
  return `${ids.length} receipt(s) with ${n} row(s) back on their earlier order; the draft cards of the run stay – discard that plan on Production plan & machines`;
}
