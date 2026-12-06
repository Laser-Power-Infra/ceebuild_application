import { isAdminRole } from '@/lib/auth/session';
import { currentRole } from '@/lib/useCanEdit';
import { paramMaster } from '@/modules/qa/server/labLots';
import { addParamRowForm, decideParamRowForm } from '@/app/actions/stores';
import { Back, btn, Card, field, Msg, Table, td } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Test parameter master · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Test parameter master (user 05-12-2026; Admin → Masters): grade, section type, thickness range, parameter, unit,
 * specified limit, tolerance +/−, IS no., clause / table, effective from, status. Every new / changed row is pending
 * until an Admin approves it (IS 2062 E250 pre-fill is pending – Kalyan verifies first, CLAUDE.md R86).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  const admin = isAdminRole(await currentRole());
  const { rows, setUp } = await paramMaster();
  const pend = rows.filter((r) => r.status === 'PENDING').length;
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <h1 className="text-xl font-bold">Test parameter master – chemical / mechanical</h1>
      <Msg msg={sp.msg} />
      {!setUp && <p className="text-sm text-amber-800">Not set up on the server yet (migration 20261205120000_lab_tests).</p>}
      <Card title={`Parameters · ${rows.length} (${pend} pending confirmation)`}>
        <Table head={['Kind', 'Grade', 'Section type', 'Thickness mm', 'Parameter', 'Unit', 'Specified limit', 'Tolerance + / −', 'IS no.', 'Clause / table', 'Effective', 'Status', ...(admin ? [''] : [])]} min={1200}>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className={td}>{r.kind === 'CHEM' ? 'Chemical' : 'Mechanical'}</td>
              <td className={td}>{r.grade}</td>
              <td className={td}>{r.sectionType ?? 'All'}</td>
              <td className={td}>{r.thkFrom === null && r.thkTo === null ? 'All' : `${r.thkFrom ?? 0}–${r.thkTo ?? '∞'}`}</td>
              <td className={td}>{r.param}</td>
              <td className={td}>{r.unit ?? ''}</td>
              <td className={td}>{r.min !== null && r.max !== null ? `${r.min}–${r.max}` : r.max !== null ? `≤ ${r.max}` : r.min !== null ? `≥ ${r.min}` : '–'}</td>
              <td className={td}>{r.tolPlus !== null || r.tolMinus !== null ? `+${r.tolPlus ?? 0} / −${r.tolMinus ?? 0}` : '–'}</td>
              <td className={td}>{r.isNo ?? '–'}</td>
              <td className={td}>{r.clause ?? <span className="text-amber-700">to confirm</span>}</td>
              <td className={td}>{r.effectiveFrom}{r.effectiveTo ? ` → ${r.effectiveTo}` : ''}</td>
              <td className={td}>
                <span className={r.status === 'APPROVED' ? 'text-green-700' : r.status === 'PENDING' ? 'text-amber-700' : 'text-rose-700'}>{r.status === 'PENDING' ? 'Pending confirmation' : r.status === 'APPROVED' ? 'Approved' : 'Rejected'}</span>
                {r.approvedBy && <div className="text-[11px] text-slate-500">{r.approvedBy}</div>}
                {r.note && <div className="text-[11px] text-slate-500">{r.note}</div>}
              </td>
              {admin && (
                <td className={td}>
                  {r.status === 'PENDING' && (
                    <div className="flex gap-2">
                      <form action={decideParamRowForm}><Back to="/admin/test-params" /><input type="hidden" name="rowId" value={r.id} /><input type="hidden" name="decision" value="APPROVE" /><button className="text-xs font-semibold text-green-700 underline">Approve</button></form>
                      <form action={decideParamRowForm}><Back to="/admin/test-params" /><input type="hidden" name="rowId" value={r.id} /><input type="hidden" name="decision" value="REJECT" /><button className="text-xs font-semibold text-rose-700 underline">Reject</button></form>
                    </div>
                  )}
                </td>
              )}
            </tr>
          ))}
        </Table>
        {admin && setUp && (
          <form action={addParamRowForm} className="mt-3 flex flex-wrap gap-1">
            <Back to="/admin/test-params" />
            <select name="kind" className={field}><option value="CHEM">Chemical</option><option value="MECH">Mechanical</option></select>
            <input name="grade" required placeholder="Grade (E250 BR)" className={`${field} w-32`} />
            <input name="sectionType" placeholder="Section type (blank = all)" className={`${field} w-40`} />
            <input name="thkFrom" type="number" step="0.01" placeholder="thk from" className={`${field} w-24`} />
            <input name="thkTo" type="number" step="0.01" placeholder="thk to" className={`${field} w-24`} />
            <input name="param" required placeholder="Parameter (C, YS…)" className={`${field} w-32`} />
            <input name="unit" placeholder="Unit" className={`${field} w-20`} />
            <input name="min" type="number" step="any" placeholder="Min" className={`${field} w-24`} />
            <input name="max" type="number" step="any" placeholder="Max" className={`${field} w-24`} />
            <input name="tolPlus" type="number" step="any" placeholder="Tol +" className={`${field} w-20`} />
            <input name="tolMinus" type="number" step="any" placeholder="Tol −" className={`${field} w-20`} />
            <input name="isNo" placeholder="IS no." className={`${field} w-32`} />
            <input name="clause" placeholder="Clause / table" className={`${field} w-32`} />
            <input name="effectiveFrom" type="date" className={field} />
            <input name="note" placeholder="Note" className={`${field} w-40`} />
            <button className={btn}>Add (pending approval)</button>
          </form>
        )}
        <p className="mt-2 text-xs text-slate-500">A change is a new row, pending until approved; on approval the previous approved row of the same grade / section type / thickness / parameter ends the day before. Pending rows are shown under each test entry box but never used to pass or fail.</p>
      </Card>
    </div>
  );
}
