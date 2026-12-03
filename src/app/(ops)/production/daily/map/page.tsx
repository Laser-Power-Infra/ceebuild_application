import { isRouteVisible } from '@/lib/moduleVisibility';
import { currentRole } from '@/lib/useCanEdit';
import { MapEntriesPage } from '@/modules/production/ui/MapEntriesPage';

// "Other / Manual – to be mapped" entries: assign each to a card line or a BOM mark.
export const metadata = { title: 'Entries to be mapped · Ceebuild' };

export default async function Page() {
  return <MapEntriesPage role={await currentRole()} showOldEntries={isRouteVisible('/production/daily/old')} />;
}
