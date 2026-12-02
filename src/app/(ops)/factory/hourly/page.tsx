import { currentRole } from '@/lib/useCanEdit';
import { HourlyEntryPage } from '@/modules/factory/ui/HourlyEntryPage';

export const metadata = { title: 'Hourly machine entry · Ceebuild' };

export default async function Page() {
  return <HourlyEntryPage role={await currentRole()} />;
}
