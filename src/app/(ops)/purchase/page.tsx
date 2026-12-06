import Link from 'next/link';
import { redirect } from 'next/navigation';
import { legacyStockHref, STOCK_PAGE } from '@/lib/factory/stockFilter';
import { currentRole } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { sectionTiles } from '@/modules/orderExec/server/purchase';
import { listIndents } from '@/modules/rm/server/indents';
import { summaryData } from '@/modules/satya/server/summary';
import { stockValueByOrder } from '@/modules/satya/server/physicalStock';
import type { SectionListRow } from '@/modules/satya/types';
import type { StockGroup } from '@/lib/satya/stock';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { inr, mt, shortDate } from '@/lib/ui/format';
import { SectionIcon } from '@/components/hub/Icon';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, RuleTag, Mod, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Indents & Stock · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[purchase]', e); return fb; });

/** The four stock boxes of the App Preview (rule 44) over the app's six stock groups. */
type Box = 'cut-1' | 'cut-0' | 'uncut-1' | 'uncut-0';
const BOX_OF: Record<StockGroup, Box> = {
  CUT_ASSIGNED: 'cut-1', READY: 'cut-1', FOR_MODIFICATION: 'cut-1', CUT_NOT_ASSIGNED: 'cut-0', UNCUT_ASSIGNED: 'uncut-1', UNCUT_FREE: 'uncut-0',
};
const IND: Record<string, Status> = { DRAFT: 'amber', ISSUED: 'green', CANCELLED: 'grey' };

