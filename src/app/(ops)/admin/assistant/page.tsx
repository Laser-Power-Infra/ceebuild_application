import { currentRole } from '@/lib/useCanEdit';
import { AssistantAdminPage } from '@/modules/assistant/ui/AssistantAdminPage';

export const metadata = { title: 'Ask Ceebuild – Admin · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const role = await currentRole();
  if (role !== 'Admin') return <p className="text-sm text-slate-600">Ask Ceebuild administration is for Admin users only.</p>;
  const { tab } = await searchParams;
  return <AssistantAdminPage initialTab={tab ?? 'queue'} />;
}
