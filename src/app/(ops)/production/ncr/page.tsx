import { currentRole } from '@/lib/useCanEdit';
import { NcrRegister } from '@/modules/qa/ui/NcrRegister';

export const metadata = { title: 'NCR register F-10 · Ceebuild' };

export default async function Page() {
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-lg font-bold text-slate-900">NCR register (F-10) – all orders</h1>
      <NcrRegister role={await currentRole()} />
    </div>
  );
}
