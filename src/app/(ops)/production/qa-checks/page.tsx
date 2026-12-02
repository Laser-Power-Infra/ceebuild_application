import { currentRole } from '@/lib/useCanEdit';
import { CheckLinesPage } from '@/modules/qa/ui/CheckLinesPage';

export const metadata = { title: 'QA check lines · Ceebuild' };

export default async function Page() {
  return <CheckLinesPage role={await currentRole()} />;
}
