import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { EditRecord, QuickSet, ScanCredentialsButton, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader, fmtDate, rs, ymd } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Credentials · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const FIELDS: FieldDef[] = [
  { name: 'status', label: 'Status', type: 'select', options: ['ENTERED', 'VERIFIED', 'TO_REQUEST', 'REQUESTED', 'RECEIVED', 'REFUSED'].map((x) => ({ value: x, label: x })) },
  { name: 'referenceAllowed', label: 'Client allows its name as reference', type: 'checkbox' },
  { name: 'requestedOn', label: 'Requested on', type: 'date' },
  { name: 'receivedOn', label: 'Received on', type: 'date' },
  { name: 'fileKey', label: 'Certificate file key (S3)' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

/** Credentials: reference auto on order closure, performance certificate requested after final payment, capability profile PDF. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const money = can(role, 'money.view');
  const rows = await prisma.growthCredential.findMany({ where: { deletedAt: null }, orderBy: [{ kind: 'asc' }, { completedOn: 'desc' }] });
  const orders = rows.length ? await prisma.order.findMany({ where: { id: { in: rows.map((r) => r.orderId) } }, select: { id: true, poNumber: true } }) : [];
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Credentials" active="/growth/credentials">
        A reference is entered automatically when an order closes (fully dispatched or short-closed); a performance certificate is to be requested once the final payment is in (collections ≥ contract value). Client names are used outside only when &quot;reference allowed&quot; is ticked.
      </GrowthHeader>
      <div className="flex flex-wrap items-center gap-3">
        {edit && <ScanCredentialsButton />}
        <a className="rounded border border-slate-300 bg-white px-3 py-1 text-[12px] font-semibold text-slate-800 hover:bg-slate-50" href="/api/growth/capability-profile" target="_blank" rel="noreferrer">
          Capability profile PDF (Ceebuild only)
        </a>
      </div>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Kind', 'PO', 'Client', 'Project', 'State', 'MT', ...(money ? ['Value'] : []), 'Completed', 'Status', 'Reference allowed', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={11} className={`${td} py-6 text-center text-slate-700`}>No credential yet – run &quot;Scan closed orders&quot; (also done by the n8n growth-daily run).</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.kind === 'REFERENCE' ? 'Reference' : 'Performance cert.'}</td>
                <td className={td}>
                  <Link className="text-blue-800 hover:underline" href={`/orders/${r.orderId}`}>{orders.find((o) => o.id === r.orderId)?.poNumber ?? `#${r.orderId}`}</Link>
                </td>
                <td className={`${td} font-semibold`}>{r.client ?? '–'}</td>
                <td className={td}>{r.project ?? '–'}</td>
                <td className={td}>{r.state ?? '–'}</td>
                <td className={td}>{r.mt?.toNumber() ?? '–'}</td>
                {money && <td className={td}>{rs(r.valueRs?.toNumber())}</td>}
                <td className={td}>{fmtDate(r.completedOn)}</td>
                <td className={td}>
                  <Badge tone={r.status === 'RECEIVED' || r.status === 'VERIFIED' ? 'green' : r.status === 'TO_REQUEST' ? 'amber' : r.status === 'REFUSED' ? 'red' : 'blue'}>{r.status}</Badge>
                </td>
                <td className={td}>{r.referenceAllowed ? 'Yes' : 'No'}</td>
                <td className={td}>
                  {edit && (
                    <div className="flex flex-col gap-1">
                      {r.status === 'TO_REQUEST' && <QuickSet kind="credential" id={r.id} values={{ status: 'REQUESTED', requestedOn: new Date().toISOString().slice(0, 10) }} label="Requested today" />}
                      <EditRecord kind="credential" id={r.id} fields={FIELDS} initial={{ status: r.status, referenceAllowed: r.referenceAllowed, requestedOn: ymd(r.requestedOn), receivedOn: ymd(r.receivedOn), fileKey: r.fileKey, notes: r.notes }} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
