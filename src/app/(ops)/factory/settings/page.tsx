import { currentRole } from '@/lib/useCanEdit';
import { FactorySettingsPage } from '@/modules/factory/ui/FactorySettingsPage';
import { TmplSettingsCard } from '@/modules/tmpl/ui/TmplSettingsCard';

export const metadata = { title: 'Factory Settings · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const role = await currentRole();
  const sp = await searchParams;
  return (
    <>
      <FactorySettingsPage role={role} />
      {role === 'Admin' && (
        <div className="p-4">
          <TmplSettingsCard msg={sp.msg} />
        </div>
      )}
    </>
  );
}
