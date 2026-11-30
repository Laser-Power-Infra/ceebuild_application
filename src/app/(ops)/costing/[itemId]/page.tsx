import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { ItemCostingPage } from '@/modules/costing/ui/ItemCostingPage';
import { ApprovalDrawingsPanel } from '@/modules/drawingmap/ui/ApprovalDrawingsPanel';

export const metadata = { title: 'BOM & costing · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const n = Number(itemId);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const role = await currentRole();
  return (
    <div className="flex flex-col gap-4">
      <ItemCostingPage itemId={n} role={role} />
      {/* Offer stage: "Generate drawing for approval" per structure of the item BOM (our GA drawing for the client). */}
      <ApprovalDrawingsPanel itemId={n} role={role} />
    </div>
  );
}
