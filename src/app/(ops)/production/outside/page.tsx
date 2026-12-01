import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { OutsideJobPage } from '@/modules/outsideJob/ui/OutsideJobPage';

// Outside job work (threading at G.M. Dalui, Puja 01-12-2026).
export const metadata = { title: 'Outside job work · Ceebuild' };

export default async function Page() {
  const role = await currentRole();
  return <OutsideJobPage canEdit={can(role, 'production.edit')} admin={role === 'Admin'} />;
}
