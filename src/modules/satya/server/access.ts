import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { ENTRY_RIGHTS, isEntryRight, type EntryRight } from '@/lib/factory/entryRights';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Factory "who does what" (user 04-12-2026): Satya keeps the people list (people master; a new person waits for Puja's
// approval) and ticks per person the entry types that person is RESPONSIBLE for. Nobody is blocked from making an
// entry – the list fixes responsibility and the tracker shows the missing entries against the responsible people.
// Stored in people.entry_duties (text[], migration 20261204150000_people_entry_duties); read / written with guarded
// raw SQL so the app works before the column exists ("not set up yet").

/** Who may assign duties: Admin, Satya (Production with the Drawing editor tick), or a person responsible for PEOPLE_ACCESS. */
async function canManage(user: AuthUser): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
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
  email: string | null;
  reportsToId: number | null;
}

type PersonRow = { id: number; name: string; designation: string | null; mobile: string | null; email: string | null; reportsToId: number | null; userId: number | null; approvalStatus: string | null };

/**
 * Active people of the master. Fix 05-12-2026 ("Who does what is empty"): the typed read selects columns of later
 * migrations (approval_status); when one is not on the server yet the whole list failed and the page showed nothing.
 * Fallback = the base columns by raw SQL, so the list always shows.
 */
async function activePeople(): Promise<PersonRow[]> {
  try {
    return await prisma.person.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, designation: true, mobile: true, email: true, reportsToId: true, userId: true, approvalStatus: true } });
  } catch {
    return prisma.$queryRaw<PersonRow[]>(Prisma.sql`SELECT id, name, designation, mobile, email, reports_to_id AS "reportsToId", user_id AS "userId", NULL::text AS "approvalStatus" FROM people WHERE status = 'ACTIVE' ORDER BY name`);
  }
}

/** People list with their duties (column missing → setUp false) + active logins not yet in the people master. */
export async function factoryPeople(user: AuthUser): Promise<{ people: FactoryPerson[]; setUp: boolean; canManage: boolean; loginsWithoutPerson: { id: number; username: string; name: string | null; role: string }[] }> {
  const [ps, users] = await Promise.all([
    activePeople(),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, username: true, name: true, role: true } }),
  ]);
  const linked = new Set(ps.map((p) => p.userId).filter((x): x is number => x != null));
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
    people: ps.map((p) => ({ id: p.id, name: p.name, designation: p.designation, mobile: p.mobile, email: p.email, reportsToId: p.reportsToId, login: p.userId ? (U.get(p.userId) ?? null) : null, pending: p.approvalStatus === 'PENDING', duties: duties.get(p.id) ?? null })),
    setUp,
    canManage: await canManage(user),
    loginsWithoutPerson: users.filter((u) => !linked.has(u.id) && !isAdminRole(u.role)).map((u) => ({ id: u.id, username: u.username, name: u.name ?? null, role: u.role })),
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
  /** Where each part of the task is done, when it is not one screen (e.g. the orders of the draft indents to approve). */
  links?: { label: string; href: string }[];
}

/**
 * Missing-entries tracker: per entry type, what is due and not entered (from the live data), with the people
 * responsible for it. Types the app cannot yet measure are left out (never a guessed count).
 */
