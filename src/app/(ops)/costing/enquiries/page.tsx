import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { currentRole } from '@/lib/useCanEdit';
import { STEPS, STEP_LABEL } from '@/lib/enquiry/tracker';
import { EnquiryActions } from '@/modules/enquiry/ui/EnquiryActions';
import { readAiServiceStatus } from '@/lib/ai/serviceStatusDb';
import { AiServiceBanner } from '@/modules/poIntake/ui/AiServiceBanner';
import { can } from '@/lib/auth/permissions';
import { enquiryPipeline } from '@/modules/growth/server/pipeline';
import { lostReasonCodes } from '@/modules/growth/server/settings';
import { EnquiryPipelinePanel } from '@/modules/growth/ui/EnquiryPipelinePanel';
import { EnquiryDriveButton } from '@/modules/itemMaster/ui/forms';
import { PIPE_LABEL } from '@/lib/enquiry/summary';
import { AttachAnnexureButton, LogEnquiryForm } from '@/modules/enquiry/ui/AnnexureForms';
import { ApprovedNotSentPanel, DocketDuplicatesPanel, RegretBatchPanel } from '@/modules/enquiry/ui/OfferQueuePanels';
import { approvedNotSentList, docketDuplicateList, regretList } from '@/modules/enquiry/server/offerQueue';
import { offerAutoSendOn } from '@/modules/offer/server/send';

export const metadata = { title: 'Enquiries · Ceebuild' };
export const dynamic = 'force-dynamic';

const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');

