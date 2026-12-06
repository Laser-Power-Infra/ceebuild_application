import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isRole } from '@/lib/auth/session';
import { isNeverExempt, suggestExempt } from '@/lib/admin/exempt';
import { emailList } from '@/lib/admin/vault';
import { d10, isoDate, logEdit, str } from '@/modules/registers/server/parse';
import { getSettings } from './settings';
import { ownerMatches, pickReassignee } from '@/lib/admin/people';
import { userDuplicateFlags } from '@/lib/admin/userDupes';

// Users / roles (spec 7C "users / roles / access", 7D "individual logins, role-based access, 2-step for
// admins and accountant, same-day exit removal"; admin-exempt users for the auto logout).

export async function listUsers() {
  const [users, sec, people, exemptPeople, s] = await Promise.all([
    prisma.user.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    prisma.userSecurity.findMany().catch(() => []),
    prisma.person.findMany({ where: { deletedAt: null, userId: { not: null } }, select: { id: true, userId: true, name: true, mobile: true } }).catch(() => []),
    prisma.adminExemptPerson.findMany({ orderBy: { id: 'asc' } }).catch(() => []),
    getSettings(),
  ]);
  const S = new Map(sec.map((x) => [x.userId, x]));
  const P = new Map(people.map((p) => [p.userId!, p]));
  // Fix 29 (06-12-2026): duplicate / demo logins flagged for the Admin's "Deactivate".
  const dup = userDuplicateFlags(users.map((u) => ({ id: u.id, name: u.name, username: u.username, email: u.email, mobile: P.get(u.id)?.mobile ?? null, isActive: u.isActive, lastLoginAt: u.lastLoginAt?.toISOString() ?? null })));
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  return {
    twoStepEnforced: s.TWO_STEP_ENFORCED === 'true',
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      isAdminExempt: u.isAdminExempt,
      suggestExempt: !u.isAdminExempt && suggestExempt(u.name, u.email),
      neverExempt: isNeverExempt(u.name, u.email),
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      exitedAt: u.exitedAt?.toISOString() ?? null,
      exitReason: u.exitReason,
      totpEnabled: S.get(u.id)?.totpEnabled ?? false,
      twoStepRequired: S.get(u.id)?.twoStepRequired ?? false,
      personId: P.get(u.id)?.id ?? null,
      duplicate: dup.has(u.id) ? { ...dup.get(u.id)!, sameAsNames: dup.get(u.id)!.sameAs.map((id) => `${nameOf.get(id) ?? '?'} (#${id})`) } : null,
    })),
    exemptPeople: exemptPeople.map((p) => ({ id: p.id, name: p.name, userId: p.userId, status: p.status, remarks: p.remarks })),
  };
}

async function loadUser(id: number) {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw new UserError('User not found.');
  return u;
}

export async function setUserRole(id: number, role: unknown, actor: AuthUser) {
  if (!isRole(role)) throw new UserError('Choose a valid role.');
  const u = await loadUser(id);
  if (u.id === actor.id && !isAdminRole(role)) throw new UserError('You cannot remove your own Admin role.');
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { role, sessionVersion: { increment: 1 } } });
    await logEdit(tx, actor, 'users', id, 'role', u.role, role);
  });
}

export async function setUserExempt(id: number, on: boolean, actor: AuthUser) {
  const u = await loadUser(id);
  if (on && isNeverExempt(u.name, u.email)) throw new UserError('Amit Goel is not an admin-exempt user (normal user rules apply – Puja 01-12-2026).');
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { isAdminExempt: on } });
    await logEdit(tx, actor, 'users', id, 'is_admin_exempt', u.isAdminExempt, on);
  });
}

export async function linkExemptPerson(exemptId: number, userId: number | null, actor: AuthUser) {
  const p = await prisma.adminExemptPerson.findUnique({ where: { id: exemptId } });
  if (!p) throw new UserError('Not found.');
  if (userId) {
    const u = await loadUser(userId);
    if (isNeverExempt(u.name, u.email)) throw new UserError('Amit Goel cannot be linked as an admin-exempt user.');
  }
  await prisma.$transaction(async (tx) => {
    await tx.adminExemptPerson.update({ where: { id: exemptId }, data: { userId, status: userId ? 'LINKED' : 'PENDING' } });
    if (userId) await tx.user.update({ where: { id: userId }, data: { isAdminExempt: true } });
    await logEdit(tx, actor, 'admin_exempt_people', exemptId, 'user_id', p.userId, userId);
  });
}

export async function setTwoStepRequired(id: number, on: boolean, actor: AuthUser) {
  await loadUser(id);
  const before = await prisma.userSecurity.findUnique({ where: { userId: id } });
  await prisma.$transaction(async (tx) => {
    await tx.userSecurity.upsert({ where: { userId: id }, create: { userId: id, twoStepRequired: on }, update: { twoStepRequired: on } });
    await logEdit(tx, actor, 'user_security', id, 'two_step_required', before?.twoStepRequired ?? false, on);
  });
}

