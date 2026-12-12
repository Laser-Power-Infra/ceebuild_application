import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { PurchaseExtras } from '@/modules/purchaseExtras/ui/PurchaseExtras';
import { IndentLineTable } from '@/modules/rm/ui/IndentLineTable';
import { PoPendingSections } from '@/modules/purchase/ui/PoPendingSections';

export const metadata = { title: 'RM Purchase Plan · Ceebuild' };
export const dynamic = 'force-dynamic';

// Minmoy 11-12-2026: the RM purchase plan lists only indent lines not yet ordered to anyone (+ Excel export);
// each Purchase extras item (?x=…) opens as its own page. Acceptance rules = Admin / approvers only.
export default async function Page({ searchParams }: { searchParams: Promise<{ x?: string; t?: string }> }) {
  const role = await currentRole();
  const { x, t } = await searchParams;
  if (x) {
    if (!can(role, 'purchasePlan.view')) return <p className="text-sm text-slate-500">Not allowed.</p>;
    if (x === 'rules' && !can(role, 'purchase.approve')) return <p className="text-sm text-slate-500">Acceptance rules are for Admin and approvers only.</p>;
    return <PurchaseExtras key={x} role={role} tab={x} />;
  }
  // Puja 12-12-2026: tab "PO pending" = every section with a To order (PO not yet placed), by indent no.
  if (t === 'po') return can(role, 'purchasePlan.view') ? <PoPendingSections /> : <p className="text-sm text-slate-500">Not allowed.</p>;
  return (
    <IndentLineTable
      notOrdered
      title="RM Purchase Plan"
      text="RM indent lines not yet ordered to any vendor (not allotted / quote awaited). Once a line gets its Ordered to, it drops off this list."
    />
  );
}
