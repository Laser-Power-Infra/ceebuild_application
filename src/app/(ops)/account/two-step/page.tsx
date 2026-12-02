import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/server';
import { TwoStepPage } from '@/modules/admin/ui/MasterPages';

export const metadata = { title: 'My 2-step login · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  if (!user) redirect('/login?next=/account/two-step');
  return <TwoStepPage />;
}
