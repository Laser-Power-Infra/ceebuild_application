import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import {
  checkerProblem,
  genericApplicable,
  isBackdated,
  lockedMessage,
  makerCheckerProblem,
  MAKER_CHECKER_TARGETS,
  TIMELINE_KINDS,
  type ChangeSet,
} from '@/lib/controls/audit';
import { waQueue } from '@/lib/wa/outbox';
import { loadControlSettings } from './settings';

const sql = Prisma.sql;

// ---------------------------------------------------------------- change log viewer

export interface LogRow {
  id: number;
  tableName: string;
  recordId: number;
  fieldName: string;
  oldValue: string | null;
  newValue: string | null;
  userName: string | null;
  createdAt: string;
}

const toLog = (r: { id: number; tableName: string; recordId: number; fieldName: string; oldValue: string | null; newValue: string | null; userName: string | null; createdAt: Date }): LogRow => ({
  ...r,
  createdAt: r.createdAt.toISOString(),
});

/** Full change log with filters (table, record, user, text, date range), newest first. */
export async function searchChangeLog(f: { table?: string; recordId?: number | null; user?: string; q?: string; from?: string; to?: string; take?: number }) {
  const where: Prisma.EditLogWhereInput = {
    ...(f.table ? { tableName: f.table } : {}),
    ...(f.recordId ? { recordId: f.recordId } : {}),
    ...(f.user ? { userName: { contains: f.user, mode: 'insensitive' } } : {}),
    ...(f.q ? { OR: [{ newValue: { contains: f.q, mode: 'insensitive' } }, { oldValue: { contains: f.q, mode: 'insensitive' } }, { fieldName: { contains: f.q, mode: 'insensitive' } }] } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00+05:30`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T23:59:59+05:30`) } : {}) } } : {}),
  };
  const rows = await prisma.editLog.findMany({ where, orderBy: { id: 'desc' }, take: Math.min(f.take ?? 200, 1000) });
  return rows.map(toLog);
}

/** Tables present in the change log (for the filter). */
export async function loggedTables(): Promise<string[]> {
  const r = await prisma.$queryRaw<{ t: string }[]>(sql`SELECT DISTINCT table_name AS t FROM "edit-logs" ORDER BY 1`).catch(() => []);
  return r.map((x) => x.t);
}

/**
 * Audit timeline of one order / invoice / vendor PO: every edit_logs row of the record and its child
 * rows (order lines, PO lines, documents, approval requests of the order), oldest first.
 */
