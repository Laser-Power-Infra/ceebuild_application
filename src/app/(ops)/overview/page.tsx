import { OverviewPage } from '@/modules/overview/ui/OverviewPage';
import { currentRole } from '@/lib/useCanEdit';

export const metadata = { title: 'Control Tower · Ceebuild' };

export default async function Page() {
  return <OverviewPage role={await currentRole()} />;
}
