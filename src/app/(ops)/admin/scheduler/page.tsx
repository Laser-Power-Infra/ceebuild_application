import { pageRequires } from '@/lib/useCanEdit';
import { SchedulerPage } from '@/modules/scheduler/ui/SchedulerPage';

export const metadata = { title: 'Scheduler · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  return <SchedulerPage />;
}
