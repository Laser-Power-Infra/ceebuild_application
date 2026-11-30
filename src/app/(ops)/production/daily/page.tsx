import { currentRole } from '@/lib/useCanEdit';
import { DailyEntryPage } from '@/modules/production/ui/DailyEntryPage';

export const metadata = { title: 'Daily production entry · Ceebuild' };

export default async function Page() {
  return <DailyEntryPage role={await currentRole()} />;
}
