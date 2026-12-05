import 'server-only';
// R93 – additional-supply lots (Puja 05-12-2026): a short supply caused by a wrong indent gets a lot on the ORIGINAL
// order (same PO / MC / invoice ref, the marks and qty short, the BOM revision that corrects it), never a new order.
// Its pieces run through the normal stages; entries are booked with the mark tagged "/<lot no>" so they never count
// against the order's own BOM balance (no double count with the balance sets). Its cost is a loss line on the order.
// Guarded raw SQL until migration 20261205200000_mapping_fix_additional_supply is applied.
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { lotProgress } from '@/lib/planning/mappingFix';

const sql = Prisma.sql;
const NOT_SET_UP = 'Additional-supply lots are not set up on the server yet (migration 20261205200000_mapping_fix_additional_supply).';

export interface AddlLotInput {
  orderId: number;
  poRef?: string | null;
  mcRef?: string | null;
  invoiceRef: string;
  receivedAt?: string | null;
  receivedOn?: string | null;
  cause: 'WRONG_INDENT' | 'DISPATCH_SHORT';
  causeNote?: string | null;
  bomRev?: string | null;
  indentNo?: string | null;
  indentMissing?: string | null;
  sourceMail?: string | null;
  lines: { markNo: string; sectionKey: string; sectionLabel?: string | null; lengthMm: number; qtyShort: number; note?: string | null }[];
}

export interface AddlLotView {
  id: number;
  lotNo: string;
  orderId: number;
  poNumber: string;
  invoiceRef: string | null;
  cause: string;
  causeNote: string | null;
  bomRev: string | null;
  indentNo: string | null;
  indentMissing: string | null;
  indentPreparedBy: string | null;
  indentApprovedBy: string | null;
  status: string;
  lines: { id: number; markNo: string; sectionKey: string; sectionLabel: string | null; lengthMm: number; qtyShort: number; done: number }[];
  progress: { short: number; done: number; pct: number };
}

/** Mark booked for a lot piece: never the plain BOM mark, so the order's BOM balance is not taken twice. */
export const lotMark = (markNo: string, lotNo: string) => `${markNo.trim().toUpperCase()}/${lotNo}`;

