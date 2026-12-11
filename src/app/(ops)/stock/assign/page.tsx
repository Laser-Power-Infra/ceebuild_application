import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { assignCandidates, autoAssignFreeStock } from '@/modules/satya/server/assign';
import { isAdminRole } from '@/lib/auth/session';
import { autoAssignStockForm, stockAssignForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';
import { worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Assign stock · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Assign a free / unassigned stock row to an order (user 04-12-2026): orders that can use it, pieces per bar, scrap %;
 * Puja approves. Rule 235 (Puja 11-12-2026): live orders only, OPEN = BOM − dispatched − ready − in process − allocated
 * − pending − on indent (hover = the breakdown); an order with no open need is not offered; earmarked stock only to its
 * orders; "Replace indent" offers stock against pieces of an issued indent not yet received. Rule 241 (Puja 11-12-2026):
 * a factory stock screen – orders by works order no. (WO-<id>) only, no PO / party.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; msg?: string; auto?: string; ri?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  if (sp.auto && user) return <AutoAssign lang={lang} admin={isAdminRole(user.role)} msg={sp.msg} user={user} />;
  const id = Number(sp.id) || 0;
  const replaceIndent = sp.ri === '1';
  const data = id ? await assignCandidates(id, { replaceIndent }).catch((e: Error) => e) : new Error('Pick a stock row from the stock tiles.');
  const back = `/stock/assign?id=${id}${replaceIndent ? '&ri=1' : ''}`;
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Stock', 'स्टॉक')} title={tr(lang, 'Assign to an order', 'ऑर्डर पर दें')} action={<Link className="secondary" href="/purchase">{tr(lang, 'Back to stock', 'स्टॉक पर वापस')}</Link>} />
      <Msg msg={sp.msg} />
      {data instanceof Error ? (
        <p className="small" style={{ color: 'var(--bad)' }}>{data.message}</p>
      ) : (
        <Card title={`${data.row.section} · ${data.row.lengthMm} mm × ${data.row.qty}${data.row.assignedTo ? ` · ${tr(lang, 'now assigned to', 'अभी')} ${data.row.assignedTo}` : ''}`} icon="stock">
          {data.row.earmark ? <p className="small" style={{ margin: '0 0 8px', color: 'var(--bad)' }}><b>{tr(lang, 'Earmarked', 'आरक्षित')}:</b> {data.row.earmark}</p> : null}
          <form method="get" action="/stock/assign" className="mb-2 flex items-center gap-2">
            <input type="hidden" name="id" value={data.row.id} />
            <label className="small" title={tr(lang, 'Pieces of an issued indent not yet received are normally not offered from stock. Tick to offer stock against them (the indent is then to be reduced).', 'जारी इंडेंट के आने वाले पीस पर भी स्टॉक दिखाएँ।')}>
              <input type="checkbox" name="ri" value="1" defaultChecked={replaceIndent} /> {tr(lang, 'Replace indent (offer stock against pieces on an issued indent not yet received)', 'इंडेंट बदलें (जारी इंडेंट के पीस पर स्टॉक)')}
            </label>
            <button className="secondary small">{tr(lang, 'Refresh', 'रीफ्रेश')}</button>
          </form>
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Open pcs', 'बाकी पीस'), tr(lang, 'Lengths needed', 'लंबाई'), tr(lang, 'Pcs per bar', 'पीस प्रति बार'), tr(lang, 'Scrap %', 'स्क्रैप %'), '']}
            rows={data.candidates.map((c) => [
              <b key="o">{worksOrderNo(c.orderId)}</b>,
              <span key="n" title={c.needText} style={{ cursor: 'help', borderBottom: '1px dotted currentColor' }}>
                {c.openPcs}
                {c.need.onIndent > 0 ? <div className="small muted">{c.need.onIndent} {replaceIndent ? tr(lang, 'on indent (offered)', 'इंडेंट पर (दिखाए)') : tr(lang, 'on indent', 'इंडेंट पर')}</div> : null}
              </span>,
              c.lengths.slice(0, 6).join(', '),
              c.piecesPerBar,
              <Chip key="s" s={c.scrapPct <= 5 ? 'green' : c.scrapPct <= 15 ? 'amber' : 'red'}>{c.scrapPct} %</Chip>,
              <form key="f" action={stockAssignForm} className="flex gap-1">
                <input type="hidden" name="_back" value={back} />
                <input type="hidden" name="stockId" value={data.row.id} />
                <input type="hidden" name="orderId" value={c.orderId} />
                {replaceIndent ? <input type="hidden" name="replaceIndent" value="1" /> : null}
                {/* Backlog 3.10: part of the row – default = the bars this order needs (open pcs ÷ pcs per bar), the rest stays free. */}
                <input name="pcs" type="number" min={1} max={data.row.qty} defaultValue={Math.max(1, Math.min(data.row.qty, Math.ceil(c.openPcs / Math.max(1, c.piecesPerBar))))} title={`Bars to assign (1–${data.row.qty}); the order needs about ${Math.ceil(c.openPcs / Math.max(1, c.piecesPerBar))}`} className={`${field} w-16`} />
                <button className={btn}>{tr(lang, 'Ask Puja', 'पूजा जी से मंज़ूरी')}</button>
              </form>
            ])}
            empty={tr(lang, 'No open need – no live order needs this section at this length.', 'कोई बाकी ज़रूरत नहीं – इस लंबाई का किसी चालू ऑर्डर में काम नहीं।')}
          />
          {data.notOffered.length ? (
            <details className="mt-2">
              <summary className="small">{tr(lang, 'Not offered', 'नहीं दिखाए')} · {data.notOffered.length} {tr(lang, 'order(s) with this section', 'ऑर्डर')}</summary>
              <Tbl
                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Why', 'क्यों'), tr(lang, 'BOM / dispatched / ready / in process / allocated / pending / on indent / OPEN', 'BOM / भेजा / तैयार / काम में / दिया / बाकी मंज़ूरी / इंडेंट / बाकी')]}
                rows={data.notOffered.map((o) => [<b key="p">{worksOrderNo(o.orderId)}</b>, o.why.replace(/ by PO .*$/, ' by a later order').replace(/ to PO .*$/, ' to another order'), <span key="t" className="small muted">{o.needText ?? '–'}</span>])}
              />
            </details>
          ) : null}
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Open pcs = BOM − dispatched − ready / made − in process (open cards, cutting jobs) − allocated (bars already reserved to the order) − pending approvals − on an issued indent not yet received; hover for the breakdown. Dispatched, closed, cancelled and superseded orders are not offered. Part of a row can be assigned: the bars box starts at what the order needs, the rest of the row stays free. Lowest scrap first; a higher-scrap order can still be chosen. The bars are held from every plan, card and production entry until Puja approves; then they are reserved to the order.', 'बाकी पीस = BOM − भेजा − तैयार − काम में − दिया − मंज़ूरी बाकी − इंडेंट पर। कम स्क्रैप पहले; पूजा जी की मंज़ूरी तक बार किसी प्लान / कार्ड में नहीं जाएगा।')}</p>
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
              x.orderId ? worksOrderNo(x.orderId) : '–',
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
