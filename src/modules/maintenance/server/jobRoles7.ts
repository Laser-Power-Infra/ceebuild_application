// Seven roles (Puja 06-12-2026): Marketing / Execution merges into Office. Every login holding "Execution" gets "User"
// (Office) instead – "Execution+Purchase" -> "User+Purchase" (Office + Purchase). Sessions are renewed; edit_logs per user.
import { mergedOfficeRole } from '@/lib/auth/session';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export async function runRoles7(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const users = await prisma.user.findMany({ select: { id: true, username: true, name: true, role: true, isActive: true }, orderBy: { id: 'asc' } });
  const changes = users.map((u) => ({ ...u, newRole: mergedOfficeRole(u.role) })).filter((u) => u.newRole !== u.role);
  if (ctx.apply && user) {
    for (const u of changes) {
      await prisma.$transaction([
        prisma.user.update({ where: { id: u.id }, data: { role: u.newRole, sessionVersion: { increment: 1 } } }),
        prisma.editLog.create({ data: { tableName: 'users', recordId: u.id, fieldName: 'role', oldValue: u.role, newValue: u.newRole, userId: user.id, userName: user.name } }),
      ]);
    }
  }
  const after = new Map<string, number>();
  for (const u of users) {
    const r = changes.find((c) => c.id === u.id)?.newRole ?? u.role;
    after.set(r, (after.get(r) ?? 0) + 1);
  }
  return {
    Summary: [
      { item: ctx.apply ? 'Logins moved to Office' : 'Logins that would move to Office', count: changes.length },
      { item: 'of these also Purchase (Office + Purchase)', count: changes.filter((c) => c.newRole.split('+').includes('Purchase')).length },
      { item: 'Logins checked', count: users.length },
    ],
    Changed: changes.map((c) => ({ id: c.id, username: c.username, name: c.name, active: c.isActive, old_role: c.role, new_role: c.newRole })),
    'Roles after': [...after].map(([role, n]) => ({ role, logins: n })).sort((a, b) => b.logins - a.logins),
  };
}