export async function recordTimeline(kind: string, id: number): Promise<{ label: string; rows: LogRow[]; lock: Awaited<ReturnType<typeof lockOf>> }> {
  const k = TIMELINE_KINDS[kind];
  if (!k) throw new UserError('Unknown record type.');
  const pairs: { table: string; ids: number[] }[] = [];
  let label = `${k.label} #${id}`;
  if (kind === 'order') {
    const o = await prisma.order.findUnique({ where: { id }, select: { poNumber: true } });
    if (o) label = `Order ${o.poNumber}`;
    const [lines, poLines, docs, reqs] = await Promise.all([
      prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM order_lines WHERE order_id = ${id}`).catch(() => []),
      prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM order_po_lines WHERE order_id = ${id}`).catch(() => []),
      prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM order_documents WHERE order_id = ${id}`).catch(() => []),
      prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM approval_requests WHERE order_id = ${id}`).catch(() => []),
    ]);
    pairs.push({ table: 'orders', ids: [id] }, { table: 'order_lines', ids: lines.map((x) => x.id) }, { table: 'order_po_lines', ids: poLines.map((x) => x.id) }, { table: 'order_documents', ids: docs.map((x) => x.id) }, { table: 'approval_requests', ids: reqs.map((x) => x.id) });
  } else if (kind === 'invoice') {
    const inv = await prisma.$queryRaw<{ invoice_no: string | null }[]>(sql`SELECT invoice_no FROM invoices WHERE id = ${id}`).catch(() => []);
    if (inv[0]?.invoice_no) label = `Invoice ${inv[0].invoice_no}`;
    pairs.push({ table: 'invoices', ids: [id] });
  } else {
    const lines = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM rm_indent_lines WHERE indent_id = ${id}`).catch(() => []);
    pairs.push({ table: 'rm_indents', ids: [id] }, { table: 'rm_indent_lines', ids: lines.map((x) => x.id) });
  }
  const or = pairs.filter((p) => p.ids.length).map((p) => ({ tableName: p.table, recordId: { in: p.ids } }));
  const rows = or.length ? await prisma.editLog.findMany({ where: { OR: or }, orderBy: { id: 'asc' }, take: 2000 }) : [];
  const table = kind === 'order' ? 'orders' : kind === 'invoice' ? 'invoices' : 'rm_indents';
  return { label, rows: rows.map(toLog), lock: await lockOf(table, id) };
}

// ---------------------------------------------------------------- record locks

export async function lockOf(table: string, id: number) {
  const r = await prisma.recordLock.findUnique({ where: { tableName_recordId: { tableName: table, recordId: id } } }).catch(() => null);
  return r && r.locked ? { locked: true, reason: r.reason, lockedBy: r.lockedByName, lockedAt: r.lockedAt.toISOString(), label: r.label } : null;
}

/**
 * Helper for every module: call before changing an approved record. Throws the "locked" message
 * when the record is locked (unlock via an unlock request through the approval matrix).
 */
export async function assertNotLocked(table: string, id: number): Promise<void> {
  const l = await lockOf(table, id);
  if (l) throw new UserError(lockedMessage(l.label, l.reason));
}

/** Lock an approved record (call after approval; also Admin button on the timeline). Versions stay in edit_logs. */
export async function lockRecord(table: string, id: number, label: string | null, reason: string, user: AuthUser) {
  await prisma.recordLock.upsert({
    where: { tableName_recordId: { tableName: table, recordId: id } },
    create: { tableName: table, recordId: id, label, reason, locked: true, lockedByName: user.name },
    update: { locked: true, reason, label: label ?? undefined, lockedAt: new Date(), lockedByName: user.name, unlockedAt: null, unlockedByName: null, unlockRequestId: null },
  });
  await prisma.editLog.create({ data: { tableName: table, recordId: id, fieldName: 'record_lock', oldValue: null, newValue: `LOCKED – ${reason}`, ...auditUser(user) } });
}

/** Anyone signed in: ask to unlock a locked record, with the reason. It goes to the approval queue (type UNLOCK). */
export async function requestUnlock(table: string, id: number, reasonRaw: unknown, user: AuthUser) {
  const reason = String(reasonRaw ?? '').trim().slice(0, 1000);
  if (reason.length < 5) throw new UserError('Give the reason for unlocking (5+ characters).');
  const lock = await lockOf(table, id);
  if (!lock) throw new UserError('This record is not locked.');
  const open = await prisma.unlockRequest.findFirst({ where: { tableName: table, recordId: id, status: 'PENDING' } });
  if (open) throw new UserError(`An unlock request is already pending (#${open.id}).`);
  const r = await prisma.unlockRequest.create({ data: { tableName: table, recordId: id, label: lock.label, reason, requestedById: user.id, requestedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'unlock_requests', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${table} #${id}: ${reason}`, ...auditUser(user) } });
  return { id: r.id };
}

/** Approver decision on an unlock request (called from the approval queue, which checks the matrix). */
export async function decideUnlock(id: number, approve: boolean, remark: string, user: AuthUser): Promise<string> {
  if (!approve && remark.trim().length < 3) throw new UserError('Give the reason for the rejection.');
  const claimed = await prisma.unlockRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), remark: remark || null } });
  if (!claimed.count) throw new UserError('This unlock request is no longer pending.');
  const r = await prisma.unlockRequest.findUniqueOrThrow({ where: { id } });
  await prisma.editLog.create({ data: { tableName: 'unlock_requests', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `${approve ? 'APPROVED' : 'REJECTED'}${remark ? ` – ${remark}` : ''}`, ...auditUser(user) } });
  if (!approve) return 'Unlock rejected.';
  await prisma.recordLock.updateMany({ where: { tableName: r.tableName, recordId: r.recordId }, data: { locked: false, unlockedAt: new Date(), unlockedByName: user.name, unlockRequestId: id } });
  await prisma.editLog.create({ data: { tableName: r.tableName, recordId: r.recordId, fieldName: 'record_lock', oldValue: 'LOCKED', newValue: `UNLOCKED (request #${id}: ${r.reason})`, ...auditUser(user) } });
  return `${r.label ?? `${r.tableName} #${r.recordId}`} unlocked – re-lock after the correction.`;
}

