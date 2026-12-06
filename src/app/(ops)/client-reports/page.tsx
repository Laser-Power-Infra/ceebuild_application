import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { clientReportSettings } from '@/modules/orders/server/clientReport';
import { saveClientReportSettingForm } from '@/app/actions/stores';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Client reports · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Weekly client execution report – per order: on / off, client contacts, approve the first mail (Admin). */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  const admin = isAdminRole(await currentRole());
  const { rows, setUp } = await clientReportSettings();
  const fld = 'h-8 rounded border border-slate-300 bg-white px-1 text-xs';
  return (
    <main className="space-y-3 p-3 text-slate-900">
      <h1 className="text-xl font-bold">Client execution reports (weekly, Monday 10:00)</h1>
      <Msg msg={sp.msg} />
      {!setUp && <p className="text-sm text-amber-800">Not set up on the server yet (migration 20261205190000_client_reports).</p>}
      <p className="text-xs text-slate-600">Mail with a read-only link (valid 14 days, no login) to the client contacts. No rates, values or other orders. The first mail of each order waits for your approval; mails leave only when CLIENT_REPORT_SEND=on on the server – otherwise they are logged as &quot;would send&quot;.</p>
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-left"><tr>{['Order', 'On', 'Client contacts', 'First mail', 'Last run', ''].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.orderId} className="border-t align-top">
              <td className="p-1"><b>{r.poNumber}</b></td>
              <td className="p-1">{r.enabled ? 'On' : 'Off'}</td>
              <td className="p-1">{r.contacts ?? <span className="text-amber-700">not set</span>}</td>
              <td className="p-1">{r.firstApproved ? 'Approved' : <span className="text-amber-700">Needs approval</span>}</td>
              <td className="p-1">{r.lastStatus ? `${r.lastStatus} · ${r.lastAt?.slice(0, 10)}` : '–'}</td>
              <td className="p-1">
                {admin && setUp && (
                  <form action={saveClientReportSettingForm} className="flex flex-wrap items-center gap-1">
                    <input type="hidden" name="_back" value="/client-reports" />
                    <input type="hidden" name="orderId" value={r.orderId} />
                    <label><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> on</label>
                    <input name="contacts" defaultValue={r.contacts ?? ''} placeholder="client mails, comma-separated" className={`${fld} w-64`} />
                    {!r.firstApproved && <label><input type="checkbox" name="approveFirst" /> approve first mail</label>}
                    <button className="h-8 rounded bg-blue-600 px-2 text-xs font-semibold text-white">Save</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs"><Link className="text-blue-700 underline" href="/action-plans">Action plans →</Link></p>
    </main>
  );
}
