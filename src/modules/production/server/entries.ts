import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { repeatMessage, repeatSince } from '@/lib/dedupe';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { cuttingGate } from '@/modules/fabdrawings/server/sets';
import { firstPieceState } from '@/modules/qa/server/phase2';
import { firstPieceGate } from '@/lib/qa/limits';
import { STAGES } from '@/lib/qa/forms';
import { fetchFacet, fetchPage, plain, type FieldSql, type TableSpec } from '@/lib/serverTable';
import { isOperation, operationsOf, OPERATION_LABELS, unitsPerPiece, type Operation } from '@/lib/planning/machines';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { SHIFTS, type EntriesMeta, type EntryOptions, type EntryRow } from '../columns';
import { effectiveRouting, loadBoms, loadSavedRoutings, normMark } from './data';
import { parseLabour } from '@/lib/planning/entryDetails';
import { resolveLabour } from './labour';
import { parseWorksOrderNo } from '@/lib/orders/worksOrder';

const sql = Prisma.sql;
type Tx = Prisma.TransactionClient;

const txt = (e: Prisma.Sql): FieldSql => ({ text: e, kind: 'text' });
const numf = (e: Prisma.Sql): FieldSql => ({ text: sql`round((${e})::numeric, 3)::text`, raw: sql`round((${e})::numeric, 3)::float`, kind: 'number', searchable: false });

// Unit weight of the entry's mark in the order's current BOM (for MT cut).
const UNIT_WT = sql`LEFT JOIN LATERAL (SELECT max(p.unit_wt_kg) AS wt FROM bom_pieces p
  WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = e.order_id)
    AND upper(btrim(p.mark_no)) = e.mark_no) uw ON TRUE`;

// Weight: pieces x cut length x kg/m for auto-mapped entries, else pieces x BOM unit weight of the mark.
const WT = sql`CASE WHEN e.length_mm IS NOT NULL AND sm.kg_per_m IS NOT NULL THEN e.pieces * e.length_mm * sm.kg_per_m / 1000.0 ELSE e.pieces * uw.wt END`;

const CUT_OPS_SQL = sql`e.operation IN ('CROPPING', 'SHEARING')`;

function spec(orderId: number | null): TableSpec {
  return {
    from: sql`production_entries e JOIN orders o ON o.id = e.order_id JOIN "docket-party-name" d ON d.id = o.docket_id
      JOIN machines m ON m.id = e.machine_id ${UNIT_WT}
      LEFT JOIN section_master sm ON sm.section_key = e.section_key`,
    scope: orderId ? sql`e.order_id = ${orderId}` : undefined,
    fallbackOrder: sql`e.entry_date DESC, e.id DESC`,
    fields: {
      id: { text: sql`e.id::text`, raw: sql`e.id`, kind: 'number', searchable: false },
      orderId: { text: sql`e.order_id::text`, raw: sql`e.order_id`, kind: 'number', searchable: false },
      // Works order no. (rule 241): the factory list searches "WO-29"; its column shows it from orderId.
      wo: txt(sql`('WO-' || e.order_id::text)`),
      poNumber: txt(sql`o.po_number`),
      client: txt(CLIENT_LABEL_SQL),
      entryDate: { text: sql`to_char(e.entry_date, 'YYYY-MM-DD')`, raw: sql`e.entry_date`, kind: 'date', searchable: false },
      shift: txt(sql`e.shift`),
      machineCode: txt(sql`m.code`),
      operation: txt(sql`e.operation`),
      markNo: txt(sql`e.mark_no`),
      pieces: numf(sql`e.pieces`),
      wtKg: numf(WT),
      autoMapped: txt(sql`CASE WHEN e.auto_mapped THEN 'Auto-mapped' ELSE 'Manual' END`),
      sectionKey: txt(sql`e.section_key`),
      lengthMm: { text: sql`e.length_mm::text`, raw: sql`e.length_mm`, kind: 'number', searchable: false },
      projectRef: txt(sql`o.project`),
      state: txt(sql`coalesce(o.state, d.delivery_state, d.state)`),
      logId: { text: sql`e.log_id::text`, raw: sql`e.log_id`, kind: 'number', searchable: false },
      operatorName: txt(sql`e.operator_name`),
      remarks: txt(sql`e.remarks`),
      createdByName: txt(sql`e.created_by_name`),
    },
  };
}

const AGG = sql`count(*)::int AS total, coalesce(sum(e.pieces), 0)::float AS pieces,
  coalesce(sum(e.pieces) FILTER (WHERE e.entry_date = current_date), 0)::float AS "piecesToday",
  coalesce(sum(${WT}) FILTER (WHERE ${CUT_OPS_SQL}), 0)::float AS "cutKg"`;

export async function listEntries(orderId: number | null, query: TableQuery): Promise<TablePage<EntryRow, EntriesMeta>> {
  const { rows, agg } = await fetchPage<EntryRow, EntriesMeta & { total: number }>(spec(orderId), query, AGG);
  const { total, ...meta } = agg;
  return { rows: plain(rows), total, meta };
}

