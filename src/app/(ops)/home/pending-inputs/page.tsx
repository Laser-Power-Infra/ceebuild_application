import { pageRequires } from '@/lib/useCanEdit';
import { PendingInputsPage } from '@/modules/controls/ui/PendingInputsPage';

export const metadata = { title: 'Pending inputs · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; msg?: string; err?: string }> }) {
  const role = await pageRequires('overview.view');
  const sp = await searchParams;
  return <PendingInputsPage role={role} status={sp.status} msg={sp.msg} err={sp.err} />;
}
