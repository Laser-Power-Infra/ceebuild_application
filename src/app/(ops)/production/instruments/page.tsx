import { currentRole } from '@/lib/useCanEdit';
import { LabInstrumentsPage } from '@/modules/factory/ui/LabInstrumentsPage';

export const metadata = { title: 'Lab & Instruments (F-09) · Ceebuild' };

// F-09 calibration register, extended to the Lab & Instruments master (factory floor 02-12-2026).
export default async function Page() {
  return <LabInstrumentsPage role={await currentRole()} />;
}
