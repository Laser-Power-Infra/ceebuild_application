import { currentRole } from '@/lib/useCanEdit';
import { ApprovalsPendingPage } from '@/modules/approvals/ui/ApprovalRegisterTab';

export const metadata = { title: 'Approvals Pending · Ceebuild' };

export default async function Page() {
  return <ApprovalsPendingPage role={await currentRole()} />;
}