/** Rev 2 §2 E6: every enquiry read from info@ and where it stands (received -> docket -> BOM -> costed -> offer -> sent -> PO). */
export default async function Page({ searchParams }: { searchParams: Promise<{ party?: string; from?: string; to?: string; laser?: string; expand?: string }> }) {
  const sp = await searchParams;
  const party = sp.party;
  const date = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  // r3 (Puja 01-12-2026 §1): period filter + Include / Exclude Laser.
  const filter = { party: party ?? null, from: date(sp.from), to: date(sp.to), laser: sp.laser === 'exclude' ? ('exclude' as const) : ('include' as const) };
  const [role, ai, pipeline, codes] = await Promise.all([currentRole(), readAiServiceStatus().catch(() => null), enquiryPipeline(filter), lostReasonCodes()]);
  const rows = pipeline.rows.map((r) => r.row);
  const pipeOf = new Map(pipeline.rows.map((r) => [r.id, r]));
  const isAdmin = isAdminRole(role);
  // Fix 31 (Puja 06-12-2026): approved offers not sent on top; Admin: same docket on two enquiries, Regret? batch list.
  const [notSent, dups, regret, autoSendOn] = await Promise.all([
    approvedNotSentList().catch(() => []),
    isAdmin ? docketDuplicateList().catch(() => []) : Promise.resolve([]),
    isAdmin ? regretList().catch(() => ({ days: 30, rows: [] })) : Promise.resolve({ days: 30, rows: [] }),
    offerAutoSendOn().catch(() => false),
  ]);
  const open = rows.filter((r) => !r.outcome && !r.ordered && !r.sentOn);
  const late = open.filter((r) => r.daysToDue !== null && r.daysToDue <= 2);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Enquiries</h1>
        <p className="text-xs text-slate-700">
          Read automatically from info@ceebuildcompany.com (n8n + Gemini, every 15 min). {rows.length} enquiries · {open.length} without an offer sent
          {late.length ? ` · ${late.length} due within 2 days` : ''}. Every enquiry must get an offer; the only other exit is a Regret approved by Puja.
        </p>
      </div>
      <AiServiceBanner status={ai} />
      <ApprovedNotSentPanel rows={notSent} isAdmin={isAdmin} autoSendOn={autoSendOn} />
      {isAdmin && <DocketDuplicatesPanel groups={dups} />}
      {isAdmin && <RegretBatchPanel rows={regret.rows} days={regret.days} codes={codes} />}
      {/* User 05-12-2026: log an enquiry by hand with its annexure; attach the annexure to any enquiry (items filled from it). */}
      {can(role, 'costing.edit') && <LogEnquiryForm isAdmin={isAdmin} />}
      <EnquiryPipelinePanel data={pipeline} party={party ?? null} money={can(role, 'money.view')} canEdit={can(role, 'costing.edit')} expandLaser={sp.expand === 'laser'} />
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1300px] border-collapse">
          <thead>
            <tr>
              <th className={th}>Received</th>
              <th className={th}>Party</th>
              <th className={th}>Subject</th>
              <th className={th}>Enquiry no.</th>
              <th className={th}>Due</th>
              <th className={th}>Docket</th>
              <th className={`${th} text-right`}>Items · BOM · costed</th>
              <th className={th}>Offer</th>
              <th className={th}>Stage</th>
              <th className={th} title="Date each step was reached (all items) and days spent in it">Steps (date · days)</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={11} className={`${td} py-6 text-center text-slate-700`}>No enquiry read yet. The n8n workflow &quot;Ceebuild – Read enquiry mails&quot; fills this list.</td>
              </tr>
            )}
            {rows.map((r) => {
              const urgent = !r.sentOn && !r.ordered && !r.outcome && r.daysToDue !== null && r.daysToDue <= 2;
              return (
                <tr key={r.id} className={urgent ? 'bg-rose-50' : ''}>
                  <td className={td}>{fmt(r.mailDate)}</td>
                  <td className={`${td} font-semibold`}>{r.partyName ?? '–'}</td>
                  <td className={td} title={r.sender ?? ''}>{r.subject ?? '–'}</td>
                  <td className={td}>{r.enquiryNo ?? '–'}</td>
                  <td className={`${td} ${urgent ? 'font-bold text-rose-800' : ''}`}>
                    {fmt(r.dueDate)}
                    {r.daysToDue !== null && !r.sentOn && !r.ordered ? ` (${r.daysToDue < 0 ? `${-r.daysToDue} d late` : `${r.daysToDue} d`})` : ''}
                  </td>
                  <td className={td}>
                    {r.docketId ? (
                      <Link className="text-blue-800 hover:underline" href={`/costing/docket/${r.docketId}`}>
                        {r.docketNo}
                      </Link>
                    ) : (
                      '–'
                    )}
                    {r.status === 'LINKED' && (
                      <span className="ml-1">
                        <Badge tone="slate">linked</Badge>
                      </span>
                    )}
                  </td>
                  <td className={`${td} text-right`}>
                    {r.items} · {r.bomReady} · {r.costed}
                  </td>
                  <td className={td}>
                    {r.sentOn ? `Sent ${fmt(r.sentOn)}` : r.quoted ? `Approved ${fmt(r.quoted)}` : r.draftTotal !== null ? `Draft Rs ${Math.round(r.draftTotal).toLocaleString('en-IN')}` : '–'}
                    {!r.sentOn && r.budgetary && <div className="text-[11px] text-amber-800">Budgetary – subject to drawing / BOM</div>}
                    {r.needs.length > 0 && <div className="text-[11px] text-rose-800" title={r.needs.join('; ')}>Needs: {r.needs.length} BOM / drawing</div>}
                  </td>
                  <td className={td}>
                    <Badge tone={r.ordered ? 'green' : r.sentOn ? 'blue' : urgent ? 'red' : 'amber'}>{r.stage}</Badge>
                    {pipeOf.get(r.id) && <div className="mt-0.5 text-[11px] text-slate-600">{PIPE_LABEL[pipeOf.get(r.id)!.pipe]}</div>}
                  </td>
                  <td className={`${td} whitespace-nowrap text-[11px]`}>
                    {STEPS.map((s) => (
                      <div key={s} className={r.steps[s] ? 'text-slate-800' : 'text-slate-400'}>
                        <span className="inline-block w-16 font-semibold">{STEP_LABEL[s]}</span> {r.steps[s] ? fmt(r.steps[s]) : '–'}
                        {r.stepDays[s] !== null && <span className={r.stepDays[s]! > 2 ? ' font-semibold text-amber-800' : ' text-slate-600'}> · {r.stepDays[s]} d</span>}
                      </div>
                    ))}
                  </td>
                  <td className={td}>
                    <Link className="mb-1 block text-[11px] text-blue-800 hover:underline" href={`/costing/enquiries/${r.id}/offer`}>
                      Draft offer
                    </Link>
                    {can(role, 'costing.edit') && pipeOf.get(r.id) && (
                      <EnquiryDriveButton intakeId={r.id} status={pipeOf.get(r.id)!.driveStatus} url={pipeOf.get(r.id)!.driveUrl} won={pipeOf.get(r.id)!.pipe === 'WON'} />
                    )}
                    {can(role, 'costing.edit') && <AttachAnnexureButton intakeId={r.id} items={r.items} />}
                    {isAdmin && <EnquiryActions id={r.id} status={r.status} outcome={r.outcome} codes={codes} />}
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
