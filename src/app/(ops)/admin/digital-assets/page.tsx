import { notFound } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/server';
import { isVaultOwner } from '@/modules/admin/server/settings';
import { DigitalAssetsPage } from '@/modules/admin/ui/VaultPages';

export const metadata = { title: 'Digital assets & access · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Puja only (VAULT_OWNER_EMAILS): everyone else gets a 404. */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  if (!(await isVaultOwner(user).catch(() => false))) notFound();
  return <DigitalAssetsPage />;
}
