import { can, registerEditCap } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { BackButton } from '@/components/hub/BackButton';
import { diChoices, diSheet } from '@/modules/dispatch/server/diDispatch';
import { DiDispatchSheet } from '@/modules/dispatch/ui/DiDispatchSheet';

export const metadata = { title: 'Dispatch by DI · Dispatch' };
export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Dispatch by DI (rule 277, Puja 20-12-2026): choose the DI, enter pieces per vehicle, one challan per vehicle. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('registers.view');
  const sp = await searchParams;
  const diId = Number(Array.isArray(sp.di) ? sp.di[0] : sp.di) || null;
  const [choices, sheet] = await Promise.all([diChoices(), diId ? diSheet(diId).catch(() => null) : Promise.resolve(null)]);
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <BackButton fallback="/dispatch" />
        <h1 className="text-lg font-semibold">Dispatch by DI</h1>
      </div>
      <p className="text-sm text-slate-600">Choose the DI. Its items show with the DI balance; type the pieces loaded on each vehicle (add a column per vehicle). Save makes one dispatch and one delivery challan per vehicle.</p>
      <form method="get" className="flex flex-wrap items-center gap-2">
        <select name="di" defaultValue={diId ? String(diId) : ''} className="min-w-[24rem] rounded border px-2 py-1 text-sm">
          <option value="">— choose DI —</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <button className="rounded bg-slate-800 px-3 py-1 text-sm text-white">Open</button>
      </form>
      {diId && !sheet && <p className="text-sm text-rose-700">DI not found.</p>}
      {sheet && (
        <>
          <p className="text-sm">
            <b>{sheet.di.diNo}</b>
            {sheet.di.clientDiNo ? ` (client DI ${sheet.di.clientDiNo})` : ''} · PO {sheet.di.po} · {sheet.di.client}
            {sheet.di.state ? ` (${sheet.di.state})` : ''} ·{' '}
            <a className="text-blue-700 underline" href={`/orders/${sheet.di.orderId}?tab=dispatch`}>
              order
            </a>
          </p>
          <DiDispatchSheet diId={sheet.di.id} lines={sheet.lines} marks={sheet.marks} canEdit={can(role, registerEditCap('dispatch'))} />
        </>
      )}
    </div>
  );
}
