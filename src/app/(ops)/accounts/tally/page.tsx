import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { TallyEntriesPage } from '@/modules/finance/ui/TallyEntriesPage';

export const metadata = { title: 'Accounts – Tally entries & gaps · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Accounts (Puja 06-12-2026): only the Tally entries of every type with their gap from execution, tax portals and bank. */
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string; s?: string; ok?: string; err?: string }> }) {
  const role = await pageRequires('billing.view');
  const sp = await searchParams;
  return (
    <>
      {sp.ok && <p className="mb-2 rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">{sp.ok}</p>}
      {sp.err && <p className="mb-2 rounded border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs text-rose-800">{sp.err}</p>}
      <TallyEntriesPage selected={sp.t ?? null} money={can(role, 'money.view')} isAdmin={isAdminRole(role)} stmtId={Number(sp.s) > 0 ? Number(sp.s) : null} canEdit={can(role, 'accounts.edit')} role={role} />
    </>
  );
}
