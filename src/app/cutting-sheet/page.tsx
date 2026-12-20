import { pageRequires } from '@/lib/useCanEdit';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';
import { cuttingSheet } from '@/modules/production/server/cuttingSheet';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cutting plan – one sheet · Ceebuild' };

// One cutting plan sheet (Puja 20-12-2026): rebuilt from the cards every time it is opened, so it is the day's updated plan;
// a newly approved plan's cards join their section / bar group. Works order + mark only (in-house paper, no client names).
const cell = 'border border-black px-1 py-0.5 align-top';

export default async function Page() {
  await pageRequires('production.view');
  const { sections, cards, approvalPending } = await cuttingSheet();
  const now = new Date(Date.now() + 330 * 60_000);
  const stamp = `${now.toISOString().slice(8, 10)}-${now.toISOString().slice(5, 7)}-${now.toISOString().slice(0, 4)} ${now.toISOString().slice(11, 16)}`;
  return (
    <main className="mx-auto max-w-[1400px] bg-white p-3 text-[10px] text-black print:p-0">
      <style>{`@page { size: A4 landscape; margin: 7mm } @media print { .no-print { display: none } } .sec { break-inside: avoid-page }`}</style>
      <div className="no-print mb-2 flex justify-end gap-2">
        <span className="self-center text-[11px] text-slate-500">Print → Save as PDF (A4 landscape)</span>
        <PrintButton />
      </div>
      <div className="flex items-center justify-between gap-4 border-b-2 border-black pb-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" className="h-8" />
        <div className="text-center">
          <div className="text-sm font-bold">Ceebuild Company (P) Ltd.</div>
          <div className="text-[12px] font-bold">Cutting plan – all open cards (section / bar wise)</div>
        </div>
        <div className="text-right">
          As of {stamp}
          <br />
          {cards} card(s){approvalPending ? ` · ${approvalPending} approval pending` : ''}
        </div>
      </div>
      {!sections.length && <p className="mt-3">No open cutting card with a balance.</p>}
      {sections.map((s) => (
        <section key={s.sectionKey} className="sec mt-2">
          <div className="bg-slate-200 px-1 py-0.5 font-bold print:bg-slate-200">
            {s.section} – {s.barsLeft} bar(s) left · {s.balancePcs} pcs to cut
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cell}>Bar</th>
                <th className={cell}>Card · plan · date</th>
                <th className={cell}>Cutting pattern per bar</th>
                <th className={cell}>Bars left / planned</th>
                <th className={cell}>Order · mark · cut length · planned / cut / balance</th>
              </tr>
            </thead>
            <tbody>
              {s.bars.flatMap((b) =>
                b.cards.map((c, i) => (
                  <tr key={`${b.barType}-${b.barLengthMm}-${c.cardNo}`}>
                    {i === 0 && (
                      <td className={`${cell} font-semibold`} rowSpan={b.cards.length}>
                        {b.barLengthMm} mm
                        <br />
                        {b.barType}
                        <br />
                        {b.barsLeft} bar(s) · {b.balancePcs} pcs
                      </td>
                    )}
                    <td className={cell}>
                      {c.cardNo}
                      <br />
                      {c.planNo} · {c.cardDate.split('-').reverse().join('-')}
                      {!c.approved && <div className="font-semibold">approval pending</div>}
                    </td>
                    <td className={cell}>{c.pattern}</td>
                    <td className={`${cell} text-center`}>
                      {c.barsLeft} / {c.barsPlanned}
                    </td>
                    <td className={cell}>
                      {c.lines.map((l) => (
                        <div key={`${l.order}-${l.markNo}-${l.cutLengthMm}`}>
                          {l.order} · {l.markNo} · {l.cutLengthMm} mm · {l.planned} / {l.cut} / <b>{l.balance}</b>
                        </div>
                      ))}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </section>
      ))}
    </main>
  );
}
