import { pageRequires } from '@/lib/useCanEdit';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { pendingOrders } from '@/modules/cockpit/server/pending';
import { PendingOrdersPage } from '@/modules/cockpit/ui/PendingOrdersPage';

export const metadata = { title: 'Pending orders · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ asOn?: string; all?: string }> }) {
  await pageRequires('overview.view');
  const sp = await searchParams;
  const asOn = /^\d{4}-\d{2}-\d{2}$/.test(sp.asOn ?? '') ? sp.asOn! : istToday();
  const all = sp.all === '1';
  const rows = await pendingOrders(asOn, all);
  return <PendingOrdersPage rows={rows} asOn={asOn} all={all} />;
}
