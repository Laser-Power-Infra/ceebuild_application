import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { assertNotKeyway } from '@/lib/outsideJob/rules';
import { stockAgeDays } from '@/lib/satya/stock';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { indentLabel, orderIdOfIndent } from '@/modules/orders/server/indentLabel';

// "Cut – not assigned" stock: Scrap only with Puja's approval (stock mail 01-12-2026 19:45).
// Satya requests (approval_requests STOCK_SCRAP); on approval the pieces leave the stock row and one
// scrap_entries row (source STOCK_SCRAP) is booked. Square bar pieces are never scrap (assertNotKeyway):
// they go to the keyway bin for G.M. Dalui, so the request is refused for them.

type Source = 'CUT_PIECE' | 'STORE_OFFCUT';
/** Why stock goes out (user 04-12-2026): scrap, wrong stock (physically not available – written off, no scrap kg) or rusted. */
export const OUT_REASONS = { SCRAP: 'Scrap', NOT_FOUND: 'Wrong stock – physically not available', RUSTED: 'Rusted' } as const;
export type OutReason = keyof typeof OUT_REASONS;
const outReason = (v: unknown): OutReason => (String(v ?? '').toUpperCase() in OUT_REASONS ? (String(v).toUpperCase() as OutReason) : 'SCRAP');
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

interface StockRow {
  source: Source;
  id: number;
  sectionKey: string;
  section: string;
  lengthMm: number;
  pcs: number;
  markNo: string | null;
  kgPerPc: number;
  ageDays: number;
  /** Store row reserved to an order (IND-<order>-…), else null. */
  reservedIndentNo: string | null;
}

async function loadRow(source: Source, id: number, allowAssigned = false): Promise<StockRow> {
  if (source === 'CUT_PIECE') {
    const c = await prisma.cutPieceStock.findUnique({ where: { id } });
    if (!c || !c.active || c.pcs <= 0) throw new UserError('This cut piece row is no longer in stock.');
    const m = await prisma.sectionMaster.findUnique({ where: { sectionKey: c.sectionKey }, select: { kgPerM: true, sectionType: true, label: true } });
    keyway(c.sectionKey, m?.sectionType);
    return { source, id, sectionKey: c.sectionKey, section: c.sectionLabel || m?.label || c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, markNo: c.markNo, kgPerPc: m ? (c.lengthMm * m.kgPerM.toNumber()) / 1000 : 0, ageDays: stockAgeDays(c.createdAt.toISOString(), todayIst()), reservedIndentNo: null };
  }
  const f = await prisma.rmStoreStock.findUnique({ where: { id } });
  if (!f || !f.active || f.qty <= 0) throw new UserError('This stock row is no longer in the store.');
  // Puja 06-12-2026: a short row on an order may still go as "not physically available" (flagged on order); other
  // reasons on an assigned row still need the release first.
  if (f.reservedIndentNo && !allowAssigned) throw new UserError('This stock is assigned to an order – Puja releases it first.');
  const m = await prisma.sectionMaster.findUnique({ where: { sectionKey: f.sectionKey }, select: { kgPerM: true, sectionType: true, label: true } });
  keyway(f.sectionKey, m?.sectionType);
  return { source, id, sectionKey: f.sectionKey, section: f.section || m?.label || f.sectionKey, lengthMm: f.lengthMm, pcs: f.qty, markNo: null, kgPerPc: m ? (f.lengthMm * m.kgPerM.toNumber()) / 1000 : 0, ageDays: stockAgeDays(f.createdAt.toISOString(), todayIst()), reservedIndentNo: f.reservedIndentNo };
}

