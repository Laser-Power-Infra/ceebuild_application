import { currentRole } from '@/lib/useCanEdit';
import { LabInstrumentsPage } from '@/modules/factory/ui/LabInstrumentsPage';

export const metadata = { title: 'Lab and instruments (F-09) · Ceebuild' };

// F-09 calibration register, extended to the Lab & Instruments master (factory floor 02-12-2026). Template QA-01 /quality/lab (was /production/instruments).
export default async function Page() {
  return <LabInstrumentsPage role={await currentRole()} />;
}
