import { currentRole } from '@/lib/useCanEdit';
import { ApprovalRequestsPage } from '@/modules/approvalRequests/ui/ApprovalRequestsPage';

export const metadata = { title: 'Approval requests · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <ApprovalRequestsPage role={await currentRole()} />;
}
