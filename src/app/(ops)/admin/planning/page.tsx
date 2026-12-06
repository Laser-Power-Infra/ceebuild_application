import { currentRole } from '@/lib/useCanEdit';
import { MasterVersionsPanel } from '@/modules/masterVersions/ui/MasterVersionsPanel';
import { getPlanSettings } from '@/modules/settings/server';
import { PlanningSettingsForm } from '@/modules/rm/ui/PlanningSettingsForm';
import { getInspectionSettings } from '@/modules/inspection/server/settings';
import { InspectionSettingsForm } from '@/modules/inspection/ui/InspectionSettingsForm';
import { getCompletionSettings } from '@/modules/cockpit/server/completionHistory';
import { CompletionSettingsForm } from '@/modules/cockpit/ui/CompletionSettingsForm';
import { getAutoLostDays } from '@/modules/enquiry/server/autoLost';
import { AutoLostSettingsForm } from '@/modules/enquiry/ui/AutoLostSettingsForm';

export const metadata = { title: 'Planning Settings · Ceebuild' };

export default async function Page() {
  const [settings, role, inspection, completion, autoLost] = await Promise.all([getPlanSettings(), currentRole(), getInspectionSettings(), getCompletionSettings(), getAutoLostDays()]);
  return (
    <div className="flex flex-col gap-4">
      <PlanningSettingsForm initial={settings} role={role} />
      <InspectionSettingsForm initial={inspection} role={role} />
      <CompletionSettingsForm initial={completion} role={role} />
      {/* Puja 06-12-2026: enquiries / offers long past their due date close as lost (daily job). */}
      <AutoLostSettingsForm initialDays={autoLost.days} role={role} />
      {/* Rev 2 §6: values from a date + history */}
      <MasterVersionsPanel table="plan_settings" role={role} />
    </div>
  );
}
