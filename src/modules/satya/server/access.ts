import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { ENTRY_RIGHTS, isEntryRight, type EntryRight } from '@/lib/factory/entryRights';

// Factory "who does what" (user 04-12-2026): Satya keeps the people list (people master; a new person waits for Puja's
// approval) and ticks per person the entry types that person is RESPONSIBLE for. Nobody is blocked from making an
// entry – the list fixes responsibility and the tracker shows the missing entries against the responsible people.
// Stored in people.entry_duties (text[], migration 20261204150000_people_entry_duties); read / written with guarded
// raw SQL so the app works before the column exists ("not set up yet").

/** Who may assign duties: Admin, Satya (Production with the Drawing editor tick), or a person responsible for PEOPLE_ACCESS. */
async function canManage(user: AuthUser): Promise<boolean> {
  if (user.role === 'Admin') return true;
  if (user.role === 'Production') {
    const u = await prisma.user.findUnique({ where: { id: user.id }, select: { drawingEditor: true } });
    if (u?.drawingEditor) return true;
  }
  try {
    const rows = await prisma.$queryRaw<{ r: string[] | null }[]>(Prisma.sql`SELECT entry_duties AS r FROM people WHERE user_id = ${user.id} AND deleted_at IS NULL LIMIT 1`);
    return !!rows[0]?.r?.includes('PEOPLE_ACCESS');
  } catch {
    return false;
  }
}

export interface FactoryPerson {
  id: number;
  name: string;
  designation: string | null;
  mobile: string | null;
  login: string | null;
  pending: boolean;
  /** Entry types this person is responsible for; null = not assigned yet. */
  duties: string[] | null;
}

/** People list with their duties (column missing → setUp false). */
export async function factoryPeople(user: AuthUser): Promise<{ people: FactoryPerson[]; setUp: boolean; canManage: boolean }> {
  const [ps, users] = await Promise.all([
    prisma.person.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true, mobile: true, userId: true, approvalStatus: true } }),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, username: true } }),
  ]);
  const U = new Map(users.map((u) => [u.id, u.username]));
  let duties = new Map<number, string[] | null>();
  let setUp = true;
  try {
    const rows = await prisma.$queryRaw<{ id: number; r: string[] | null }[]>(Prisma.sql`SELECT id, entry_duties AS r FROM people WHERE deleted_at IS NULL`);
    duties = new Map(rows.map((x) => [x.id, x.r]));
  } catch {
    setUp = false;
  }
  return {
    people: ps.map((p) => ({ id: p.id, name: p.name, designation: p.designation, mobile: p.mobile, login: p.userId ? (U.get(p.userId) ?? null) : null, pending: p.approvalStatus === 'PENDING', duties: duties.get(p.id) ?? null })),
    setUp,
    canManage: await canManage(user),
  };
}

/** Satya (or Admin) sets the entry types a person is responsible for (multi-select); logged in edit_logs. */
export async function setDuties(personId: number, keysIn: unknown, user: AuthUser): Promise<string> {
  if (!(await canManage(user))) throw new UserError('Only Satya or an Admin can assign who does what.');
  const keys = [...new Set((Array.isArray(keysIn) ? keysIn : [keysIn]).map(String).filter(isEntryRight))];
  const p = await prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true, deletedAt: true } });
  if (!p || p.deletedAt) throw new UserError('Person not found.');
  let before: string[] | null = null;
  try {
    const rows = await prisma.$queryRaw<{ r: string[] | null }[]>(Prisma.sql`SELECT entry_duties AS r FROM people WHERE id = ${personId}`);
    before = rows[0]?.r ?? null;
    await prisma.$executeRaw(Prisma.sql`UPDATE people SET entry_duties = ${keys}::text[], updated_at = now() WHERE id = ${personId}`);
  } catch {
    throw new UserError('"Who does what" is not set up on the server yet (migration 20261204150000_people_entry_duties).');
  }
  await prisma.editLog.create({ data: { tableName: 'people', recordId: personId, fieldName: 'entry_duties', oldValue: (before ?? []).join(', '), newValue: keys.join(', '), ...auditUser(user) } });
  return `${p.name}: responsible for ${keys.length} entry type(s).`;
}

export interface MissingEntry {
  key: EntryRight;
  label: string;
  missing: number;
  what: string;
  responsible: string[];
}

/**
 * Missing-entries tracker: per entry type, what is due and not entered (from the live data), with the people
 * responsible for it. Types the app cannot yet measure are left out (never a guessed count).
 */
