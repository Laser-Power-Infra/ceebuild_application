import { pageRequires } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { itcStatus } from '@/modules/stores/server/inward';
import { qcOverview } from '@/modules/satya/server/qc';
import { CalibratedInstrumentsBlock } from '@/modules/factory/ui/CalibratedInstrumentsBlock';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'QC print · Ceebuild' };

// QC tab prints (template SAT-04 "prints"), printable pages → browser "Save as PDF":
//   /qc-print?kind=itr&order=<id>   Internal Test Report (incl. chemical) – internal, flags shown
//   /qc-print?kind=itc&order=<id>   Client Internal TC – only when every heat of the order is IS-conforming; flags never printed
//   /qc-print?kind=f13&order=<id>   F-13 inspection report page – filled from internal data, only verified (checked) lines
// Brand on every print: "Ceebuild Company (P) Ltd." only.

const KINDS = { itr: 'Internal Test Report', itc: 'Internal Test Certificate', f13: 'F-13 Inspection report' } as const;
type Kind = keyof typeof KINDS;
const cell = 'border border-black px-1.5 py-1 align-top';

export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string; order?: string }> }) {
  await pageRequires('production.view');
  const sp = await searchParams;
  const kind = (sp.kind && sp.kind in KINDS ? sp.kind : 'itr') as Kind;
  const orderId = Number(sp.order) || 0;
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, project: true } }) : null;
  if (!order) return <Sheet title={KINDS[kind]} sub="">Pick an order on the QC tab first.</Sheet>;
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const head = (
    <table className="mt-2 w-full border-collapse">
      <tbody>
        <tr>
          <td className={cell}><b>PO</b> {order.poNumber}</td>
          <td className={cell}><b>Client</b> {order.client ?? ''}</td>
          <td className={cell}><b>Project</b> {order.project ?? ''}</td>
          <td className={cell}><b>Date</b> {today}</td>
        </tr>
      </tbody>
    </table>
  );

  if (kind === 'itc') {
    const itc = await itcStatus(orderId);
    if (!itc.allowed)
      return (
        <Sheet title={KINDS.itc} sub={order.poNumber}>
          {head}
          <p className="mt-4 text-sm font-bold">Client internal TC cannot be printed for this order: {itc.reason}</p>
        </Sheet>
      );
  }

  const data = await qcOverview(orderId);
  // Client documents (ITC, F-13): IS-conforming / verified lines only; never internal flags.
  const lots = kind === 'itr' ? data.lots : data.lots.filter((l) => l.status === 'Clear');
  const checks = kind === 'f13' ? data.summary.filter((s) => s.checked > 0) : data.summary;

  return (
    <Sheet title={KINDS[kind]} sub={`${order.poNumber} · ${today}`}>
      {head}
      {kind !== 'f13' && (
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['RM lot', 'Heat no.', 'TC route', 'Grade', 'Chemical %', 'Mechanical', ...(kind === 'itr' ? ['Status (internal)'] : [])].map((h) => (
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
      {kind !== 'itc' && (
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

function Sheet({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-[1100px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{'@page { size: A4; margin: 10mm } @media print { .no-print { display: none } }'}</style>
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