function keyway(sectionKey: string, sectionType: string | null | undefined) {
  try {
    assertNotKeyway(sectionKey, sectionType);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
}

const parseSource = (v: unknown): Source => {
  const s = String(v ?? '').toUpperCase();
  if (s !== 'CUT_PIECE' && s !== 'STORE_OFFCUT') throw new UserError('Unknown stock row.');
  return s;
};

/** Satya asks Puja to scrap a "Cut – not assigned" row (all or part of its pieces). */
export async function requestStockScrap(input: Record<string, unknown>, user: AuthUser) {
  const source = parseSource(input.source);
  const id = Number(input.stockId);
  if (!Number.isInteger(id) || id <= 0) throw new UserError('The stock row is missing.');
  const why = outReason(input.outReason);
  const row = await loadRow(source, id, why === 'NOT_FOUND');
  const pcs = input.pcs === undefined || input.pcs === '' ? row.pcs : Number(input.pcs);
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  if (pcs > row.pcs) throw new UserError(`Only ${row.pcs} piece(s) in this row.`);
  const onOrder = row.reservedIndentNo ? await indentLabel(row.reservedIndentNo) : null;
  return createApprovalRequest(
    {
      type: 'STOCK_SCRAP',
      orderId: orderIdOfIndent(row.reservedIndentNo),
      reason: `${onOrder ? `On order ${onOrder} – ` : ''}${String(input.reason ?? '')}`.slice(0, 500),
      payload: { source, stockId: id, pcs, kg: r3(pcs * row.kgPerPc), section: row.section, sectionKey: row.sectionKey, lengthMm: row.lengthMm, markNo: row.markNo, ageDays: row.ageDays, outReason: why, onOrder, reservedIndentNo: row.reservedIndentNo },
    },
    user,
  );
}

/** Applied on Puja's approval: pieces leave the stock row, one scrap_entries row is booked (edit_logs on both). */
export async function applyStockScrap(p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const source = parseSource(p.source);
  const id = Number(p.stockId);
  const pcs = Number(p.pcs);
  const row = await loadRow(source, id, outReason(p.outReason) === 'NOT_FOUND'); // re-checks stock and the square bar rule at approval time
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces missing.');
  if (pcs > row.pcs) throw new UserError(`Only ${row.pcs} piece(s) left in this row – ask for a new request.`);
  const left = row.pcs - pcs;
  const kg = r3(pcs * row.kgPerPc);
  const why = outReason(p.outReason);
  if (why === 'NOT_FOUND') return writeOff(source, id, row, pcs, kg, remark, admin);
  if (kg <= 0) throw new UserError(`No kg/m for section ${row.sectionKey} in the Section Master – cannot book the scrap weight.`);
  const ref = `${source === 'CUT_PIECE' ? 'Cut piece' : 'Store offcut'} #${id}`;
  await prisma.$transaction(async (tx) => {
    if (source === 'CUT_PIECE') await tx.cutPieceStock.update({ where: { id }, data: { pcs: left, active: left > 0, updatedAt: new Date() } });
    else await tx.rmStoreStock.update({ where: { id }, data: { qty: left, active: left > 0, updatedByName: admin.name } });
    const s = await tx.scrapEntry.create({
      data: { entryDate: new Date(`${todayIst()}T00:00:00Z`), source: 'STOCK_SCRAP', sectionKey: row.sectionKey, sectionLabel: row.section, ref, endMm: row.lengthMm, kg, remarks: `Cut – not assigned ${row.ageDays} d; ${pcs} pcs × ${row.lengthMm} mm; approved: ${remark}`.slice(0, 300), createdByName: admin.name },
    });
    await tx.editLog.createMany({
      data: [
        { tableName: source === 'CUT_PIECE' ? 'cut_piece_stock' : 'rm_store_stock', recordId: id, fieldName: source === 'CUT_PIECE' ? 'pcs' : 'qty', oldValue: String(row.pcs), newValue: `${left} (scrapped ${pcs}, scrap entry #${s.id})`, ...auditUser(admin) },
        { tableName: 'scrap_entries', recordId: s.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ source: 'STOCK_SCRAP', ref, pcs, kg }), ...auditUser(admin) },
      ],
    });
  });
  return `${pcs} pcs ${row.section} ${row.lengthMm} mm scrapped${why === 'RUSTED' ? ' (rusted)' : ''} (${kg} kg booked to the scrap yard).`;
}

/** "Wrong stock – physically not available": the pieces leave the book stock, no scrap kg is booked (logged). */
async function writeOff(source: Source, id: number, row: StockRow, pcs: number, kg: number, remark: string, admin: AuthUser): Promise<string> {
  const left = row.pcs - pcs;
  await prisma.$transaction(async (tx) => {
    if (source === 'CUT_PIECE') await tx.cutPieceStock.update({ where: { id }, data: { pcs: left, active: left > 0, updatedAt: new Date() } });
    else await tx.rmStoreStock.update({ where: { id }, data: { qty: left, active: left > 0, updatedByName: admin.name } });
    await tx.editLog.create({ data: { tableName: source === 'CUT_PIECE' ? 'cut_piece_stock' : 'rm_store_stock', recordId: id, fieldName: source === 'CUT_PIECE' ? 'pcs' : 'qty', oldValue: String(row.pcs), newValue: `${left} (written off ${pcs} pcs / ${kg} kg – physically not available; approved: ${remark})`.slice(0, 500), ...auditUser(admin) } });
  });
  // On an order: those bars are no longer reserved to it – re-run the order's plan so the shortage is planned / indented.
  const orderId = orderIdOfIndent(row.reservedIndentNo);
  if (orderId) {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(orderId, admin, 'INCREMENTAL').catch(() => null);
  }
  return `${pcs} pcs ${row.section} ${row.lengthMm} mm written off (physically not available, ${kg} kg; no scrap booked)${orderId ? ` – released from ${(await indentLabel(row.reservedIndentNo)) ?? 'its order'}, order plan re-run` : ''}.`;
}
