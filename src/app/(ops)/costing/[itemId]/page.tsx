import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { autoItemBom } from '@/modules/costing/server/autoBom';
import { ItemCostingPage } from '@/modules/costing/ui/ItemCostingPage';
import { ApprovalDrawingsPanel } from '@/modules/drawingmap/ui/ApprovalDrawingsPanel';

export const metadata = { title: 'BOM & costing · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const n = Number(itemId);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const role = await currentRole();
  // Plain section supply (Puja 02-12-2026): opening the BOM of e.g. "GI Flat 65X12 mm" per m makes its BOM,
  // runs the BOM check and costs it automatically – no "Create BOM" click needed. A fabricated item that was
  // made before (same product, e.g. CEE-000542 DTR fencing = CEE-000538) copies that BOM (Puja 03-12-2026).
  if (can(role, 'costing.edit')) {
    const user = await getSessionUser();
    if (user) await autoItemBom(n, user);
  }
  return (
    <div className="flex flex-col gap-4">
      <ItemCostingPage itemId={n} role={role} />
      {/* Offer stage: "Generate drawing for approval" per structure of the item BOM (our GA drawing for the client). */}
      <ApprovalDrawingsPanel itemId={n} role={role} />
    </div>
  );
}