/** Purchase & stock (App Preview): indents, section needs, stock in four boxes, stock by order. */
export default async function Page({ searchParams }: { searchParams: Promise<{ box?: string; t?: string; msg?: string; err?: string; v?: string; g?: string; s?: string; asOf?: string }> }) {
  const role = await currentRole();
  const user = await getSessionUser().catch(() => null);
  const { lang, role: hubRole } = await hubContext(user);
  const prod = hubRole === 'production';
  // Puja 06-12-2026: the factory stock views (?t=as|un|of|rd|sf, the Factory login's stock tiles) are one Stock page
  // with filters (/factory/stock); old links land there with the same filter.
  const sp0 = await searchParams;
  const legacy = legacyStockHref('/purchase', sp0.t);
  if (legacy || prod) redirect(legacy ?? STOCK_PAGE);
  const [tiles, indents, sum, sv] = await Promise.all([
    safe(sectionTiles(), []),
    safe(listIndents({ page: 1, pageSize: 25, sort: { key: 'createdAt', dir: 'desc' }, search: '', filters: {} }).then((p) => p.rows), []),
    safe(summaryData(role), null),
    prod ? Promise.resolve(null) : safe(stockValueByOrder(), null),
  ]);
  const sp = await searchParams;
  const box = sp.box as Box | undefined;
  const rows = sum?.rows ?? [];
  // Rows on hold (Not to be cut – wrong material / to return, or proposed for an order) are never free (fix list 13).
  const inBox = (b: Box) => rows.filter((r) => BOX_OF[r.group] === b && !(b.endsWith('0') && r.hold));
  const held = rows.filter((r) => r.hold);
  const kg = (rs: SectionListRow[]) => rs.reduce((t, r) => t + r.kg, 0);
  const shown = box ? inBox(box) : rows;
  const total = kg(rows);
  const byOrder = new Map<string, { orderId: number | null; kg: number; lots: number }>();
  for (const r of rows) {
    const k = r.poNumber ?? 'Free (no order)';
    const cur = byOrder.get(k) ?? { orderId: r.orderId, kg: 0, lots: 0 };
    byOrder.set(k, { orderId: cur.orderId, kg: cur.kg + r.kg, lots: cur.lots + 1 });
  }
  const BOXES: [Box, string][] = [['cut-1', tr(lang, 'Cut · for an order', 'कटा हुआ · ऑर्डर के लिए')], ['cut-0', tr(lang, 'Cut · free', 'कटा हुआ · फ्री')], ['uncut-1', tr(lang, 'Uncut · for an order', 'बिना कटा · ऑर्डर के लिए')], ['uncut-0', tr(lang, 'Uncut · free', 'बिना कटा · फ्री')]];
  const boxBtn = (b: Box) => {
    const rs = inBox(b);
    return (
      <Link key={b} className={`sb ${b.endsWith('1') ? 'as' : 'fr'} ${box === b ? 'on' : ''}`} href={box === b ? '/purchase#stock-card' : `/purchase?box=${b}#stock-card`}>
        <span className="sbk">{mt(kg(rs))}</span>
        <span className="small">{rs.reduce((t, r) => t + r.pcs, 0).toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {rs.length} {tr(lang, 'lots', 'लॉट')}</span>
      </Link>
    );
  };

  const stock = (
    <Card id="stock-card" title={`${tr(lang, 'Stock as on today', 'आज का स्टॉक')} · ${mt(total)}`} icon="stock" right={<span className="small muted">{tr(lang, 'Tap a box to see only those bars', 'बॉक्स दबाएँ')}</span>}>
      <div className="sbox" id="stock-boxes">
        <span />
        <span className="sbh">{tr(lang, 'For an order', 'ऑर्डर के लिए')}</span>
        <span className="sbh">{tr(lang, 'Free', 'फ्री')}</span>
        <span className="sbh sbr">{tr(lang, 'Cut', 'कटा हुआ')}<span className="small muted" style={{ display: 'block', fontWeight: 400 }}>{tr(lang, 'offcuts and cut pieces', 'टुकड़े')}</span></span>
        {boxBtn('cut-1')}{boxBtn('cut-0')}
        <span className="sbh sbr">{tr(lang, 'Uncut', 'बिना कटा')}<span className="small muted" style={{ display: 'block', fontWeight: 400 }}>{tr(lang, 'full bars as received', 'पूरा बार')}</span></span>
        {boxBtn('uncut-1')}{boxBtn('uncut-0')}
      </div>
      {held.length > 0 && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'On hold, not in Free', 'होल्ड, फ्री में नहीं')}: {mt(kg(held))} · {held.length} {tr(lang, 'lots', 'लॉट')} (<Link className="lnk" href="/factory/stock?f=hold#stock-list">{tr(lang, 'list', 'सूची')}</Link>)</p>}
      {box && <div className="pill-row" style={{ margin: '10px 0' }}><Chip s={box.endsWith('1') ? 'amber' : 'green'}>{BOXES.find((b) => b[0] === box)?.[1]}</Chip><Link className="lnk small" href="/purchase#stock-card">{tr(lang, 'Show all', 'सब दिखाएँ')}</Link></div>}
      <div style={{ height: 10 }} />
      <Tbl
        head={[tr(lang, 'Bar', 'बार'), tr(lang, 'Length', 'लंबाई'), tr(lang, 'Pcs', 'पीस'), 'kg', tr(lang, 'Box', 'बॉक्स'), tr(lang, 'Mark', 'मार्क')]}
        rows={shown.slice(0, 60).map((r) => {
          const b = BOX_OF[r.group];
          return [
            <span key="s"><SectionIcon section={r.section} />{r.section}</span>,
            r.lengthMm != null ? r.lengthMm.toLocaleString('en-IN') : '–',
            r.pcs.toLocaleString('en-IN'),
            Math.round(r.kg).toLocaleString('en-IN'),
            <span key="b"><Chip s="grey">{b.startsWith('cut') ? tr(lang, 'Cut', 'कटा') : tr(lang, 'Uncut', 'बिना कटा')}</Chip> {r.poNumber ? <Lnk href={r.orderId ? `/orders/${r.orderId}` : null}><Chip s="amber">{r.poNumber}</Chip></Lnk> : r.hold ? <Chip s="red">{tr(lang, 'On hold', 'होल्ड')}</Chip> : <Chip s="green">{tr(lang, 'Free', 'फ्री')}</Chip>}{r.keyway ? <> <Chip s="grey">keyway bin</Chip></> : null}</span>,
            [r.partCode, r.markNo].filter(Boolean).join(' · ') || '–',
          ];
        })}
        empty={tr(lang, 'Nothing in this box today', 'आज इस बॉक्स में कुछ नहीं')}
      />
      {shown.length > 60 && <p className="small muted"><Link className="lnk" href="/factory/summary">All {shown.length} rows →</Link></p>}
      <h3 style={{ margin: '16px 0 8px' }}>{tr(lang, 'Stock by order', 'ऑर्डर के हिसाब से स्टॉक')}</h3>
      <Tbl
        head={[tr(lang, 'Order (profit centre)', 'ऑर्डर'), 'kg', tr(lang, 'Lots', 'लॉट')]}
        rows={[...byOrder].sort((a, b) => b[1].kg - a[1].kg).map(([k, o]) => [o.orderId ? <Lnk key="o" href={`/orders/${o.orderId}`}>{k}</Lnk> : <b key="o">{k}</b>, Math.round(o.kg).toLocaleString('en-IN'), o.lots])}
      />
      <p className="small muted" style={{ margin: '6px 0 0' }}>{tr(lang, 'Nobody types the box. The app sets it: receipt makes it Uncut, a cut leaves an offcut as Cut with the same heat and PO, a card or indent makes it For an order, a closed order makes it Free again.', 'बॉक्स कोई नहीं भरता, ऐप ख़ुद लगाता है।')} <RuleTag n={44} /> <RuleTag n={35} /></p>
      {!prod && <p className="src-note">Value of each lot at its own PO rate (rule 45) is not traced yet: {sum?.valuation ?? 'valuation basis not loaded'}.</p>}
    </Card>
  );

  return (
    <Screen>
      <PageHead eyebrow="Purchase & stock" title="Indents, offers and stock" action={<span className="flex gap-3"><Link className="lnk small" href="/purchase/section">Purchase section →</Link><Primary href="/planning/indent" icon="purchase">Raise indent</Primary></span>} />
      <div className="grid two">
        <Card id="indents" title="Indents" icon="purchase" right={<Link className="lnk small" href="/planning/indent">All indents →</Link>}>
          <Tbl
            head={['Indent', 'Order', 'MT', 'Bars', 'Status', 'Made']}
            rows={indents.map((i) => [<Lnk key="i" href={`/orders/${i.orderId}?tab=indent`}>{i.indentNo}</Lnk>, i.poNumber, i.totalMt.toFixed(2), i.totalBars, <Chip key="s" s={IND[i.status] ?? 'grey'}>{i.status}</Chip>, shortDate(i.createdAt)])}
            empty="No indents yet. An indent is made from the approved BOM and cutting plan."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>No PO without an approved indent, and no indent without an approved BOM. <RuleTag n={46} /> <RuleTag n={52} /></p>
        </Card>
        <Card id="pend-ind" title={`Raw material on indents · ${mt(tiles.reduce((a, t) => a + t.requiredKg + t.draftKg + t.legacyKg, 0))}`} right={<Link className="lnk small" href="/planning/purchase">Purchase →</Link>}>
          <Tbl
            head={['Section', 'Issued', 'Received', 'Ordered', 'To order', 'Draft', 'Legacy', 'Orders']}
            rows={tiles.slice(0, 30).map((t) => [<span key="s"><SectionIcon section={t.label} />{t.label}</span>, mt(t.requiredKg), mt(t.receivedKg), mt(t.orderedPendingKg), t.toOrderKg > 0 ? <Chip key="o" s="amber">{mt(t.toOrderKg)}</Chip> : <Chip key="o" s="green">0</Chip>, t.draftKg > 0 ? mt(t.draftKg) : '–', t.legacyKg > 0 ? <span key="l" className="muted">{mt(t.legacyKg)}</span> : '–', t.orders])}
            empty="No indent lines."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            Issued {mt(tiles.reduce((a, t) => a + t.requiredKg, 0))} · Draft – not issued yet {mt(tiles.reduce((a, t) => a + t.draftKg, 0))} · Legacy – old indents of closed contracts {mt(tiles.reduce((a, t) => a + t.legacyKg, 0))}.
            Only issued indents count in To order; Draft lines are ordered once the indent is issued; Legacy lines are a record (purchase traced via Tally), never pending.
          </p>
        </Card>
      </div>
      <div style={{ marginTop: 14 }}>{stock}</div>
      <Card title="More" style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/planning/purchase" icon="purchase">Purchase proposals & suppliers</Mod>
          <Mod href="/factory/rm-inward" icon="stock">RM inward (vendor → PO)</Mod>
          <Mod href="/planning/receipt" icon="stock">RM receipt & cutting plan</Mod>
          <Mod href="/factory/from-stock" icon="stock">Open stock – start now</Mod>
          <Mod href="/factory/stores" icon="purchase">Stores & other purchases</Mod>
          <Mod href="/factory/scrap" icon="stock">Scrap</Mod>
          <Mod href="/stores/traceability" icon="tc">Stock traceability</Mod>
          <Mod href="/admin/costing" icon="money">Purchase master (rates)</Mod>
        </div>
      </Card>
      <Card id="stock-value" title={`Stock value by order · ${mt(sv?.totalKg ?? 0)} · ${inr(sv?.totalValue ?? 0)}`} icon="money" right={<RuleTag n={45} />}>
        <Tbl
          head={['Order', 'kg', 'Value', 'Rate basis']}
          rows={(sv?.rows ?? []).map((r) => [r.orderId ? <Lnk key="o" href={`/orders/${r.orderId}`}>{r.poNumber}</Lnk> : r.poNumber, r.kg.toLocaleString('en-IN'), r.value !== null ? inr(r.value) : '–', <span key="n" className="small muted">{r.rateNote}</span>])}
          empty="No stock."
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>Every stock row traced back to the order it is reserved for (free stock separately). Valued at the section's Costing Master RM rate of today until PO rates of old stock are loaded.</p>
      </Card>
    </Screen>
  );
}
