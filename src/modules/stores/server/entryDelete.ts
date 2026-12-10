import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import {
  DELETE_PENDING_LABEL,
  ENTRY_LABEL,
  ENTRY_TABLE,
  NOT_SET_UP,
  deleteStatus,
  entryDetails,
  isEntryKind,
  laterStageUse,
  lotUses,
  mayDeleteDirect,
  mayRequestDelete,
  nextDeleteState,
  reasonProblem,
  storeStockUses,
  usedMessage,
  type DeleteState,
  type EntryKind,
  type EntryOwner,
} from '@/lib/stores/entryDelete';

// Entry-level delete with Admin approval (Puja 07-12-2026) – see src/lib/stores/entryDelete.ts for the rules.
// Requests live in approval_requests (type ENTRY_DELETE, ref_table / ref_id = the entry); the soft delete is recorded
// in entry_deletes (migration 20261212090300_entry_delete_requests) + edit_logs. Nothing is ever hard-deleted:
//  - store stock row: active = false (off every stock list / plan), note "Deleted: …";
//  - RM inward lot: decision DELETED, bars / kg 0 (allocations and cutting jobs rebuilt);
//  - production entry: pieces 0 on the entry and its order / mark booking (card line reopened if it was closed).
// The original values are kept in entry_deletes.snapshot and edit_logs.

const sql = Prisma.sql;
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type ReqDb = Pick<typeof prisma, 'approvalRequest'>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const opLabel = (op: string) => OPERATION_LABELS[op as Operation] ?? op;

let readySeen = false;
/** entry_deletes exists (migration 20261212090300_entry_delete_requests). Before it the feature answers NOT_SET_UP. */
export async function entryDeleteReady(): Promise<boolean> {
  if (readySeen) return true;
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('entry_deletes') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  readySeen = !!r[0]?.ok;
  return readySeen;
}
async function needReady() {
  if (!(await entryDeleteReady())) throw new UserError(NOT_SET_UP);
}

/** Entries of a kind with a pending delete request: On hold, never free / assigned / cut / issued. */
export async function pendingDeleteIds(db: ReqDb, kind: EntryKind): Promise<number[]> {
  const rs = await db.approvalRequest
    .findMany({ where: { type: 'ENTRY_DELETE', status: { in: ['PENDING', 'APPLYING'] }, refTable: ENTRY_TABLE[kind] }, select: { refId: true } })
    .catch(() => [] as { refId: number | null }[]);
  return rs.map((r) => r.refId).filter((x): x is number => !!x);
}

/** Pieces of production entries waiting for delete on a card line + stage (the next stage may not take them). */
export async function pendingDeleteQty(db: Tx | typeof prisma, cardLineId: number, operation: string): Promise<number> {
  const ids = await pendingDeleteIds(db, 'PROD_ENTRY');
  if (!ids.length) return 0;
  const a = await db.cardEntry.aggregate({ where: { id: { in: ids }, cardLineId, operation }, _sum: { qtyMade: true } });
  return Math.max(0, a._sum.qtyMade ?? 0);
}

async function deletedIds(kind: EntryKind, ids: number[]): Promise<Set<number>> {
  if (!ids.length || !(await entryDeleteReady())) return new Set();
  const rows = await prisma.$queryRaw<{ ref_id: number }[]>(sql`SELECT ref_id FROM entry_deletes WHERE ref_table = ${ENTRY_TABLE[kind]} AND ref_id IN (${Prisma.join(ids)})`).catch(() => []);
  return new Set(rows.map((r) => r.ref_id));
}

interface LoadedEntry {
  kind: EntryKind;
  id: number;
  orderId: number | null;
  owner: EntryOwner;
  deleted: boolean;
  details: string;
  snapshot: Record<string, unknown>;
}

async function kgPerM(sectionKey: string | null | undefined): Promise<number | null> {
  if (!sectionKey) return null;
  const m = await prisma.sectionMaster.findUnique({ where: { sectionKey }, select: { kgPerM: true } }).catch(() => null);
  return m ? m.kgPerM.toNumber() : null;
}