export async function missingEntries(people: FactoryPerson[]): Promise<MissingEntry[]> {
  // Speed 24-12-2026: drawing-library reads shared by the 5 stage lists (readMemo).
  const { withReadMemo } = await import('@/modules/drawingmap/server/readMemo');
  return withReadMemo(() => missingEntriesInner(people));
}
async function missingEntriesInner(people: FactoryPerson[]): Promise<MissingEntry[]> {
  const who = (k: EntryRight) => people.filter((p) => p.duties?.includes(k)).map((p) => p.name);
  const out: MissingEntry[] = [];
  const add = (key: EntryRight, missing: number, what: string, links?: MissingEntry['links']) =>
    out.push({ key, label: ENTRY_RIGHTS.find((r) => r.key === key)!.label, missing, what, responsible: who(key), ...(links ? { links } : {}) });
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const since = new Date(`${today}T00:00:00+05:30`);

  // Speed 24-12-2026 (Neon ≈ 85 ms a round trip): the reads below (indent status, TC count, 5 stage line lists, stock
  // view) start together and run side by side; the rows are added in the same order with the same "skip on error"
  // rules as when they were read one after another (a failing stage stops the later stages, as before).
  const quiet = <T,>(p: Promise<T>) => (p.catch(() => {}), p);
  const indentP = quiet(import('@/modules/drawingmap/server/validation').then(({ orderIndentStatus }) => orderIndentStatus()));
  const tcP = quiet(prisma.rmReceiptNabl.count({ where: { nablStatus: 'TO_BE_ARRANGED' } }));
  const stages: [EntryRight, string[]][] = [
    ['STAGE_CUTTING', ['CROPPING', 'SHEARING']],
    ['STAGE_HOLING', ['PUNCHING', 'DRILLING', 'NOTCHING']],
    ['STAGE_BENDING', ['BENDING']],
    ['STAGE_WELDING', ['WELDING']],
    ['STAGE_MARKING', ['NUMBERING']],
  ];
  const stageP = stages.map(([, ops]) =>
    quiet(
      import('@/modules/production/server/dailyPlan').then(({ entryLines }) =>
        Promise.all([entryLines({ operations: ops }), prisma.cardEntry.findMany({ where: { operation: { in: ops }, enteredAt: { gte: since } }, select: { cardLineId: true } })]),
      ),
    ),
  );
  const stockP = quiet(import('./physicalStock').then(({ physicalStockView }) => physicalStockView()));

  // Indent approval: draft indents with part-list lines not yet accepted – approved on each order's RM Indent tab
  // (Puja 11-12-2026, rule 230: drafts are not on "Indent lines to approve"), so the task links those orders.
  try {
    const d = (await indentP).filter((x) => x.state === 'DRAFT');
    add(
      'INDENT_APPROVAL',
      d.reduce((t, x) => t + Math.max(0, x.lines - x.done), 0),
      `${d.length} draft indent(s): part-list lines not approved`,
      // Rule 241: the factory names the order by its works order no.
      d.filter((x) => x.lines > x.done).map((x) => ({ label: worksOrderNo(x.orderId), href: `/orders/${x.orderId}?tab=indent#validate-lines` })),
    );
  } catch {}
  // TC: receipts saved with "TC not received".
  try {
    const n = await tcP;
    add('TC_UPLOAD', n, 'receipt(s) without TC – attach the TC');
  } catch {}
  // Production stages: released lines with pieces ready at the stage and no entry for that stage today.
  try {
    for (const [i, [key]] of stages.entries()) {
      const [all, done] = await stageP[i];
      const ls = all.filter((l) => l.ready > 0);
      const doneIds = new Set(done.map((d) => d.cardLineId));
      const idle = ls.filter((l) => !doneIds.has(l.cardLineId));
      add(key, idle.length, `line(s) with pieces ready and no entry today (${idle.reduce((t, l) => t + l.ready, 0)} pcs waiting)`);
    }
  } catch {}
  // Physical stock check: opening-stock rows not counted yet.
  try {
    const v = await stockP;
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
 * Audit trail "who entered what" (user 04-12-2026; 05-12: matched on the exact login user ID, never the name):
 * every logged change (edit_logs: who, when, table, field, old → new) plus every production stage entry, newest
 * first, by person and dates. The person is shown as name · login · mail · mobile (users + people master).
 */
export async function whoEnteredWhat(f: { userId?: number | null; from?: string | null; to?: string | null; limit?: number }): Promise<{ rows: AuditRow[]; people: { id: number; label: string }[] }> {
  const from = f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? new Date(`${f.from}T00:00:00+05:30`) : new Date(Date.now() - 7 * 86_400_000);
  const to = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(`${f.to}T23:59:59+05:30`) : new Date();
  const uid = f.userId ?? null;
  const limit = Math.min(f.limit ?? 300, 1000);
  const [logs, entries, users, people] = await Promise.all([
    prisma.editLog.findMany({ where: { createdAt: { gte: from, lte: to }, ...(uid ? { userId: uid } : {}) }, orderBy: { id: 'desc' }, take: limit }),
    prisma.cardEntry.findMany({ where: { enteredAt: { gte: from, lte: to }, ...(uid ? { enteredById: uid } : {}) }, orderBy: { enteredAt: 'desc' }, take: limit, select: { id: true, enteredAt: true, enteredBy: true, enteredById: true, operation: true, qtyMade: true, machineCode: true, cardLineId: true, remark: true } }),
    prisma.user.findMany({ select: { id: true, name: true, username: true, email: true } }),
    prisma.person.findMany({ where: { userId: { not: null }, deletedAt: null }, select: { userId: true, mobile: true, email: true } }),
  ]);
  const U = new Map(users.map((u) => [u.id, u]));
  const P = new Map(people.map((p) => [p.userId!, p]));
  const label = (id: number | null | undefined, fallback: string | null) => {
    const u = id ? U.get(id) : undefined;
    if (!u) return (fallback ?? '').replace(/\s*\(.*\)$/, '').slice(0, 120) || '–';
    const p = P.get(u.id);
    return [u.name, u.username, u.email ?? p?.email, p?.mobile].filter(Boolean).join(' · ');
  };
  const rows: AuditRow[] = [
    ...logs.map((l) => ({
      at: l.createdAt.toISOString(),
      who: label(l.userId, l.userName),
      what: TABLE_LABEL[l.tableName] ?? l.tableName,
      record: `#${l.recordId} · ${l.fieldName}`,
      change: l.oldValue && l.fieldName !== 'ALL_FIELDS' ? `${String(l.oldValue).slice(0, 80)} → ${String(l.newValue ?? '').slice(0, 120)}` : String(l.newValue ?? '').slice(0, 200),
    })),
    ...entries.map((e) => ({
      at: e.enteredAt.toISOString(),
      who: label(e.enteredById, e.enteredBy),
      what: 'Production entry',
      record: `${e.operation} · ${e.machineCode}${e.cardLineId ? ` · line #${e.cardLineId}` : ''}`,
      change: `${e.qtyMade} pcs${e.remark ? ` · ${e.remark.slice(0, 120)}` : ''}`,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const ids = [...new Set([...logs.map((l) => l.userId), ...entries.map((e) => e.enteredById)].filter((x): x is number => !!x))];
  return { rows: rows.slice(0, limit), people: ids.map((id) => ({ id, label: label(id, null) })).sort((a, b) => a.label.localeCompare(b.label)) };
}

/** People under a person in the people master (reports-to chain), for "pending tasks of me and those under me". */
export async function peopleUnder(userId: number): Promise<{ personIds: number[]; userIds: number[]; names: Map<number, string> }> {
  const all = await prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, userId: true, reportsToId: true, name: true } });
  const me = all.find((p) => p.userId === userId);
  if (!me) return { personIds: [], userIds: [], names: new Map() };
  const out = new Set<number>();
  const walk = (id: number) => {
    for (const p of all) if (p.reportsToId === id && !out.has(p.id)) (out.add(p.id), walk(p.id));
  };
  walk(me.id);
  const under = all.filter((p) => out.has(p.id));
  return { personIds: under.map((p) => p.id), userIds: under.map((p) => p.userId).filter((x): x is number => !!x), names: new Map(under.map((p) => [p.id, p.name])) };
}

/** Satya / Admin sets who a person reports to (the reports-to chain; no loops); logged in edit_logs. */
export async function setReportsTo(personId: number, toIn: unknown, user: AuthUser): Promise<string | null> {
  if (!(await canManage(user))) throw new UserError('Only Satya or an Admin can set who reports to whom.');
  const to = Number(toIn) || null;
  const p = await prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true, reportsToId: true } });
  if (!p) throw new UserError('Person not found.');
  if ((p.reportsToId ?? null) === to) return null;
  if (to === personId) throw new UserError('A person cannot report to himself.');
  if (to) {
    const all = await prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, reportsToId: true } });
    let cur: number | null = to;
    for (let n = 0; cur && n < 50; n++) {
      if (cur === personId) throw new UserError('That makes a loop in the reports-to chain.');
      cur = all.find((x) => x.id === cur)?.reportsToId ?? null;
    }
  }
  await prisma.person.update({ where: { id: personId }, data: { reportsToId: to } });
  await prisma.editLog.create({ data: { tableName: 'people', recordId: personId, fieldName: 'reports_to_id', oldValue: p.reportsToId ? String(p.reportsToId) : null, newValue: to ? String(to) : null, ...auditUser(user) } });
  return `${p.name}: reports-to updated.`;
}
