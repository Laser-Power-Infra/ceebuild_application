// Scope check + carry-over when a BOM is read in (rule 225, Puja 11-12-2026). Database side of src/lib/bom/scope.ts,
// called inside the transaction of every path that creates a BOM (client file import, quotation copy, drawing-capture
// release, register / backfill drafts, PO intake, rework). Takes a Prisma client / transaction; no `server-only` so the
// command-line importer (scripts/m14_import_register_2811.ts via src/lib/register/draftBomDb.ts) can use it too.
import { Prisma, type PrismaClient } from '@prisma/client';
import { boqScopeCheck, carryOverPlan, FAB_OVERRIDE_KEY, type BoqLine, type ScopeCheckResult } from './scope';

type Db = Prisma.TransactionClient | PrismaClient;
const sql = Prisma.sql;
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());

/** The PO's bill of quantities: PO lines as printed (+ the quoted item each maps to), else the order lines (quotation snapshot). */
export async function loadBoq(db: Db, orderId: number): Promise<BoqLine[]> {
  const po = await db.orderPoLine.findMany({ where: { orderId }, select: { description: true, quotedItemId: true } });
  const itemIds = [...new Set(po.map((l) => l.quotedItemId).filter((x): x is number => !!x))];
  const items = itemIds.length ? await db.itemTable.findMany({ where: { id: { in: itemIds } }, select: { id: true, itemNameParty: true, ourItemName: true } }) : [];
  const name = new Map(items.map((i) => [i.id, [i.ourItemName, i.itemNameParty].filter(Boolean).join(' ')]));
  if (po.length) return po.map((l) => ({ text: [l.description, l.quotedItemId ? name.get(l.quotedItemId) : null].filter(Boolean).join(' '), itemIds: l.quotedItemId ? [l.quotedItemId] : [] }));
  const ol = await db.orderLine.findMany({ where: { orderId }, select: { itemName: true, ourItemName: true, sourceItemId: true } });
  return ol.map((l) => ({ text: [l.itemName, l.ourItemName].filter(Boolean).join(' '), itemIds: l.sourceItemId ? [l.sourceItemId] : [] }));
}

/**
 * Scope check of one BOM (rows not in the PO's BOQ get scope_check; the others are cleared). Never removes a row.
 * `write: false` = only the result (Maintenance dry run); `changed` = rows whose stored flag differs.
 */
export async function scopeCheckUpload(db: Db, uploadId: number, opts: { write?: boolean } = {}): Promise<ScopeCheckResult & { orderId: number | null; changed: { id: number; from: string | null; to: string | null }[] }> {
  const pieces = await db.bomPiece.findMany({ where: { uploadId }, select: { id: true, orderId: true, markNo: true, partNo: true, description: true, section: true, totalWtKg: true, raw: true, scopeCheck: true } });
  if (!pieces.length) return { checked: false, note: 'no rows', flags: new Map(), orderId: null, changed: [] };
  const orderId = pieces[0].orderId;
  const boq = await loadBoq(db, orderId);
  const bomIds = [...new Set(pieces.map((p) => Number(((p.raw ?? {}) as Record<string, unknown>).itemBomId)).filter((n) => Number.isInteger(n) && n > 0))];
  const boms = bomIds.length ? await db.itemBom.findMany({ where: { id: { in: bomIds } }, select: { id: true, itemId: true, structureType: true } }) : [];
  const items = boms.length ? await db.itemTable.findMany({ where: { id: { in: [...new Set(boms.map((b) => b.itemId))] } }, select: { id: true, itemNameParty: true, ourItemName: true } }) : [];
  const itemName = new Map(items.map((i) => [i.id, i.ourItemName || i.itemNameParty || null]));
  const bomOf = new Map(boms.map((b) => [b.id, b]));
  const res = boqScopeCheck(
    pieces.map((p) => {
      const b = bomOf.get(Number(((p.raw ?? {}) as Record<string, unknown>).itemBomId));
      return { id: p.id, markNo: p.markNo, partNo: p.partNo, description: p.description, section: p.section, totalWtKg: dec(p.totalWtKg), raw: p.raw, itemId: b?.itemId ?? null, itemText: b ? (itemName.get(b.itemId) ?? b.structureType ?? null) : null };
    }),
    boq,
  );
  const changed = res.checked
    ? pieces.map((p) => ({ id: p.id, from: p.scopeCheck, to: res.flags.get(p.id)?.slice(0, 500) ?? null })).filter((c) => c.from !== c.to)
    : [];
  if (changed.length && opts.write !== false) {
    const values = Prisma.join(changed.map((c) => sql`(${c.id}::int, ${c.to}::text)`), ', ');
    await db.$executeRaw(sql`UPDATE bom_pieces x SET scope_check = v.c FROM (VALUES ${values}) AS v(id, c) WHERE x.id = v.id AND x.scope_check IS DISTINCT FROM v.c`);
  }
  return { ...res, orderId, changed };
}

