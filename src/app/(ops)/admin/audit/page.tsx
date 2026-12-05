import { pageRequires } from '@/lib/useCanEdit';
import { AuditPage, type AuditParams } from '@/modules/controls/ui/AuditPage';

export const metadata = { title: 'Audit Settings & Locks · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<AuditParams> }) {
  const role = await pageRequires('logs.view');
  return <AuditPage role={role} p={await searchParams} />;
}
