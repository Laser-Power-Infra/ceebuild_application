import { currentRole } from '@/lib/useCanEdit';
import { ApprovalsPendingPage } from '@/modules/approvals/ui/ApprovalRegisterTab';

export const metadata = { title: 'Drawing & QAP Approvals · Ceebuild' };

export default async function Page() {
  return <ApprovalsPendingPage role={await currentRole()} />;
}
