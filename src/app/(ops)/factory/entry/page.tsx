import { currentRole } from '@/lib/useCanEdit';
import { HourlyEntryPage } from '@/modules/factory/ui/HourlyEntryPage';

export const metadata = { title: 'Hourly production entry · Ceebuild' };

// Template SAT-03 /factory/entry (was /factory/hourly).
export default async function Page() {
  return <HourlyEntryPage role={await currentRole()} />;
}
