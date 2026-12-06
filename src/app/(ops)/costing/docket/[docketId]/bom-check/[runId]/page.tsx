import { isAdminRole } from '@/lib/auth/session';
import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { BomCheckRunPage } from '@/modules/bomCheck/ui/BomCheckPanel';

export const metadata = { title: 'BOM check · Ceebuild' };

// Approval page of one BOM check run: the Approve / Send back links in Puja's mail open here.
export default async function Page({ params, searchParams }: { params: Promise<{ docketId: string; runId: string }>; searchParams: Promise<{ action?: string }> }) {
  const { docketId, runId } = await params;
  const { action } = await searchParams;
  const d = Number(docketId);
  const r = Number(runId);
  if (!Number.isInteger(d) || d <= 0 || !Number.isInteger(r) || r <= 0) notFound();
  const role = await currentRole();
  return <BomCheckRunPage runId={r} docketId={d} isAdmin={isAdminRole(role)} action={action === 'approve' ? 'approve' : action === 'sendback' ? 'sendback' : null} />;
}
