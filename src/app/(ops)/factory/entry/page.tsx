import { currentRole } from '@/lib/useCanEdit';
import { hourlyAlertsAction, hourlyGridAction, missedHourlyEntriesAction, toolsAction } from '@/app/actions/factory';
import { HourlyEntryPage } from '@/modules/factory/ui/HourlyEntryPage';

export const metadata = { title: 'Hourly production entry · Ceebuild' };

// Template SAT-03 /factory/entry (was /factory/hourly).
export default async function Page() {
  const date = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // today (IST), as the screen opens
  const [role, grid, alerts, tools, missed] = await Promise.all([currentRole(), hourlyGridAction(date), hourlyAlertsAction(), toolsAction(), missedHourlyEntriesAction(date.slice(0, 8) + '01', date)]);
  return <HourlyEntryPage role={role} initial={{ date, grid, alerts, tools, missed }} />;
}
