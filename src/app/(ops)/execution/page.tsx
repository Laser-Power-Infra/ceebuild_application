import { currentRole } from '@/lib/useCanEdit';
import { ExecutionPage } from '@/modules/registers/ui/ExecutionPage';

export const metadata = { title: 'Execution registers · Ceebuild' };

/** ?view=quality (sidebar Quality section): only stage inspection, galvanising and inspection / MC. */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  return <ExecutionPage role={await currentRole()} view={view === 'quality' ? 'quality' : 'all'} />;
}
