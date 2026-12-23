import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { BomChip } from '@/components/BomChip';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { getSessionUser } from '@/lib/auth/server';
import { steelStock } from '@/modules/satya/server/steelStock';
import type { SectionListRow } from '@/modules/satya/types';
import { storePopupData } from '@/modules/satya/server/storePopups';
import { StorePopups } from '@/modules/satya/ui/StorePopups';
import { StoreStockPage } from '@/modules/rm/ui/StoreStockPage';
import { listStoreStockAction } from '@/app/actions/storeStock';
import { entryDeleteStates } from '@/modules/stores/server/entryDelete';
import { stockRowRefs } from '@/modules/production/server/stockPlanReduce';
import { stockOriginsFor } from '@/modules/stores/server/stockOrigin';
import { EntryDeleteCell } from '@/modules/stores/ui/EntryDelete';
import { StockPending } from '@/modules/finance/ui/FlowPending';
import { Msg } from '@/modules/stores/ui/kit';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { mt } from '@/lib/ui/format';
import { FilterHead } from '@/components/hub/FilterHead';
import { Screen, PageHead, Card, Chip, Tbl, Lnk } from '@/components/hub/ui';
import { fixHref } from '@/lib/ui/fixHref';
import { MadeView, OffcutView } from '@/modules/stores/ui/StockTakeViews';
import { MADE_VIEW, OFFCUT_VIEW, STOCK_FILTERS, STOCK_PAGE, STORE_REGISTER, rowsOfFilter, stockFilterHref, stockFilterOf, stockTotals } from '@/lib/factory/stockFilter';
import { dayRangeText, filterStockList, hasStockListFilter, parseStockListQuery, stockListFilterText, stockListOptions } from '@/lib/factory/stockListFilter';
import { ddmmyyyy } from '@/lib/ui/drill';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { workInHand } from '@/modules/viewBy/server/workInHand';
import { ViewByPanel } from '@/modules/viewBy/ui/ViewByPanel';

