import { machineDayPlan } from '@/modules/production/server/machineDays';
import { MachineDaysPage } from '@/modules/production/ui/MachineDaysPage';

export const metadata = { title: 'Machine plan – next 5 days · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  let data: Awaited<ReturnType<typeof machineDayPlan>> | null = null;
  let error = '';
  try {
    data = await machineDayPlan();
  } catch (e) {
    console.error('[machine plan 5 days]', e);
    error = 'Could not build the machine plan – try again.';
  }
  return <MachineDaysPage data={data} error={error} />;
}
