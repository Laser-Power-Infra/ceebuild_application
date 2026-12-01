import { currentRole } from '@/lib/useCanEdit';
import { DailyPlanPage } from '@/modules/production/ui/DailyPlanPage';

export const metadata = { title: 'Daily plan · Ceebuild' };

export default async function Page() {
  return <DailyPlanPage role={await currentRole()} />;
}
