import { isAdminRole } from '@/lib/auth/session';
import { currentRole } from '@/lib/useCanEdit';
import { factorySettingsAction, idleReasonsAction } from '@/app/actions/factory';
import { FactorySettingsPage } from '@/modules/factory/ui/FactorySettingsPage';
import { TmplSettingsCard } from '@/modules/tmpl/ui/TmplSettingsCard';

export const metadata = { title: 'Factory Settings · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const [role, sp, s, reasons] = await Promise.all([currentRole(), searchParams, factorySettingsAction(), idleReasonsAction()]);
  return (
    <>
      <FactorySettingsPage role={role} initial={{ s, reasons }} />
      {isAdminRole(role) && (
        <div className="p-4">
          <TmplSettingsCard msg={sp.msg} />
        </div>
      )}
    </>
  );
}
