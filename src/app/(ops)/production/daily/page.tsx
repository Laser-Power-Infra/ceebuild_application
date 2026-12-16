import { isRouteVisible } from '@/lib/moduleVisibility';
import { currentRole } from '@/lib/useCanEdit';
import { ProductionEntryPage } from '@/modules/production/ui/ProductionEntryPage';

// Production Entry (Puja build guide 01-12-2026): replaces the order-first daily entry screen.
// Earlier entries stay readable under /production/daily/old.
export const metadata = { title: 'Production entry · Ceebuild' };

export default async function Page({ searchParams }: { searchParams: Promise<{ manual?: string }> }) {
  // ?manual=1: work without a card (old stock) – from Stage entry › Cutting; the card lines are left out of the screen.
  const manual = (await searchParams).manual === '1';
  return <ProductionEntryPage role={await currentRole()} showOldEntries={isRouteVisible('/production/daily/old')} manual={manual} />;
}