export const listEntriesFacet = (orderId: number | null, key: string, query: TableQuery) => fetchFacet(spec(orderId), key, query);

/** Pick-lists for the entry form: the order's BOM marks (with the operations each needs) and active machines. */
export async function entryOptions(orderId: number): Promise<EntryOptions> {
  const [boms, saved, machines, gate] = await Promise.all([
    loadBoms([orderId]),
    loadSavedRoutings([orderId]),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    cuttingGate(orderId),
  ]);
  const bom = boms.get(orderId);
  return {
    marks: (bom?.marks ?? []).map((m) => ({ markNo: m.markNo, qty: m.qty, operations: operationsOf(effectiveRouting(m, saved.get(orderId)).routing) })),
    machines: machines.filter((m) => isOperation(m.operation)).map((m) => ({ ...m, operation: m.operation as Operation })),
    cuttingHeld: gate.ok ? null : gate.reason,
  };
}

/**
 * Orders for the cross-order entry form: PO / client / docket contains `q`, newest first. A typed works order no.
 * ("WO-29", rule 241) finds that order; the factory form shows only the WO no.
 */
export async function searchOrders(q: string) {
  const wo = parseWorksOrderNo(q);
  const term = wo ? '' : q.trim().slice(0, 100);
  const like = `%${term.replace(/([\\%_])/g, '\\$1')}%`;
  return prisma.$queryRaw<{ id: number; poNumber: string; client: string | null; docketNo: string | null }[]>(sql`
    SELECT o.id, o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client,
      coalesce(d.docket_no_qtn_no, o.docket_no) AS "docketNo"
    FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id
    WHERE EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id) AND (${wo ?? 0}::int = 0 OR o.id = ${wo ?? 0}::int)
      AND (${term} = '' OR o.po_number ILIKE ${like} OR coalesce(o.client, d.party_name, '') ILIKE ${like} OR coalesce(d.docket_no_qtn_no, '') ILIKE ${like})
    ORDER BY o.po_date DESC, o.id DESC LIMIT 20`);
}

const str = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

function parseDate(v: unknown) {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new UserError('Date is required.');
  const d = new Date(`${s}T00:00:00Z`);
  // Allow "today" in any Indian/UTC offset, but no later.
  if (d.getTime() > Date.now() + 36 * 3600_000) throw new UserError('Production date cannot be in the future.');
  if (d.getUTCFullYear() < 2020) throw new UserError('Production date is too far in the past.');
  return d;
}

async function lockOrder(tx: Tx, orderId: number) {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
  if (rows.length === 0) throw new UserError('Order not found.');
}

/**
 * Record production of one mark on one machine. Under the order-row lock (so two saves cannot both
 * pass): the mark must be in the current BOM, its routing must need the machine's operation, and
 * cumulative pieces for (mark, operation) may not exceed the BOM quantity.
 */
