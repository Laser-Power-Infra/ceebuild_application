import { currentRole } from '@/lib/useCanEdit';
import { FactorySettingsPage } from '@/modules/factory/ui/FactorySettingsPage';

export const metadata = { title: 'Factory Settings · Ceebuild' };

export default async function Page() {
  return <FactorySettingsPage role={await currentRole()} />;
}
