import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { openStockData } from '@/modules/satya/server/openStock';
import { OpenStockPage } from '@/modules/satya/ui/OpenStockPage';

export const metadata = { title: 'Open stock – start now · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Open stock for immediate start (spec 7D, Puja 02-12-2026). */
export default async function Page() {
  const role = await pageRequires('stock.view');
  const data = await openStockData();
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-lg font-bold text-slate-900">Open stock for immediate start</h1>
      <OpenStockPage data={data} canEdit={can(role, 'stock.edit')} />
    </div>
  );
}
