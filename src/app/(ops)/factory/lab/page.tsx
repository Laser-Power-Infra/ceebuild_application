import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { labChecklistAction } from '@/app/actions/factory';
import { LabChecklistPage } from '@/modules/factory/ui/LabChecklistPage';
import { CalibratedInstrumentsBlock } from '@/modules/factory/ui/CalibratedInstrumentsBlock';

export const metadata = { title: 'Lab basics checklist · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const [role, initial] = await Promise.all([currentRole(), labChecklistAction()]);
  return (
    <div className="flex flex-col gap-2">
      <LabChecklistPage role={role} initial={initial} />
      <section className="mx-4 mb-4 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Calibrated instrument list (printed on every test report)</h2>
          <Link href="/quality/lab" className="text-xs text-blue-700 hover:underline">Lab &amp; Instruments master →</Link>
        </div>
        <CalibratedInstrumentsBlock />
      </section>
    </div>
  );
}
