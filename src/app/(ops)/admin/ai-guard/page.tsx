import { pageRequires } from '@/lib/useCanEdit';
import { AiGuardPage } from '@/modules/aiGuard/ui/AiGuardPage';

export const metadata = { title: 'AI spend guard · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  return <AiGuardPage />;
}
