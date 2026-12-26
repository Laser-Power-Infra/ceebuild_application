import { pageRequires } from '@/lib/useCanEdit';
import { SchedulerPage } from '@/modules/scheduler/ui/SchedulerPage';
import { InstructionsList } from '@/modules/instructions/ui/InstructionsList';

export const metadata = { title: 'Scheduler · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await pageRequires('users.manage');
  const tab = (await searchParams).tab;
  return (
    <div>
      <nav className="flex gap-3 px-4 pt-3 text-sm">
        <a href="/admin/scheduler" className={tab !== 'instructions' ? 'font-semibold underline' : 'text-blue-700'}>Server jobs</a>
        <a href="/admin/scheduler?tab=instructions" className={tab === 'instructions' ? 'font-semibold underline' : 'text-blue-700'}>Puja&apos;s instructions</a>
      </nav>
      {tab === 'instructions' ? <InstructionsList /> : <SchedulerPage />}
    </div>
  );
}
