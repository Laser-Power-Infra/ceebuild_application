import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { AUTO_RULE_NOTE, checkSplit, freePieces, matchesQuery, ruleFor, suggest, type CandidateLine } from '@/lib/planning/flagMapping';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// "Map to order" on Flags to Puja (Puja 05-12-2026; rules in src/lib/planning/flagMapping.ts). Allocations in
// flag_allocations (migration 20261207170000_flag_allocations), read with guarded raw SQL.

const sql = Prisma.sql;
const CUT_OPS = ['CROPPING', 'SHEARING'];
const NOT_SET_UP = '"Map to order" is not set up on the server yet (migration 20261207170000_flag_allocations).';

export interface Allocation {
  id: number;
  exceptionId: number;
  orderId: number;
  poNumber: string | null;
  markNo: string;
  pieces: number;
  status: 'AUTO' | 'PENDING_ADMIN' | 'APPROVED' | 'REJECTED';
  ruleNote: string | null;
  createdByName: string | null;
  createdAt: string;
}

async function allocationsOf(exceptionIds: number[] | null): Promise<Allocation[] | null> {
  try {
    return await prisma.$queryRaw<Allocation[]>(sql`
      SELECT a.id, a.exception_id AS "exceptionId", a.order_id AS "orderId", o.po_number AS "poNumber", a.mark_no AS "markNo", a.pieces,
             a.status, a.rule_note AS "ruleNote", a.created_by_name AS "createdByName", to_char(a.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt"
      FROM flag_allocations a LEFT JOIN orders o ON o.id = a.order_id
      ${exceptionIds ? sql`WHERE a.exception_id IN (${exceptionIds.length ? Prisma.join(exceptionIds) : sql`NULL`})` : sql``}
      ORDER BY a.id`);
  } catch {
    return null;
  }
}

/** BOM lines of live orders (latest BOM of each), with pieces cut so far per mark. */
async function candidateLines(): Promise<CandidateLine[]> {
  const rows = await prisma.$queryRaw<{ orderId: number; poNumber: string; client: string | null; state: string | null; orderType: string | null; bomPieceId: number; markNo: string; sectionKey: string | null; lengthMm: number | null; totalQty: number | null; cut: number }[]>(sql`
    WITH up AS (SELECT DISTINCT ON (order_id) id, order_id FROM bom_uploads ORDER BY order_id, id DESC),
         cut AS (SELECT order_id, upper(btrim(mark_no)) AS mark, sum(pieces)::int AS pcs FROM production_entries WHERE operation IN (${Prisma.join(CUT_OPS)}) GROUP BY 1, 2)
    SELECT o.id AS "orderId", o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client, o.state, o.order_type AS "orderType",
           p.id AS "bomPieceId", upper(btrim(p.mark_no)) AS "markNo", p.section_key AS "sectionKey", p.length_mm AS "lengthMm",
           p.total_qty::float AS "totalQty", coalesce(c.pcs, 0) AS cut
    FROM orders o
    JOIN up ON up.order_id = o.id
    JOIN bom_pieces p ON p.upload_id = up.id AND nullif(btrim(p.mark_no), '') IS NOT NULL AND NOT p.scope_removed AND NOT p.client_supply
    LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
    LEFT JOIN cut c ON c.order_id = o.id AND c.mark = upper(btrim(p.mark_no))
    WHERE o.cancel_status IS NULL`);
  return rows.map((r) => ({ ...r, shortSupply: r.orderType === 'REWORK', totalQty: r.totalQty ?? 0 }));
}

/** Dialog data: the flag, its free pieces, mappings so far and the order lines (suggested first, filtered by q). */
export async function flagMapData(exceptionId: number, q: string) {
  const x = await prisma.dailyException.findUnique({ where: { id: exceptionId } });
  if (!x) throw new UserError('Flag not found.');
  const allocs = await allocationsOf([exceptionId]);
  const lines = suggest({ sectionKey: x.sectionKey, lengthMm: x.lengthMm, pieces: x.pieces }, await candidateLines());
  const shown = q.trim() ? lines.filter((l) => matchesQuery(l, q)) : lines.filter((l) => l.rank <= 3);
  return {
    setUp: allocs !== null,
    flag: { id: x.id, kind: x.kind, sectionKey: x.sectionKey, lengthMm: x.lengthMm, pieces: x.pieces, machineCode: x.machineCode, operation: x.operation, remark: x.remark, status: x.status },
    free: freePieces(x.pieces, allocs ?? []),
    allocations: allocs ?? [],
    // Rule 241: the factory dialog never gets the client (search by client still works above).
    lines: shown.slice(0, 60).map(({ client: _client, ...l }) => l),
  };
}

