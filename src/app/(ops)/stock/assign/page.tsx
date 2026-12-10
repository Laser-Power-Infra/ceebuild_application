import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { assignCandidates, autoAssignFreeStock } from '@/modules/satya/server/assign';
import { isAdminRole } from '@/lib/auth/session';
import { autoAssignStockForm, stockAssignForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';

export const metadata = { title: 'Assign stock · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Assign a free / unassigned stock row to an order (user 04-12-2026): orders that can use it, pieces per bar, scrap %; Puja approves. */
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; msg?: string; auto?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  if (sp.auto && user) return <AutoAssign lang={lang} admin={isAdminRole(user.role)} msg={sp.msg} user={user} />;
  const id = Number(sp.id) || 0;
  const data = id ? await assignCandidates(id).catch((e: Error) => e) : new Error('Pick a stock row from the stock tiles.');
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Stock', 'स्टॉक')} title={tr(lang, 'Assign to an order', 'ऑर्डर पर दें')} action={<Link className="secondary" href="/purchase">{tr(lang, 'Back to stock', 'स्टॉक पर वापस')}</Link>} />
      <Msg msg={sp.msg} />
      {data instanceof Error ? (
        <p className="small" style={{ color: 'var(--bad)' }}>{data.message}</p>
      ) : (
        <Card title={`${data.row.section} · ${data.row.lengthMm} mm × ${data.row.qty}${data.row.assignedTo ? ` · ${tr(lang, 'now assigned to', 'अभी')} ${data.row.assignedTo}` : ''}`} icon="stock">
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Open pcs', 'बाकी पीस'), tr(lang, 'Lengths needed', 'लंबाई'), tr(lang, 'Pcs per bar', 'पीस प्रति बार'), tr(lang, 'Scrap %', 'स्क्रैप %'), '']}
            rows={data.candidates.map((c) => [
              <span key="o"><b>{c.poNumber}</b>{c.client ? <div className="small muted">{c.client}</div> : null}</span>,
              c.openPcs,
              c.lengths.slice(0, 6).join(', '),
              c.piecesPerBar,
              <Chip key="s" s={c.scrapPct <= 5 ? 'green' : c.scrapPct <= 15 ? 'amber' : 'red'}>{c.scrapPct} %</Chip>,
              <form key="f" action={stockAssignForm} className="flex gap-1">
                <input type="hidden" name="_back" value={`/stock/assign?id=${data.row.id}`} />
                <input type="hidden" name="stockId" value={data.row.id} />
                <input type="hidden" name="orderId" value={c.orderId} />
                {/* Backlog 3.10: part of the row – default = the bars this order needs (open pcs ÷ pcs per bar), the rest stays free. */}
                <input name="pcs" type="number" min={1} max={data.row.qty} defaultValue={Math.max(1, Math.min(data.row.qty, Math.ceil(c.openPcs / Math.max(1, c.piecesPerBar))))} title={`Bars to assign (1–${data.row.qty}); the order needs about ${Math.ceil(c.openPcs / Math.max(1, c.piecesPerBar))}`} className={`${field} w-16`} />
                <button className={btn}>{tr(lang, 'Ask Puja', 'पूजा जी से मंज़ूरी')}</button>
              </form>
            ])}
            empty={tr(lang, 'No open order needs this section at this length.', 'इस लंबाई का किसी ऑर्डर में काम नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Part of a row can be assigned: the bars box starts at what the order needs, the rest of the row stays free. Lowest scrap first; a higher-scrap order can still be chosen. The bars are held from every plan, card and production entry until Puja approves; then they are reserved to the order.', 'कम स्क्रैप पहले; ज़्यादा स्क्रैप वाला भी चुन सकते हैं। पूजा जी की मंज़ूरी तक बार किसी प्लान / कार्ड में नहीं जाएगा।')}</p>
        </Card>
      )}
    </Screen>
  );
}

/** Auto-assign preview (Puja 07-12-2026): every free stock row -> the lowest-scrap order that needs it; Admin applies. */
async function AutoAssign({ lang, admin, msg, user }: { lang: Parameters<typeof tr>[0]; admin: boolean; msg?: string; user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>> }) {
  const list = await autoAssignFreeStock(user, { dry: true }).catch((e: Error) => e);
  const will = list instanceof Error ? [] : list.filter((x) => x.bars > 0);
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Stock', 'स्टॉक')} title={tr(lang, 'Auto-assign free stock', 'फ्री स्टॉक ऑटो-असाइन')} action={<Link className="secondary" href="/factory/stock">{tr(lang, 'Back to stock', 'स्टॉक पर वापस')}</Link>} />
      <Msg msg={msg} />
      {list instanceof Error ? (
        <p className="small" style={{ color: 'var(--bad)' }}>{list.message}</p>
      ) : (
        <Card title={`${will.reduce((t, x) => t + x.bars, 0)} ${tr(lang, 'bar(s) to assign', 'बार असाइन होंगे')} · ${list.length} ${tr(lang, 'line(s)', 'लाइन')}`} icon="stock">
          <Tbl
            head={[tr(lang, 'Stock row', 'स्टॉक'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length', 'लंबाई'), tr(lang, 'Bars', 'बार'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Pcs per bar', 'पीस प्रति बार'), tr(lang, 'Scrap %', 'स्क्रैप %'), '']}
            rows={list.map((x, n) => [
              <Link key={`r${n}`} className="lnk" href={`/stock/assign?id=${x.stockId}`}>#{x.stockId}</Link>,
              x.section,
              `${x.lengthMm} mm`,
              x.bars || '–',
              x.poNumber ?? '–',
              x.piecesPerBar ?? '–',
              x.scrapPct == null ? '–' : <Chip key={`s${n}`} s={x.scrapPct <= 5 ? 'green' : x.scrapPct <= 15 ? 'amber' : 'red'}>{x.scrapPct} %</Chip>,
              <span key={`n${n}`} className="small muted">{x.note}</span>,
            ])}
            empty={tr(lang, 'No free stock rows.', 'कोई फ्री स्टॉक नहीं।')}
          />
          {admin && will.length > 0 ? (
            <form action={autoAssignStockForm} className="mt-3 flex items-center gap-3">
              <input type="hidden" name="_back" value="/stock/assign?auto=1" />
              <label className="small"><input type="checkbox" name="checked" /> {tr(lang, 'I checked the list', 'लिस्ट देख ली')}</label>
              <button className={btn}>{tr(lang, 'Assign all as listed', 'सब असाइन करें')}</button>
            </form>
          ) : null}
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Each free row goes to the order using it with the lowest scrap, as many bars as its open pieces need; the rest to the next order, else it stays free. Rows on hold or "Not to be cut" are left alone. Applied by Admin = approved; logged, and the production plan of each order is refreshed.', 'हर फ्री बार कम स्क्रैप वाले ऑर्डर पर; बाकी फ्री रहेगा।')}</p>
        </Card>
      )}
    </Screen>
  );
}
