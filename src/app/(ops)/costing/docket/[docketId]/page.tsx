import { isAdminRole } from '@/lib/auth/session';
import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { DocketCostingPage } from '@/modules/costing/ui/DocketCostingPage';

export const metadata = { title: 'Docket costing · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ docketId: string }> }) {
  const { docketId } = await params;
  const n = Number(docketId);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const role = await currentRole();
  // Costing PDF: signed-in roles with costing.view (the route refuses guests).
  return <DocketCostingPage docketId={n} isAdmin={isAdminRole(role)} canPdf={role !== 'Guest' && can(role, 'costing.view')} />;
}