export async function missingEntries(people: FactoryPerson[]): Promise<MissingEntry[]> {
  const who = (k: EntryRight) => people.filter((p) => p.duties?.includes(k)).map((p) => p.name);
  const out: MissingEntry[] = [];
  const add = (key: EntryRight, missing: number, what: string) => out.push({ key, label: ENTRY_RIGHTS.find((r) => r.key === key)!.label, missing, what, responsible: who(key) });
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const since = new Date(`${today}T00:00:00+05:30`);

  // Indent approval: draft indents with part-list lines not yet accepted.
  try {
    const { orderIndentStatus } = await import('@/modules/drawingmap/server/validation');
    const d = (await orderIndentStatus()).filter((x) => x.state === 'DRAFT');
    add('INDENT_APPROVAL', d.reduce((t, x) => t + Math.max(0, x.lines - x.done), 0), `${d.length} draft indent(s): part-list lines not approved`);
  } catch {}
  // TC: receipts saved with "TC not received".
  try {
    const n = await prisma.rmReceiptNabl.count({ where: { nablStatus: 'TO_BE_ARRANGED' } });
    add('TC_UPLOAD', n, 'receipt(s) without TC – attach the TC');
  } catch {}
  // Production stages: released lines with pieces ready at the stage and no entry for that stage today.
  try {
    const { entryLines } = await import('@/modules/production/server/dailyPlan');
    const stages: [EntryRight, string[]][] = [
      ['STAGE_CUTTING', ['CROPPING', 'SHEARING']],
      ['STAGE_HOLING', ['PUNCHING', 'DRILLING', 'NOTCHING']],
      ['STAGE_BENDING', ['BENDING']],
      ['STAGE_WELDING', ['WELDING']],
      ['STAGE_MARKING', ['NUMBERING']],
    ];
    for (const [key, ops] of stages) {
      const ls = (await entryLines({ operations: ops })).filter((l) => l.ready > 0);
      const done = await prisma.cardEntry.findMany({ where: { operation: { in: ops }, enteredAt: { gte: since } }, select: { cardLineId: true } });
      const doneIds = new Set(done.map((d) => d.cardLineId));
      const idle = ls.filter((l) => !doneIds.has(l.cardLineId));
      add(key, idle.length, `line(s) with pieces ready and no entry today (${idle.reduce((t, l) => t + l.ready, 0)} pcs waiting)`);
    }
  } catch {}
  // Physical stock check: opening-stock rows not counted yet.
  try {
    const { physicalStockView } = await import('./physicalStock');
    const v = await physicalStockView();
    add('STOCK_COUNT', v.gapRows, `opening-stock row(s) not physically checked (${v.gapPcs} pcs)`);
  } catch {}
  // Stock out requests waiting are Head Office's, not the factory's – not counted here.
  return out.filter((x) => x.missing > 0 || x.responsible.length);
}

export interface AuditRow {
  at: string;
  who: string;
  what: string;
  record: string;
  change: string;
}

/** Plain names for the tables a factory user touches. */
const TABLE_LABEL: Record<string, string> = {
  rm_receipts: 'Material received',
  rm_receipt_lots: 'Material received (lot)',
  rm_receipt_nabl: 'TC / NABL',
  rm_store_stock: 'Stock',
  stock_lot_grades: 'Stock physical check',
  cut_piece_stock: 'Cut pieces',
  scrap_entries: 'Scrap',
  maintenance_job_cards: 'Maintenance job card',
  maintenance_job_lines: 'Maintenance job',
  machine_breakdowns: 'Machine problem',
  drawing_validations: 'Part drawing approval',
  drawing_change_requests: 'Part drawing comment / modify',
  part_validations: 'Indent approval',
  people: 'People / who does what',
  daily_plan: 'Daily plan',
  production_entry: 'Production entry',
  approval_requests: 'Approval request',
};

/**
 * Audit trail "who entered what" (user 04-12-2026): every logged change (edit_logs: who, when, table, field, old → new)
 * plus every production stage entry (who, when, stage, pcs, card), newest first, filtered by person and dates.
 */
export async function whoEnteredWhat(f: { who?: string | null; from?: string | null; to?: string | null; limit?: number }): Promise<{ rows: AuditRow[]; people: string[] }> {
  const from = f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? new Date(`${f.from}T00:00:00+05:30`) : new Date(Date.now() - 7 * 86_400_000);
  const to = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(`${f.to}T23:59:59+05:30`) : new Date();
  const who = f.who?.trim() || null;
  const limit = Math.min(f.limit ?? 300, 1000);
  const [logs, entries] = await Promise.all([
    prisma.editLog.findMany({ where: { createdAt: { gte: from, lte: to }, ...(who ? { userName: { contains: who, mode: 'insensitive' } } : {}) }, orderBy: { id: 'desc' }, take: limit }),
    prisma.cardEntry.findMany({ where: { enteredAt: { gte: from, lte: to }, ...(who ? { enteredBy: { contains: who, mode: 'insensitive' } } : {}) }, orderBy: { enteredAt: 'desc' }, take: limit, select: { id: true, enteredAt: true, enteredBy: true, operation: true, qtyMade: true, machineCode: true, cardLineId: true, remark: true } }),
  ]);
  const short = (s: string | null) => (s ?? '').replace(/\s*\(.*\)$/, '').slice(0, 120);
  const rows: AuditRow[] = [
    ...logs.map((l) => ({
      at: l.createdAt.toISOString(),
      who: short(l.userName) || '–',
      what: TABLE_LABEL[l.tableName] ?? l.tableName,
      record: `#${l.recordId} · ${l.fieldName}`,
      change: l.oldValue && l.fieldName !== 'ALL_FIELDS' ? `${String(l.oldValue).slice(0, 80)} → ${String(l.newValue ?? '').slice(0, 120)}` : String(l.newValue ?? '').slice(0, 200),
    })),
    ...entries.map((e) => ({
      at: e.enteredAt.toISOString(),
      who: short(e.enteredBy) || '–',
      what: 'Production entry',
      record: `${e.operation} · ${e.machineCode}${e.cardLineId ? ` · line #${e.cardLineId}` : ''}`,
      change: `${e.qtyMade} pcs${e.remark ? ` · ${e.remark.slice(0, 120)}` : ''}`,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const people = [...new Set(rows.map((r) => r.who).filter((x) => x && x !== '–'))].sort();
  return { rows: rows.slice(0, limit), people };
}
