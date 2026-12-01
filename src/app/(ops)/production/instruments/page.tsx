import { currentRole } from '@/lib/useCanEdit';
import { InstrumentsPage } from '@/modules/qa/ui/InstrumentsPage';

export const metadata = { title: 'Calibration register F-09 · Ceebuild' };

export default async function Page() {
  return <InstrumentsPage role={await currentRole()} />;
}
