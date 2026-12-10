import { prisma } from '@/lib/prisma';
import { BomChip } from '@/components/BomChip';
import { can } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { recordsWithoutCopy, suppliedRecord, traceOrder, unmatchedCopies } from '@/modules/registers/server/dispatchDocs';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';
import { LooseCopies } from '@/modules/registers/ui/LooseCopies';

export const metadata = { title: 'Order trace – BOM to dispatch · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const td = 'border-t border-slate-100 p-1';

/**
 * Order trace (user 05-12-2026): each executed order mapped section-wise BOM → indent → material received (incoming
 * supplier invoices) → production → dispatched, and every dispatched section traced back to the supplier invoices it
 * came from (FIFO, actual invoice rate) for order cost tracking. Default window: the last 2 years.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; from?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const money = can(role, 'money.view');
  const orders = await prisma.order.findMany({ where: { orderType: { not: 'REWORK' } }, orderBy: { poDate: 'desc' }, take: 400, select: { id: true, poNumber: true, client: true } });
  const orderId = Number(sp.order) || null;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? '') ? sp.from! : new Date(Date.now() - 2 * 365 * 86400_000).toISOString().slice(0, 10);
  const t = orderId ? await traceOrder(orderId, from) : null;
  const [missing, loose, supplied] = orderId ? await Promise.all([recordsWithoutCopy(orderId, from), unmatchedCopies(orderId), suppliedRecord(orderId)]) : [[], [], null];
  const canAttach = can(role, 'dispatch.edit') || can(role, 'billing.edit') || can(role, 'production.edit');
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h1 className="text-lg font-semibold">Order trace – BOM → indent → received → production → dispatch</h1>
        <p className="text-xs text-slate-600">Dispatched sections are traced back to the incoming supplier invoices (oldest first). Sections come from the invoice / dispatch copies read by OCR – attach them on the Dispatch and Invoice registers.</p>
      </div>
      <form className="flex flex-wrap items-end gap-2 text-sm" method="get">
        <label className="flex flex-col text-xs">Order
          <select name="order" defaultValue={orderId ?? ''} className="rounded border border-slate-300 px-2 py-1 text-sm">
            <option value="">— choose —</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}{o.client ? ` – ${o.client}` : ''}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-xs">From
          <input type="date" name="from" defaultValue={from} className="rounded border border-slate-300 px-2 py-1 text-sm" />
        </label>
        <button className="rounded bg-slate-800 px-3 py-1 text-white">Show</button>
        {orderId ? <BomChip orderId={orderId} className="self-center" /> : null}
      </form>
      {t && (
        <>
          {t.notes.map((n) => <p key={n} className="text-xs text-amber-800">{n}</p>)}
          <section>
            <h2 className="mb-1 font-semibold">Section-wise execution map (kg)</h2>
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th className="p-1">Section</th><th className="p-1 text-right">BOM</th><th className="p-1 text-right">Indent</th><th className="p-1 text-right">Received</th><th className="p-1 text-right">Produced (cut)</th><th className="p-1 text-right">Dispatched (black)</th><th className="p-1">Gap</th></tr></thead>
              <tbody>
                {t.map.map((r) => (
                  <tr key={r.sectionKey}>
                    <td className={td}>{r.sectionKey}</td>
                    <td className={`${td} text-right`}>{kg(r.bomKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.indentKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.receivedKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.producedKg)}</td>
                    <td className={`${td} text-right`}>{kg(r.dispatchedKg)}</td>
                    <td className={`${td} ${r.gap ? 'text-rose-700' : 'text-emerald-700'}`}>{r.gap ?? 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {supplied && supplied.length > 0 && (
            <section>
              <h2 className="mb-1 font-semibold">Backward record – supplied marks (BOM · indent · purchase in)</h2>
              <p className="mb-1 text-xs text-slate-600">A figure that failed the rules is replaced by the rule figure, marked <span className="rounded bg-amber-100 px-1 font-semibold text-amber-900">like this</span>, with the error and the old figure underneath.</p>
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500"><th className="p-1">Mark</th><th className="p-1">Section</th><th className="p-1">BOM line</th><th className="p-1">Indent</th><th className="p-1">Purchase in</th><th className="p-1 text-right">Supplied nos</th><th className="p-1 text-right">Supplied kg</th><th className="p-1">Gaps / corrected stages</th></tr></thead>
                <tbody>
                  {supplied.map((r) => {
                    const fix = (f: string) => r.corrections.find((c) => c.field === f);
                    const cell = (v: number | null, f: string) => {
                      const c = fix(f);
                      return c ? (
                        <td className={`${td} bg-amber-100 text-right`}><b className="text-amber-900">{kg(c.corrected)}</b><div className="text-[10px] font-normal text-rose-700">Error: was {kg(c.legacy)} – {c.rule}</div></td>
                      ) : <td className={`${td} text-right`}>{v === null ? '–' : kg(v)}</td>;
                    };
                    const others = r.corrections.filter((c) => !c.field.startsWith('SALE '));
                    return (
                      <tr key={r.registerLineId}>
                        <td className={td}>{r.markNo ?? '–'}</td>
                        <td className={td}>{r.sectionKey ?? '–'}</td>
                        <td className={`${td} ${r.bomPieceId ? '' : 'text-rose-700'}`}>{r.bomPieceId ? `#${r.bomPieceId}` : 'missing'}</td>
                        <td className={td}>{r.indent}</td>
                        <td className={td}>{r.purchase}</td>
                        {cell(r.suppliedPcs, 'SALE nos')}
                        {cell(r.suppliedKg, 'SALE kg')}
                        <td className={td}>
                          {r.gaps.join('; ')}
                          {others.map((c) => <div key={c.field} className="mt-0.5 rounded bg-amber-100 px-1 text-amber-900">{c.field}: <b>{kg(c.corrected)}</b><span className="ml-1 text-[10px] text-rose-700">Error: was {kg(c.legacy)} – {c.rule}</span></div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
          <section>
            <h2 className="mb-1 font-semibold">Copies to scan – records without a copy ({missing.length})</h2>
            <p className="mb-1 text-xs text-slate-600">Copies found in the mailbox are read and linked automatically. For the rest, attach the copy here: OCR reads it once, the section weights are checked by the rules and saved on the record.</p>
            {!missing.length ? <p className="text-xs text-slate-500">Every record in this period has a copy.</p> : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500"><th className="p-1">Record</th><th className="p-1">No.</th><th className="p-1">Date</th><th className="p-1">Copy</th></tr></thead>
                <tbody>
                  {missing.map((m) => (
                    <tr key={`${m.register}-${m.id}`}>
                      <td className={td}>{m.what}</td>
                      <td className={td}>{m.no}</td>
                      <td className={td}>{m.date ?? '–'}</td>
                      <td className={td}><CopiesCell register={m.register} entryId={m.id} canAttach={canAttach} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {loose.length > 0 && (
            <section>
              <h2 className="mb-1 font-semibold">Copies read, not matched to a record ({loose.length})</h2>
              <LooseCopies copies={loose} records={missing.map((m) => ({ key: `${m.register}:${m.id}`, label: `${m.what} ${m.no} ${m.date ?? ''}` }))} />
            </section>
          )}
          <section>
            <h2 className="mb-1 font-semibold">Dispatch → incoming supplier invoices</h2>
            {!t.lines.length ? <p className="text-xs text-slate-500">No section-wise dispatch lines in this period.</p> : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500"><th className="p-1">Dispatch</th><th className="p-1">Date</th><th className="p-1">Section</th><th className="p-1 text-right">kg (black)</th><th className="p-1">From supplier invoices</th>{money && <th className="p-1 text-right">RM cost (Rs)</th>}<th className="p-1">Note</th></tr></thead>
                <tbody>
                  {t.lines.map((l, i) => (
                    <tr key={i}>
                      <td className={td}>{l.ref}</td>
                      <td className={td}>{l.date}</td>
                      <td className={td}>{l.sectionKey ?? '–'}</td>
                      <td className={`${td} text-right`}>{kg(l.kg)}</td>
                      <td className={td}>{l.from.map((f) => `${f.supplier ?? '–'} inv ${f.invoiceNo ?? '–'} (${f.receiptNo})${money && f.rate !== null ? ` @ Rs ${f.rate}/kg` : ''} × ${kg(f.kg)} kg`).join('; ') || '–'}</td>
                      {money && <td className={`${td} text-right`}>{l.cost === null ? '–' : l.cost.toLocaleString('en-IN')}</td>}
                      <td className={`${td} text-amber-800`}>{l.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
