import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { ApprovalMatrixPage } from '@/modules/controls/ui/ApprovalMatrixPage';

export const metadata = { title: 'Approval matrix · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const role = await pageRequires('approvals.view');
  const sp = await searchParams;
  return <ApprovalMatrixPage isAdmin={isAdminRole(role)} msg={sp.msg} err={sp.err} />;
}
