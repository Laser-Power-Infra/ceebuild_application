import Link from 'next/link';
import { purchasePositionByIndent } from '@/modules/orderExec/server/purchase';
import { byIndentNo } from '@/lib/purchase/position';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';

const th = 'px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const thr = `${th} text-right`;
const td = 'px-2 py-1.5 text-sm text-slate-800 align-top';
const tdr = `${td} text-right tabular-nums`;
const kg = (n: number) => Math.round(n).toLocaleString('en-IN');
const mt = (n: number) => (n / 1000).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * RM purchase plan › PO pending (Puja 12-12-2026): every section with a To order – required on issued indents less
 * the higher of ordered / received, never negative (src/lib/purchase/position.ts) – with the indent nos. it sits on.
 * Same figures as the Purchase home "To order" tile (list total = tile). Indent no. only, no client field (rule 240).
 */
export async function PoPendingSections() {
  const pos = await purchasePositionByIndent();
  const byIndent = new Map<string, { indentNo: string; kg: number }[]>();
  for (const r of pos.rows) {
    if (!r.indentNo || r.toOrderKg <= 0.5) continue;
    byIndent.set(r.sectionKey, [...(byIndent.get(r.sectionKey) ?? []), { indentNo: r.indentNo, kg: r.toOrderKg }]);
  }
  const rows = pos.sections.filter((s) => s.toOrderKg > 0.5).sort((a, b) => b.toOrderKg - a.toOrderKg);
  const total = rows.reduce((t, s) => t + s.toOrderKg, 0);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">PO pending</h1>
        <p className="text-xs text-slate-500">
          Sections still to order: required on issued indents less the higher of ordered and received (never below 0). Draft indents are not counted until issued. Click an indent no. for its lines.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <span className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-900">
          To order: <b>{mt(total)} MT</b> ({kg(total)} kg) · {rows.length} section(s)
        </span>
        <span className="rounded border border-slate-200 bg-white px-3 py-1.5 text-slate-600">
          List total = Purchase home "To order" ({mt(pos.totals.toOrderKg)} MT) {Math.abs(pos.totals.toOrderKg - total) < 1 ? '✓' : '✗'}
        </span>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Section</th>
                <th className={thr}>Required kg</th>
                <th className={thr}>Ordered kg</th>
                <th className={thr}>Received kg</th>
                <th className={thr}>To order kg</th>
                <th className={th}>Indents (to order kg)</th>
                <th className={th}>Supplier PO refs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.sectionKey}>
                  <td className={`${td} font-medium`}>{s.label}</td>
                  <td className={tdr}>{kg(s.requiredKg)}</td>
                  <td className={tdr}>{kg(s.orderedKg)}</td>
                  <td className={tdr}>{kg(s.receivedKg)}</td>
                  <td className={`${tdr} font-semibold text-amber-800`}>{kg(s.toOrderKg)}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                      {(byIndent.get(s.sectionKey) ?? [])
                        .sort((a, b) => byIndentNo(a.indentNo, b.indentNo))
                        .map((i) => (
                          <Link key={i.indentNo} href={indentRegisterHref(i.indentNo)} className="text-sky-700 underline">
                            {i.indentNo} ({kg(i.kg)})
                          </Link>
                        ))}
                    </div>
                  </td>
                  <td className={`${td} text-xs text-slate-500`}>{s.poRefs.length ? s.poRefs.join(', ') : '–'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50">
              <tr>
                <td className={`${td} font-semibold`}>Total</td>
                <td className={tdr}>{kg(rows.reduce((t, s) => t + s.requiredKg, 0))}</td>
                <td className={tdr}>{kg(rows.reduce((t, s) => t + s.orderedKg, 0))}</td>
                <td className={tdr}>{kg(rows.reduce((t, s) => t + s.receivedKg, 0))}</td>
                <td className={`${tdr} font-semibold`}>{kg(total)}</td>
                <td className={td} colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="rounded border border-slate-200 bg-white p-4 text-sm text-slate-500">No section to order – every issued indent line is ordered or received.</p>
      )}
    </div>
  );
}