export const metadata = { title: 'Stock · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Stock (Puja 06-12-2026 one page; 17-12-2026 only her 4 boxes, rule 44): cut or uncut, for an order or free. No "on
 * hold" stock; the store register (add / edit offcuts) is a link in the head. The box is in the URL (?f=), every box shows its total, the list starts with the filter line (tile rule) and ends with the total line. No money.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string; msg?: string } & Record<string, string | string[] | undefined>> }) {
  let readErr: string | null = null;
  // Independent reads together. Steel stock = same rows and figures as the Home "Steel stock" tile (fix list 12, one function).
  const [sp, role, user, sum, pop] = await Promise.all([
    searchParams,
    currentRole(),
    getSessionUser().catch(() => null),
    steelStock().catch((e) => ((readErr = e instanceof Error ? e.message : String(e)), null)),
    storePopupData().catch(() => null),
  ]);
  const { lang } = await hubContext(user);
  const sel = stockFilterOf(sp.f);
  const rows = sum?.rows ?? [];
  // List filters (Puja 11-12-2026): section, length range, stock type, order / free, words, "Available only";
  // on top of the chip, in the URL (src/lib/factory/stockListFilter.ts).
  const lq = parseStockListQuery(sp);
  const chipRows = rowsOfFilter(rows, sel);
  const opts = stockListOptions(chipRows);
  const list = filterStockList(chipRows, lq).slice().sort((a, b) => a.section.localeCompare(b.section) || (b.lengthMm ?? 0) - (a.lengthMm ?? 0));
  const tot = stockTotals(list);
  const back = `${STOCK_PAGE}${sel ? `?f=${sel.key}` : ''}`;
  const filterText = stockListFilterText(lq);

  // Entry delete with Admin approval (Puja 07-12-2026): store rows get Request delete / Delete (Admin) + their state.
  const storeIds = list.slice(0, 300).filter((r) => r.key.startsWith('STORE|') && r.sourceId).map((r) => r.sourceId!);
  const delStates = user && storeIds.length ? await entryDeleteStates('STORE_STOCK', storeIds, user).catch(() => null) : null;
  // Stock first (Puja 10-12-2026): a row reserved / allocated to an order shows the PO + mark (allocation / cutting job).
  const cutIds = list.slice(0, 300).filter((r) => r.key.startsWith('CUTPIECE|') && r.sourceId).map((r) => r.sourceId!);
  const refs = storeIds.length || cutIds.length ? await stockRowRefs(storeIds, cutIds).catch(() => null) : null;
  // Rule 299 (Puja 21-12-2026): which order the bar / offcut / cut piece was bought or cut for, and how that was decided.
  const origins = storeIds.length || cutIds.length ? await stockOriginsFor(storeIds, cutIds).catch(() => null) : null;
  const originOf = (r: SectionListRow) => (r.sourceId ? origins?.get(`${r.key.startsWith('STORE|') ? 'STORE' : 'CUT_PIECE'}|${r.sourceId}`) ?? null : null);
  const refsOf = (r: SectionListRow) => (r.sourceId ? (refs?.get(`${r.key.startsWith('STORE|') ? 'STORE' : 'CUTPIECE'}|${r.sourceId}`) ?? []) : []);
  const approvalsHref = fixHref(role, '/approvals');
  const delCell = (r: SectionListRow) =>
    delStates && r.key.startsWith('STORE|') && r.sourceId ? (
      <EntryDeleteCell kind="STORE_STOCK" id={r.sourceId} st={delStates.rows[r.sourceId]} ready={delStates.ready} label={`${r.section} ${r.lengthMm ?? ''} mm × ${r.pcs}`} />
    ) : null;
  const action = (r: SectionListRow) => {
    const d = delCell(r);
    const a = baseAction(r);
    return d ? <span className="flex flex-col gap-1">{a}{d}</span> : a;
  };
  const baseAction = (r: SectionListRow) => {
    // What is still to be settled on the row and where (Puja 17-12-2026: a remark, not a separate stock).
    if (r.remark) {
      const cut = /not to be cut/i.test(r.remark);
      // Fix button (Puja 20-12-2026): a row to measure opens the store register row to enter length / weight.
      const measure = /measure|length and weight/i.test(r.remark);
      const href = cut || measure ? fixHref(role, '/factory/stock?f=store') : /with (Puja|Admin)/.test(r.remark) ? approvalsHref : null;
      return <span className="flex flex-col gap-1"><Chip s="amber">{r.remark}</Chip>{href ? <Lnk href={href}>{cut ? 'Edit store row →' : measure ? 'Fix – measure →' : 'Approvals →'}</Lnk> : null}</span>;
    }
    const assign = r.key.startsWith('STORE|') && r.sourceId ? <Lnk href={`/stock/assign?id=${r.sourceId}`}>{tr(lang, 'Assign to order', 'ऑर्डर पर दें')}</Lnk> : null;
    // Store bars reserved to an order (Puja 09-12-2026): reassign to another order goes through Puja's approval.
    if (r.group === 'UNCUT_ASSIGNED' && r.key.startsWith('STORE|') && r.sourceId) return <span className="flex flex-col gap-1"><span className="muted">{r.status}</span><Lnk href={`/stock/assign?id=${r.sourceId}`}>{tr(lang, 'Reassign (Puja approves)', 'दूसरे ऑर्डर पर (पूजा जी)')}</Lnk></span>;
    if (r.group === 'UNCUT_FREE') return <span className="flex gap-3">{assign}<Lnk href="/production/plan">{tr(lang, "Add to today's cutting", 'आज की कटिंग में')}</Lnk></span>;
    if (r.group === 'CUT_NOT_ASSIGNED') return r.scrapRequestId ? <span className="flex flex-col gap-1"><Chip s="amber">{tr(lang, 'Scrap – with Puja', 'स्क्रैप – पूजा जी')} #{r.scrapRequestId}</Chip>{approvalsHref && <Lnk href={approvalsHref}>Approvals →</Lnk>}</span> : <span className="flex gap-3">{assign}<Lnk href="/receive?home=stock&stage=out">{tr(lang, 'Scrap', 'स्क्रैप')}</Lnk></span>;
    if (r.divertiblePcs > 0 && r.canGoTo.length) return <Lnk href={`/factory/summary?order=${r.orderId ?? ''}`}>{tr(lang, 'Reassign (Puja approves)', 'दूसरे ऑर्डर पर (पूजा जी)')}</Lnk>;
    return <span className="muted">{r.status}</span>;
  };
  const chip = (key: string | null, label: string, color: string, t: { kg: number; pcs: number; sections: number }) => {
    const on = (sel?.key ?? null) === key;
    return (
      <Link key={key ?? 'all'} href={stockFilterHref(key)} className="rounded-xl p-3 text-white" style={{ background: color, outline: on ? '3px solid #0f172a' : 'none', textDecoration: 'none' }} aria-current={on ? 'page' : undefined}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{label}</div>
        <div style={{ fontSize: 22, fontWeight: 800 }}>{mt(t.kg)}</div>
        <div style={{ fontSize: 12, opacity: 0.9 }}>{t.pcs.toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {t.sections} {tr(lang, 'sections', 'सेक्शन')}</div>
      </Link>
    );
  };

  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Factory · Stock', 'फैक्ट्री · स्टॉक')} title={tr(lang, 'Stock', 'स्टॉक')} action={<span className="flex flex-wrap gap-2"><Link className="secondary" href={stockFilterHref(OFFCUT_VIEW.key)}>{tr(lang, OFFCUT_VIEW.en, OFFCUT_VIEW.hi)}</Link><Link className="secondary" href={stockFilterHref(MADE_VIEW.key)}>{tr(lang, MADE_VIEW.en, MADE_VIEW.hi)}</Link><Link className="secondary" href="/stock/assign?auto=1">{tr(lang, 'Auto-assign free stock', 'फ्री स्टॉक ऑटो-असाइन')}</Link><Link className="secondary" href={stockFilterHref(STORE_REGISTER.key)}>{tr(lang, STORE_REGISTER.en, STORE_REGISTER.hi)}</Link><Link className="secondary" href="/factory/stock/deleted">{tr(lang, 'Deleted entries', 'हटाई गई एंट्री')}</Link></span>} />
      <Msg msg={sp.msg} />
      {/* The table inside the closed pop-up is no table of the page: without this the list sat behind a "Table 1" tab. */}
      {pop && <div data-no-autotab><StorePopups sections={pop.sections} lines={pop.lines} back={back} /></div>}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 10, marginBottom: 14 }}>
        {chip(null, tr(lang, 'All stock', 'पूरा स्टॉक'), '#0f172a', stockTotals(rows))}
        {STOCK_FILTERS.map((f) => chip(f.key, tr(lang, f.en, f.hi), f.color, stockTotals(rowsOfFilter(rows, f))))}
      </div>
      {!sel && (await workInHand().then((w) => (w.length ? <Card title={tr(lang, 'Work in hand · cut, made and balance', 'काम बाकी')}><ViewByPanel rows={w} initial="section" /></Card> : null)).catch(() => null))}
      {/* rule 303 (Puja 22-12-2026): offcuts assigned / unassigned, and old stock with work done, matched mark-wise. */}
      {sel?.key === OFFCUT_VIEW.key ? (
        <OffcutView lang={lang} t={String(sp.t ?? 'as')} rows={rows} canEdit={can(role, 'stock.edit')} />
      ) : sel?.key === MADE_VIEW.key ? (
        <MadeView lang={lang} shape={String(sp.t ?? '')} m={Number(sp.m) || null} canEdit={can(role, 'stock.edit')} />
      ) : sel && !sel.groups ? (
        <Card id="stock-list" title={tr(lang, sel.en, sel.hi)} icon="stock" right={<Link className="lnk small" href={STOCK_PAGE}>{tr(lang, 'All stock', 'पूरा स्टॉक')}</Link>}>
          <FilterHead back={STOCK_PAGE} tile={tr(lang, sel.en, sel.hi)} n={list.length} noun={['row', 'rows']} filter={tr(lang, 'store register (add / edit offcuts below)', 'स्टोर रजिस्टर')} />
          <div className="flex flex-col gap-2 pt-2">
            <StockPending />
          </div>
          <StoreStockPage canEdit={can(role, 'stock.edit')} admin={isAdminRole(role)} initial={await listStoreStockAction()} />
        </Card>
      ) : (
        <Card id="stock-list" title={`${sel ? tr(lang, sel.en, sel.hi) : tr(lang, 'All stock', 'पूरा स्टॉक')} · ${mt(tot.kg)}`} icon="stock">
          <FilterHead
            back={STOCK_PAGE}
            tile={sel ? tr(lang, sel.en, sel.hi) : tr(lang, 'All stock', 'पूरा स्टॉक')}
            figure={mt(tot.kg)}
            n={list.length}
            noun={['row', 'rows']}
            filter={filterText ?? (sel ? null : tr(lang, 'no filter', 'कोई फ़िल्टर नहीं'))}
            why0={readErr ? `stock could not be read: ${readErr}` : tr(lang, 'no stock row in this filter today', 'आज इस फ़िल्टर में कुछ नहीं')}
          />
          {/* List filters (Puja 11-12-2026) + "Available only" toggle with Refresh next to it: a plain GET form, so the
              filtered list is in the URL and Refresh re-reads the stock with the same filters. */}
          <form method="get" action={`${STOCK_PAGE}#stock-list`} className="flex flex-wrap items-end gap-3" style={{ marginTop: 10, fontSize: 14 }}>
            {sel ? <input type="hidden" name="f" value={sel.key} /> : null}
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'Section', 'सेक्शन')}</span>
              <select name="sec" defaultValue={lq.sec ?? ''}>
                <option value="">{tr(lang, 'All', 'सब')}</option>
                {opts.sections.map(([s, n]) => (
                  <option key={s} value={s}>{`${s} (${n})`}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'Length from (mm)', 'लंबाई से')}</span>
              <input type="number" name="lmin" min={0} step={1} defaultValue={lq.lmin ?? ''} style={{ width: 100 }} />
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'to (mm)', 'तक')}</span>
              <input type="number" name="lmax" min={0} step={1} defaultValue={lq.lmax ?? ''} style={{ width: 100 }} />
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'Type', 'प्रकार')}</span>
              <select name="grp" defaultValue={lq.grp ?? ''}>
                <option value="">{tr(lang, 'All', 'सब')}</option>
                {opts.groups.map(([k, label, n]) => (
                  <option key={k} value={k}>{`${label} (${n})`}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'Order', 'ऑर्डर')}</span>
              <select name="ord" defaultValue={lq.ord ?? ''}>
                <option value="">{tr(lang, 'All', 'सब')}</option>
                <option value="FREE">{`${tr(lang, 'Free (no order)', 'फ्री')} (${opts.free})`}</option>
                {opts.orders.map(([wo, n]) => (
                  <option key={wo} value={wo}>{`${wo} (${n})`}</option>
                ))}
              </select>
            </label>
            {/* Date filters (Puja 11-12-2026): since when the material is in stock, and the production entry date; a row
                without the date is left out while the filter is set (src/lib/factory/stockDates.ts). */}
            <label className="flex flex-col" title={`${opts.since.n} ${tr(lang, 'rows with this date', 'पंक्तियों में यह तारीख')}${opts.since.n ? ` (${dayRangeText(opts.since.min, opts.since.max)})` : ''}`}>
              <span className="small muted">{tr(lang, 'In stock from', 'स्टॉक में – से')}</span>
              <input type="date" name="sf" defaultValue={lq.sf ?? ''} />
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'to', 'तक')}</span>
              <input type="date" name="st" defaultValue={lq.st ?? ''} />
            </label>
            <label className="flex flex-col" title={`${opts.entry.n} ${tr(lang, 'rows with this date', 'पंक्तियों में यह तारीख')}${opts.entry.n ? ` (${dayRangeText(opts.entry.min, opts.entry.max)})` : ''}`}>
              <span className="small muted">{tr(lang, 'Production entry from', 'प्रोडक्शन एंट्री – से')}</span>
              <input type="date" name="pf" defaultValue={lq.pf ?? ''} />
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'to', 'तक')}</span>
              <input type="date" name="pt" defaultValue={lq.pt ?? ''} />
            </label>
            <label className="flex flex-col">
              <span className="small muted">{tr(lang, 'Search', 'खोजें')}</span>
              <input type="search" name="q" defaultValue={lq.q ?? ''} placeholder={tr(lang, 'mark, part code, note', 'मार्क, पार्ट कोड')} style={{ width: 170 }} />
            </label>
            <span className="flex items-center gap-2" style={{ paddingBottom: 2 }}>
              <label className="flex items-center gap-1" style={{ fontWeight: 600 }}>
                <input type="checkbox" name="av" value="1" defaultChecked={lq.av} /> {tr(lang, 'Stock available only', 'सिर्फ उपलब्ध स्टॉक')}
              </label>
              <button type="submit" className="secondary" title={tr(lang, 'Re-read the stock now with these filters', 'स्टॉक दोबारा पढ़ें')}>
                ↻ {tr(lang, 'Refresh', 'रीफ्रेश')}
              </button>
            </span>
            <button type="submit">{tr(lang, 'Apply', 'लागू करें')}</button>
            {hasStockListFilter(lq) ? (
              <Link className="lnk small" href={`${back}#stock-list`} style={{ paddingBottom: 4 }}>
                {tr(lang, 'Clear filters', 'फ़िल्टर हटाएं')}
              </Link>
            ) : null}
          </form>
          <div style={{ fontSize: 15, marginTop: 8 }}>
            <Tbl
              head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length mm', 'लंबाई'), tr(lang, 'Pcs', 'पीस'), 'kg', tr(lang, 'Order · mark', 'ऑर्डर · मार्क'), tr(lang, 'In stock since', 'स्टॉक में कब से'), tr(lang, 'Production entry', 'प्रोडक्शन एंट्री'), tr(lang, 'Age (days)', 'दिन'), tr(lang, 'Action', 'काम')]}
              rows={list.slice(0, 300).map((r) => [
                <b key="s">{r.section}</b>,
                r.lengthMm != null ? r.lengthMm.toLocaleString('en-IN') : '–',
                <b key="p">{r.pcs}</b>,
                r.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 }),
                <span key="o" className="flex flex-col">
                  {r.orderId || r.poNumber /* party-ok: test only (store rows kept for an indent carry our indent no. here) */ ? (
                    <span>
                      {/* Rule 241 (Puja 11-12-2026): the factory names the order by its works order no. only. */}
                      {`${r.orderId ? worksOrderNo(r.orderId) : r.poNumber /* party-ok: no order = our indent no. the bars are kept for */}${r.markNo ? ` · ${r.markNo}` : ''}${r.partCode ? ` · ${r.partCode}` : ''}`}
                      {r.orderId ? (
                        <>
                          {' '}
                          <BomChip orderId={r.orderId} />
                        </>
                      ) : null}
                    </span>
                  ) : (
                    <span>{tr(lang, 'free', 'फ्री')}</span>
                  )}
                  {/* Stock first (Puja 10-12-2026): reserved / allocated to an order – WO no. + mark. */}
                  {refsOf(r).map((t) => (
                    <span key={t} className="small muted">{t}</span>
                  ))}
                  {originOf(r) ? (
                    <span className="small" title={originOf(r)!.how} style={{ color: originOf(r)!.basis === 'NOT_TRACED' || originOf(r)!.basis === 'PURCHASE_ASSUMED' ? 'var(--warn, #b45309)' : 'var(--muted)' }}>
                      {tr(lang, 'Bought / cut for', 'किसके लिए')}: {originOf(r)!.orderId ? worksOrderNo(originOf(r)!.orderId) : '–'} – {originOf(r)!.how}
                    </span>
                  ) : null}
                </span>,
                <span key="sd" style={{ whiteSpace: 'nowrap' }}>{ddmmyyyy(r.inStockSince)}</span>,
                <span key="pd" style={{ whiteSpace: 'nowrap' }}>{ddmmyyyy(r.lastEntryDate)}</span>,
                r.ageDays != null ? <span key="a" style={r.aged ? { color: 'var(--bad)', fontWeight: 700 } : undefined}>{r.ageDays}{r.aged ? ` – ${tr(lang, 'decide', 'फैसला')}` : ''}</span> : '–',
                action(r),
              ])}
              empty={tr(lang, 'Nothing here.', 'कुछ नहीं।')}
            />
          </div>
          <p className="small" style={{ margin: '8px 0 0', fontWeight: 700 }}>
            {tr(lang, 'Total', 'कुल')}: {tot.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg · {tot.pcs.toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {tot.rows} {tr(lang, 'lots', 'लॉट')} · {tot.sections} {tr(lang, 'sections', 'सेक्शन')}
            {list.length > 300 ? <span className="muted" style={{ fontWeight: 400 }}> · {tr(lang, 'first 300 lots listed', 'पहले 300 लॉट')}</span> : null}
          </p>
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'The filters update themselves from receipts, the cutting plan, production entries and allocations – no separate stock entry. Release, reassign and scrap need Puja’s approval.', 'फ़िल्टर अपने आप बदलते हैं। रिलीज़, बदली और स्क्रैप पर पूजा जी की मंज़ूरी।')}</p>
        </Card>
      )}
    </Screen>
  );
}