/** Create the lot (idempotent on order + invoice ref + cause): root cause from the original indent (prepared / approved by). */
export async function createAddlLot(i: AddlLotInput, user: { id: number | null; name: string }): Promise<{ id: number; lotNo: string; created: boolean }> {
  if (!i.lines.length) throw new UserError('An additional-supply lot needs at least one mark short.');
  const o = await prisma.order.findUnique({ where: { id: i.orderId }, select: { id: true, poNumber: true } });
  if (!o) throw new UserError('Order not found.');
  try {
    const ex = await prisma.$queryRaw<{ id: number; lot_no: string }[]>(sql`SELECT id, lot_no FROM additional_supply_lots WHERE order_id = ${i.orderId} AND coalesce(invoice_ref,'') = ${i.invoiceRef ?? ''} AND cause = ${i.cause}`);
    if (ex.length) return { id: ex[0].id, lotNo: ex[0].lot_no, created: false };
  } catch {
    throw new UserError(NOT_SET_UP);
  }
  const ind = i.indentNo ? await prisma.rmIndent.findUnique({ where: { indentNo: i.indentNo }, select: { id: true, indentNo: true, createdByName: true, issuedByName: true, issuedAt: true, createdAt: true } }) : null;
  return prisma.$transaction(async (tx) => {
    const n = await tx.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int + 1 AS n FROM additional_supply_lots WHERE order_id = ${i.orderId}`);
    const lotNo = `AS-${o.poNumber.replace(/[^A-Za-z0-9-]/g, '')}-${n[0].n}`;
    const row = await tx.$queryRaw<{ id: number }[]>(sql`
      INSERT INTO additional_supply_lots (lot_no, order_id, po_ref, mc_ref, invoice_ref, received_at, received_on, cause, cause_note, bom_rev, indent_id, indent_no, indent_missing, indent_prepared_by, indent_approved_by, indent_date, source_mail, billing_note, created_by_name)
      VALUES (${lotNo}, ${i.orderId}, ${i.poRef ?? o.poNumber}, ${i.mcRef ?? null}, ${i.invoiceRef}, ${i.receivedAt ?? null}, ${i.receivedOn ?? null}::date, ${i.cause}, ${i.causeNote ?? null}, ${i.bomRev ?? null},
        ${ind?.id ?? null}, ${ind?.indentNo ?? i.indentNo ?? null}, ${i.indentMissing ?? null}, ${ind?.createdByName ?? null}, ${ind?.issuedByName ?? null}, ${ind ? (ind.issuedAt ?? ind.createdAt).toISOString().slice(0, 10) : null}::date,
        ${i.sourceMail ?? null}, ${'Billing follows the client PO terms – check with Puja'}, ${user.name})
      RETURNING id`);
    const id = row[0].id;
    for (const l of i.lines) {
      await tx.$executeRaw(sql`INSERT INTO additional_supply_lot_lines (lot_id, mark_no, section_key, section_label, length_mm, qty_short, note) VALUES (${id}, ${l.markNo.trim().toUpperCase()}, ${l.sectionKey}, ${l.sectionLabel ?? null}, ${l.lengthMm}, ${l.qtyShort}, ${l.note ?? null})`);
    }
    await tx.editLog.create({ data: { tableName: 'additional_supply_lots', recordId: id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ rule: 'R93', lotNo, order: o.poNumber, invoice: i.invoiceRef, cause: i.cause, bomRev: i.bomRev, lines: i.lines }), userId: user.id, userName: user.name } });
    if (ind) await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'root_cause', oldValue: null, newValue: `R93 ${i.cause}: ${i.indentMissing ?? i.causeNote ?? ''} – lot ${lotNo} (prepared by ${ind.createdByName ?? '–'}, approved by ${ind.issuedByName ?? '–'})`.slice(0, 1000), userId: user.id, userName: user.name } });
    return { id, lotNo, created: true };
  });
}

/** Lots with progress (pieces cut against each line). */
export async function listAddlLots(orderId: number | null = null): Promise<AddlLotView[] | null> {
  try {
    const lots = await prisma.$queryRaw<{ id: number; lot_no: string; order_id: number; po_number: string; invoice_ref: string | null; cause: string; cause_note: string | null; bom_rev: string | null; indent_no: string | null; indent_missing: string | null; indent_prepared_by: string | null; indent_approved_by: string | null; status: string }[]>(sql`
      SELECT l.id, l.lot_no, l.order_id, o.po_number, l.invoice_ref, l.cause, l.cause_note, l.bom_rev, l.indent_no, l.indent_missing, l.indent_prepared_by, l.indent_approved_by, l.status
      FROM additional_supply_lots l JOIN orders o ON o.id = l.order_id ${orderId ? sql`WHERE l.order_id = ${orderId}` : sql``} ORDER BY l.id DESC`);
    if (!lots.length) return [];
    const lines = await prisma.$queryRaw<{ id: number; lot_id: number; mark_no: string; section_key: string; section_label: string | null; length_mm: number; qty_short: number; done: number }[]>(sql`
      SELECT ll.id, ll.lot_id, ll.mark_no, ll.section_key, ll.section_label, ll.length_mm, ll.qty_short,
        coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.addl_lot_line_id = ll.id AND e.operation IN ('CROPPING','SHEARING')), 0)::int AS done
      FROM additional_supply_lot_lines ll WHERE ll.lot_id IN (${Prisma.join(lots.map((l) => l.id))}) ORDER BY ll.id`);
    return lots.map((l) => {
      const mine = lines.filter((x) => x.lot_id === l.id).map((x) => ({ id: x.id, markNo: x.mark_no, sectionKey: x.section_key, sectionLabel: x.section_label, lengthMm: x.length_mm, qtyShort: x.qty_short, done: x.done }));
      return { id: l.id, lotNo: l.lot_no, orderId: l.order_id, poNumber: l.po_number, invoiceRef: l.invoice_ref, cause: l.cause, causeNote: l.cause_note, bomRev: l.bom_rev, indentNo: l.indent_no, indentMissing: l.indent_missing, indentPreparedBy: l.indent_prepared_by, indentApprovedBy: l.indent_approved_by, status: l.status, lines: mine, progress: lotProgress(mine) };
    });
  } catch {
    return null;
  }
}

/**
 * Map a "to be mapped" production entry to a lot line (R95 source a/d): booked to the original order with the mark
 * tagged by the lot, the source kept on the entry, the UNPLANNED flag cleared. Logged.
 */
export async function mapEntryToLot(entryId: number, lotLineId: number, source: string, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(sql`SELECT entry_id FROM production_entry WHERE entry_id = ${entryId} FOR UPDATE`);
    const e = await tx.cardEntry.findUnique({ where: { id: entryId } });
    if (!e) throw new UserError('Entry not found.');
    if (e.mapStatus === 'MAPPED' || (e.cardLineId && e.mapStatus !== 'MANUAL')) throw new UserError(`Entry #${entryId} is already mapped.`);
    let ln: { lot_no: string; order_id: number; mark_no: string; section_key: string; length_mm: number; qty_short: number }[];
    try {
      ln = await tx.$queryRaw(sql`SELECT l.lot_no, l.order_id, ll.mark_no, ll.section_key, ll.length_mm, ll.qty_short FROM additional_supply_lot_lines ll JOIN additional_supply_lots l ON l.id = ll.lot_id WHERE ll.id = ${lotLineId}`);
    } catch {
      throw new UserError(NOT_SET_UP);
    }
    if (!ln.length) throw new UserError('Lot line not found.');
    const L = ln[0];
    if (e.orderId && e.orderId !== L.order_id) throw new UserError('The lot is on another order than the entry.');
    const date = (e.entryDate ?? e.enteredAt).toISOString().slice(0, 10);
    const mark = lotMark(L.mark_no, L.lot_no);
    const pe = await tx.productionEntry.create({
      data: { orderId: L.order_id, entryDate: new Date(`${date}T00:00:00Z`), shift: e.shift ?? 'A', machineId: e.machineId, operation: e.operation, markNo: mark, pieces: e.qtyMade, operatorName: e.operatorName, remarks: `Additional supply ${L.lot_no} – mapped from entry #${e.id} (${source})`, createdById: user.id, createdByName: user.name, sectionKey: L.section_key, lengthMm: L.length_mm, autoMapped: true },
    });
    await tx.cardEntry.update({ where: { id: e.id }, data: { orderId: L.order_id, productionEntriesId: pe.id, mapStatus: 'MAPPED', mappedBy: user.name, mappedAt: new Date(), mapNote: `→ additional supply ${L.lot_no} ${L.mark_no} (${L.length_mm} mm)`, sectionKey: e.sectionKey ?? L.section_key, lengthMm: e.lengthMm ?? L.length_mm } });
    await tx.$executeRaw(sql`UPDATE production_entry SET addl_lot_line_id = ${lotLineId}, map_source = ${source} WHERE entry_id = ${e.id}`);
    await tx.dailyException.updateMany({ where: { kind: 'UNPLANNED', entryId: e.id, status: 'OPEN' }, data: { status: 'CLEARED', clearedByName: user.name, clearedAt: new Date(), clearNote: `mapped to additional supply ${L.lot_no} ${L.mark_no}` } });
    await tx.editLog.create({ data: { tableName: 'production_entry', recordId: e.id, fieldName: 'map_status', oldValue: e.mapStatus ?? 'NONE', newValue: `MAPPED → additional supply ${L.lot_no} ${L.mark_no} ×${e.qtyMade} (rule R95, source ${source})`, ...auditUser(user) } });
    return { entryId: e.id, note: `mapped to ${L.lot_no} ${L.mark_no}` };
  });
}

