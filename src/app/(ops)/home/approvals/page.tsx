import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { ApprovalQueuePage } from '@/modules/controls/ui/ApprovalQueuePage';

export const metadata = { title: 'Approval queue · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string; err?: string }> }) {
  const role = await pageRequires('approvals.view');
  const sp = await searchParams;
  return <ApprovalQueuePage role={role} money={can(role, 'money.view')} month={sp.month} msg={sp.msg} err={sp.err} />;
}
