import { currentRole } from '@/lib/useCanEdit';
import { MasterVersionsPanel } from '@/modules/masterVersions/ui/MasterVersionsPanel';
import { getPlanSettings } from '@/modules/settings/server';
import { PlanningSettingsForm } from '@/modules/rm/ui/PlanningSettingsForm';
import { getInspectionSettings } from '@/modules/inspection/server/settings';
import { InspectionSettingsForm } from '@/modules/inspection/ui/InspectionSettingsForm';
import { getCompletionSettings } from '@/modules/cockpit/server/completionHistory';
import { CompletionSettingsForm } from '@/modules/cockpit/ui/CompletionSettingsForm';

export const metadata = { title: 'Planning Settings · Ceebuild' };

export default async function Page() {
  const [settings, role, inspection, completion] = await Promise.all([getPlanSettings(), currentRole(), getInspectionSettings(), getCompletionSettings()]);
  return (
    <div className="flex flex-col gap-4">
      <PlanningSettingsForm initial={settings} role={role} />
      <InspectionSettingsForm initial={inspection} role={role} />
      <CompletionSettingsForm initial={completion} role={role} />
      {/* Rev 2 §6: values from a date + history */}
      <MasterVersionsPanel table="plan_settings" role={role} />
    </div>
  );
}
