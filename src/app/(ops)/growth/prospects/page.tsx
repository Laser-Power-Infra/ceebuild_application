import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { PROSPECT_KINDS, PROSPECT_STAGES, PROSPECT_STAGE_LABEL, type ProspectStage } from '@/lib/growth/social';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { EditRecord, QuickSet, RecordForm, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader, fmtDate, ymd } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Prospects · Growth · Ceebuild' };
export const dynamic = 'force-dynamic';

const FIELDS: FieldDef[] = [
  { name: 'name', label: 'Company', required: true, wide: true },
  { name: 'kind', label: 'Type', type: 'select', options: PROSPECT_KINDS.map((k) => ({ value: k, label: k })) },
  { name: 'state', label: 'State' },
  { name: 'products', label: 'Products / work', wide: true },
  { name: 'stage', label: 'Stage', type: 'select', options: PROSPECT_STAGES.map((s) => ({ value: s, label: PROSPECT_STAGE_LABEL[s] })) },
  { name: 'source', label: 'Source', type: 'select', options: ['MANUAL', 'AI', 'TENDER'].map((s) => ({ value: s, label: s })) },
  { name: 'contactPerson', label: 'Contact person' },
  { name: 'email', label: 'Email' },
  { name: 'phone', label: 'Phone' },
  { name: 'website', label: 'Website' },
  { name: 'ownerName', label: 'Owner (outreach – pending)' },
  { name: 'nextAction', label: 'Next action' },
  { name: 'nextActionDate', label: 'Next action date', type: 'date' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

/** Prospect master (EPCs, utilities, OEMs by state / product) with stages identified → first order. */
export default async function Page({ searchParams }: { searchParams: Promise<{ stage?: string; source?: string }> }) {
  const role = await pageRequires('growth.view');
  const edit = can(role, 'growth.edit');
  const sp = await searchParams;
  const rows = await prisma.growthProspect.findMany({
    where: { deletedAt: null, ...(sp.stage ? { stage: sp.stage } : {}), ...(sp.source ? { source: sp.source } : {}) },
    orderBy: [{ nextActionDate: 'asc' }, { id: 'desc' }],
  });
  const all = await prisma.growthProspect.groupBy({ by: ['stage'], where: { deletedAt: null }, _count: true });
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Prospect master" active="/growth/prospects">
        Stages: identified → contacted → vendor registration → approved vendor → first enquiry → first order. Prospects from tender awards come in automatically (n8n AI scan, source TENDER).
      </GrowthHeader>
      <div className="flex flex-wrap gap-2 text-[12px]">
        <a className="text-blue-800 hover:underline" href="/growth/prospects">All</a>
        {PROSPECT_STAGES.map((s) => (
          <a key={s} className="text-blue-800 hover:underline" href={`/growth/prospects?stage=${s}`}>
            {PROSPECT_STAGE_LABEL[s]} ({all.find((x) => x.stage === s)?._count ?? 0})
          </a>
        ))}
        <a className="text-blue-800 hover:underline" href="/growth/prospects?source=TENDER">From tenders</a>
        <a className="text-blue-800 hover:underline" href="/growth/prospects?source=AI">AI suggested</a>
      </div>
      {edit && (
        <details className={card}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">Add prospect</summary>
          <div className="mt-3">
            <RecordForm kind="prospect" fields={FIELDS} initial={{ kind: 'EPC', stage: 'IDENTIFIED', source: 'MANUAL' }} submitLabel="Add" />
          </div>
        </details>
      )}
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1100px] border-collapse">
          <thead>
            <tr>
              {['Company', 'Type', 'State', 'Products', 'Stage', 'Source', 'Contact', 'Owner', 'Next action', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td colSpan={10} className={`${td} py-6 text-center text-slate-700`}>No prospects yet.</td>
              </tr>
            )}
            {rows.map((p) => {
              const i = PROSPECT_STAGES.indexOf(p.stage as ProspectStage);
              const next = i >= 0 && i < PROSPECT_STAGES.length - 1 ? PROSPECT_STAGES[i + 1] : null;
              const late = p.nextActionDate && ymd(p.nextActionDate)! < today;
              return (
                <tr key={p.id}>
                  <td className={`${td} font-semibold`}>{p.name}</td>
                  <td className={td}>{p.kind}</td>
                  <td className={td}>{p.state ?? '–'}</td>
                  <td className={`${td} max-w-xs truncate`} title={p.products ?? ''}>{p.products ?? '–'}</td>
                  <td className={td}>
                    <Badge tone={p.stage === 'FIRST_ORDER' ? 'green' : p.stage === 'APPROVED_VENDOR' || p.stage === 'FIRST_ENQUIRY' ? 'blue' : 'slate'}>{PROSPECT_STAGE_LABEL[p.stage as ProspectStage] ?? p.stage}</Badge>
                  </td>
                  <td className={td} title={p.sourceRef ?? ''}>{p.source}</td>
                  <td className={td}>{[p.contactPerson, p.phone, p.email].filter(Boolean).join(' · ') || '–'}</td>
                  <td className={td}>{p.ownerName ?? '–'}</td>
                  <td className={`${td} ${late ? 'font-semibold text-rose-800' : ''}`}>
                    {p.nextAction ?? '–'} {p.nextActionDate ? `(${fmtDate(p.nextActionDate)})` : ''}
                  </td>
                  <td className={td}>
                    {edit && (
                      <div className="flex flex-col gap-1">
                        {next && <QuickSet kind="prospect" id={p.id} values={{ stage: next }} label={`→ ${PROSPECT_STAGE_LABEL[next]}`} />}
                        <EditRecord
                          kind="prospect"
                          id={p.id}
                          fields={FIELDS}
                          initial={{ ...p, nextActionDate: ymd(p.nextActionDate), createdAt: null, updatedAt: null, deletedAt: null } as unknown as Record<string, string | null>}
                        />
                      </div>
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