export async function listLocks() {
  const [locks, requests] = await Promise.all([
    prisma.recordLock.findMany({ orderBy: { lockedAt: 'desc' }, take: 300 }).catch(() => []),
    prisma.unlockRequest.findMany({ orderBy: { id: 'desc' }, take: 200 }).catch(() => []),
  ]);
  return { locks, requests };
}

// ---------------------------------------------------------------- maker-checker

type Applier = (c: { tableName: string; recordId: number | null; changes: ChangeSet }, checker: AuthUser) => Promise<string>;
const appliers = new Map<string, Applier>();

/** A module with its own apply logic (e.g. payment plan, credit limit) registers it per table. */
export function registerMakerCheckerApplier(table: string, fn: Applier) {
  appliers.set(table, fn);
}

/** Generic applier: whitelisted columns of MAKER_CHECKER_TARGETS, parameterised UPDATE + edit_logs. */
async function genericApply(c: { tableName: string; recordId: number | null; changes: ChangeSet }, checker: AuthUser): Promise<string> {
  if (!c.recordId || !genericApplicable(c.tableName, c.changes)) return 'Approved – recorded only (no automatic apply for this table; make the change in its screen).';
  const cols = Object.keys(c.changes);
  const sets = Prisma.join(cols.map((col) => sql`${Prisma.raw(`"${col}"`)} = ${c.changes[col].new}`));
  // Identifiers come from the MAKER_CHECKER_TARGETS whitelist only.
  await prisma.$executeRaw(sql`UPDATE ${Prisma.raw(`"${c.tableName}"`)} SET ${sets} WHERE id = ${c.recordId}`);
  await prisma.editLog.createMany({ data: cols.map((col) => ({ tableName: c.tableName, recordId: c.recordId!, fieldName: col, oldValue: c.changes[col].old, newValue: `${c.changes[col].new ?? ''} (maker-checker)`, ...auditUser(checker) })) });
  return `Applied to ${MAKER_CHECKER_TARGETS[c.tableName]?.label ?? c.tableName} #${c.recordId}.`;
}

const asChanges = (v: unknown): ChangeSet => {
  const out: ChangeSet = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const o = (x ?? {}) as Record<string, unknown>;
      out[k] = { old: o.old === null || o.old === undefined ? null : String(o.old), new: o.new === null || o.new === undefined || o.new === '' ? null : String(o.new) };
    }
  }
  return out;
};