/** Decisions on the previous BOM of the order carried to this one (same Part No. / mark), in the history as SCOPE_CARRY. */
export async function carryOverScope(db: Db, uploadId: number, byName: string, byId: number | null): Promise<number> {
  const up = await db.bomUpload.findUnique({ where: { id: uploadId }, select: { orderId: true } });
  if (!up) return 0;
  const prevUp = await db.bomUpload.findFirst({ where: { orderId: up.orderId, id: { lt: uploadId } }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!prevUp) return 0;
  const sel = { id: true, markNo: true, partNo: true, scopeRemoved: true, clientSupply: true, scopeNote: true, raw: true } as const;
  const [prev, next] = await Promise.all([db.bomPiece.findMany({ where: { uploadId: prevUp.id }, select: sel }), db.bomPiece.findMany({ where: { uploadId }, select: sel })]);
  const plan = carryOverPlan(prev, next);
  const nextBy = new Map(next.map((n) => [n.id, n]));
  for (const c of plan) {
    const n = nextBy.get(c.id)!;
    const note = `Carried from BOM #${prevUp.id}${c.note ? `: ${c.note}` : ''}`.slice(0, 1000);
    const data: Prisma.BomPieceUpdateInput = { scopeRemoved: c.scopeRemoved, clientSupply: c.clientSupply, scopeNote: note, scopeByName: byName, scopeAt: new Date() };
    if (c.fab) data.raw = { ...((n.raw ?? {}) as Record<string, unknown>), [FAB_OVERRIDE_KEY]: c.fab } as Prisma.InputJsonValue;
    await db.bomPiece.update({ where: { id: c.id }, data });
    await db.bomLineFix.create({ data: { orderId: up.orderId, bomPieceId: c.id, kind: 'SCOPE_CARRY', before: { fromPieceId: c.fromId } as Prisma.InputJsonValue, after: { scopeRemoved: c.scopeRemoved, clientSupply: c.clientSupply, fabOverride: c.fab } as Prisma.InputJsonValue, reason: note, fromPieceId: c.fromId, byId, byName } });
    await db.editLog.create({ data: { tableName: 'bom_pieces', recordId: c.id, fieldName: 'scope (carried)', oldValue: null, newValue: `${c.scopeRemoved ? 'removed – not in PO scope' : c.clientSupply ? 'client supply' : ''}${c.fab ? ` ${c.fab}` : ''} – ${note}`.trim().slice(0, 2000), userId: byId, userName: byName } });
  }
  return plan.length;
}

/**
 * Every path that reads a BOM in (client file import, quotation copy, drawing-capture release, register / backfill
 * drafts, PO intake, rework) calls this inside its transaction: decisions of the previous version carried over, then the
 * scope check. A savepoint keeps a failure here (e.g. the migration not applied yet) from failing the import itself.
 * `carried` > 0 = the caller re-checks the flags (a removed row never makes a mark-length clash).
 */
export async function afterBomRead(tx: Prisma.TransactionClient, uploadId: number, by: { id?: number | null; name: string } | null): Promise<{ carried: number; checked: boolean; flagged: number; note: string | null }> {
  await tx.$executeRawUnsafe('SAVEPOINT bom_row_scope');
  try {
    const carried = await carryOverScope(tx, uploadId, by?.name ?? 'system', by?.id ?? null);
    const r = await scopeCheckUpload(tx, uploadId);
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT bom_row_scope');
    const note = [carried ? `${carried} row decision(s) carried from the previous BOM` : null, r.checked ? r.note : r.note === 'no rows' ? null : r.note].filter(Boolean).join(' · ') || null;
    return { carried, checked: r.checked, flagged: r.flags.size, note };
  } catch (e) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT bom_row_scope');
    console.warn(`[bom] scope check of BOM #${uploadId} skipped: ${(e as Error).message}`);
    return { carried: 0, checked: false, flagged: 0, note: `scope check skipped: ${(e as Error).message}`.slice(0, 300) };
  }
}
