import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/server';
import { isPendingRole, roleParts } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { SignOutButton } from './SignOutButton';

export const metadata = { title: 'Waiting for access · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Access on approval (Puja 24-12-2026): a new account sees no tab, no page and no data – only this screen – until an
 * Admin gives it its roles (and read-only or read & write) in Admin › Users. src/proxy.ts sends every 'Pending' login
 * here; once the roles are given the login opens its own screens.
 */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect('/login?next=/access-pending');
  if (!isPendingRole(user.role)) redirect('/');
  // Who gives access: the active Admin logins (names only).
  const admins = await prisma.user
    .findMany({ where: { isActive: true }, select: { name: true, role: true }, orderBy: { name: 'asc' } })
    .then((us) => us.filter((u) => roleParts(u.role).includes('Admin')).map((u) => u.name))
    .catch(() => [] as string[]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-xl">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-2xl" aria-hidden>
          ⏳
        </div>
        <h1 className="text-lg font-bold text-slate-900">Your account is waiting for access</h1>
        <p className="mt-2 text-sm text-slate-600">
          Hello {user.name}, your account is created. Please contact the Admin or the developer to give you access. After they
          give you your roles, sign in again and you will see your screens.
        </p>
        {admins.length > 0 && (
          <p className="mt-3 text-sm text-slate-700">
            Contact: <span className="font-semibold">{admins.join(', ')}</span>
          </p>
        )}
        <div className="mt-5">
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
