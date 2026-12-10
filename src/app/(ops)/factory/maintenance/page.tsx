import { currentRole } from '@/lib/useCanEdit';
import { dimensionFormOptionsAction, jobCardAction, maintenanceEfficiencyAction, pmTemplatesAction, ticketsAction } from '@/app/actions/factory';
import { MaintenancePage } from '@/modules/factory/ui/MaintenancePage';

export const metadata = { title: 'Maintenance · Ceebuild' };

export default async function Page() {
  const date = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // today (IST), as the screen opens
  const [role, card, tickets, tpls, eff, opts] = await Promise.all([currentRole(), jobCardAction(date), ticketsAction('OPEN'), pmTemplatesAction(), maintenanceEfficiencyAction(date.slice(0, 8) + '01', date), dimensionFormOptionsAction()]);
  return <MaintenancePage role={role} initial={{ date, card, tickets, tpls, eff, opts }} />;
}
