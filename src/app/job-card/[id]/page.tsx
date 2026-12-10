import { notFound } from 'next/navigation';
import { jobCardPrint } from '@/modules/production/server/jobs';
import { code39Bars } from '@/lib/code39';
import { PrintButton } from './PrintButton';
import { markLabel } from '@/lib/assembly/partNo';
import { PartMark } from '@/modules/assembly/ui/PartMark';
import { orderMcHeader } from '@/modules/orders/server/mfgClearance';
import { BomChip } from '@/components/BomChip';
import { bomStatusFor } from '@/lib/bom/statusDb';
import { bomPrintText, type BomStatus } from '@/lib/bom/chip';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Job card · Ceebuild' };

/**
 * Printable factory job card (Puja 28-11-2026): one page, hand-fill columns, card no as barcode. Bar by bar with the
 * PO + mark and the next step (hole count / dia) against every cut; a combined card prints every job's own pattern
 * and bars (Puja 10-12-2026).
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const c = await jobCardPrint(n).catch(() => null);
  if (!c) notFound();
  const bom = await bomStatusFor(c.orders.map((o) => o.id)).catch(() => new Map<number, BomStatus>());
  const bc = code39Bars(c.cardNo);
  const cell = 'border border-black px-1.5 py-1 align-top';
  return (
    <main className="mx-auto max-w-[1100px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{'@page { size: A4 landscape; margin: 8mm } @media print { .no-print { display: none } }'}</style>
      <div className="no-print mb-2 flex justify-end">
        <PrintButton />
      </div>
      <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <div>
          <div className="text-lg font-bold">CEEBUILD – FACTORY JOB CARD</div>
          <div>
            PO <b>{c.poNumber}</b> · {c.client ?? ''} · Job {c.jobNo}
          </div>
          <div className="font-bold">{await orderMcHeader({ poNumbers: c.orders.map((o) => o.poNumber) })}</div>
          {/* Puja 10-12-2026: BOM of the order(s) right after the MC line – text in print, the link on screen only. */}
          {c.orders.map((o) => {
            const s = bom.get(o.id);
            if (!s) return null;
            const po = c.orders.length > 1 ? o.poNumber : null;
            return (
              <div key={`bom-${o.id}`}>
                <span className="hidden print:inline">{bomPrintText(s, { po })}</span>
                <span className="no-print">
                  <BomChip orderId={o.id} status={s} po={po} />
                </span>
              </div>
            );
          })}
          {c.orders.length > 1 && <div className="font-bold">COMBINED CARD – {c.section} @ {c.barLengthMm} mm for {c.orders.length} orders (each piece tagged with its PO and mark)</div>}
          {c.orders.map((o) => (
            <div key={o.poNumber}>
              {o.poNumber}: {o.client ?? '–'}{o.projectRef ? ` (${o.projectRef})` : ''}{o.state ? ` · ${o.state}` : ''}
            </div>
          ))}
          <div>
            State <b>{c.state ?? 'State missing'}</b> · Project ref. <b>{c.projectRef ?? 'Project ref. missing'}</b>
          </div>
          <div>
            Started {new Date(c.startedAt).toLocaleString('en-IN')} by {c.startedBy ?? '–'} · Machine {c.machineCode ?? '________'} · Status {c.status === 'IN_PROGRESS' ? 'In progress' : 'Closed'}
          </div>
        </div>
        <div className="text-center">
          <svg width={bc.width * 1.6} height="46" viewBox={`0 0 ${bc.width} 46`} preserveAspectRatio="none" aria-label={`Barcode ${c.cardNo}`}>
            {bc.bars.map((b, i) => (
              <rect key={i} x={b.x} y={0} width={b.w} height={46} fill="#000" />
            ))}
          </svg>
          <div className="text-base font-bold tracking-widest">{c.cardNo}</div>
        </div>
      </div>

      {c.qaFlags.length > 0 && (
        <div className="mt-2 border-2 border-black bg-yellow-200 px-2 py-1 text-sm font-bold">
          {c.qaFlags.map((f) => (
            <div key={f}>⚠ {f}</div>
          ))}
          <div className="text-[10px] font-normal">Production may go on. Keep the pieces identified: they are not offered for inspection until the NABL report (QAP 1.2) is uploaded.</div>
        </div>
      )}
      {/* Every job portion with its own pattern and bars (a combined card has one per order / job, Puja 10-12-2026). */}
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr className="bg-gray-100">
            {['Job / PO', 'Bars to pull', 'Cutting pattern / bar', 'Remnant / scrap'].map((h) => (
              <th key={h} className={`${cell} text-left`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.jobs.map((j) => (
            <tr key={j.cardNo}>
              <td className={cell}>
                <b>{j.jobNo}</b> · PO {j.poNumber}
                {c.jobs.length > 1 && <div>card {j.cardNo}</div>}
              </td>
              <td className={cell}>
                {j.source} · {c.section} · <b>{j.barLengthMm} mm × {j.bars} nos</b>
                {j.location ? ` · location ${j.location}` : ''}
              </td>
              <td className={cell}>
                <b>{j.pattern.join(' + ') || '–'}</b> · {j.cutsPerBar} cut(s)/bar = {j.cutsPerBar * j.bars} cuts · {j.cutMethod}
              </td>
              <td className={cell}>{j.remnantMm >= 300 ? `Return ${j.remnantMm} mm × ${j.bars} to store` : `Scrap ${j.scrapMm} mm per bar`}</td>
            </tr>
          ))}
          {c.jobs.length > 1 && (
            <tr>
              <td className={cell} colSpan={4}>
                <b>Total bars to pull: {c.bars}</b> ({c.jobs.map((j) => `${j.jobNo} ${j.bars}`).join(' + ')})
              </td>
            </tr>
          )}
          <tr>
            <td className={cell}><b>Sequence</b></td>
            <td className={cell} colSpan={3}>As per drawing: cutting → holes → notch / bend → weld → numbering (next step of every cut below)</td>
          </tr>
        </tbody>
      </table>

      {/* Bar by bar: every cut with its PO + mark and the next step after cutting (hole count / dia from the records). */}
      <div className="mt-2 border border-black px-2 py-1">
        <div className="font-bold">Bar by bar – cut length × pcs per bar [PO mark] → next step after cutting</div>
        {c.jobs.map((j) => (
          <div key={j.cardNo} className="mt-1">
            {c.jobs.length > 1 && (
              <div className="font-semibold">
                {j.jobNo} · PO {j.poNumber} · {j.bars} bar(s)
              </div>
            )}
            {j.barGroups.map((g) => (
              <div key={g.firstBar} className="ml-2 break-inside-avoid">
                <b>{g.head}</b>
                {g.cuts.length === 0 && <span> – no cut pattern recorded</span>}
                {g.cuts.map((x, k) => (
                  <div key={k} className="ml-4">
                    {x.lengthMm} × {x.qty} {x.tag}
                    {x.next && <b> → {x.next}</b>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>

      {c.partCodes.length > 0 && (
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['Part code (cut / punch / drill / bend as one setup)', 'Length', 'Pcs', 'Mark / PO split (stamp each piece with its mark no.)'].map((h) => (
                <th key={h} className={`${cell} text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.partCodes.map((p) => (
              <tr key={p.code}>
                <td className={cell}><b>{p.code}</b></td>
                <td className={cell}>{p.lengthMm}</td>
                <td className={cell}>{p.pieces}</td>
                <td className={cell}>{p.split.map((s) => `${markLabel(s.markNo, s.partNo)} × ${s.pieces} (PO ${s.poNumber})`).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr className="bg-gray-100">
            {['PO / mark / drawing (rev)', 'Member', 'Length', 'Pcs', 'Step (from drawing)', 'Per pc', 'Total', 'Done qty', 'Date / shift', 'Operator', 'Sign'].map((h) => (
              <th key={h} className={`${cell} text-left`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.lines.flatMap((l) =>
            l.steps.map((s, i) => (
              <tr key={`${l.cardNo}-${l.markNo}-${s.key}`}>
                {i === 0 && (
                  <>
                    <td className={cell} rowSpan={l.steps.length}>
                      <div>{l.poNumber}</div>
                      <b><PartMark markNo={l.markNo} partNo={l.partNo} /></b>
                      {l.partCode && <div>Part code <b>{l.partCode}</b></div>}
                      <div>{l.drawingNo ?? '–'} {l.drawingRev ? `rev ${l.drawingRev}` : ''}</div>
                      <div className="no-print">
                        {l.partDrawingId && <a className="text-blue-700 underline" href={`/api/generated-drawings/${l.partDrawingId}`}>part drg</a>}{' '}
                        {l.assemblyDrawingId && <a className="text-blue-700 underline" href={`/api/generated-drawings/${l.assemblyDrawingId}`}>assembly drg</a>}
                      </div>
                      {/* Approved drawing next to the part drawing (Puja 10-12-2026): latest revision, older ones superseded. */}
                      {l.approved && (
                        <div className={l.approved.state === 'MISSING' ? 'font-bold text-red-700' : l.approved.state === 'LETTER' ? 'text-amber-700' : ''}>
                          {l.approved.href ? <a className="underline" href={l.approved.href}>{l.approved.label}</a> : l.approved.label}
                          {l.approved.state !== 'AVAILABLE' && <span className="no-print"> – <a className="underline" href={l.approved.uploadHref}>upload</a></span>}
                          {l.approved.superseded.map((s) => <span key={s.revision} className="no-print text-[9px] text-gray-500"> <a href={s.href}>r{s.revision} Superseded</a></span>)}
                          {l.approved.toConfirm.map((f) => <div key={f.href} className="text-amber-700"><a className="underline" href={f.href}>Approved drawing (to confirm) – {f.fileName}</a>{f.orderLevel ? ' (order-level, to confirm)' : ''}</div>)}
                        </div>
                      )}
                      {l.holdReason && <div className="font-bold">HOLD: {l.holdReason}</div>}
                    </td>
                    <td className={cell} rowSpan={l.steps.length}>{l.memberName}</td>
                    <td className={cell} rowSpan={l.steps.length}>{l.lengthMm}</td>
                    <td className={cell} rowSpan={l.steps.length}>{l.pieces}</td>
                  </>
                )}
                <td className={cell}>{s.label}</td>
                <td className={cell}>{s.key === 'CUT' ? '–' : s.perPiece}</td>
                <td className={cell}>{s.key === 'CUT' ? l.pieces : s.perPiece * l.pieces}</td>
                <td className={`${cell} w-16`}></td>
                <td className={`${cell} w-20`}></td>
                <td className={`${cell} w-20`}></td>
                <td className={`${cell} w-14`}></td>
              </tr>
            )),
          )}
        </tbody>
      </table>
      <p className="mt-2">Book this card in the app (Production → job card {c.cardNo}). Remnants returned: ______ nos · Bars pulled: ______ · Supervisor: ____________</p>
    </main>
  );
}
