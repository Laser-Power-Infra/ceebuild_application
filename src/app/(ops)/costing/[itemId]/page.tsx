import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { autoPlainSectionBom } from '@/modules/costing/server/autoBom';
import { ItemCostingPage } from '@/modules/costing/ui/ItemCostingPage';
import { ApprovalDrawingsPanel } from '@/modules/drawingmap/ui/ApprovalDrawingsPanel';

export const metadata = { title: 'BOM & costing · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const n = Number(itemId);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const role = await currentRole();
  // Plain section supply (Puja 02-12-2026): opening the BOM of e.g. "GI Flat 65X12 mm" per m makes its BOM,
  // runs the BOM check and costs it automatically – no "Create BOM" click needed.
  if (role === 'Admin' || role === 'User') {
    const user = await getSessionUser();
    if (user) await autoPlainSectionBom(n, user).catch((e) => console.error(`auto plain-section BOM for item ${n} failed`, e));
  }
  return (
    <div className="flex flex-col gap-4">
      <ItemCostingPage itemId={n} role={role} />
      {/* Offer stage: "Generate drawing for approval" per structure of the item BOM (our GA drawing for the client). */}
      <ApprovalDrawingsPanel itemId={n} role={role} />
    </div>
  );
}
