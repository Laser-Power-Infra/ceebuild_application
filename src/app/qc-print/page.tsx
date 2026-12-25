import { pageRequires } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { itcStatus } from '@/modules/stores/server/inward';
import { qcOverview } from '@/modules/satya/server/qc';
import { CalibratedInstrumentsBlock } from '@/modules/factory/ui/CalibratedInstrumentsBlock';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';
import { formatPrintData } from '@/modules/qap/server/params';
import { limitLabel, linesOfFormat } from '@/lib/qa/qapParams';
import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
import { worksOrderNo } from '@/lib/orders/worksOrder';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'QC print · Ceebuild' };

// QC tab prints (template SAT-04 "prints"), printable pages → browser "Save as PDF":
//   /qc-print?kind=itr&order=<id>   Internal Test Report (incl. chemical) – internal, flags shown
//   /qc-print?kind=itc&order=<id>   Client Internal TC – only when every heat of the order is IS-conforming; flags never printed
//   /qc-print?kind=f13&order=<id>   F-13 inspection report page – filled from internal data, only verified (checked) lines
//   /qc-print?kind=fmt&code=F-02&order=<id>[&lotType=FAB_LOT&lotId=<id>][&blank=1]
//                                   QAP formats F-01..F-10 (Puja's Rev 3 numbering) printed from the QAP-line
//                                   records; blank=1 (order optional) = empty rows for the shop floor
// Brand on every print: "Ceebuild Company (P) Ltd." only.

const KINDS = { itr: 'Internal Test Report', itc: 'Internal Test Certificate', f13: 'F-13 Inspection report' } as const;
type Kind = keyof typeof KINDS;
const cell = 'border border-black px-1.5 py-1 align-top';

type Sp = { kind?: string; order?: string; code?: string; blank?: string; lotType?: string; lotId?: string };