async function book(tx: Prisma.TransactionClient, user: AuthUser, a: { orderId: number; markNo: string; pieces: number; operation: string; sectionKey: string | null; lengthMm: number | null; machineId: number | null; note: string }) {
  const pe = await tx.productionEntry.create({
    data: {
      orderId: a.orderId,
      entryDate: new Date(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00Z'),
      shift: 'A',
      machineId: a.machineId,
      operation: a.operation,
      markNo: a.markNo,
      pieces: a.pieces,
      remarks: a.note.slice(0, 500),
      createdById: user.id,
      createdByName: user.name,
      sectionKey: a.sectionKey,
      lengthMm: a.lengthMm,
      autoMapped: true,
    } as Prisma.ProductionEntryUncheckedCreateInput,
  });
  await tx.editLog.create({ data: { tableName: 'production_entries', recordId: pe.id, fieldName: 'CREATED (flag mapped to order – cut, assigned)', oldValue: null, newValue: `${a.markNo} ×${a.pieces}: ${a.note}`.slice(0, 1000), ...auditUser(user) } });
  return pe.id;
}

/**
 * Map the flag's pieces to one or more order lines. Within Puja's rules = booked at once (AUTO, "cut – assigned" on
 * the order: its progress / short supply update); a mismatch is saved PENDING_ADMIN and booked when an Admin approves.
 * Pieces left over stay "cut – free". The flag closes once nothing on it waits for a decision.
 */
export async function mapFlag(exceptionId: number, partsIn: unknown, user: AuthUser) {
  const parts = (Array.isArray(partsIn) ? partsIn : []).map((p) => ({ bomPieceId: Number((p as { bomPieceId?: unknown }).bomPieceId), pieces: Number((p as { pieces?: unknown }).pieces) }));
  const x = await prisma.dailyException.findUnique({ where: { id: exceptionId } });
  if (!x) throw new UserError('Flag not found.');
  const allocs = await allocationsOf([exceptionId]);
  if (allocs === null) throw new UserError(NOT_SET_UP);
  const free = freePieces(x.pieces, allocs);
  const err = checkSplit(free, parts);
  if (err) throw new UserError(err);
  const lines = new Map((await candidateLines()).map((l) => [l.bomPieceId, l]));
  const entry = x.entryId ? await prisma.cardEntry.findUnique({ where: { id: x.entryId }, select: { id: true, machineId: true, mapStatus: true } }) : null;
  const flagPcs = { sectionKey: x.sectionKey, lengthMm: x.lengthMm, pieces: x.pieces };
  const out: string[] = [];
  await prisma.$transaction(
    async (tx) => {
      for (const p of parts) {
        const l = lines.get(p.bomPieceId);
        if (!l) throw new UserError('An order line is no longer on a live order: reload.');
        const rule = ruleFor(flagPcs, l, p.pieces);
        const note = `Mapped from flag #${x.id} (${x.kind === 'OVERRUN' ? 'beyond the card' : 'Other'} – short supply) – ${rule.auto ? AUTO_RULE_NOTE : `waits for Admin: ${rule.reason}`}`;
        const peId = rule.auto ? await book(tx, user, { orderId: l.orderId, markNo: l.markNo, pieces: p.pieces, operation: x.operation ?? 'CROPPING', sectionKey: x.sectionKey ?? l.sectionKey, lengthMm: x.lengthMm ?? l.lengthMm, machineId: entry?.machineId ?? null, note }) : null;
        const row = await tx.$queryRaw<{ id: number }[]>(sql`
          INSERT INTO flag_allocations (exception_id, entry_id, order_id, bom_piece_id, mark_no, section_key, length_mm, pieces, status, rule_note, production_entry_id, created_by_name)
          VALUES (${x.id}, ${x.entryId}, ${l.orderId}, ${l.bomPieceId}, ${l.markNo}, ${l.sectionKey}, ${l.lengthMm}, ${p.pieces}, ${rule.auto ? 'AUTO' : 'PENDING_ADMIN'}, ${rule.reason}, ${peId}, ${user.name})
          RETURNING id`);
        await tx.editLog.create({ data: { tableName: 'flag_allocations', recordId: row[0].id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${l.poNumber} ${l.markNo} ×${p.pieces} – ${rule.auto ? 'AUTO' : 'PENDING_ADMIN'} (${rule.reason})`, ...auditUser(user) } });
        out.push(`${l.poNumber} ${l.markNo} ×${p.pieces}: ${rule.auto ? AUTO_RULE_NOTE : `waits for Admin (${rule.reason})`}`);
      }
      const left = free - parts.reduce((t, p) => t + p.pieces, 0);
      const pending = parts.some((p) => !ruleFor(flagPcs, lines.get(p.bomPieceId)!, p.pieces).auto) || allocs.some((a) => a.status === 'PENDING_ADMIN');
      if (x.status === 'OPEN' && !pending) {
        await tx.dailyException.update({ where: { id: x.id }, data: { status: 'CLEARED', clearedByName: user.name, clearedAt: new Date(), clearNote: `Mapped to order${left ? `; ${left} pcs cut – free` : ''}`.slice(0, 500) } });
        await tx.editLog.create({ data: { tableName: 'daily_exceptions', recordId: x.id, fieldName: 'status', oldValue: 'OPEN', newValue: `CLEARED – mapped to order${left ? `; ${left} pcs cut – free` : ''}`, ...auditUser(user) } });
      }
      if (entry && entry.mapStatus === 'MANUAL' && left === 0 && !pending) {
        await tx.cardEntry.update({ where: { id: entry.id }, data: { mapStatus: 'MAPPED', mappedBy: user.name, mappedAt: new Date(), mapNote: `→ ${out.join('; ')}`.slice(0, 500) } });
      }
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  return out.join(' · ');
}

/** Admin decides a mapping that was outside the rules: Approve = booked on the order; Reject (remark) = pcs back to free. */
export async function decideAllocation(id: number, approve: boolean, noteIn: unknown, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin decides a mapping outside the rules.');
  const note = String(noteIn ?? '').trim().slice(0, 500);
  if (!approve && !note) throw new UserError('Give the reason for rejecting.');
  const rows = await prisma.$queryRaw<{ id: number; exceptionId: number; orderId: number; markNo: string; pieces: number; status: string; sectionKey: string | null; lengthMm: number | null }[]>(sql`
    SELECT id, exception_id AS "exceptionId", order_id AS "orderId", mark_no AS "markNo", pieces, status, section_key AS "sectionKey", length_mm AS "lengthMm" FROM flag_allocations WHERE id = ${id}`).catch(() => null);
  if (rows === null) throw new UserError(NOT_SET_UP);
  const a = rows[0];
  if (!a) throw new UserError('Mapping not found.');
  if (a.status !== 'PENDING_ADMIN') throw new UserError('Already decided.');
  const x = await prisma.dailyException.findUnique({ where: { id: a.exceptionId } });
  await prisma.$transaction(async (tx) => {
    const peId = approve ? await book(tx, user, { orderId: a.orderId, markNo: a.markNo, pieces: a.pieces, operation: x?.operation ?? 'CROPPING', sectionKey: x?.sectionKey ?? a.sectionKey, lengthMm: x?.lengthMm ?? a.lengthMm, machineId: null, note: `Mapped from flag #${a.exceptionId} – approved by Admin${note ? `: ${note}` : ''}` }) : null;
    await tx.$executeRaw(sql`UPDATE flag_allocations SET status = ${approve ? 'APPROVED' : 'REJECTED'}, production_entry_id = ${peId}, decided_by_name = ${user.name}, decided_at = now(), decision_note = ${note || null} WHERE id = ${id}`);
    await tx.editLog.create({ data: { tableName: 'flag_allocations', recordId: id, fieldName: 'status', oldValue: 'PENDING_ADMIN', newValue: `${approve ? 'APPROVED' : 'REJECTED'}${note ? `: ${note}` : ''}`, ...auditUser(user) } });
    const still = await tx.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM flag_allocations WHERE exception_id = ${a.exceptionId} AND status = 'PENDING_ADMIN'`);
    if (x && x.status === 'OPEN' && !still[0]?.n) await tx.dailyException.update({ where: { id: x.id }, data: { status: 'CLEARED', clearedByName: user.name, clearedAt: new Date(), clearNote: 'Mapping decided by Admin' } });
  });
  return approve ? `${a.markNo} ×${a.pieces} booked on the order.` : `${a.pieces} pcs back to cut – free.`;
}

/** Cut – free stock: flags (open or closed) with pieces not mapped; and mappings waiting for Admin. */
export async function freeCutStock() {
  const allocs = await allocationsOf(null);
  if (allocs === null) return { setUp: false, free: [], pending: [] as Allocation[] };
  const xs = await prisma.dailyException.findMany({ where: { kind: { in: ['UNPLANNED', 'OVERRUN'] }, pieces: { gt: 0 } }, orderBy: { id: 'desc' }, take: 500 });
  const by = new Map<number, Allocation[]>();
  for (const a of allocs) by.set(a.exceptionId, [...(by.get(a.exceptionId) ?? []), a]);
  const free = xs
    .filter((x) => x.status !== 'OPEN')
    .map((x) => ({ id: x.id, kind: x.kind, sectionKey: x.sectionKey, lengthMm: x.lengthMm, machineCode: x.machineCode, createdAt: x.createdAt.toISOString(), free: freePieces(x.pieces, by.get(x.id) ?? []) }))
    .filter((x) => x.free > 0 && (by.get(x.id)?.length ?? 0) > 0);
  return { setUp: true, free, pending: allocs.filter((a) => a.status === 'PENDING_ADMIN') };
}

/**
 * "Against order: ___" on an Other entry: the typed mark (or the order's line of the same section + cut length) within
 * Puja's rules is booked at once – no flag. Returns null when it does not fit (the entry is flagged as before).
 */
export async function autoMapOtherEntry(tx: Prisma.TransactionClient, user: AuthUser, e: { id: number; orderId: number; manualMarkNo: string | null; sectionKey: string | null; lengthMm: number | null; pieces: number; operation: string; machineId: number }) {
  const lines = (await candidateLines()).filter((l) => l.orderId === e.orderId);
  const pick = lines.find((l) => e.manualMarkNo && l.markNo === e.manualMarkNo.toUpperCase()) ?? lines.find((l) => l.lengthMm === e.lengthMm && (!e.sectionKey || l.sectionKey?.replace(/\s+/g, '').toUpperCase() === e.sectionKey.replace(/\s+/g, '').toUpperCase()));
  if (!pick) return null;
  const rule = ruleFor({ sectionKey: e.sectionKey ?? pick.sectionKey, lengthMm: e.lengthMm, pieces: e.pieces }, pick, e.pieces);
  if (!rule.auto) return null;
  const peId = await book(tx, user, { orderId: pick.orderId, markNo: pick.markNo, pieces: e.pieces, operation: e.operation, sectionKey: e.sectionKey ?? pick.sectionKey, lengthMm: e.lengthMm, machineId: e.machineId, note: `Other entry #${e.id} against ${worksOrderNo(pick.orderId)} – ${AUTO_RULE_NOTE}` });
  await tx.cardEntry.update({ where: { id: e.id }, data: { productionEntriesId: peId, mappedBomLineId: pick.bomPieceId, mapStatus: 'MAPPED', mappedBy: AUTO_RULE_NOTE, mappedAt: new Date(), mapNote: `→ ${pick.poNumber} ${pick.markNo} (${AUTO_RULE_NOTE})` } });
  return `${pick.poNumber} ${pick.markNo}`;
}