async function loadEntry(kind: EntryKind, id: number): Promise<LoadedEntry> {
  const del = (await deletedIds(kind, [id])).has(id);
  if (kind === 'STORE_STOCK') {
    const s = await prisma.rmStoreStock.findUnique({ where: { id } });
    if (!s) throw new UserError('Stock entry not found.');
    const k = await kgPerM(s.sectionKey);
    const kg = k ? r3((s.qty * s.lengthMm * k) / 1000) : null;
    return {
      kind,
      id,
      orderId: null,
      owner: { createdByName: s.createdByName },
      deleted: del,
      details: entryDetails(kind, { section: s.section || s.sectionKey, lengthMm: s.lengthMm, pcs: s.qty, kg, where: [s.kind === 'FULL' ? 'full bars' : 'offcuts', s.location].filter(Boolean).join(', '), by: s.createdByName, on: day(s.createdAt) }),
      snapshot: { ...s, kg, createdAt: s.createdAt.toISOString(), updatedAt: s.updatedAt.toISOString() },
    };
  }
  if (kind === 'RM_LOT') {
    const l = await prisma.rmReceiptLot.findUnique({ where: { id }, include: { receipt: { select: { receiptNo: true, receiptDate: true, supplier: true, orderId: true, createdById: true, createdByName: true, order: { select: { poNumber: true } } } } } });
    if (!l) throw new UserError('RM lot not found.');
    const k = await kgPerM(l.sectionKey);
    const kg = l.wtKg ? l.wtKg.toNumber() : k ? r3((l.nos * l.measuredLengthMm * k) / 1000) : null;
    return {
      kind,
      id,
      orderId: l.receipt.orderId,
      owner: { createdById: l.receipt.createdById, createdByName: l.receipt.createdByName },
      deleted: del || l.decision === 'DELETED',
      details: entryDetails(kind, { section: l.sectionLabel ?? l.sectionKey, lengthMm: l.measuredLengthMm, pcs: l.nos, kg, where: `receipt ${l.receipt.receiptNo} (${l.receipt.order.poNumber})${l.receipt.supplier ? `, ${l.receipt.supplier}` : ''}, ${l.decision.toLowerCase()}`, by: l.receipt.createdByName, on: day(l.receipt.receiptDate) }),
      snapshot: { ...l, wtKg: l.wtKg?.toNumber() ?? null, debitKg: l.debitKg?.toNumber() ?? null, debitAmount: l.debitAmount?.toNumber() ?? null, receipt: { ...l.receipt, receiptDate: day(l.receipt.receiptDate) } },
    };
  }
  const e = await prisma.cardEntry.findUnique({ where: { id } });
  if (!e) throw new UserError('Production entry not found.');
  const k = await kgPerM(e.sectionKey);
  const po = e.orderId ? (await prisma.order.findUnique({ where: { id: e.orderId }, select: { poNumber: true } }))?.poNumber : null;
  return {
    kind,
    id,
    orderId: e.orderId,
    owner: { createdById: e.enteredById, createdByName: e.enteredBy },
    deleted: del,
    details: entryDetails(kind, { section: e.sectionKey, lengthMm: e.lengthMm, pcs: e.qtyMade, kg: k && e.lengthMm ? r3((e.qtyMade * e.lengthMm * k) / 1000) : null, where: `${opLabel(e.operation)} on ${e.machineCode}${e.cardNo ? `, card ${e.cardNo}` : ''}${po ? ` (${po})` : ''}`, by: e.enteredBy, on: day(e.entryDate) }),
    snapshot: { ...e, enteredAt: e.enteredAt.toISOString(), entryDate: day(e.entryDate), mappedAt: e.mappedAt?.toISOString() ?? null },
  };
}

async function otherPendingRequests(refTable: string, id: number) {
  return prisma.approvalRequest.findMany({ where: { refTable, refId: id, status: 'PENDING', type: { not: 'ENTRY_DELETE' } }, select: { id: true, type: true } });
}

async function busyJobs(sourceType: 'STOCK' | 'RECEIPT', id: number) {
  const jobs = await prisma.productionJob.findMany({
    where: { sourceType, sourceId: id },
    select: { jobNo: true, orderId: true, order: { select: { poNumber: true } }, cards: { select: { id: true } }, lines: { select: { _count: { select: { bookings: true } } } } },
  });
  return {
    busy: jobs.filter((j) => j.cards.length > 0 || j.lines.some((l) => l._count.bookings > 0)).map((j) => ({ jobNo: j.jobNo, poNumber: j.order.poNumber })),
    planOrders: [...new Set(jobs.map((j) => j.orderId))],
  };
}