export async function addEntry(orderId: number, i: Record<string, unknown>, user: AuthUser) {
  // In-house / contractor labour (user 05-12-2026).
  const labour = await resolveLabour(parseLabour(i));
  const entryDate = parseDate(i.date);
  const shift = String(i.shift ?? 'A').toUpperCase();
  if (!(SHIFTS as readonly string[]).includes(shift)) throw new UserError('Shift must be A, B or C.');
  const machineId = Number(i.machineId);
  if (!Number.isSafeInteger(machineId) || machineId <= 0) throw new UserError('Choose a machine.');
  const markNo = normMark(i.markNo);
  if (!markNo) throw new UserError('Mark no is required.');
  const pieces = Number(String(i.pieces ?? '').trim());
  if (!Number.isInteger(pieces) || pieces <= 0 || pieces > 1_000_000) throw new UserError('Pieces must be a whole number above 0.');

  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const machine = await tx.machine.findUnique({ where: { id: machineId } });
    if (!machine) throw new UserError('Machine not found.');
    if (!machine.active) throw new UserError(`Machine ${machine.code} is inactive.`);
    if (!isOperation(machine.operation)) throw new UserError(`Machine ${machine.code} has an unknown operation.`);
    const op = machine.operation;
    // No duplicate entry (05-12-2026): the same order + mark + operation + machine + pieces just saved = double tap.
    if (i.confirmRepeat !== true) {
      const rep = await tx.productionEntry.findFirst({ where: { orderId, markNo, operation: op, entryDate, machineId, pieces, createdById: user.id, createdAt: { gte: repeatSince() } }, select: { id: true } });
      if (rep) throw new UserError(repeatMessage('production entry', rep.id));
    }

    // M14 part 2 cutting gate: cropping / shearing only after production confirmed the fabrication
    // drawing (orders whose docket has drawings). Admin may override with a reason (audited).
    let gateOverride: string | null = null;
    if (op === 'CROPPING' || op === 'SHEARING') {
      const gate = await cuttingGate(orderId);
      if (!gate.ok) {
        const why = String(i.overrideReason ?? '').trim();
        if (!isAdminRole(user.role) || !why) throw new UserError(`${gate.reason} Cutting is held${isAdminRole(user.role) ? ' – give an override reason to record it anyway' : ' until production confirms the drawing (or an Admin overrides with a reason)'}.`);
        gateOverride = `${gate.reason} Override: ${why}`.slice(0, 1000);
      }
    }

    const bom = (await loadBoms([orderId])).get(orderId);
    const mark = bom?.marks.find((m) => m.markNo === markNo);
    if (!mark) throw new UserError(`Mark ${markNo} is not in the order's current BOM.`);
    const { routing } = effectiveRouting(mark, (await loadSavedRoutings([orderId])).get(orderId));
    if (unitsPerPiece(routing, op) <= 0) {
      const needs = operationsOf(routing).map((o) => OPERATION_LABELS[o]).join(', ') || 'no operations';
      throw new UserError(`Mark ${markNo} does not need ${OPERATION_LABELS[op]} (${machine.code}); its routing is: ${needs}. Fix the routing first if this is wrong.`);
    }
    const [done] = await tx.$queryRaw<{ pieces: number }[]>(sql`SELECT coalesce(sum(pieces), 0)::int AS pieces FROM production_entries
      WHERE order_id = ${orderId} AND mark_no = ${markNo} AND operation = ${op}`);
    const required = Math.floor(mark.qty);
    if (done.pieces + pieces > required) {
      throw new UserError(
        `Mark ${markNo} ${OPERATION_LABELS[op]}: ${done.pieces} of ${required} pieces already recorded; ${pieces} more would exceed the BOM (max ${Math.max(0, required - done.pieces)}).`,
      );
    }
    // QA phase 2 first-piece rule (orders with a QAP): the first piece of the mark on this machine
    // (setup) must pass the stage inspection before the rest of the batch is entered. Forming items:
    // the first-off sample verified in the drawing map counts. Admin override with a reason (logged).
    let firstPieceOverride: string | null = null;
    const fp = await firstPieceState(tx, orderId, markNo, op, machine);
    if (fp.applies && !firstPieceGate({ operation: op, alreadyDone: fp.alreadyDone, pieces, passed: fp.passed }).ok) {
      const stageLabel = STAGES.find((x) => x.key === fp.stage)?.label ?? fp.stage;
      const msg = `FIRST PIECE INSPECTION TO BE ARRANGED: mark ${markNo} on ${machine.code} – the first piece must pass the ${stageLabel} inspection (QA records, F-02 / F-03 / F-04 with this mark${fp.alreadyDone ? '' : '; enter 1 piece first'}) before the rest of the batch is entered.`;
      const why = String(i.firstPieceOverride ?? '').trim();
      // Puja 10-12-2026: never a block – the entry saves, the first-piece inspection stays "to be arranged" (logged).
      firstPieceOverride = `${msg} Not blocking (Puja 10-12-2026)${why ? ` – reason: ${why}` : ''}`.slice(0, 1000);
    }
    const row = await tx.productionEntry.create({
      data: {
        orderId,
        entryDate,
        shift,
        machineId,
        operation: op,
        markNo,
        pieces,
        operatorName: str(i.operatorName, 100),
        labourBy: labour.labourBy,
        contractorPartyId: labour.contractorPartyId,
        remarks: str(i.remarks, 1000),
        createdById: user.id,
        createdByName: user.name,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'production_entries',
        recordId: row.id,
        fieldName: 'CREATED',
        oldValue: null,
        newValue: JSON.stringify({ orderId, date: i.date, shift, machine: machine.code, operation: op, markNo, pieces, labour: labour.labourBy, contractor: labour.contractorPartyId }),
        ...auditUser(user),
      },
    });
    if (gateOverride) {
      await tx.editLog.create({ data: { tableName: 'production_entries', recordId: row.id, fieldName: 'CUTTING_GATE_OVERRIDE', oldValue: null, newValue: gateOverride, ...auditUser(user) } });
    }
    if (firstPieceOverride) {
      await tx.editLog.create({ data: { tableName: 'production_entries', recordId: row.id, fieldName: 'FIRST_PIECE_OVERRIDE', oldValue: null, newValue: firstPieceOverride, ...auditUser(user) } });
    }
    return { id: row.id, remaining: required - done.pieces - pieces };
  });
}

export async function deleteEntry(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.productionEntry.findUnique({ where: { id } });
    if (!row) throw new UserError('Entry not found.');
    // An auto-mapped entry also booked the job line, consumed bars and may have made excess stock.
    if (row.autoMapped) throw new UserError(`This entry was auto-mapped from production entry #${row.logId}; it also booked the job card and the bars, so it cannot be deleted here.`);
    await lockOrder(tx, row.orderId);
    await tx.productionEntry.delete({ where: { id } });
    await tx.editLog.create({
      data: { tableName: 'production_entries', recordId: id, fieldName: 'DELETED', oldValue: JSON.stringify(row), newValue: null, ...auditUser(user) },
    });
    return { id };
  });
}
