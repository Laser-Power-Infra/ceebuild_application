import { isRouteVisible } from '@/lib/moduleVisibility';
import { currentRole } from '@/lib/useCanEdit';
import { ProductionEntryPage } from '@/modules/production/ui/ProductionEntryPage';

// Production Entry (Puja build guide 01-12-2026): replaces the order-first daily entry screen.
// Earlier entries stay readable under /production/daily/old.
export const metadata = { title: 'Production entry · Ceebuild' };

export default async function Page() {
  return <ProductionEntryPage role={await currentRole()} showOldEntries={isRouteVisible('/production/daily/old')} />;
}
