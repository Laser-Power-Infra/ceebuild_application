import { isAdminRole } from '@/lib/auth/session';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { offerHsn } from '@/lib/po/hsn';
import { FINISH_LABEL, FINISH_NOT_SPECIFIED, isFinish } from '@/lib/finish';
import type { AutoCostResult } from '@/modules/enquiry/server/autoCost';
import { NOT_COSTED_BOM_REQUIRED } from '@/lib/offerBom';
import { card, td, th } from '@/modules/costing/ui/shared';
import { offerGuidance } from '@/modules/growth/server/intel';
import { OfferGuidancePanel } from '@/modules/growth/ui/OfferGuidancePanel';
import { enquiryDrawingOptions } from '@/modules/itemMaster/server/enquiryOptions';
import { EnquiryOptionsPanel } from '@/modules/itemMaster/ui/EnquiryOptionsPanel';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { RegretAction } from '@/modules/enquiry/ui/EnquiryActions';
import { offerWording } from '@/modules/offer/server/approvalWording';
import { fillTemplate } from '@/lib/offer/wording';

export const metadata = { title: 'Draft offer · Ceebuild' };
export const dynamic = 'force-dynamic';

const inr = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? '–' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : '–');

/**
 * Rev 2 §2 E5: draft offer made the same day from the enquiry (draft prices: approved drawing costing,
 * else last quoted = ESTIMATE). For Puja's approval only – no Quotation No. is printed and nothing is
 * sent from here. After approval the prices are applied on the costing page and the normal offer PDF
 * is used.
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const r = await prisma.enquiryIntake.findUnique({ where: { id: n } });
  if (!r) notFound();
  const e = (r.extracted ?? {}) as { party?: string; contactName?: string; contactEmail?: string; project?: string; utility?: string; deliveryLocation?: string; enquiryNo?: string; enquiryDate?: string; terms?: string; notes?: string[] };
  const ac = (r.autoCost ?? null) as AutoCostResult | null;
  const items = r.docketNo ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: r.docketNo }, orderBy: { id: 'asc' } }) : [];
  // Pricing intelligence (Puja 01-12-2026, 7D): last 3 similar quotes + latest L1 per item – guidance only.
  const guidance = await offerGuidance(r.docketId, items.map((i) => i.itemNameParty || i.ourItemName || '').filter(Boolean)).catch(() => []);
  // Pre-approved drawing options per item (r3, Puja 01-12-2026 §6).
  const [options, role, wording] = await Promise.all([enquiryDrawingOptions(n).catch(() => null), currentRole(), offerWording()]);
  // r4: lines flagged (mandatory utility, no pre-approved drawing) or chosen "subject to approval" print the clause.
  const staItems = (options?.items ?? []).filter((it) => it.choice?.choice === 'SUBJECT_TO_APPROVAL' || (it.flag && !it.choice));
  const regretItems = (options?.items ?? []).filter((it) => it.choice?.choice === 'REGRET' || (it.flag && !it.choice));
  const utilityName = options?.utility ?? e.utility ?? null;
  const staClause = fillTemplate(wording.lineClause, { utility: utilityName });
  const regretSuggest = regretItems.length
    ? `${utilityName ?? 'The utility'} requires its own approved drawing and we do not have an approved drawing for ${regretItems.map((it) => it.name ?? 'the item').join(', ')}`
    : '';
  const line = (itemId: number) => ac?.lines.find((l) => l.itemId === itemId);
  const assumptions = [
    ...(ac?.lines ?? []).filter((l) => l.basis !== 'APPROVED_DRAWING' || !l.ok).map((l) => `${l.description ?? 'Item'}: ${l.note}`),
    'Rates in the Costing Master marked ESTIMATE (steel, galvanising, freight) are the latest available values and will be confirmed before the offer is sent.',
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
        DRAFT – for approval only. {ac?.budgetary ? 'Budgetary offer – subject to drawing / BOM. ' : ''}No Quotation No. until approved; nothing is sent from this page.
      </div>
      <section className={card}>
        <h1 className="text-lg font-semibold text-slate-900">Draft offer – {e.party ?? r.partyName ?? 'party'}</h1>
        <div className="mt-2 grid grid-cols-1 gap-1 text-[13px] text-slate-800 sm:grid-cols-2">
          <div>Enquiry: {e.enquiryNo ?? '–'} {e.enquiryDate ? `dt ${e.enquiryDate}` : ''}</div>
          <div>Received: {fmt(r.mailDate)} · Due: {fmt(r.dueDate)}</div>
          <div>Project / utility: {[e.project, e.utility].filter(Boolean).join(' · ') || '–'}</div>
          <div>Delivery: {e.deliveryLocation ?? '–'}</div>
          <div>Kind attn.: {[e.contactName, e.contactEmail].filter(Boolean).join(' · ') || '–'}</div>
          <div>Docket: {r.docketNo ?? 'not created (backlog)'}</div>
          <div className="sm:col-span-2">Subject: {r.subject ?? '–'}</div>
        </div>
      </section>
      {(staItems.length > 0 || r.outcome === 'REGRET' || isAdminRole(role)) && (
        <section className={`${card} text-[13px]`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Subject to approval / regret</h2>
            {isAdminRole(role) ? <RegretAction id={n} outcome={r.outcome} suggest={regretSuggest} /> : r.outcome === 'REGRET' ? <RegretAction id={n} outcome="REGRET" suggest="" /> : null}
          </div>
          {staItems.length > 0 ? (
            <p className="mt-1 text-slate-800">
              The offer prints <b className="text-rose-700">&quot;{staClause}&quot;</b> on {staItems.map((it) => it.name ?? `item ${it.itemId}`).join(', ')} and adds the term &quot;{wording.termLabel.replace(/\s*:\s*$/, '')}&quot;. Wording: Admin &gt; Settings (OFFER_STA_*, REGRET_LETTER_*).
            </p>
          ) : (
            <p className="mt-1 text-slate-600">No line is subject to approval. Regret closes the enquiry with the reason (edit log) and gives a regret letter PDF to send by hand – nothing is mailed.</p>
          )}
          {r.outcome === 'REGRET' && <p className="mt-1 text-slate-700">Regretted: {r.outcomeNote ?? '–'}</p>}
        </section>
      )}
      {options && <EnquiryOptionsPanel intakeId={n} data={options} canEdit={can(role, 'costing.edit')} money={can(role, 'money.view')} />}
      <section className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              <th className={th}>#</th>
              <th className={th}>Item (as per enquiry)</th>
              <th className={th}>HSN</th>
              <th className={`${th} text-right`}>Qty</th>
              <th className={`${th} text-right`}>Rate (Rs, before GST)</th>
              <th className={`${th} text-right`}>Amount (Rs)</th>
              <th className={th}>Basis</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => {
              const l = line(it.id);
              return (
                <tr key={it.id} className={l?.basis === 'NONE' ? 'bg-rose-50' : l?.basis === 'LAST_QUOTED' ? 'bg-amber-50' : ''}>
                  <td className={td}>{i + 1}</td>
                  <td className={td}>
                    {it.itemNameParty ?? '–'}
                    <div className={`text-[11px] font-semibold ${isFinish(it.finish) ? 'text-slate-700' : 'text-rose-700'}`}>
                      {isFinish(it.finish) ? `Finish: ${FINISH_LABEL[it.finish]}` : FINISH_NOT_SPECIFIED}
                    </div>
                  </td>
                  <td className={td}>{offerHsn(it)}</td>
                  <td className={`${td} text-right`}>{it.qty ?? '–'} {it.uom ?? ''}</td>
                  <td className={`${td} text-right`}>
                    {l?.basis === 'LAST_QUOTED' ? (
                      <>
                        <span className="font-semibold text-rose-700">{NOT_COSTED_BOM_REQUIRED}</span>
                        {l.rate ? <div className="text-[11px] italic text-slate-400">ref {inr(l.rate)} {l.rateUnit?.replace(/^Rs/, '') ?? ''} (estimate)</div> : null}
                      </>
                    ) : l?.rate ? (
                      `${inr(l.rate)} ${l.rateUnit === 'Rs/kg' ? '/kg' : '/set'}`
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={`${td} text-right`}>{l?.basis === 'LAST_QUOTED' ? '–' : inr(l?.total ?? null, 0)}</td>
                  <td className={`${td} text-[12px]`}>{l ? (l.basis === 'AS_PER_IS' ? `BOM as per IS (no spec attached): ${(l.isStandards ?? []).join('; ')}` : l.basis === 'APPROVED_DRAWING' ? `Approved drawing ${l.drawing ?? ''}` : l.basis === 'LAST_QUOTED' ? `${NOT_COSTED_BOM_REQUIRED} (estimate only)` : 'Needs BOM / drawing') : 'Not costed yet'}</td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className={`${td} py-6 text-center text-slate-700`}>No items yet{r.docketNo ? '' : ' – approve the enquiry to create its docket'}.</td>
              </tr>
            )}
          </tbody>
          {ac?.total !== null && ac?.total !== undefined && (
            <tfoot>
              <tr>
                <td colSpan={5} className={`${td} font-bold`}>Total of priced lines (before GST)</td>
                <td className={`${td} text-right font-bold`}>{inr(ac.total, 0)}</td>
                <td className={td} />
              </tr>
            </tfoot>
          )}
        </table>
      </section>
      <section className={card}>
        <h2 className="text-sm font-semibold">Terms asked</h2>
        <p className="mt-1 text-[13px] text-slate-800">{e.terms ?? '–'}</p>
        <h2 className="mt-3 text-sm font-semibold">Assumptions</h2>
        <ul className="mt-1 list-disc pl-5 text-[13px] text-slate-800">
          {assumptions.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
        {(ac?.needs.length ?? 0) > 0 && (
          <>
            <h2 className="mt-3 text-sm font-semibold">Needed from the party</h2>
            <ul className="mt-1 list-disc pl-5 text-[13px] text-rose-800">
              {ac!.needs.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </>
        )}
        {(e.notes ?? []).length > 0 && (
          <>
            <h2 className="mt-3 text-sm font-semibold">Notes from the enquiry</h2>
            <ul className="mt-1 list-disc pl-5 text-[13px] text-slate-800">
              {e.notes!.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </>
        )}
      </section>
      <OfferGuidancePanel rows={guidance} />
    </div>
  );
}