export default async function Page({ searchParams }: { searchParams: Promise<Sp> }) {
  await pageRequires('production.view');
  const sp = await searchParams;
  if (sp.kind === 'fmt') return <FormatPrint sp={sp} />;
  const kind = (sp.kind && sp.kind in KINDS ? sp.kind : 'itr') as Kind;
  const orderId = Number(sp.order) || 0;
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, project: true } }) : null;
  if (!order) return <Sheet title={KINDS[kind]} sub="">Pick an order on the QC tab first.</Sheet>;
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  // Rule 241 (Puja 11-12-2026): the Internal Test Report is an in-house QC paper – works order no. only. The client
  // internal TC and the F-13 inspection report go to the client (inspection stage) and keep PO / client / project.
  const internal = kind === 'itr';
  const ref = internal ? worksOrderNo(order.id) : order.poNumber; // party-ok: client documents (ITC / F-13) keep the PO
  const head = internal ? (
    <table className="mt-2 w-full border-collapse">
      <tbody>
        <tr>
          <td className={cell}><b>Works order</b> {worksOrderNo(order.id)}</td>
          <td className={cell}><b>Date</b> {today}</td>
        </tr>
      </tbody>
    </table>
  ) : (
    <table className="mt-2 w-full border-collapse">
      <tbody>
        <tr>
          <td className={cell} /* party-ok: client document */><b>PO</b> {order.poNumber}</td>
          <td className={cell} /* party-ok: client document */><b>Client</b> {order.client ?? ''}</td>
          <td className={cell} /* party-ok: client document */><b>Project</b> {order.project ?? ''}</td>
          <td className={cell}><b>Date</b> {today}</td>
        </tr>
      </tbody>
    </table>
  );

  if (kind === 'itc') {
    const itc = await itcStatus(orderId);
    if (!itc.allowed)
      return (
        <Sheet title={KINDS.itc} sub={ref}>
          {head}
          <p className="mt-4 text-sm font-bold">Client internal TC cannot be printed for this order: {itc.reason}</p>
        </Sheet>
      );
  }

  const data = await qcOverview(orderId);
  // Lab results of the weekly lots (user 05-12-2026): Pass results only; untested lots = "Test pending" (not final).
  const lab = kind === 'f13' ? null : await (await import('@/modules/qa/server/labLots')).itcLabFeed(orderId).catch(() => null);
  // Client documents (ITC, F-13): IS-conforming / verified lines only; never internal flags.
  const lots = kind === 'itr' ? data.lots : data.lots.filter((l) => l.status === 'Clear');
  const checks = kind === 'f13' ? data.summary.filter((s) => s.checked > 0) : data.summary;

  return (
    <Sheet title={KINDS[kind]} sub={`${ref} · ${today}`}>
      {head}
      {lab && lab.pendingMarks.length > 0 && kind === 'itc' && (
        <p className="mt-3 border border-black p-2 text-sm font-bold">DRAFT – not a final TC: test pending for mark(s) {lab.pendingMarks.join(', ')}.</p>
      )}
      {lab && lab.rows.length > 0 && (
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['Test', 'Lot no.', 'Section', 'Heat', 'Marks (pcs)', 'Values', 'Test date', 'Tested by', 'Source'].map((h) => (
                <th key={h} className={`${cell} text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lab.rows.map((r, n) => (
              <tr key={n}>
                <td className={cell}>{r.kind === 'CHEM' ? 'Chemical' : 'Mechanical'}</td>
                <td className={cell}>{r.lotNo}</td>
                <td className={cell}>{r.section}</td>
                <td className={cell}>{r.heat ?? ''}</td>
                <td className={cell}>{r.marks}</td>
                <td className={cell}>{r.values}</td>
                <td className={cell}>{r.date ?? ''}</td>
                <td className={cell}>{r.by ?? ''}</td>
                <td className={cell}>{r.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {kind !== 'f13' && (
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['RM lot', 'Heat no.', 'TC route', 'Grade', 'Chemical %', 'Mechanical', 'Weight (actual kg/m vs std)', ...(kind === 'itr' ? ['Status (internal)'] : [])].map((h) => (
                <th key={h} className={`${cell} text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => (
              <tr key={l.key}>
                <td className={cell}>{l.lot}</td>
                <td className={cell}>{l.heatNo ?? ''}</td>
                <td className={cell}>{l.tcRoute}</td>
                <td className={cell}>{l.grade}</td>
                <td className={cell}>{l.chemical}</td>
                <td className={cell}>{l.mechanical}</td>
                <td className={cell}>{l.weight}</td>
                {kind === 'itr' && <td className={cell}>{l.status}</td>}
              </tr>
            ))}
            {!lots.length && (
              <tr>
                <td className={cell} colSpan={7}>No RM lot with test data.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {kind === 'f13' && <MarkTable orderId={orderId} />}
      {(kind === 'itr' || (kind === 'f13' && checks.length > 0)) && (
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['Item / lot', 'Check', 'Samples required', 'Checked', 'Pass', ...(kind === 'itr' ? ['NCR', 'Flag'] : [])].map((h) => (
                <th key={h} className={`${cell} text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {checks.map((s) => (
              <tr key={s.key}>
                <td className={cell}>{s.item}</td>
                <td className={cell}>{s.stage}</td>
                <td className={cell}>{s.required}</td>
                <td className={cell}>{s.checked}</td>
                <td className={cell}>{s.pass}</td>
                {kind === 'itr' && <td className={cell}>{s.ncr || ''}</td>}
                {kind === 'itr' && <td className={cell}>{s.flags || ''}</td>}
              </tr>
            ))}
            {!checks.length && (
              <tr>
                <td className={cell} colSpan={7}>No checks recorded.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <CalibratedInstrumentsBlock onDate={today} />
      <div className="mt-8 grid grid-cols-2 gap-8 text-[11px]">
        <div className="border-t border-black pt-1">For Ceebuild Company (P) Ltd. – QC</div>
        <div className="border-t border-black pt-1">{kind === 'f13' ? 'Inspector (confirmed)' : 'Authorised signatory'}</div>
      </div>
    </Sheet>
  );
}

/**
 * F-13 mark-wise part (Puja 25-12-2026, 33 sets OZ26D08-001): size and qty as per the approved drawing / BOM, pieces passed
 * in our own check; the inspector's columns are blank – filled by hand at the inspection, never by the app.
 */
async function MarkTable({ orderId }: { orderId: number }) {
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const { reportGate } = await import('@/lib/inspection/reportRows');
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const pieces = u ? await prisma.bomPiece.findMany({ where: { uploadId: u.id, scopeRemoved: false, supplyHold: false }, orderBy: { rowNo: 'asc' }, select: { id: true, markNo: true, description: true, section: true, lengthMm: true, totalQty: true, raw: true } }) : [];
  const v = await (await import('@/modules/inspection/server/calls')).getOrderInspection(orderId);
  const key = (m: string | null) => String(m ?? '').trim().toUpperCase();
  const bought = new Set(pieces.filter((p) => isNotFabricated(p.raw)).map((p) => key(p.markNo)));
  const ready = new Map(v.marks.map((m) => [m.markNo, m.ready]));
  const gate = reportGate(v.marks.map((m) => ({ markNo: m.markNo, bomQty: m.bomQty, ready: m.ready, bought: bought.has(m.markNo) || !!m.saleItem })));
  const waiting = gate.pending.map((p) => `${p.markNo} ${p.ready}/${p.bomQty}`).join(', ');
  if (!pieces.length) return <p className="mt-3 font-semibold text-red-700">No BOM on this order: no inspection report.</p>;
  if (gate.blocked)
    return (
      <p className="mt-3 font-semibold text-red-700">
        Inspection report not made: production entry / internal check is not complete for any mark of this order (rule 364). Ready / order qty: {waiting}
      </p>
    );
  const drawings = await prisma.drawingFile.findMany({ where: { orderId, kind: 'APPROVED', status: 'CURRENT' }, select: { drawingNo: true, revision: true }, distinct: ['drawingNo', 'revision'] });
  const rows = pieces.filter((p) => gate.show.has(key(p.markNo)));
  const blank = (n: number) => Array.from({ length: n }, (_, i) => <td key={i} className={cell} />);
  return (
    <>
      {waiting && <p className="mt-2 font-semibold text-amber-700 print:hidden">Not on the report yet or short (ready / order qty): {waiting}</p>}
      <p className="mt-2"><b>Approved drawing</b> {drawings.map((d) => `${d.drawingNo} Rev ${d.revision}`).join(', ') || '–'}</p>
      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr className="bg-gray-100">
            {['Sl', 'Mark', 'Description', 'Section', 'Length mm (drawing)', 'Order qty', 'Ready, passed in our check', 'Length found', 'Coating found', 'Qty accepted', 'Remarks'].map((h) => (
              <th key={h} className={`${cell} text-left`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => (
            <tr key={p.id}>
              <td className={cell}>{i + 1}</td>
              <td className={cell}>{p.markNo ?? ''}</td>
              <td className={cell}>{p.description ?? ''}</td>
              <td className={cell}>{p.section ?? ''}</td>
              <td className={cell}>{p.lengthMm || ''}</td>
              <td className={cell}>{p.totalQty === null ? '' : String(Number(p.totalQty))}</td>
              <td className={cell}>{bought.has(key(p.markNo)) ? '' : (ready.get(key(p.markNo)) ?? '')}</td>
              {blank(4)}
            </tr>
          ))}
        </tbody>
      </table>
      <table className="mt-3 w-full border-collapse">
        <thead>
          <tr className="bg-gray-100">
            {['Check at inspection', 'Samples', 'Required (GTP / MQP)', 'Found', 'Result'].map((h) => <th key={h} className={`${cell} text-left`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {['Visual and workmanship', 'Dimensions and hole positions', 'Zinc coating mass / thickness', 'Zinc coating uniformity', 'Zinc coating adhesion', 'Mechanical and chemical, mill TC no.', 'Marking on pieces'].map((c) => (
            <tr key={c}><td className={cell}>{c}</td>{blank(4)}</tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ------------------------------------------------------------------ QAP formats F-01..F-10

async function FormatPrint({ sp }: { sp: Sp }) {
  const code = /^F-\d{2}$/.test(sp.code ?? '') ? sp.code! : 'F-01';
  const blank = sp.blank === '1';
  const orderId = Number(sp.order) || 0;
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, project: true } }) : null;
  const lotId = Number(sp.lotId) || null;
  const lotType = sp.lotType && sp.lotType in LOT_TYPE_LABEL ? sp.lotType : null;
  const d = await formatPrintData({ orderId: order?.id ?? null, code, lotType, lotId, blank });
  if (!d) return <Sheet title={code} sub="" landscape>No QAP template is loaded.</Sheet>;
  const fmt = d.formats.find((f) => f.code === code);
  const title = `${code} · ${fmt?.title ?? ''}`;
  const lotLabel = lotType ? `${LOT_TYPE_LABEL[lotType as QaLotType]}${lotId ? ` #${lotId}` : ''}` : blank ? '' : 'All lots';
  const qapRef = d.isMaster && order ? '' : `${d.set.qapNo} / ${d.set.rev}`;
  // Rule 241 (Puja 11-12-2026): a blank format (blank=1) is the shop-floor sheet – works order no. only; a filled format is
  // the order's QA record (witnessed by the purchaser / TPI, goes into the client dossier) and keeps PO / client / project.
  const head = (
    <table className="mt-2 w-full border-collapse">
      <tbody>
        <tr>
          {blank ? (
            <td className={cell} colSpan={3}><b>Works order</b> {order ? worksOrderNo(order.id) : ''}</td>
          ) : (
            <>
              <td className={cell} /* party-ok: QA record for the client dossier */><b>Order / PO</b> {order?.poNumber ?? ''}</td>
              <td className={cell} /* party-ok: QA record for the client dossier */><b>Client</b> {order?.client ?? ''}</td>
              <td className={cell} /* party-ok: QA record for the client dossier */><b>Project</b> {order?.project ?? ''}</td>
            </>
          )}
          <td className={cell}><b>QAP no. / Rev.</b> {qapRef}</td>
        </tr>
        <tr>
          <td className={cell}><b>Lot</b> {lotLabel}</td>
          <td className={cell}><b>Date</b></td>
          <td className={cell}><b>Inspector</b></td>
          <td className={cell}><b>Witness (Purchaser / TPI)</b></td>
        </tr>
      </tbody>
    </table>
  );
  const signatures = (
    <div className="mt-8 grid grid-cols-3 gap-8 text-[11px]">
      <div className="border-t border-black pt-1">Inspected by – Ceebuild QC</div>
      <div className="border-t border-black pt-1">Reviewed by – Ceebuild QA</div>
      <div className="border-t border-black pt-1">Witnessed by – Purchaser / TPI</div>
    </div>
  );
  const empty = (n: number, cols: number) =>
    Array.from({ length: n }, (_, i) => (
      <tr key={`b${i}`}>
        {Array.from({ length: cols }, (_, j) => (
          <td key={j} className={`${cell} h-6`} />
        ))}
      </tr>
    ));
  const day = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : '');

  if (code === 'F-09') {
    const inst = blank ? [] : await prisma.qaInstrument.findMany({ where: { active: true }, orderBy: { instrumentNo: 'asc' } });
    const cols = ['Instrument ID', 'Name / type / range / least count', 'Calibration certificate', 'Calibrated on', 'Due on', 'Agency (NABL)'];
    return (
      <Sheet title={title} sub={d.set.qapNo} landscape>
        {head}
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">{cols.map((h) => <th key={h} className={`${cell} text-left`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {inst.map((i) => (
              <tr key={i.id}>
                <td className={cell}>{i.instrumentNo}</td>
                <td className={cell}>{[i.name, i.rangeText, i.leastCount].filter(Boolean).join(' · ')}</td>
                <td className={cell}>{i.certName ?? ''}</td>
                <td className={cell}>{day(i.calibrationDate)}</td>
                <td className={cell}>{day(i.dueDate)}</td>
                <td className={cell}>{i.agency ?? ''}</td>
              </tr>
            ))}
            {blank && empty(d.blankRows, cols.length)}
          </tbody>
        </table>
        {signatures}
      </Sheet>
    );
  }

  if (code === 'F-10') {
    const ncrs = blank || !order ? [] : await prisma.qaNcr.findMany({ where: { orderId: order.id, status: { not: 'VOID' } }, orderBy: { raisedDate: 'asc' } });
    const cols = ['NCR no.', 'Date', 'QAP clause / stage', 'Lot / mark', 'Non-conformance', 'Disposition', 'Concession by', 'Root cause / corrective action', 'Closed'];
    return (
      <Sheet title={title} sub={d.set.qapNo} landscape>
        {head}
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">{cols.map((h) => <th key={h} className={`${cell} text-left`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {ncrs.map((n) => (
              <tr key={n.id}>
                <td className={cell}>{n.ncrNo}</td>
                <td className={cell}>{day(n.raisedDate)}</td>
                <td className={cell}>{n.stage ?? n.checkCodes ?? ''}</td>
                <td className={cell}>{n.lotLabel ?? ''}{n.markNo ? ` · ${n.markNo}` : ''}</td>
                <td className={cell}>{n.defect}</td>
                <td className={cell}>{n.disposition ?? ''}</td>
                <td className={cell}>{n.dispositionApprovedBy ?? ''}</td>
                <td className={cell}>{[n.rootCause, n.correctiveAction].filter(Boolean).join(' / ')}</td>
                <td className={cell}>{n.closedDate ? day(n.closedDate) : n.status}</td>
              </tr>
            ))}
            {blank && empty(d.blankRows, cols.length)}
          </tbody>
        </table>
        {signatures}
      </Sheet>
    );
  }

  const lines = linesOfFormat(code, d.formats, d.lines);
  return (
    <Sheet title={title} sub={`${d.set.qapNo} Rev ${d.set.rev}${blank ? ' · blank' : ''}`} landscape>
      {head}
      {!lines.length && <p className="mt-3">No QAP line prints on {code}.</p>}
      {lines.map((l) => {
        const params = l.params.filter((p) => p.ptype !== 'file');
        const evs = d.events.filter((e) => e.lineId === l.id);
        const cols = 4 + params.length;
        return (
          <div key={l.sl} className="mt-3 break-inside-avoid">
            <p className="font-bold">
              QAP {l.sl} – {l.component} <span className="font-normal">({l.characteristic} · {l.quantumText})</span>
            </p>
            <p className="text-[10px]">Norms: {l.norms}</p>
            <table className="mt-1 w-full border-collapse text-[10px]">
              <thead>
                <tr className="bg-gray-100">
                  <th className={`${cell} text-left`}>Date</th>
                  <th className={`${cell} text-left`}>Lot / mark / ref.</th>
                  {params.map((p) => (
                    <th key={p.code} className={`${cell} text-left`}>
                      {p.name}
                      {p.unit ? ` (${p.unit})` : ''}
                      {limitLabel(p) ? <div className="font-normal">{limitLabel(p)}</div> : null}
                    </th>
                  ))}
                  <th className={`${cell} text-left`}>Result</th>
                  <th className={`${cell} text-left`}>Inspector</th>
                </tr>
              </thead>
              <tbody>
                {evs.map((e) => (
                  <tr key={e.id}>
                    <td className={cell}>{e.eventDate}</td>
                    <td className={cell}>{e.lotLabel}{e.markNo ? ` · ${e.markNo}` : ''}{e.subRef ? ` · ${e.subRef}` : ''}</td>
                    {params.map((p) => (
                      <td key={p.code} className={`${cell} ${e.bad.includes(p.code) ? 'font-bold' : ''}`}>{e.values[p.code] ?? ''}</td>
                    ))}
                    <td className={cell}>{e.status}</td>
                    <td className={cell}>{e.inspector ?? ''}{e.witnessedBy && e.witnessedBy !== 'NA' ? ` / ${e.witnessedBy}` : ''}</td>
                  </tr>
                ))}
                {(blank || !evs.length) && empty(blank ? d.blankRows : 2, cols)}
              </tbody>
            </table>
          </div>
        );
      })}
      {signatures}
    </Sheet>
  );
}

function Sheet({ title, sub, children, landscape }: { title: string; sub: string; children: React.ReactNode; landscape?: boolean }) {
  return (
    <main className="mx-auto max-w-[1100px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{`@page { size: A4${landscape ? ' landscape' : ''}; margin: 10mm } @media print { .no-print { display: none } }`}</style>
      <div className="no-print mb-2 flex justify-end gap-2">
        <span className="self-center text-[11px] text-slate-500">Print → Save as PDF</span>
        <PrintButton />
      </div>
      <div className="flex items-center justify-between gap-4 border-b-2 border-black pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" className="h-10" />
        <div className="text-center">
          <div className="text-base font-bold">Ceebuild Company (P) Ltd.</div>
          <div className="text-sm font-bold">{title}</div>
        </div>
        <div className="text-right">{sub}</div>
      </div>
      {children}
    </main>
  );
}
