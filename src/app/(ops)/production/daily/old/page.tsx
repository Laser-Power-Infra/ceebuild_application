import { currentRole } from '@/lib/useCanEdit';
import { DailyEntryPage } from '@/modules/production/ui/DailyEntryPage';

// Earlier daily production entries (order-first screen, 30-11-2026), kept readable. New work is entered
// on Production Entry against released production cards.
export const metadata = { title: 'Earlier daily entries · Ceebuild' };

export default async function Page() {
  return <DailyEntryPage role={await currentRole()} />;
}
