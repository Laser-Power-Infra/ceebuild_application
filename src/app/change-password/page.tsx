import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/server';
import { ChangePasswordForm } from './ChangePasswordForm';

export const metadata = { title: 'Change password · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Own password change. src/proxy.ts sends users with a temporary password here until they change it. */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect('/login?next=/change-password');
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <ChangePasswordForm name={user.name} forced={user.mustChangePassword === true} />
    </div>
  );
}