/** Where the entry is used (empty = may be deleted). */
export async function entryUses(kind: EntryKind, id: number): Promise<string[]> {
  if (kind === 'STORE_STOCK') {
    const s = await prisma.rmStoreStock.findUnique({ where: { id } });
    if (!s) throw new UserError('Stock entry not found.');
    const label = s.reservedIndentNo ? await (await import('@/modules/orders/server/indentLabel')).indentLabel(s.reservedIndentNo) : null;
    const [jobs, allocs, reqs, logs, daily] = await Promise.all([
      busyJobs('STOCK', id),
      prisma.stockAllocation.findMany({ where: { sourceKind: { in: ['FREE_BAR', 'OFFCUT'] }, sourceId: id, status: { in: ['PENDING', 'APPROVED'] } }, select: { orderId: true, status: true } }).catch(() => [] as { orderId: number; status: string }[]),
      otherPendingRequests('rm_store_stock', id),
      prisma.editLog.findMany({ where: { tableName: 'rm_store_stock', recordId: id, fieldName: 'used by entries' }, select: { newValue: true } }),
      prisma.dailyProductionEntry.findMany({ where: { stockId: id, source: 'OLD_STOCK' }, select: { id: true } }),
    ]);
    const pos = allocs.length ? new Map((await prisma.order.findMany({ where: { id: { in: allocs.map((a) => a.orderId) } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber])) : new Map<number, string>();
    return storeStockUses({
      active: s.active,
      qty: s.qty,
      reservedIndentNo: s.reservedIndentNo,
      reservedLabel: label,
      busyJobs: jobs.busy,
      allocations: allocs.map((a) => ({ poNumber: pos.get(a.orderId) ?? null, status: a.status })),
      otherRequests: reqs,
      usedByCards: logs.map((l) => /used by card (\S+)/.exec(l.newValue ?? '')?.[1]).filter((x): x is string => !!x),
      dailyEntries: daily.map((d) => d.id),
    });
  }
  if (kind === 'RM_LOT') {
    const l = await prisma.rmReceiptLot.findUnique({ where: { id }, select: { decision: true } });
    if (!l) throw new UserError('RM lot not found.');
    const [jobs, reqs, manual] = await Promise.all([
      busyJobs('RECEIPT', id),
      otherPendingRequests('rm_receipt_lots', id),
      prisma.$queryRaw<{ po: string | null; bars: number }[]>(sql`
        SELECT o.po_number AS po, a.bars::int AS bars FROM rm_lot_allocations a LEFT JOIN orders o ON o.id = a.order_id
        WHERE a.active AND a.basis = 'MANUAL' AND a.lot_id = ${id}`).catch(() => [] as { po: string | null; bars: number }[]),
    ]);
    return lotUses({ decision: l.decision, busyJobs: jobs.busy, manualAllocations: manual.map((m) => ({ poNumber: m.po, bars: m.bars })), otherRequests: reqs });
  }
  const e = await prisma.cardEntry.findUnique({ where: { id } });
  if (!e) throw new UserError('Production entry not found.');
  const out: string[] = [];
  if (e.cardLineId) {
    const line = await prisma.planCardLine.findUnique({ where: { id: e.cardLineId }, select: { cardNo: true, processRoute: true } });
    const route = (Array.isArray(line?.processRoute) ? (line!.processRoute as { op?: string }[]) : []).map((r) => String(r?.op ?? '')).filter(Boolean);
    const made = await prisma.cardEntry.groupBy({ by: ['operation'], where: { cardLineId: e.cardLineId }, _sum: { qtyMade: true } });
    const later = laterStageUse({ route, op: e.operation, made: Object.fromEntries(made.map((m) => [m.operation, m._sum.qtyMade ?? 0])), qty: e.qtyMade, cardNo: line?.cardNo ?? e.cardNo, label: opLabel });
    if (later) out.push(later);
  }
  // A cutting entry whose card took old-stock / offcut bars off the store (consumeBarsForCard): the bars are booked.
  if (e.cardNo && (e.operation === 'CROPPING' || e.operation === 'SHEARING')) {
    const taken = await prisma.editLog.count({ where: { tableName: 'rm_store_stock', fieldName: 'used by entries', newValue: { contains: `used by card ${e.cardNo} ` } } });
    if (taken) out.push(`store bars taken for card ${e.cardNo} (enter a correction on the card instead)`);
  }
  const reqs = await otherPendingRequests('production_entry', id);
  for (const r of reqs) out.push(`pending request #${r.id} (${r.type.replace(/_/g, ' ').toLowerCase()})`);
  return out;
}

/** Approvals list: "Used in … – reverse that first" or "Not used anywhere (checked now)". */
export async function entryUseText(p: Record<string, unknown>): Promise<string> {
  const kind = String(p.kind ?? '');
  const id = Number(p.refId);
  if (!isEntryKind(kind) || !(id > 0)) return 'Entry missing.';
  return usedMessage(await entryUses(kind, id)) ?? 'Not used anywhere (checked now).';
}

export interface EntryDeleteRowState {
  state: DeleteState;
  note: string | null;
  requestId: number | null;
  rejected: boolean;
  /** This login may ask for the delete (maker / department head / Admin). */
  canRequest: boolean;
  /** Admin: direct delete. */
  canDelete: boolean;
}
export interface EntryDeleteStates {
  ready: boolean;
  message: string | null;
  rows: Record<number, EntryDeleteRowState>;
}

async function owners(kind: EntryKind, ids: number[]): Promise<Map<number, EntryOwner>> {
  if (kind === 'STORE_STOCK') return new Map((await prisma.rmStoreStock.findMany({ where: { id: { in: ids } }, select: { id: true, createdByName: true } })).map((r) => [r.id, { createdByName: r.createdByName }]));
  if (kind === 'RM_LOT') return new Map((await prisma.rmReceiptLot.findMany({ where: { id: { in: ids } }, select: { id: true, receipt: { select: { createdById: true, createdByName: true } } } })).map((r) => [r.id, { createdById: r.receipt.createdById, createdByName: r.receipt.createdByName }]));
  return new Map((await prisma.cardEntry.findMany({ where: { id: { in: ids } }, select: { id: true, enteredById: true, enteredBy: true } })).map((r) => [r.id, { createdById: r.enteredById, createdByName: r.enteredBy }]));
}

/** Row states for a list of entries (pending / rejected / deleted + what this login may do). */
export async function entryDeleteStates(kindIn: unknown, idsIn: unknown, user: AuthUser): Promise<EntryDeleteStates> {
  const kind = String(kindIn ?? '');
  if (!isEntryKind(kind)) throw new UserError('Unknown entry kind.');
  const ids = [...new Set((Array.isArray(idsIn) ? idsIn : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 3000);
  const ready = await entryDeleteReady();
  if (!ids.length) return { ready, message: ready ? null : NOT_SET_UP, rows: {} };
  const table = ENTRY_TABLE[kind];
  const [reqs, del, own] = await Promise.all([
    prisma.approvalRequest.findMany({ where: { type: 'ENTRY_DELETE', refTable: table, refId: { in: ids }, status: { in: ['PENDING', 'APPLYING', 'REJECTED', 'APPROVED'] } }, select: { id: true, refId: true, status: true, remark: true, decidedByName: true, decidedAt: true }, orderBy: { id: 'desc' } }),
    deletedIds(kind, ids),
    owners(kind, ids),
  ]);
  if (kind === 'RM_LOT') for (const l of await prisma.rmReceiptLot.findMany({ where: { id: { in: ids }, decision: 'DELETED' }, select: { id: true } })) del.add(l.id);
  const latest = new Map<number, (typeof reqs)[number]>();
  for (const r of reqs) if (r.refId && !latest.has(r.refId)) latest.set(r.refId, r);
  const isAdmin = mayDeleteDirect({ isAdmin: isAdminRole(user.role) });
  const rows: Record<number, EntryDeleteRowState> = {};
  for (const id of ids) {
    const r = latest.get(id);
    const st = deleteStatus({
      deleted: del.has(id),
      pendingRequestId: r && (r.status === 'PENDING' || r.status === 'APPLYING') ? r.id : null,
      lastRejected: r && r.status === 'REJECTED' ? { id: r.id, remark: r.remark, byName: r.decidedByName, at: r.decidedAt?.toISOString() ?? null } : null,
    });
    rows[id] = { ...st, canRequest: ready && mayRequestDelete({ id: user.id, name: user.name, isAdmin }, own.get(id) ?? {}), canDelete: ready && isAdmin };
  }
  return { ready, message: ready ? null : NOT_SET_UP, rows };
}

const kindOf = (k: unknown): EntryKind => {
  const s = String(k ?? '');
  if (!isEntryKind(s)) throw new UserError('Unknown entry kind.');
  return s;
};
const idOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new UserError('Entry missing.');
  return n;
};

async function currentState(kind: EntryKind, id: number, deleted: boolean): Promise<{ state: DeleteState; pendingId: number | null }> {
  if (deleted) return { state: 'DELETED', pendingId: null };
  const p = await prisma.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', refTable: ENTRY_TABLE[kind], refId: id, status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true } });
  return { state: p ? 'DELETE_PENDING' : 'ACTIVE', pendingId: p?.id ?? null };
}

/** "Request delete": maker / department head / Admin, mandatory reason, nothing deleted – Admin decides in Approvals. */
export async function requestEntryDelete(kindIn: unknown, idIn: unknown, reasonIn: unknown, user: AuthUser) {
  await needReady();
  const kind = kindOf(kindIn);
  const id = idOf(idIn);
  const reason = String(reasonIn ?? '').trim().slice(0, 1000);
  const rp = reasonProblem(reason, 'the reason for the delete');
  if (rp) throw new UserError(rp);
  const e = await loadEntry(kind, id);
  if (!mayRequestDelete({ id: user.id, name: user.name, isAdmin: isAdminRole(user.role) }, e.owner))
    throw new UserError(`Only the person who made the entry${e.owner.createdByName ? ` (${e.owner.createdByName})` : ''}, the department head or Admin can ask to delete it.`);
  const cur = await currentState(kind, id, e.deleted);
  const t = nextDeleteState(cur.state, 'REQUEST');
  if ('error' in t) throw new UserError(`${t.error}${cur.pendingId ? ` (#${cur.pendingId})` : ''}`);
  const used = usedMessage(await entryUses(kind, id));
  if (used) throw new UserError(used);
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  const r = await createApprovalRequest(
    { type: 'ENTRY_DELETE', orderId: e.orderId, reason, payload: { kind, refTable: ENTRY_TABLE[kind], refId: id, details: e.details, uses: 'not used anywhere (checked at request)', ownerName: e.owner.createdByName ?? null } },
    user,
  );
  await prisma.editLog.create({ data: { tableName: ENTRY_TABLE[kind], recordId: id, fieldName: 'delete requested', oldValue: null, newValue: `Request #${r.id}: ${reason}`.slice(0, 1000), ...auditUser(user) } });
  return { requestId: r.id, note: `${DELETE_PENDING_LABEL} (#${r.id}) – the entry is on hold until Admin decides.` };
}

interface DeleteMeta {
  reason: string;
  requestId: number | null;
  requestedById: number | null;
  requestedByName: string | null;
  requestedAt: Date | null;
  remark: string;
  /** Text put on the entry / logs (default "Deleted (Admin): …" / "Deleted (request #n): …"). */
  tag?: string;
}

/** Soft delete (after the used check): row kept, its pcs / kg off stock, entry_deletes + edit_logs. */
async function softDelete(kind: EntryKind, id: number, meta: DeleteMeta, admin: AuthUser): Promise<string> {
  const e = await loadEntry(kind, id);
  const t = nextDeleteState(e.deleted ? 'DELETED' : meta.requestId ? 'DELETE_PENDING' : 'ACTIVE', meta.requestId ? 'APPROVE' : 'ADMIN_DELETE');
  if ('error' in t) throw new UserError(t.error);
  const used = usedMessage(await entryUses(kind, id));
  if (used) throw new UserError(used);
  const planOrders = kind === 'STORE_STOCK' ? (await busyJobs('STOCK', id)).planOrders : [];
  const tag = meta.tag ?? `Deleted${meta.requestId ? ` (request #${meta.requestId})` : ' (Admin)'}: ${meta.reason}`;
  await prisma.$transaction(
    async (tx) => {
      if (kind === 'STORE_STOCK') {
        await tx.$queryRaw(sql`SELECT id FROM rm_store_stock WHERE id = ${id} FOR UPDATE`);
        const s = await tx.rmStoreStock.findUniqueOrThrow({ where: { id } });
        await tx.rmStoreStock.update({ where: { id }, data: { active: false, updatedByName: admin.name, note: [s.note, tag].filter(Boolean).join(' · ').slice(0, 300) } });
      } else if (kind === 'RM_LOT') {
        await tx.$queryRaw(sql`SELECT id FROM rm_receipt_lots WHERE id = ${id} FOR UPDATE`);
        await tx.rmReceiptLot.update({ where: { id }, data: { decision: 'DELETED', nos: 0, wtKg: 0, decisionReason: tag.slice(0, 2000), overrideByName: admin.name, overrideRemark: meta.remark.slice(0, 1000) } });
      } else {
        await tx.$queryRaw(sql`SELECT entry_id FROM production_entry WHERE entry_id = ${id} FOR UPDATE`);
        const c = await tx.cardEntry.findUniqueOrThrow({ where: { id } });
        await tx.cardEntry.update({ where: { id }, data: { qtyMade: 0, remark: `[${tag}] ${c.remark ?? ''}`.trim().slice(0, 1000) } });
        if (c.productionEntriesId) {
          const pe = await tx.productionEntry.findUnique({ where: { id: c.productionEntriesId }, select: { pieces: true, remarks: true } });
          if (pe) {
            await tx.productionEntry.update({ where: { id: c.productionEntriesId }, data: { pieces: 0, remarks: `[${tag}] ${pe.remarks ?? ''}`.trim().slice(0, 1000) } });
            await tx.editLog.create({ data: { tableName: 'production_entries', recordId: c.productionEntriesId, fieldName: 'pieces', oldValue: String(pe.pieces), newValue: `0 – production entry #${id} deleted`, ...auditUser(admin) } });
          }
        }
        await tx.dailyException.updateMany({ where: { entryId: id, status: 'OPEN' }, data: { status: 'CLEARED', clearedByName: admin.name, clearedAt: new Date(), clearNote: `Entry #${id} deleted` } });
        if (c.cardLineId) {
          const l = await tx.planCardLine.findUnique({ where: { id: c.cardLineId }, select: { id: true, status: true, cardId: true } });
          if (l?.status === 'CLOSED') {
            await tx.planCardLine.update({ where: { id: l.id }, data: { status: 'OPEN', closedAt: null } });
            await tx.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'status', oldValue: 'CLOSED', newValue: `OPEN – entry #${id} deleted`, ...auditUser(admin) } });
            const card = await tx.planCard.findUnique({ where: { id: l.cardId }, select: { status: true } });
            if (card?.status === 'CLOSED') await tx.planCard.update({ where: { id: l.cardId }, data: { status: 'IN_PROGRESS', closedAt: null } });
          }
        }
      }
      await tx.$executeRaw(sql`
        INSERT INTO entry_deletes (ref_table, ref_id, kind, request_id, details, reason, requested_by_id, requested_by_name, requested_at, approved_by_id, approved_by_name, approved_remark, snapshot)
        VALUES (${ENTRY_TABLE[kind]}, ${id}, ${kind}, ${meta.requestId}, ${e.details}, ${meta.reason}, ${meta.requestedById}, ${meta.requestedByName}, ${meta.requestedAt ?? new Date()}, ${admin.id}, ${admin.name}, ${meta.remark || null}, ${JSON.stringify(e.snapshot)}::jsonb)`);
      await tx.editLog.create({
        data: {
          tableName: ENTRY_TABLE[kind],
          recordId: id,
          fieldName: meta.requestId ? 'DELETED (soft, approved)' : 'DELETED (soft, Admin direct)',
          oldValue: JSON.stringify(e.snapshot).slice(0, 20000),
          newValue: JSON.stringify({ reason: meta.reason, requestId: meta.requestId, requestedBy: meta.requestedByName, requestedAt: meta.requestedAt?.toISOString() ?? null, approvedBy: admin.name, approvedAt: new Date().toISOString(), remark: meta.remark || null }),
          ...auditUser(admin),
        },
      });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  // Follow-ups outside the transaction: allocations and cutting jobs drop the deleted material.
  // Scrap auto (backlog 3.5): the deleted entry's own scrap row goes with it (soft, logged).
  if (kind === 'PROD_ENTRY') {
    const { dropEntryScrap } = await import('@/modules/production/server/stageScrap');
    await dropEntryScrap(id, admin, tag).catch(() => 0);
  }
  if (kind === 'RM_LOT') {
    const { allocateLots } = await import('@/modules/rm/server/lotAllocations');
    await allocateLots([id], { id: admin.id, name: admin.name, username: admin.username, role: admin.role }).catch(() => null);
  }
  const replan = kind === 'RM_LOT' && e.orderId ? [e.orderId] : planOrders;
  if (replan.length) {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    for (const o of replan) await generateProductionPlan(o, admin, 'INCREMENTAL').catch(() => null);
  }
  const what = kind === 'PROD_ENTRY' ? 'its pieces are off the order / mark (bars already taken off the store for the card stay booked)' : 'its pcs / kg are off stock';
  return `${ENTRY_LABEL[kind]} #${id} deleted (kept for the audit) – ${what}.`;
}

/** Admin Approve of an ENTRY_DELETE request (called from the approval request framework). */
export async function applyEntryDelete(p: Record<string, unknown>, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  if (!isAdminRole(admin.role)) throw new UserError('Only an Admin can approve a delete.');
  await needReady();
  const kind = kindOf(p.kind);
  const id = idOf(p.refId);
  const r = await prisma.approvalRequest.findUnique({ where: { id: requestId }, select: { reason: true, requestedById: true, requestedByName: true, requestedAt: true } });
  return softDelete(kind, id, { reason: r?.reason ?? String(p.reason ?? ''), requestId, requestedById: r?.requestedById ?? null, requestedByName: r?.requestedByName ?? null, requestedAt: r?.requestedAt ?? null, remark }, admin);
}

/** Admin only: direct delete (reason, same used checks, logged). A pending request of the entry is approved with it. */
export async function adminDeleteEntry(kindIn: unknown, idIn: unknown, reasonIn: unknown, admin: AuthUser): Promise<{ id: number; result: string }> {
  if (!mayDeleteDirect({ isAdmin: isAdminRole(admin.role) })) throw new UserError('Only Admin can delete an entry directly – use Request delete.');
  await needReady();
  const kind = kindOf(kindIn);
  const id = idOf(idIn);
  const reason = String(reasonIn ?? '').trim().slice(0, 1000);
  const rp = reasonProblem(reason, 'the reason for the delete');
  if (rp) throw new UserError(rp);
  const pending = await prisma.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', refTable: ENTRY_TABLE[kind], refId: id, status: 'PENDING' }, select: { id: true } });
  if (pending) {
    const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
    const d = await decideApprovalRequest(pending.id, true, `Direct delete by Admin: ${reason}`, admin);
    return { id, result: 'result' in d && d.result ? String(d.result) : `Request #${pending.id} approved.` };
  }
  const result = await softDelete(kind, id, { reason, requestId: null, requestedById: admin.id, requestedByName: admin.name, requestedAt: new Date(), remark: 'Admin direct delete' }, admin);
  return { id, result };
}

/**
 * Stage entry "Undo" of the last entry of a line (backlog 3.4, brief 08-12-2026: same day, the maker or Admin, only when
 * nothing later depends on it – the caller checked undoCheck). Same soft delete as an approved delete: the entry and its
 * order / mark booking go to 0 pcs, the card line reopens, its scrap row goes; entry_deletes + edit_logs keep the original.
 */
export async function undoOwnEntry(id: number, reason: string, user: AuthUser): Promise<string> {
  await needReady();
  return softDelete('PROD_ENTRY', id, { reason, requestId: null, requestedById: user.id, requestedByName: user.name, requestedAt: new Date(), remark: 'Undo on Stage entry (same day)', tag: `Undone (Stage entry, ${user.name}): ${reason}` }, user);
}

/** Reject: the row is back to normal; the rejection (remark) shows on the row and is logged on the entry. */
export async function onEntryDeleteRejected(p: Record<string, unknown>, requestId: number, remark: string, admin: AuthUser) {
  const kind = String(p.kind ?? '');
  const id = Number(p.refId);
  if (!isEntryKind(kind) || !(id > 0)) return;
  await prisma.editLog.create({ data: { tableName: ENTRY_TABLE[kind], recordId: id, fieldName: 'delete request rejected', oldValue: `Request #${requestId}`, newValue: remark.slice(0, 1000), ...auditUser(admin) } });
}