/** Admin resets a user's 2-step (lost phone): the user enrols again. */
export async function resetTwoStep(id: number, actor: AuthUser) {
  await loadUser(id);
  await prisma.$transaction(async (tx) => {
    await tx.userSecurity.upsert({ where: { userId: id }, create: { userId: id }, update: { totpEnabled: false, totpSecretEnc: null, totpEnabledAt: null } });
    await logEdit(tx, actor, 'user_security', id, 'totp', 'enabled', 'reset by admin');
  });
}

/**
 * Deactivate a duplicate / demo login (fix 29): login disabled at once (open sessions end), never deleted,
 * logged; "Reactivate" undoes it. Not the own login, not the last active Admin.
 */
export async function deactivateDuplicateUser(id: number, reasonIn: unknown, actor: AuthUser) {
  const u = await loadUser(id);
  if (u.id === actor.id) throw new UserError('You cannot deactivate your own login.');
  if (!u.isActive) throw new UserError('This login is already inactive.');
  if (isAdminRole(u.role)) {
    const admins = (await prisma.user.findMany({ where: { isActive: true }, select: { id: true, role: true } })).filter((x) => isAdminRole(x.role) && x.id !== u.id);
    if (!admins.length) throw new UserError('This is the last active Admin login – not deactivated.');
  }
  const reason = `Duplicate login – ${str(reasonIn, 200) ?? 'deactivated by Admin'}`;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { isActive: false, exitedAt: new Date(), exitReason: reason, isAdminExempt: false, sessionVersion: { increment: 1 } } });
    await logEdit(tx, actor, 'users', id, 'is_active', { isActive: true, isAdminExempt: u.isAdminExempt }, { isActive: false, reason });
  });
  return { id };
}

export async function reactivateUser(id: number, actor: AuthUser) {
  const u = await loadUser(id);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { isActive: true, exitedAt: null, exitReason: null } });
    await logEdit(tx, actor, 'users', id, 'is_active', u.isActive, true);
  });
}

/**
 * Same-day exit removal (spec 7D): the login is disabled at once (session_version bumped, so open sessions
 * end), the person is marked EXITED, and every digital asset the person owns / administers / logs into is
 * flagged "change password" with a task to the vault owner.
 */
export async function recordExit(input: { userId?: number | null; personId?: number | null; date?: unknown; reason?: unknown }, actor: AuthUser) {
  const reason = str(input.reason, 300) ?? 'Staff exit';
  const date = isoDate(input.date) ?? new Date().toISOString().slice(0, 10);
  const person = input.personId ? await prisma.person.findUnique({ where: { id: input.personId } }) : input.userId ? await prisma.person.findFirst({ where: { userId: input.userId, deletedAt: null } }) : null;
  const userId = input.userId ?? person?.userId ?? null;
  const user = userId ? await loadUser(userId) : null;
  if (!person && !user) throw new UserError('Choose the user or person who left.');
  if (user && user.id === actor.id) throw new UserError('You cannot record your own exit.');

  const name = person?.name ?? user?.name ?? '';
  const emails = [person?.email, user?.email, user?.username].filter((x): x is string => !!x && x.includes('@')).map((x) => x.toLowerCase());
  const assets = await prisma.digitalAsset.findMany({ where: { deletedAt: null }, select: { id: true, name: true, ownerPersonId: true, adminPersonIds: true, admins: true, loginId: true, accountOwner: true, twofaEmail: true } });
  const hit = (t: string | null) => {
    const s = (t ?? '').toLowerCase();
    return !!s && ((name.length > 2 && s.includes(name.toLowerCase())) || emails.some((e) => s.includes(e)));
  };
  const touched = assets.filter(
    (a) => (person && (a.ownerPersonId === person.id || a.adminPersonIds.includes(person.id))) || hit(a.admins) || hit(a.loginId) || hit(a.accountOwner) || hit(a.twofaEmail),
  );

  const s = await getSettings();
  const ownerEmail = emailList(s.VAULT_OWNER_EMAILS)[0];
  const owner = ownerEmail ? await prisma.user.findFirst({ where: { OR: [{ email: ownerEmail }, { username: ownerEmail }] }, select: { id: true, name: true } }) : null;

  // Open tasks of the leaver go to the backup, else the person reported to (WP3: "exit removes access and
  // reassigns tasks"); nobody = the vault owner.
  const everyone = await prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, name: true, status: true, userId: true, backupPersonId: true, reportsToId: true } });
  const heir = person ? pickReassignee(person, everyone) : null;
  const heirUserId = heir?.userId ?? owner?.id ?? null;
  const heirName = heir?.name ?? owner?.name ?? 'Vault owner';
  const openTasks = userId ? await prisma.adminTask.findMany({ where: { status: 'OPEN', assignedToUserId: userId }, select: { id: true } }) : [];
  const openInputs = (await prisma.pendingInput.findMany({ where: { deletedAt: null, status: { in: ['OPEN', 'RETURNED', 'ANSWERED'] } }, select: { id: true, ownerName: true } })).filter((p) => ownerMatches(p.ownerName, name));

  await prisma.$transaction(async (tx) => {
    if (user) {
      await tx.user.update({ where: { id: user.id }, data: { isActive: false, exitedAt: new Date(), exitReason: reason, isAdminExempt: false, sessionVersion: { increment: 1 } } });
      await logEdit(tx, actor, 'users', user.id, 'exit', { isActive: user.isActive }, { isActive: false, reason, date });
    }
    if (person) {
      await tx.person.update({ where: { id: person.id }, data: { status: 'EXITED', exitDate: new Date(`${date}T00:00:00Z`), exitReason: reason, userId: person.userId ?? user?.id ?? null } });
      await logEdit(tx, actor, 'people', person.id, 'status', person.status, 'EXITED');
    }
    for (const t of openTasks) {
      await tx.adminTask.update({ where: { id: t.id }, data: { assignedToUserId: heirUserId, assignedToName: heirName } });
      await logEdit(tx, actor, 'admin_tasks', t.id, 'assigned_to', name, `${heirName} (exit of ${name})`);
    }
    for (const pi of openInputs) {
      await tx.pendingInput.update({ where: { id: pi.id }, data: { ownerName: heirName, ownerContact: null, updatedAt: new Date() } });
      await tx.pendingInputComment.create({ data: { inputId: pi.id, kind: 'OWNER', body: `Owner set to ${heirName} (${name} left on ${date})`, byUserId: actor.id, byName: actor.name } });
      await logEdit(tx, actor, 'pending_inputs', pi.id, 'ownerName', pi.ownerName, heirName);
    }
    for (const a of touched) {
      await tx.digitalAsset.update({ where: { id: a.id }, data: { passwordChangeDue: true } });
      await logEdit(tx, actor, 'digital_assets', a.id, 'password_change_due', false, `true (exit of ${name})`);
      await tx.adminTask.create({
        data: {
          title: `Change password: ${a.name}`,
          details: `${name} left on ${date}. Change the password / remove access and update the vault.`,
          assignedToUserId: owner?.id ?? null,
          assignedToName: owner?.name ?? 'Vault owner',
          dueDate: new Date(`${date}T00:00:00Z`),
          source: 'STAFF_EXIT',
          refTable: 'digital_assets',
          refId: a.id,
          createdByName: actor.name,
        },
      });
    }
  });
  return { userDisabled: !!user, personExited: !!person, assetsFlagged: touched.length, tasksReassigned: openTasks.length, inputsReassigned: openInputs.length, reassignedTo: openTasks.length || openInputs.length ? heirName : null };
}

