import { pageRequires } from '@/lib/useCanEdit';
import { LeakagePage } from '@/modules/controls/ui/LeakagePage';

export const metadata = { title: 'Leakage & control checks · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; month?: string; msg?: string; err?: string }> }) {
  const role = await pageRequires('controls.view');
  const sp = await searchParams;
  return <LeakagePage role={role} status={sp.status} month={sp.month} msg={sp.msg} err={sp.err} />;
}
