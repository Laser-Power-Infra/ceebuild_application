import Link from 'next/link';
import { STEEL_GAP, type SteelGapKind } from '@/lib/finance/steelRecon';
import { steelReconView } from '@/modules/finance/server/steelRecon';
import { GapCell } from './GapCell';
import { FixButton } from '@/components/fix/FixCell';
import { ownsSteelLine } from '@/modules/fix/server/steelProvider';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';
import { copyTargetOf } from '@/lib/registers/copyTarget';
import { can } from '@/lib/auth/permissions';

// Steel stock: Tally (book) vs Factory with the gap lines a–f (Puja 06-12-2026). Server component; used on Management
// Review and Accounts > Tally entries & gaps. Never shows "–": a missing figure says why.

const mt = (kg: number) => (kg / 1000).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const rs = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : 'date not given');
const th = 'border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-bold text-slate-700';
const td = 'border-b border-slate-200 px-2 py-1 align-top text-[13px]';
export const steelGapKey = (l: { kind: string; doc: string }) => `${l.kind}|${l.doc}`;

export async function SteelReconPanel({ gapCells = false, canEdit = false, limit = 200, role = 'Admin', back = '/accounts/tally?t=steel' }: { gapCells?: boolean; canEdit?: boolean; limit?: number; role?: string; back?: string }) {
  const admin = /Admin|Management/.test(role);
  const attachCap = { invoice: can(role, 'billing.edit'), tsale: can(role, 'accounts.edit'), tscrap: can(role, 'accounts.edit'), scrap: can(role, 'stock.edit') };
  const showCopies = can(role, 'billing.view');
  let r: Awaited<ReturnType<typeof steelReconView>>;
  try {
    r = await steelReconView();
  } catch (e) {
    return <div className="rounded bg-red-50 p-2 text-sm text-red-800">Steel stock check could not run: {(e as Error).message}</div>;
  }
  const tile = (label: string, value: string, sub: string, cls = '') => (
    <div className="rounded border border-slate-200 bg-white p-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-bold ${cls}`}>{value}</div>
      <div className="text-xs text-slate-500">{sub}</div>
    </div>
  );
  // Each owner sees only their own rows (Puja 06-12-2026); closed rows go to the end.
  const lines = r.lines.filter((l) => ownsSteelLine(role, l.kind)).sort((a, b) => Number(!!a.beforeApp) - Number(!!b.beforeApp) || Number(!!a.closed) - Number(!!b.closed) || Math.abs(b.effectKg) - Math.abs(a.effectKg));
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        {tile('Tally stock (book)', r.loaded ? `${mt(r.tallyKg!)} MT` : 'Not loaded', r.loaded ? `Tally stock summary as on ${dmy(r.tallyAsOn)}` : r.notLoadedText!, r.loaded ? '' : 'text-amber-700')}
        {tile('Factory stock', `${mt(r.factoryKg)} MT`, r.factoryParts.map((p) => `${p.label} ${mt(p.kg)}`).join(' · ') || 'no RM steel in the factory')}
        {tile('Difference (Tally − factory)', r.diffKg == null ? 'Cannot compare' : `${r.diffKg > 0 ? '+' : ''}${mt(r.diffKg)} MT`, r.diffKg == null ? r.notLoadedText! : `${r.diffPct ?? 0}% of stock`, r.diffKg != null && Math.abs(r.diffPct ?? 0) > r.escalatePct ? 'text-red-700' : '')}
        {tile('Steel bought – Tally', `${mt(r.boughtTallyKg)} MT`, `T05 purchases ${dmy(r.from)} to ${dmy(r.to)}`)}
        {tile('Steel received – factory', `${mt(r.boughtFactoryKg)} MT`, `receipts in the same period · difference ${mt(r.boughtTallyKg - r.boughtFactoryKg)} MT`, Math.abs(r.boughtTallyKg - r.boughtFactoryKg) > r.boughtFactoryKg * 0.01 ? 'text-amber-700' : '')}
      </div>
      <p className="text-xs text-slate-600">Compared from the opening stock of {dmy(r.stockFrom)} (Accounts settings STEEL_STOCK_FROM). Documents dated before it are listed at the end as <b>Before app – for information</b>; they are not gaps and are not counted.</p>
      <div className="flex flex-wrap gap-1 text-xs">
        {(Object.keys(STEEL_GAP) as SteelGapKind[]).filter((k) => k !== 'CONSUMPTION_NOT_BOOKED').map((k) => (
          <span key={k} className={`rounded border px-2 py-1 ${r.byKind[k].count ? (k === 'UNEXPLAINED' && r.escalate ? 'border-red-300 bg-red-50 text-red-800' : 'border-amber-300 bg-amber-50 text-amber-900') : 'border-slate-200 bg-white text-slate-600'}`}>
            <b>{STEEL_GAP[k].letter}.</b> {STEEL_GAP[k].label}: {r.byKind[k].count} line(s), {r.byKind[k].effectKg > 0 ? '+' : ''}{mt(r.byKind[k].effectKg)} MT, {rs(r.byKind[k].valueRs)} · owner {k === 'UNEXPLAINED' && r.escalate ? 'Puja (escalated)' : STEEL_GAP[k].owner}
          </span>
        ))}
      </div>
      {r.profitAdjLines > 0 && (
        <div className="rounded border border-emerald-300 bg-emerald-50 p-2 text-xs text-emerald-900">
          <b>Profit adjustment – billed vs actual weight:</b> {r.profitAdjRs == null ? 'rate not known' : `${r.profitAdjRs >= 0 ? '+' : '−'}${rs(Math.abs(r.profitAdjRs))}`} ({r.profitAdjLines} month line(s)). Small differences within the tolerance between the billed kg (Tally) and the actual kg (factory) are not a stock gap – they show only here, as a profit gain (billed more than sent) or loss (paid for more than received).
        </div>
      )}
      {r.escalate && <div className="rounded border border-red-300 bg-red-50 p-2 text-xs font-semibold text-red-800">Unexplained difference {mt(Math.abs(r.unexplainedKg ?? 0))} MT is above {r.escalatePct}% of stock – escalated to Puja.</div>}
      <div className="overflow-x-auto">
        <table className="min-w-[1100px] border-collapse">
          <thead>
            <tr>{['Gap', 'Date', 'Doc no.', 'Party', 'Qty (kg)', 'Effect on Tally − factory', 'Value', 'Owner', 'What it means', 'Fix', ...(gapCells ? ['Age / fixed in Tally'] : [])].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {lines.slice(0, limit).map((l, i) => (
              <tr key={`${l.kind}${i}`} className={l.closed || l.autoOk || l.beforeApp ? 'opacity-70' : ''}>
                <td className={td}><b>{l.letter}.</b> {l.label}</td>
                <td className={`${td} whitespace-nowrap`}>{dmy(l.date)}</td>
                <td className={td}>{l.doc}</td>
                <td className={td}>{l.party ?? 'party not given'}</td>
                <td className={`${td} text-right tabular-nums`}>{l.kg.toLocaleString('en-IN')}</td>
                <td className={`${td} text-right tabular-nums ${l.effectKg < 0 ? 'text-red-700' : ''}`}>{l.effectKg > 0 ? '+' : ''}{l.effectKg.toLocaleString('en-IN')}</td>
                <td className={`${td} text-right tabular-nums`}>{l.autoOk ? (l.profitRs == null ? 'rate not known' : `profit ${l.profitRs >= 0 ? '+' : '−'}${rs(Math.abs(l.profitRs))}`) : l.valueRs != null ? rs(l.valueRs) : 'rate not known'}</td>
                <td className={td}>{l.owner}</td>
                <td className={`${td} max-w-[28rem] text-xs ${/PAID/.test(l.note) ? 'font-semibold text-red-700' : 'text-slate-700'}`}>{l.note}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>
                  {l.beforeApp ? <span className="text-[11px] text-slate-500">Before app – for information</span> : l.autoOk ? <span className="text-[11px] text-emerald-700">✓ Auto – within Puja rules</span> : <FixButton list="steel" k={l.key} back={back} />}
                  {showCopies && !l.autoOk && !l.beforeApp && copyTargetOf(l.ref) && (() => {
                    const t = copyTargetOf(l.ref)!;
                    return <div className="mt-1"><span className="text-[11px] text-slate-500">{t.label} copy:</span><CopiesCell register={t.register} entryId={t.entryId} canAttach={attachCap[t.register]} /></div>;
                  })()}
                  {admin && l.href && <div><Link className="text-[11px] text-slate-500 underline" href={l.href}>record</Link>{l.href2 && <> · <Link className="text-[11px] text-slate-500 underline" href={l.href2}>other side</Link></>}</div>}
                </td>
                {gapCells && (l.autoOk || l.beforeApp) && <td className={td} />}
                {gapCells && !l.autoOk && !l.beforeApp && <GapCell check="steel" k={steelGapKey(l)} date={l.date} text={l.doc} amount={l.valueRs} canEdit={canEdit} back="/accounts/tally?t=steel" />}
              </tr>
            ))}
          </tbody>
        </table>
        {!lines.length && <p className="p-2 text-sm text-emerald-700">No gap: Tally and factory steel agree within the tolerance.</p>}
        {lines.length > limit && <p className="p-2 text-xs text-slate-500">Showing the {limit} largest of {lines.length} lines – the full list is on Accounts → Tally entries &amp; gaps.</p>}
      </div>
      <p className="text-[11px] text-slate-500">
        Period {dmy(r.from)} to {dmy(r.to)}. Tally books only purchases, sales and scrap sales, so every form of our steel is still Tally stock until sold. Factory = all steel not yet sold: store, received uncut, cut pieces, fabricated not dispatched, scrap yard, at galvanisers / job workers (finished galvanised pieces are counted at their weight incl. zinc). Tally = stock summary (T13) on its last date, steel items. Receipts are matched to Tally purchase vouchers by invoice no., else same party (party map) + kg within the recon tolerance within {r.matched.length ? 'the PO wait days' : 'the PO wait days'}. {r.matched.length} receipt(s) matched.
      </p>
    </div>
  );
}