// ---------- tasks (usage report: assigned vs closed)
export async function listTasks(status: 'OPEN' | 'ALL' = 'OPEN') {
  const rows = await prisma.adminTask.findMany({ where: status === 'OPEN' ? { status: 'OPEN' } : {}, orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { id: 'desc' }], take: 300 });
  return rows.map((t) => ({ ...t, dueDate: d10(t.dueDate), createdAt: t.createdAt.toISOString(), closedAt: t.closedAt?.toISOString() ?? null }));
}

export async function addTask(input: { title?: unknown; details?: unknown; userId?: unknown; dueDate?: unknown }, actor: AuthUser) {
  const title = str(input.title, 200);
  if (!title) throw new UserError('Give the task title.');
  const uid = Number(input.userId) || null;
  const u = uid ? await loadUser(uid) : null;
  const due = isoDate(input.dueDate);
  await prisma.$transaction(async (tx) => {
    const t = await tx.adminTask.create({
      data: { title, details: str(input.details, 1000), assignedToUserId: u?.id ?? null, assignedToName: u?.name ?? null, dueDate: due ? new Date(`${due}T00:00:00Z`) : null, source: 'MANUAL', createdByName: actor.name },
    });
    await logEdit(tx, actor, 'admin_tasks', t.id, 'ALL_FIELDS', 'NONE (New Record)', { title, assignedTo: u?.name ?? null, due });
  });
}

export async function closeTask(id: number, actor: AuthUser, cancel = false) {
  const t = await prisma.adminTask.findUnique({ where: { id } });
  if (!t) throw new UserError('Task not found.');
  if (t.status !== 'OPEN') throw new UserError('The task is already closed.');
  if (!isAdminRole(actor.role) && t.assignedToUserId !== actor.id) throw new UserError('Only the assignee or an Admin can close this task.');
  const status = cancel ? 'CANCELLED' : 'CLOSED';
  await prisma.$transaction(async (tx) => {
    await tx.adminTask.update({ where: { id }, data: { status, closedAt: new Date(), closedByName: actor.name } });
    if (!cancel && t.refTable === 'digital_assets' && t.refId && t.source === 'STAFF_EXIT') {
      await tx.digitalAsset.update({ where: { id: t.refId }, data: { passwordChangeDue: false } });
    }
    await logEdit(tx, actor, 'admin_tasks', id, 'status', 'OPEN', status);
  });
}