/** Maker: propose a change (rates, vendor bank / GST, payment plan, credit limit, price override). Nothing changes until a checker approves. */
export async function proposeChange(input: { kind: unknown; table: unknown; recordId: unknown; label?: unknown; changes: unknown; reason: unknown; amount?: unknown }, user: AuthUser) {
  const kind = String(input.kind ?? '');
  const table = String(input.table ?? '').trim();
  const recordId = input.recordId === null || input.recordId === undefined || input.recordId === '' ? null : Number(input.recordId);
  const changes = asChanges(input.changes);
  const reason = String(input.reason ?? '').trim().slice(0, 1000);
  const p = makerCheckerProblem(kind, table, recordId, changes, reason);
  if (p) throw new UserError(p);
  // Fill the current values for whitelisted columns (never trust the maker's "old").
  if (recordId && genericApplicable(table, changes)) {
    const cols = Object.keys(changes);
    const cur = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT ${Prisma.join(cols.map((c) => Prisma.raw(`"${c}"::text AS "${c}"`)))} FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${recordId}`);
    if (!cur.length) throw new UserError('Record not found.');
    for (const c of cols) changes[c].old = cur[0][c] === null ? null : String(cur[0][c]);
  }
  const amount = input.amount === undefined || input.amount === '' || input.amount === null ? null : Number(input.amount);
  const r = await prisma.makerCheckerChange.create({
    data: { kind, tableName: table, recordId, label: input.label ? String(input.label).slice(0, 200) : null, changes: changes as unknown as Prisma.InputJsonValue, reason, amount: amount !== null && Number.isFinite(amount) ? amount : null, makerId: user.id || null, makerName: user.name },
  });
  await prisma.editLog.create({ data: { tableName: 'maker_checker_changes', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind, table, recordId, changes, reason }).slice(0, 4000), ...auditUser(user) } });
  return { id: r.id };
}

/** Checker decision (from the approval queue): maker != checker; approve applies through the registered / generic applier. */
export async function decideMakerChecker(id: number, approve: boolean, remark: string, checker: AuthUser): Promise<string> {
  const c = await prisma.makerCheckerChange.findUnique({ where: { id } });
  if (!c || c.status !== 'PENDING') throw new UserError('This change is no longer pending.');
  const p = checkerProblem(c.makerId, c.makerName, checker);
  if (p) throw new UserError(p);
  if (!approve && remark.trim().length < 3) throw new UserError('Give the reason for the rejection.');
  const claimed = await prisma.makerCheckerChange.updateMany({ where: { id, status: 'PENDING' }, data: { status: approve ? 'APPLYING' : 'REJECTED', checkerId: checker.id || null, checkerName: checker.name, checkedAt: new Date(), remark: remark || null } });
  if (!claimed.count) throw new UserError('This change is no longer pending.');
  if (!approve) {
    await prisma.editLog.create({ data: { tableName: 'maker_checker_changes', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `REJECTED – ${remark}`, ...auditUser(checker) } });
    return 'Change rejected.';
  }
  try {
    const fn = appliers.get(c.tableName) ?? genericApply;
    const result = await fn({ tableName: c.tableName, recordId: c.recordId, changes: asChanges(c.changes) }, checker);
    await prisma.makerCheckerChange.update({ where: { id }, data: { status: 'APPLIED', result } });
    await prisma.editLog.create({ data: { tableName: 'maker_checker_changes', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `APPLIED – ${result}`, ...auditUser(checker) } });
    return result;
  } catch (e) {
    await prisma.makerCheckerChange.update({ where: { id }, data: { status: 'PENDING', checkerId: null, checkerName: null, checkedAt: null, result: `Last apply failed: ${(e as Error).message.slice(0, 300)}` } });
    throw e;
  }
}

export async function listMakerChecker(status = 'PENDING') {
  return prisma.makerCheckerChange.findMany({ where: status === 'ALL' ? {} : { status }, orderBy: { id: 'desc' }, take: 300 }).catch(() => []);
}

/** The maker withdraws a pending proposal. */
export async function withdrawChange(id: number, user: AuthUser) {
  const c = await prisma.makerCheckerChange.findUnique({ where: { id } });
  if (!c || c.status !== 'PENDING') throw new UserError('Not pending.');
  if (c.makerId !== user.id && !isAdminRole(user.role)) throw new UserError('Only the maker can withdraw it.');
  await prisma.makerCheckerChange.update({ where: { id }, data: { status: 'WITHDRAWN' } });
  await prisma.editLog.create({ data: { tableName: 'maker_checker_changes', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: 'WITHDRAWN', ...auditUser(user) } });
}

// ---------------------------------------------------------------- back-dated entries

/** Entry tables with a business date and a keyed-in time (add a row to extend the check). */
const BACKDATE_SOURCES: { table: string; label: string; dateCol: string; createdCol: string; byCol: string; orderCol: string | null }[] = [
  { table: 'daily_production_entries', label: 'Production entry', dateCol: 'entry_date', createdCol: 'created_at', byCol: 'created_by_name', orderCol: 'order_id' },
  { table: 'galv_challans', label: 'Galvanising challan', dateCol: 'challan_date', createdCol: 'created_at', byCol: 'created_by_name', orderCol: 'order_id' },
  { table: 'zinc_issues', label: 'Zinc issue', dateCol: 'issue_date', createdCol: 'created_at', byCol: 'created_by_name', orderCol: null },
];

export interface BackdatedRow {
  table: string;
  label: string;
  id: number;
  entryDate: string;
  createdAt: string;
  by: string | null;
  orderId: number | null;
  daysLate: number;
}

/** Entries keyed in more than N days (approval_settings.backdate_flag_days, default 2) after their business date. */
export async function backdatedEntries(sinceDays = 60): Promise<{ rows: BackdatedRow[]; days: number; warnings: string[] }> {
  const s = await loadControlSettings();
  const warnings: string[] = [];
  const rows: BackdatedRow[] = [];
  for (const src of BACKDATE_SOURCES) {
    try {
      const r = await prisma.$queryRaw<{ id: number; d: Date; c: Date; by: string | null; oid: number | null }[]>(sql`
        SELECT id, ${Prisma.raw(src.dateCol)} AS d, ${Prisma.raw(src.createdCol)} AS c, ${Prisma.raw(src.byCol)} AS by,
               ${src.orderCol ? Prisma.raw(src.orderCol) : Prisma.raw('NULL::int')} AS oid
        FROM ${Prisma.raw(src.table)}
        WHERE ${Prisma.raw(src.createdCol)} >= now() - make_interval(days => ${sinceDays})
          AND (${Prisma.raw(src.createdCol)} AT TIME ZONE 'Asia/Kolkata')::date - ${Prisma.raw(src.dateCol)} > ${s.backdateFlagDays}
        ORDER BY ${Prisma.raw(src.createdCol)} DESC LIMIT 300`);
      for (const x of r) {
        const entry = x.d.toISOString().slice(0, 10);
        if (!isBackdated(entry, x.c.toISOString(), s.backdateFlagDays)) continue;
        const created = new Date(x.c.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
        rows.push({ table: src.table, label: src.label, id: x.id, entryDate: entry, createdAt: x.c.toISOString(), by: x.by, orderId: x.oid, daysLate: Math.round((Date.parse(created) - Date.parse(entry)) / 86400000) });
      }
    } catch (e) {
      console.error('[audit] backdated', src.table, e);
      warnings.push(`${src.label}: not loaded`);
    }
  }
  return { rows: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), days: s.backdateFlagDays, warnings };
}

// ---------------------------------------------------------------- sync-failure alerts

/** n8n reports an app / Tally / n8n sync failure. WhatsApp only when sync_alert_whatsapp_on (default OFF). */
export async function recordSyncAlert(input: { system?: unknown; status?: unknown; message?: unknown; detail?: unknown }) {
  const system = String(input.system ?? '').trim().toUpperCase().slice(0, 40);
  if (!system) throw new UserError('system is required (e.g. TALLY, APP, N8N).');
  const status = String(input.status ?? 'FAILED').toUpperCase() === 'RECOVERED' ? 'RECOVERED' : 'FAILED';
  const message = String(input.message ?? '').slice(0, 2000) || null;
  const detail = input.detail && typeof input.detail === 'object' ? (input.detail as Prisma.InputJsonValue) : {};
  const s = await loadControlSettings();
  let whatsappStatus = 'OFF (sync_alert_whatsapp_on)';
  const phones = (s.syncAlertPhones ?? '').split(/[,;\s]+/).filter(Boolean);
  if (status === 'FAILED' && s.syncAlertWhatsappOn && phones.length) {
    const res = await waQueue(phones, `Ceebuild app: ${system} sync FAILED.\n${message ?? ''}`, { kind: 'SYNC_FAILED', urgent: true }).catch((e: Error) => [{ ok: false, error: e.message }]);
    whatsappStatus = res.every((x) => x.ok) ? 'SENT' : `FAILED: ${res.map((x) => ('error' in x ? x.error : '')).join('; ').slice(0, 300)}`;
  } else if (status === 'FAILED' && s.syncAlertWhatsappOn) whatsappStatus = 'NO PHONES';
  const r = await prisma.syncAlert.create({ data: { system, status, message, detail, whatsappStatus } });
  return { id: r.id, whatsappStatus };
}

export async function listSyncAlerts() {
  return prisma.syncAlert.findMany({ orderBy: { id: 'desc' }, take: 100 }).catch(() => []);
}

export async function acknowledgeSyncAlert(id: number, user: AuthUser) {
  await prisma.syncAlert.update({ where: { id }, data: { acknowledgedByName: user.name, acknowledgedAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'sync_alerts', recordId: id, fieldName: 'acknowledged', oldValue: null, newValue: user.name, ...auditUser(user) } });
}
