import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { assertNotKeyway } from '@/lib/outsideJob/rules';
import { stockAgeDays } from '@/lib/satya/stock';
import { createApprovalRequest } from '@/modules/approvalRequests/server';

// "Cut – not assigned" stock: Scrap only with Puja's approval (stock mail 01-12-2026 19:45).
// Satya requests (approval_requests STOCK_SCRAP); on approval the pieces leave the stock row and one
// scrap_entries row (source STOCK_SCRAP) is booked. Square bar pieces are never scrap (assertNotKeyway):
// they go to the keyway bin for G.M. Dalui, so the request is refused for them.

type Source = 'CUT_PIECE' | 'STORE_OFFCUT';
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
}

async function loadRow(source: Source, id: number): Promise<StockRow> {
  if (source === 'CUT_PIECE') {
    const c = await prisma.cutPieceStock.findUnique({ where: { id } });
    if (!c || !c.active || c.pcs <= 0) throw new UserError('This cut piece row is no longer in stock.');
    const m = await prisma.sectionMaster.findUnique({ where: { sectionKey: c.sectionKey }, select: { kgPerM: true, sectionType: true, label: true } });
    keyway(c.sectionKey, m?.sectionType);
    return { source, id, sectionKey: c.sectionKey, section: c.sectionLabel || m?.label || c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, markNo: c.markNo, kgPerPc: m ? (c.lengthMm * m.kgPerM.toNumber()) / 1000 : 0, ageDays: stockAgeDays(c.createdAt.toISOString(), todayIst()) };
  }
  const f = await prisma.rmStoreStock.findUnique({ where: { id } });
  if (!f || !f.active || f.qty <= 0 || f.kind !== 'OFFCUT') throw new UserError('This offcut row is no longer free in the store.');
  if (f.reservedIndentNo || f.notToCut) throw new UserError('This offcut is reserved / kept "not to be cut" – it is not in "Cut – not assigned".');
  const m = await prisma.sectionMaster.findUnique({ where: { sectionKey: f.sectionKey }, select: { kgPerM: true, sectionType: true, label: true } });
  keyway(f.sectionKey, m?.sectionType);
  return { source, id, sectionKey: f.sectionKey, section: f.section || m?.label || f.sectionKey, lengthMm: f.lengthMm, pcs: f.qty, markNo: null, kgPerPc: m ? (f.lengthMm * m.kgPerM.toNumber()) / 1000 : 0, ageDays: stockAgeDays(f.createdAt.toISOString(), todayIst()) };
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
  const row = await loadRow(source, id);
  const pcs = input.pcs === undefined || input.pcs === '' ? row.pcs : Number(input.pcs);
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  if (pcs > row.pcs) throw new UserError(`Only ${row.pcs} piece(s) in this row.`);
  return createApprovalRequest(
    {
      type: 'STOCK_SCRAP',
      orderId: null,
      reason: String(input.reason ?? ''),
      payload: { source, stockId: id, pcs, kg: r3(pcs * row.kgPerPc), section: row.section, sectionKey: row.sectionKey, lengthMm: row.lengthMm, markNo: row.markNo, ageDays: row.ageDays },
    },
    user,
  );
}

/** Applied on Puja's approval: pieces leave the stock row, one scrap_entries row is booked (edit_logs on both). */
export async function applyStockScrap(p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const source = parseSource(p.source);
  const id = Number(p.stockId);
  const pcs = Number(p.pcs);
  const row = await loadRow(source, id); // re-checks stock and the square bar rule at approval time
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces missing.');
  if (pcs > row.pcs) throw new UserError(`Only ${row.pcs} piece(s) left in this row – ask for a new request.`);
  const left = row.pcs - pcs;
  const kg = r3(pcs * row.kgPerPc);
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
  return `${pcs} pcs ${row.section} ${row.lengthMm} mm scrapped (${kg} kg booked to the scrap yard).`;
}
