import { getRegisterForPo, listRegisterPos } from '@/modules/register/server/query';
import { RegisterView, registerTitle } from '@/modules/register/ui/RegisterView';
import { poLabel } from '@/lib/register/transform';

export const metadata = { title: 'Legacy Planning Register · Ceebuild' };

// The migrated planning register by PO: also the POs / planning refs with no order in the app.
export default async function Page({ searchParams }: { searchParams: Promise<{ po?: string }> }) {
  const { po } = await searchParams;
  if (po) {
    const data = await getRegisterForPo(po);
    return <RegisterView data={data} title={registerTitle(data.lines[0]?.poNumber ?? po, data)} />;
  }
  const rows = await listRegisterPos();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Legacy Planning Register</h1>
        <p className="text-xs text-slate-500">
          Samrat&apos;s &quot;CEEBUILD ORDER TO EXECUTION&quot; register, snapshot 28-11-2026, by PO. Read-only: the sheet is retired and new entries are made in the app.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              {['PO / planning ref', 'Client', 'State', 'App order', 'Lots', 'Lines', 'Required MT', 'To be confirmed', 'Qty split unclear', 'kg/m differs from IS', 'Last planning'].map((h) => (
                <th key={h} className="whitespace-nowrap px-2 py-1.5 font-bold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.poNumber} className="border-t border-slate-100">
                <td className="px-2 py-1">
                  <a href={r.orderId ? `/orders/${r.orderId}/register` : `/planning/register?po=${encodeURIComponent(r.poNumber)}`} className="text-blue-700 hover:underline">
                    {poLabel(r.poNumber, r.client, r.project, r.state)}
                  </a>
                </td>
                <td className="px-2 py-1">{r.client ?? ''}</td>
                <td className="px-2 py-1">{r.state ?? ''}</td>
                <td className="px-2 py-1">{r.orderId ? <a href={`/orders/${r.orderId}`} className="text-blue-700 hover:underline">#{r.orderId}</a> : <span className="text-slate-500">not in app</span>}</td>
                <td className="px-2 py-1 text-right">{r.lots}</td>
                <td className="px-2 py-1 text-right">{r.lines}</td>
                <td className="px-2 py-1 text-right">{(r.reqKg / 1000).toFixed(3)}</td>
                <td className="px-2 py-1 text-right">{r.tbc || ''}</td>
                <td className="px-2 py-1 text-right font-bold text-red-800">{r.splitUnclear || ''}</td>
                <td className="px-2 py-1 text-right text-violet-800">{r.kgmDiff || ''}</td>
                <td className="px-2 py-1">{r.lastPlanning ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
