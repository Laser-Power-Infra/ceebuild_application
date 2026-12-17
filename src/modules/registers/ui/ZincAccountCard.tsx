import type { ZincAccountRow } from '@/modules/registers/server/zincLegacy';

// Zinc account per galvaniser (Puja 17-12-2026): old register + app entries, with the old zinc mapped to its challans.
const kg = (n: number, d = 1) => n.toLocaleString('en-IN', { maximumFractionDigits: d });

export function ZincAccountCard({ rows }: { rows: ZincAccountRow[] }) {
  if (!rows.some((r) => r.legacy)) return null;
  const due = rows.reduce((s, r) => s + Math.max(0, r.netDueKg), 0);
  const lying = rows.reduce((s, r) => s + Math.max(0, -r.netDueKg), 0);
  const questions = rows.flatMap((r) => (r.legacy?.lots ?? []).filter((l) => l.aboveKg >= 0.005).map((l) => ({ party: r.party, l }))).sort((a, b) => b.l.aboveKg - a.l.aboveKg);
  return (
    <section id="zinc-account" className="m-3 rounded-lg border border-slate-200 bg-white p-3">
      <h2 className="mb-1 text-sm font-bold">Zinc account per galvaniser</h2>
      <p className="mb-2 text-xs text-slate-500">
        Opening due + zinc required − zinc sent, from the old register and then the app entries. Zinc required = black sent × the lower of the contract % and the % used in the register; what the register has above the contract is not counted and is listed as a question. We still have to send <b>{kg(due, 0)} kg</b>; lying with galvanisers <b>{kg(lying, 0)} kg</b>.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left"><tr>{['Galvaniser', 'Old register', 'Opening due kg', 'Black sent kg', 'Zinc required kg', 'Zinc sent kg', 'Above contract kg (ask)', 'App: required kg', 'App: sent kg', 'Balance'].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.partyId ?? r.party} className="border-t align-top">
                <td className="p-1 font-semibold">{r.party}</td>
                <td className="whitespace-nowrap p-1">{r.legacy ? `${r.legacy.from} to ${r.legacy.to}` : '–'}</td>
                <td className="p-1">{r.legacy ? kg(r.legacy.openingDueKg) : '–'}</td>
                <td className="p-1">{r.legacy ? kg(r.legacy.blackKg, 0) : '–'}</td>
                <td className="p-1">
                  {r.legacy ? kg(r.legacy.requiredKg) : '–'}
                  {!!r.legacy?.linesWithoutPct && <span className="block text-amber-700">{kg(r.legacy.kgWithoutPct, 0)} kg black without zinc % – not counted</span>}
                </td>
                <td className="p-1">{r.legacy ? kg(r.legacy.issuedKg) : '–'}</td>
                <td className={`p-1 ${(r.legacy?.aboveContractKg ?? 0) >= 0.05 ? 'font-semibold text-rose-700' : ''}`}>{r.legacy ? kg(r.legacy.aboveContractKg) : '–'}</td>
                <td className="p-1">
                  {kg(r.appRequiredKg)}
                  {r.appLotsWithoutPct > 0 && <span className="block text-amber-700">{r.appLotsWithoutPct} lot(s) without zinc %</span>}
                </td>
                <td className="p-1">{kg(r.appIssuedKg)}</td>
                <td className={`whitespace-nowrap p-1 font-bold ${r.netDueKg >= 1 ? 'text-rose-700' : r.netDueKg <= -1 ? 'text-amber-700' : 'text-green-700'}`}>
                  {r.netDueKg >= 1 ? `We have to send ${kg(r.netDueKg)}` : r.netDueKg <= -1 ? `${kg(-r.netDueKg)} lying there` : 'Settled'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {questions.length > 0 && (
        <details className="mt-2 rounded border border-rose-200 bg-rose-50 p-2" open>
          <summary className="cursor-pointer text-xs font-semibold text-rose-800">Zinc above the contract: {questions.length} lines, {kg(questions.reduce((s, q) => s + q.l.aboveKg, 0))} kg to ask about</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left"><tr>{['Galvaniser', 'Date', 'Challan', 'Material', 'Black kg', 'Register %', 'Contract %', 'Above kg'].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
              <tbody>
                {questions.map(({ party, l }) => (
                  <tr key={l.id} className="border-t border-rose-200 align-top">
                    <td className="p-1">{party}</td>
                    <td className="whitespace-nowrap p-1">{l.date}</td>
                    <td className="whitespace-nowrap p-1">{l.docNo ?? '–'}</td>
                    <td className="p-1">{l.description ?? '–'}</td>
                    <td className="p-1">{l.blackKg === null ? '–' : kg(l.blackKg)}</td>
                    <td className="p-1">{l.registerPct ?? '–'}</td>
                    <td className="p-1">{l.contractPct ?? '–'}</td>
                    <td className="p-1 font-semibold">{kg(l.aboveKg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {rows.filter((r) => r.legacy).map((r) => (
        <details key={r.partyId ?? r.party} className="mt-2 rounded border border-slate-200 p-2">
          <summary className="cursor-pointer text-xs font-semibold">{r.party}: old zinc mapped to challans ({r.legacy!.lots.length} lines)</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left"><tr>{['Date', 'Challan', 'Material', 'Black kg', 'Register %', 'Contract %', 'Counted %', 'Required kg', 'Mapped kg', 'Short kg', 'From zinc challan'].map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
              <tbody>
                {r.legacy!.lots.map((l) => (
                  <tr key={l.id} className="border-t align-top">
                    <td className="whitespace-nowrap p-1">{l.date}</td>
                    <td className="whitespace-nowrap p-1">{l.docNo ?? '–'}</td>
                    <td className="p-1">{l.description ?? '–'}</td>
                    <td className="p-1">{l.blackKg === null ? '–' : kg(l.blackKg)}</td>
                    <td className="p-1">{l.registerPct ?? '–'}</td>
                    <td className="p-1">{l.contractPct ?? '–'}</td>
                    <td className="p-1">{l.zincPct ?? '–'}</td>
                    <td className="p-1">{l.requiredKg === null ? 'zinc % missing' : kg(l.requiredKg)}</td>
                    <td className="p-1">{kg(l.mappedKg)}</td>
                    <td className={`p-1 ${l.shortKg >= 0.05 ? 'font-semibold text-rose-700' : ''}`}>{kg(l.shortKg)}</td>
                    <td className="p-1">{l.from.map((x) => `${x.docNo ?? '?'} ${kg(x.kg)} kg`).join(' · ') || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}
