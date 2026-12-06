import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { TallyCoverageView } from '@/modules/finance/ui/TallyCards';

export const metadata = { title: 'Tally Coverage · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Per Tally report: what the app holds, from / to, last load run and why a report is missing (money roles). */
export default async function Page() {
  // Puja 06-12-2026: Admin only (Admin > Data imports).
  if (!isAdminRole(await currentRole())) return <p className="p-4 text-sm text-slate-600">Tally coverage is for Admin only.</p>;
  return <TallyCoverageView />;
}
