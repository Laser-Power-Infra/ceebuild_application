import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { pageRequires } from '@/lib/useCanEdit';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { ds, PageTitle } from '@/components/ui/ds';

export const metadata = { title: 'Stock at job workers · Ceebuild' };
export const dynamic = 'force-dynamic';

// Stock at job workers (Puja 06-12-2026, Factory > Stock): steel of ours lying with galvanisers (black sent − black
// returned on linked IN challans, zinc still due) and with outside job workers (OUT challan lines − IN lines, by
// section / length). No money (factory screen). Part of the stock reconciliation: it is our stock, not in the factory.

const kg = (n: number) => Math.round(n).toLocaleString('en-IN');
const mt = (n: number) => (n / 1000).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default async function Page() {
  await pageRequires('production.view');
  const [galv, outside] = await Promise.all([
    galvOverview(false).catch(() => null),
    prisma.outsideChallan.findMany({ select: { id: true, challanNo: true, direction: true, partyName: true, challanDate: true, lines: { select: { sectionKey: true, sectionLabel: true, lengthMm: true, qty: true, qtyRejected: true, weightKg: true } } } }).catch(() => []),
  ]);
  const gb = (galv?.balances ?? []).filter((b) => Math.abs(b.blackDueKg) >= 1 || Math.abs(b.zincDueKg) >= 1 || (b.zincAdvanceKg ?? 0) >= 1);
  // Outside job workers: per party + section + length, OUT − IN (rejected pieces stay with us after return).
  const ob = new Map<string, { party: string; section: string; lengthMm: number | null; outPcs: number; inPcs: number; outKg: number; inKg: number; lastOut: string; challans: Set<string> }>();
  for (const c of outside) {
    for (const l of c.lines) {
      const key = `${c.partyName}|${l.sectionKey ?? l.sectionLabel ?? '?'}|${l.lengthMm ?? ''}`;
      const cur = ob.get(key) ?? { party: c.partyName, section: l.sectionLabel ?? l.sectionKey ?? 'section not given', lengthMm: l.lengthMm, outPcs: 0, inPcs: 0, outKg: 0, inKg: 0, lastOut: '', challans: new Set<string>() };
      const w = l.weightKg ? Number(l.weightKg) : 0;
      if (c.direction === 'OUT') {
        cur.outPcs += l.qty;
        cur.outKg += w;
        cur.challans.add(c.challanNo);
        const d = c.challanDate.toISOString().slice(0, 10);
        if (d > cur.lastOut) cur.lastOut = d;
      } else {
        cur.inPcs += l.qty;
        cur.inKg += w;
      }
      ob.set(key, cur);
    }
  }
  const obRows = [...ob.values()].filter((r) => r.outPcs - r.inPcs > 0).sort((a, b) => a.party.localeCompare(b.party) || a.section.localeCompare(b.section));
  const galvDue = gb.reduce((t, b) => t + Math.max(0, b.blackDueKg), 0);
  const outKgDue = obRows.reduce((t, r) => t + Math.max(0, r.outKg - r.inKg), 0);
  return (
    <div className={ds.page}>
      <PageTitle title="Stock at job workers" sub="Our steel lying with galvanisers and outside job workers – counted in the stock reconciliation (not in the factory, not sold)." />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded border border-slate-200 bg-white p-2"><div className="text-xs text-slate-500">With galvanisers (black due)</div><div className="text-lg font-bold">{mt(galvDue)} MT</div><div className="text-xs text-slate-500">{gb.length} galvaniser(s)</div></div>
        <div className="rounded border border-slate-200 bg-white p-2"><div className="text-xs text-slate-500">With outside job workers</div><div className="text-lg font-bold">{obRows.reduce((t, r) => t + r.outPcs - r.inPcs, 0).toLocaleString('en-IN')} pcs</div><div className="text-xs text-slate-500">{outKgDue ? `${mt(outKgDue)} MT where the challan has weight` : 'challans without weight'}</div></div>
      </div>

      <h2 className={ds.h2}>Galvanisers</h2>
      {galv ? (
        <div className="overflow-x-auto">
          <table className={ds.table}>
            <thead><tr>{['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'GI received kg', 'Black due kg', 'Zinc required kg', 'Zinc issued kg', 'Zinc advance kg', 'Zinc due kg', 'Actual zinc %'].map((h) => <th key={h} className={ds.th}>{h}</th>)}</tr></thead>
            <tbody>
              {gb.map((b) => (
                <tr key={b.party}>
                  <td className={ds.td}>{b.party}</td><td className={ds.td}>{b.lots} ({b.openLots})</td><td className={ds.td}>{kg(b.blackSentKg)}</td><td className={ds.td}>{kg(b.blackReturnedKg)}</td><td className={ds.td}>{kg(b.galvReceivedKg)}</td>
                  <td className={`${ds.td} font-semibold`}>{kg(b.blackDueKg)}</td><td className={ds.td}>{kg(b.zincRequiredKg)}</td><td className={ds.td}>{kg(b.zincIssuedKg)}</td><td className={ds.td}>{b.zincAdvanceKg === null ? '–' : kg(b.zincAdvanceKg)}</td><td className={ds.td}>{kg(b.zincDueKg)}</td><td className={ds.td}>{b.actualZincPct != null ? `${b.actualZincPct}%` : 'no linked return yet'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!gb.length && <p className="p-2 text-sm text-slate-500">Nothing lying with galvanisers.</p>}
          <p className="text-xs text-slate-500">From Galvanising OUT / IN challans linked on <Link className="text-blue-700 underline" href="/execution/galvanising">Galvanising lots</Link>; an IN challan not linked to its lot keeps the black kg "due".</p>
        </div>
      ) : <p className="text-sm text-red-700">Galvanising lots could not be read.</p>}

      <h2 className={ds.h2}>Outside job workers (threading, fabrication)</h2>
      <div className="overflow-x-auto">
        <table className={ds.table}>
          <thead><tr>{['Job worker', 'Section', 'Length mm', 'Sent pcs', 'Returned pcs', 'With job worker pcs', 'Kg (where on challan)', 'Last sent', 'Challans'].map((h) => <th key={h} className={ds.th}>{h}</th>)}</tr></thead>
          <tbody>
            {obRows.map((r, i) => (
              <tr key={i}>
                <td className={ds.td}>{r.party}</td><td className={ds.td}>{r.section}</td><td className={ds.td}>{r.lengthMm ?? 'not given'}</td><td className={ds.td}>{r.outPcs}</td><td className={ds.td}>{r.inPcs}</td>
                <td className={`${ds.td} font-semibold`}>{r.outPcs - r.inPcs}</td><td className={ds.td}>{r.outKg ? kg(Math.max(0, r.outKg - r.inKg)) : 'no weight on challan'}</td><td className={ds.td}>{r.lastOut.split('-').reverse().join('-')}</td><td className={ds.td}>{[...r.challans].slice(0, 4).join(', ')}{r.challans.size > 4 ? ` +${r.challans.size - 4}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!obRows.length && <p className="p-2 text-sm text-slate-500">Nothing lying with outside job workers.</p>}
        <p className="text-xs text-slate-500">From outside job-work challans (<Link className="text-blue-700 underline" href="/production/outside">Fabrication job work</Link>).</p>
      </div>
    </div>
  );
}
