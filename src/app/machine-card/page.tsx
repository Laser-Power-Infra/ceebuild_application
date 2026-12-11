import { machineJobCard } from '@/modules/production/server/dailyPlan';
import { entryUrl } from '@/lib/planning/prodStages';
import { qrSvg } from '@/lib/qr';
import { worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Machine job card · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Printable job card per machine (user 05-12-2026): open card operations on the machine – card, order, mark / part
 * code, section × length, planned / made / balance, with the QR to Production Entry per line and blank boxes to write
 * the pieces done and the sample length by hand. Ceebuild logo only; no rates. The order is its works order no. WO-<id>
 * (rule 241, Puja 11-12-2026) – no client PO / party on the factory print.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const { machine, jobs } = await machineJobCard(Number(sp.m) || 0);
  const cell = 'border border-black px-2 py-1 text-[12px] align-top';
  const base = process.env.APP_BASE_URL ?? process.env.NEXTAUTH_URL ?? '';
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
  if (!machine) return <main className="p-6">Machine not found.</main>;
  return (
    <main className="mx-auto max-w-[277mm] bg-white p-4 text-black print:p-0">
      <div className="mb-3 flex items-center justify-between">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" style={{ height: 34 }} />
        <div className="text-right">
          <div className="text-base font-bold">MACHINE JOB CARD – {machine.code}{machine.name ? ` (${machine.name})` : ''}</div>
          <div className="text-xs">{machine.operation} · {today} · {jobs.length} job(s)</div>
        </div>
      </div>
      <p className="mb-2 text-xs print:hidden"><button className="rounded border px-2 py-1" id="print-btn">Print</button></p>
      <script dangerouslySetInnerHTML={{ __html: "document.getElementById('print-btn')?.addEventListener('click',()=>window.print())" }} />
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {['#', 'Card / plan', 'Section × bar', 'Order', 'Mark / part', 'Cut length mm', 'Planned', 'Made', 'Balance', 'Pcs done (write)', 'Sample length (write)', 'QR'].map((h) => <th key={h} className={`${cell} bg-gray-100 text-left`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {jobs.flatMap((j, n) =>
            j.lines.filter((l) => l.made < l.planned).map((l, k) => (
              <tr key={`${j.cardNo}-${l.lineId}`}>
                <td className={cell}>{k === 0 ? n + 1 : ''}</td>
                <td className={cell}>{k === 0 ? <><b>{j.cardNo}</b><div>{j.planNo}{j.planStatus === 'RELEASED' ? '' : ' (draft)'}</div></> : ''}</td>
                <td className={cell}>{k === 0 ? `${j.section} × ${j.barLengthMm} × ${j.bars}` : ''}</td>
                <td className={cell}>{worksOrderNo(l.orderId)}</td>
                <td className={cell}>{l.partCode ? <b>{l.partCode} </b> : null}{l.markNo}</td>
                <td className={cell}>{l.cutLengthMm}</td>
                <td className={cell}>{l.planned}</td>
                <td className={cell}>{l.made}</td>
                <td className={cell}><b>{l.planned - l.made}</b></td>
                <td className={cell} style={{ minWidth: 70 }} />
                <td className={cell} style={{ minWidth: 80 }} />
                <td className={cell}><span dangerouslySetInnerHTML={{ __html: qrSvg(entryUrl(base, { line: l.lineId, card: j.cardNo }), 56) }} /></td>
              </tr>
            )),
          )}
          {!jobs.length && <tr><td className={cell} colSpan={12}>No open job on this machine.</td></tr>}
        </tbody>
      </table>
      <div className="mt-6 flex justify-between text-xs"><span>Operator: ____________________</span><span>Supervisor: ____________________</span><span>Date / shift: ____________</span></div>
    </main>
  );
}
