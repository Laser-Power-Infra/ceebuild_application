'use client';

import { useEffect, useState } from 'react';
import { fmtNum } from '@/components/ServerTable';
import { indentSupplierComparativeAction } from '@/app/actions/rmComparative';
import type { SupplierComparative as Comparative } from '@/lib/planning/supplierComparative';
import { Card, LINE_TYPE_LABEL, Notice } from './parts';

type Data = Comparative & { indentNo: string; date: string; vendorScores?: Record<string, { vendorId: number; code: string | null; score: number | null; onHold: boolean }> };

const ddmm = (d: string) => d.split('-').reverse().join('-');

/** Line-wise supplier comparative against the indent (current quotes; lowest per line in green). */
export function SupplierComparative({ indentId }: { indentId: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    void indentSupplierComparativeAction(indentId).then((r) => {
      if (!live) return;
      if (r.success) setData(r.data);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [indentId]);

  if (error) return <Notice tone="red">{error}</Notice>;
  if (!data) return <p className="text-xs text-slate-400">Loading supplier comparative…</p>;
  if (!data.suppliers.length) {
    return (
      <Card title="Supplier comparative">
        <p className="text-xs text-slate-500">No supplier quotes in the Costing Master (RM rate, rate type Quote, with a supplier).</p>
      </Card>
    );
  }

  const th = 'whitespace-nowrap px-3 py-2 font-semibold';
  const td = 'whitespace-nowrap px-3 py-1.5';
  return (
    <Card title={`Supplier comparative – ${data.indentNo} (line-wise)`}>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
              <th className={th} rowSpan={2}>Section</th>
              <th className={`${th} text-right`} rowSpan={2}>Bar (mm)</th>
              <th className={th} rowSpan={2}>Type</th>
              <th className={`${th} text-right`} rowSpan={2}>Bars</th>
              <th className={`${th} text-right`} rowSpan={2}>Weight (kg)</th>
              {data.suppliers.map((s) => (
                <th key={s.key} className={`${th} text-center`} colSpan={2}>
                  {s.name}
                  <span className="block font-normal">quote {ddmm(s.quoteDate)}{s.standardOnly ? ' · 6 m bars only' : ''}</span>
                  <span className="block font-normal">{data.vendorScores?.[s.key] ? `${data.vendorScores[s.key].code ?? ''} score ${data.vendorScores[s.key].score ?? '– (no receipts yet)'}${data.vendorScores[s.key].onHold ? ' · ON HOLD' : ''}` : 'not in vendor master'}</span>
                </th>
              ))}
              <th className={th} rowSpan={2}>Lowest</th>
            </tr>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
              {data.suppliers.map((s) => [
                <th key={`${s.key}-r`} className={`${th} text-right`}>Rs/kg</th>,
                <th key={`${s.key}-v`} className={`${th} text-right`}>Value (Rs)</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {data.lines.map(({ line, cells, lowestKey }) => (
              <tr key={line.id} className="border-b border-slate-100">
                <td className={td}>{line.sectionLabel ?? line.sectionKey}</td>
                <td className={`${td} text-right`}>{fmtNum(line.barLengthMm, 0)}</td>
                <td className={td}>{LINE_TYPE_LABEL[line.lineType] ?? line.lineType}</td>
                <td className={`${td} text-right`}>{fmtNum(line.bars + line.bufferBars, 0)}</td>
                <td className={`${td} text-right`}>{fmtNum(line.wtKg, 1)}</td>
                {cells.map((c, i) => {
                  const hi = c.lowest ? 'bg-emerald-50 font-semibold text-emerald-800' : '';
                  if (c.excluded || c.ratePerKg === null) {
                    return (
                      <td key={data.suppliers[i].key} colSpan={2} className={`${td} text-center text-xs text-slate-400`}>
                        {c.excluded ?? 'not quoted'}
                      </td>
                    );
                  }
                  return [
                    <td key={`${data.suppliers[i].key}-r`} className={`${td} text-right ${hi}`} title={c.basis === 'FAMILY' ? 'Family rate (channel / angle / flat)' : 'Rate for this size'}>
                      {fmtNum(c.ratePerKg, 2)}
                      {c.basis === 'FAMILY' && <sup className="ml-0.5 text-[10px] text-slate-400">fam</sup>}
                    </td>,
                    <td key={`${data.suppliers[i].key}-v`} className={`${td} text-right ${hi}`}>{fmtNum(c.value, 0)}</td>,
                  ];
                })}
                <td className={`${td} text-xs`}>{lowestKey ? data.suppliers.find((s) => s.key === lowestKey)?.name : '–'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-300 bg-slate-50 font-semibold">
              <td className={td} colSpan={5}>Total (lines quoted)</td>
              {data.totals.map((t) => [
                <td key={`${t.key}-w`} className={`${td} text-right text-xs font-normal text-slate-500`}>{fmtNum(t.wtKg / 1000, 2)} MT · {t.linesQuoted} lines</td>,
                <td key={`${t.key}-v`} className={`${td} text-right`}>{fmtNum(t.value, 0)}</td>,
              ])}
              <td className={`${td} text-xs`}>
                Lowest mix: Rs {fmtNum(data.best.value, 0)} ({fmtNum(data.best.wtKg / 1000, 2)} MT)
                {data.best.linesUnquoted > 0 && <span className="block font-normal text-amber-700">{data.best.linesUnquoted} line(s) not quoted</span>}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Quotes from the Costing Master (RM rate, rate type Quote) as on {ddmm(data.date)}: the rate for the exact size, else the supplier&apos;s family rate (marked
        &quot;fam&quot;). Values are on the indent line weight incl. buffer bars, before GST and freight.
      </p>
    </Card>
  );
}
