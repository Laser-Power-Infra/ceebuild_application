import { pageRequires } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { PendingInputsPage } from '@/modules/controls/ui/PendingInputsPage';

export const metadata = { title: 'Pending inputs · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; mine?: string; msg?: string; err?: string }> }) {
  const role = await pageRequires('overview.view');
  const sp = await searchParams;
  const me = await getSessionUser();
  return <PendingInputsPage role={role} status={sp.status} mine={sp.mine === '1' ? me?.name ?? null : null} msg={sp.msg} err={sp.err} />;
}