/** Entries waiting on Puja's "Which order / mark?" (ENTRY_MAPPING request pending): off the factory screens (R95). */
export async function entriesWithPuja(): Promise<Set<number>> {
  const rows = await prisma.approvalRequest.findMany({ where: { type: 'ENTRY_MAPPING', status: 'PENDING' }, select: { payload: true } }).catch(() => []);
  return new Set(rows.map((r) => Number((r.payload as { entryId?: unknown } | null)?.entryId)).filter((n) => n > 0));
}

/** Keep the mapping source (BOM line id / plan row / mail id) on an entry mapped by the existing BOM / card path. */
export async function setMapSource(entryId: number, source: string) {
  await prisma.$executeRaw(sql`UPDATE production_entry SET map_source = ${source} WHERE entry_id = ${entryId}`).catch(() => null);
}

/** Loss lines of a lot (material, cutting, galvanising, freight): amount null = rate missing in the master (shown "–"). */
export async function setLotCostLines(lotId: number, lines: { head: string; kg: number | null; rate: number | null; rateRef: string | null; amount: number | null; note: string | null }[], user: { id: number | null; name: string }) {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(sql`DELETE FROM additional_supply_cost_lines WHERE lot_id = ${lotId}`);
      for (const c of lines) await tx.$executeRaw(sql`INSERT INTO additional_supply_cost_lines (lot_id, head, kg, rate, rate_ref, amount, note) VALUES (${lotId}, ${c.head}, ${c.kg}, ${c.rate}, ${c.rateRef}, ${c.amount}, ${c.note})`);
      await tx.editLog.create({ data: { tableName: 'additional_supply_lots', recordId: lotId, fieldName: 'cost_lines', oldValue: null, newValue: JSON.stringify(lines).slice(0, 4000), userId: user.id, userName: user.name } });
    });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(NOT_SET_UP);
  }
}
