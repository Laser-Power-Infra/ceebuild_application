import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { ApprovalQueuePage } from '@/modules/controls/ui/ApprovalQueuePage';

export const metadata = { title: 'Approval queue · Ceebuild' };
export const dynamic = 'force-dynamic';

/** APR-01 (UI templates rev 1): /approvals. The old /home/approvals redirects here. */
export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string; err?: string; view?: string }> }) {
  const role = await pageRequires('approvals.view');
  const sp = await searchParams;
  return <ApprovalQueuePage role={role} money={can(role, 'money.view')} month={sp.month} msg={sp.msg} err={sp.err} view={sp.view} />;
}
