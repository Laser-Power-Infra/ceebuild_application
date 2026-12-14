import { pageRequires } from '@/lib/useCanEdit';
import { IntegrationsPage } from '@/modules/admin/ui/VaultPages';
import { registerStatus } from '@/modules/bomRegister/server/sync';
import { BomRegisterSettings } from '@/modules/bomRegister/ui/BomRegisterSettings';

export const metadata = { title: 'Integrations · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await pageRequires('users.manage');
  // Rule 248: BOM Register (Google Sheet, read-only) – settings, Test connection, Sync now, last sync.
  const reg = await registerStatus().catch(() => null);
  return (
    <>
      {reg && (
        <div className="cb px-4 pt-4">
          <BomRegisterSettings s={reg} />
        </div>
      )}
      <IntegrationsPage />
    </>
  );
}
