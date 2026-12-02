import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { validityState } from '@/lib/growth/social';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { EditRecord, RecordForm, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader, fmtDate, ymd } from '@/modules/growth/ui/parts';
import { getGrowthSettings } from '@/modules/growth/server/settings';

export const metadata = { title: 'Vendor registrations · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const STATUSES = ['PLANNED', 'APPLIED', 'REGISTERED', 'APPROVED', 'REJECTED', 'EXPIRED'];

/** Vendor registration tracker per client / utility with validity and renewal alerts. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const [rows, prospects, s] = await Promise.all([
    prisma.vendorRegistration.findMany({ where: { deletedAt: null }, orderBy: [{ validTo: 'asc' }, { id: 'desc' }] }),
    prisma.growthProspect.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    getGrowthSettings(),
  ]);
  const fields: FieldDef[] = [
    { name: 'clientName', label: 'Client / utility', required: true, wide: true },
    { name: 'prospectId', label: 'Prospect', type: 'select', options: prospects.map((p) => ({ value: String(p.id), label: p.name })) },
    { name: 'portal', label: 'Portal / link' },
    { name: 'registrationNo', label: 'Registration no.' },
    { name: 'status', label: 'Status', type: 'select', options: STATUSES.map((x) => ({ value: x, label: x })) },
    { name: 'appliedOn', label: 'Applied on', type: 'date' },
    { name: 'validFrom', label: 'Valid from', type: 'date' },
    { name: 'validTo', label: 'Valid to', type: 'date' },
    { name: 'ownerName', label: 'Owner (pending)' },
    { name: 'documents', label: 'Documents submitted', type: 'textarea' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Vendor registration tracker" active="/growth/registrations">
        One line per client / utility. Renewal alert {s.vendorRegAlertDays} days before validity ends (Growth settings). Company documents (GST, Udyam, PAN, ISO, financials) come from the admin panel company profile – until that is built, list what was submitted under Documents. Registration plan owner: pending (same as outreach owner).
      </GrowthHeader>
      {edit && (
        <details className={card}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">Add registration</summary>
          <div className="mt-3">
            <RecordForm kind="registration" fields={fields} initial={{ status: 'PLANNED' }} submitLabel="Add" />
          </div>
        </details>
      )}
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Client / utility', 'Portal', 'Reg. no.', 'Status', 'Applied', 'Valid to', 'Alert', 'Owner', 'Documents', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={10} className={`${td} py-6 text-center text-slate-700`}>No registration tracked yet. Utility / EPC registration status is unknown – make the registration plan here.</td>
              </tr>
            )}
            {rows.map((r) => {
              const v = validityState(ymd(r.validTo), today, s.vendorRegAlertDays);
              return (
                <tr key={r.id} className={v.state === 'EXPIRED' ? 'bg-rose-50' : v.state === 'DUE' ? 'bg-amber-50' : ''}>
                  <td className={`${td} font-semibold`}>{r.clientName}</td>
                  <td className={td}>{r.portal ?? '–'}</td>
                  <td className={td}>{r.registrationNo ?? '–'}</td>
                  <td className={td}>
                    <Badge tone={r.status === 'APPROVED' || r.status === 'REGISTERED' ? 'green' : r.status === 'REJECTED' || r.status === 'EXPIRED' ? 'red' : 'amber'}>{r.status}</Badge>
                  </td>
                  <td className={td}>{fmtDate(r.appliedOn)}</td>
                  <td className={td}>{fmtDate(r.validTo)}</td>
                  <td className={td}>
                    {v.state === 'EXPIRED' ? <Badge tone="red">Expired {-(v.daysLeft ?? 0)} d ago</Badge> : v.state === 'DUE' ? <Badge tone="amber">Renew – {v.daysLeft} d left</Badge> : v.state === 'VALID' ? 'OK' : '–'}
                  </td>
                  <td className={td}>{r.ownerName ?? '–'}</td>
                  <td className={`${td} max-w-xs truncate`} title={r.documents ?? ''}>{r.documents ?? '–'}</td>
                  <td className={td}>
                    {edit && (
                      <EditRecord
                        kind="registration"
                        id={r.id}
                        fields={fields}
                        initial={{ clientName: r.clientName, prospectId: r.prospectId ? String(r.prospectId) : '', portal: r.portal, registrationNo: r.registrationNo, status: r.status, appliedOn: ymd(r.appliedOn), validFrom: ymd(r.validFrom), validTo: ymd(r.validTo), ownerName: r.ownerName, documents: r.documents, notes: r.notes }}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
