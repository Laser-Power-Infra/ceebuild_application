import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { bomItemDetail } from '@/modules/itemMaster/server/items';
import { MoveOrderRev, ReviseForm } from '@/modules/itemMaster/ui/forms';

export const metadata = { title: 'Item master · Ceebuild' };
export const dynamic = 'force-dynamic';

/** One master item: revisions with the change comparison, running orders and the revision each is on. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const [it, role] = await Promise.all([bomItemDetail(n), currentRole()]);
  if (!it) notFound();
  const admin = isAdminRole(role);
  const cur = it.revisions.find((r) => r.id === it.currentRevId) ?? it.revisions[0];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link className="text-[12px] text-blue-800 hover:underline" href="/costing/items">← Item / BOM master</Link>
        <h1 className="text-xl font-semibold text-slate-900">
          {it.itemCode} – {it.name}
        </h1>
        <p className="text-xs text-slate-700">
          {[it.itemType, it.utility, it.state, it.finish, it.uom].filter(Boolean).join(' · ') || '–'} · current Rev {cur?.revNo ?? '–'} · added by {it.createdByName ?? '–'}
          {it.notDupReason ? ` · not a duplicate because: ${it.notDupReason}` : ''}
        </p>
      </div>
      {admin && (
        <section className={card}>
          <h2 className="mb-1 text-sm font-semibold text-slate-900">New master revision (Puja / Admin)</h2>
          <p className="mb-2 text-[11px] text-slate-600">Only from an approved library drawing or an approved revision with its approval ref. Running orders are kept on the revision they are on.</p>
          <ReviseForm id={it.id} drawings={it.drawings} />
        </section>
      )}
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Revisions</h2>
        <table className="mt-2 w-full min-w-[900px] border-collapse">
          <thead>
            <tr>
              {['Rev', 'Status', 'Source', 'Drawing', 'Approval ref', 'Wt/set kg', 'Lines', 'Changes vs previous', 'By'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {it.revisions.map((r) => (
              <tr key={r.id}>
                <td className={`${td} font-semibold`}>Rev {r.revNo}</td>
                <td className={td}>
                  <Badge tone={r.status === 'CURRENT' ? 'green' : 'slate'}>{r.status === 'CURRENT' ? 'Current' : 'Superseded'}</Badge>
                </td>
                <td className={td}>{r.source.replace(/_/g, ' ').toLowerCase()}</td>
                <td className={td}>{r.drawingRef ?? '–'}</td>
                <td className={td}>{[r.approvalRef, r.approvalDate].filter(Boolean).join(' dt ') || '–'}</td>
                <td className={td}>{r.setWtKg ?? '–'}</td>
                <td className={td}>{r.lineCount}</td>
                <td className={`${td} text-[11px]`}>
                  {r.changes ? (
                    <>
                      {r.changes.wtDeltaKg !== null && (
                        <div className="font-semibold">
                          Weight {r.changes.wtDeltaKg > 0 ? '+' : ''}
                          {r.changes.wtDeltaKg} kg{r.changes.wtDeltaPct !== null ? ` (${r.changes.wtDeltaPct} %)` : ''}
                        </div>
                      )}
                      {r.changes.changes.slice(0, 12).map((c, i) => (
                        <div key={i} className={c.kind === 'ADDED' ? 'text-emerald-800' : c.kind === 'REMOVED' ? 'text-rose-800' : 'text-amber-800'}>
                          {c.kind.toLowerCase()} {c.key}: {c.before ?? ''}{c.before && c.after ? ' → ' : ''}{c.after ?? ''}
                        </div>
                      ))}
                      {r.changes.changes.length > 12 && <div>… {r.changes.changes.length - 12} more</div>}
                    </>
                  ) : (
                    'first BOM'
                  )}
                </td>
                <td className={td}>{r.createdByName ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={`${card} overflow-x-auto p-0`}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Orders on this item ({it.orders.length})</h2>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr>
              {['Order', 'Docket', 'Client', 'On revision', 'Kept / moved'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {it.orders.length === 0 && (
              <tr>
                <td colSpan={5} className={`${td} py-4 text-center text-slate-700`}>No order yet.</td>
              </tr>
            )}
            {it.orders.map((o) => (
              <tr key={o.orderId}>
                <td className={td}>
                  <Link className="text-blue-800 hover:underline" href={`/orders/${o.orderId}`}>{o.poNumber}</Link>
                  {o.closed && <span className="ml-1"><Badge tone="slate">closed</Badge></span>}
                </td>
                <td className={td}>{o.docketNo ?? '–'}</td>
                <td className={td}>{o.client ?? '–'}</td>
                <td className={td}>
                  {admin ? <MoveOrderRev id={it.id} orderId={o.orderId} revs={it.revisions.map((r) => ({ id: r.id, revNo: r.revNo }))} current={o.revId} /> : o.revNo !== null ? `Rev ${o.revNo}` : '–'}
                  {o.revId !== it.currentRevId && <span className="ml-1"><Badge tone="amber">older revision</Badge></span>}
                </td>
                <td className={td}>{o.movedBy ? `moved by ${o.movedBy}` : o.pinned ? 'kept on its revision' : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {cur && (
        <section className={`${card} overflow-x-auto p-0`}>
          <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Master BOM – Rev {cur.revNo}</h2>
          <table className="mt-2 w-full border-collapse">
            <thead>
              <tr>
                {['Mark', 'Description', 'Section', 'Length mm', 'Qty/set', 'Category'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cur.lines.map((l, i) => (
                <tr key={i}>
                  <td className={td}>{l.markNo ?? '–'}</td>
                  <td className={td}>{l.description ?? '–'}</td>
                  <td className={td}>{l.section ?? l.rateKey ?? '–'}</td>
                  <td className={td}>{l.lengthMm ?? '–'}</td>
                  <td className={td}>{l.qtyPerSet ?? '–'}</td>
                  <td className={td}>{l.category}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
