import Link from 'next/link';
import type { ReactNode } from 'react';
import { Screen, PageHead, Card, Chip, Tbl, Lnk, type Status } from '@/components/hub/ui';
import { Msg } from '@/modules/stores/ui/kit';
import { can } from '@/lib/auth/permissions';
import { PURCHASE_GROUPS, PURCHASE_GROUP_LABELS, CLOSE_LABELS, indentMapping, type PurchaseGroup } from '@/lib/purchase/section';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import * as ps from '@/modules/purchase/server/section';
import * as act from '@/app/actions/purchaseSection';
import { BackButton } from '@/components/hub/BackButton';
import { isToPlace } from '@/lib/purchase/homeTiles';

// Purchase section (Puja 05-12-2026): left panel of functions (like Production), the work on the right. The purchase
// side of the indents – not the sale orders: what to buy, enquiries + quotes + comparative, Tally PO no. + PO annexure,
// pending as on date + follow-up, alternate sizes, close / short-close, purchase per indent. Tracked by the indent no.
// only (Puja 11-12-2026, rule 240: "tracking only through indent no against clients"): no client PO no. / client name /
// order link on any view – an indent no. opens the RM indent register filtered to it.

const VIEWS = [
  ['lines', 'Indent lines to buy'],
  ['enquiries', 'Enquiries & comparative'],
  ['po', 'Tally PO & annexure'],
  ['pending', 'Pending as on date'],
  ['alternate', 'Alternate sizes'],
  ['close', 'Close / short-close'],
  ['mapping', 'Purchase by indent'],
  ['settings', 'Settings'],
] as const;
/** Bought-out lines carry their order's issued indent; an order with bought-outs only has no bar indent. */
const NO_INDENT_BO = 'Bought-out (no indent)';
type View = (typeof VIEWS)[number][0];

const STATUS_CHIP: Record<string, [Status, string]> = {
  TO_ORDER: ['red', 'To order'], QUOTE_AWAITED: ['amber', 'Quote awaited'], ORDERED: ['amber', 'Ordered'], RECEIVED: ['green', 'Received'],
  CLOSED: ['grey', 'Closed'], SHORT_CLOSED: ['grey', 'Short-closed'], CANCELLED: ['grey', 'Cancelled'], FROM_STOCK: ['green', 'From stock'],
};
const PEND_CHIP: Record<string, [Status, string]> = { OVERDUE: ['red', 'Overdue'], DUE_SOON: ['amber', 'Due soon'], ON_TIME: ['green', 'On time'], NO_DATE: ['grey', 'No date'] };

const kg = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));
const rs = (n: number | null | undefined) => (n == null ? '–' : `₹${Math.round(n).toLocaleString('en-IN')}`);
const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
const todayYmd = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

const inp: React.CSSProperties = { border: '1px solid #CBD5E1', borderRadius: 6, padding: '4px 8px', fontSize: 13, background: '#fff' };
const btn: React.CSSProperties = { border: '1px solid rgb(var(--cb-blue-600))', background: 'rgb(var(--cb-blue-600))', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer' };
const btn2: React.CSSProperties = { ...btn, background: '#fff', color: 'rgb(var(--cb-blue-700))' };
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '8px 0' };

function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="small" style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <span className="muted">{label}</span>
      {children}
    </label>
  );
}

export async function PurchaseSection({ sp, role }: { sp: Record<string, string | undefined>; role: string }) {
  const view = (VIEWS.find((v) => v[0] === sp.v)?.[0] ?? 'lines') as View;
  const edit = can(role, 'purchase.edit');
  const admin = can(role, 'purchase.approve');
  const money = edit || can(role, 'money.view');
  const back = `/purchase/section?${new URLSearchParams(Object.entries({ v: view, g: sp.g, s: sp.s, asOf: sp.asOf, from: sp.from }).filter(([, x]) => !!x) as [string, string][]).toString()}`;
  const hidden = <input type="hidden" name="back" value={back} />;

  let body: ReactNode;
  let missing: string | null = null;
  try {
    body = await viewBody();
  } catch (e) {
    missing = (e as Error).message;
  }

  async function viewBody(): Promise<ReactNode> {
    if (view === 'lines') return linesView();
    if (view === 'enquiries') return enquiriesView();
    if (view === 'po') return poView();
    if (view === 'pending') return pendingView();
    if (view === 'alternate') return altView();
    if (view === 'close') return closeView();
    if (view === 'mapping') return mappingView();
    return settingsView();
  }

  // ------------------------------------------------------------ indent lines in 3 groups
  async function linesView() {
    const [lines, vendors] = await Promise.all([ps.purchaseLines(), ps.vendorOptions()]);
    // g=all (Purchase home tile "Indents to place", Puja 06-12-2026): every group, same count as the tile.
    const g: PurchaseGroup | 'all' = sp.g === 'all' ? 'all' : (PURCHASE_GROUPS as readonly string[]).includes(sp.g ?? '') ? (sp.g as PurchaseGroup) : 'STANDARD';
    const st = sp.s ?? 'open';
    const inGroup = g === 'all' ? lines : lines.filter((l) => l.group === g);
    const shown = inGroup.filter((l) => (st === 'all' ? true : st === 'toorder' ? isToPlace(l.status) : st === 'ordered' ? l.status === 'ORDERED' : l.status !== 'RECEIVED'));
    const count = (x: PurchaseGroup) => lines.filter((l) => l.group === x && isToPlace(l.status)).length;
    const allCount = lines.filter((l) => isToPlace(l.status)).length;
    const tab = (x: PurchaseGroup) => (
      <Link key={x} href={`/purchase/section?v=lines&g=${x}`} className="lnk" style={{ padding: '6px 10px', borderRadius: 8, fontWeight: 600, background: g === x ? 'rgb(var(--cb-blue-100))' : 'transparent' }}>
        {PURCHASE_GROUP_LABELS[x]} <Chip s={count(x) ? 'red' : 'green'}>{count(x)} to order</Chip>
      </Link>
    );
    const kgSum = shown.reduce((t, l) => t + (l.kg ?? 0), 0);
    return (
      <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          {PURCHASE_GROUPS.map(tab)}
          <Link href="/purchase/section?v=lines&g=all&s=toorder" className="lnk" style={{ padding: '6px 10px', borderRadius: 8, fontWeight: 600, background: g === 'all' ? 'rgb(var(--cb-blue-100))' : 'transparent' }}>
            All groups <Chip s={allCount ? 'red' : 'green'}>{allCount} to order</Chip>
          </Link>
        </div>
        <div style={row}>
          {[['open', 'Open'], ['toorder', 'To order'], ['ordered', 'Ordered (pending)'], ['all', 'All']].map(([k, t]) => (
            <Link key={k} href={`/purchase/section?v=lines&g=${g}&s=${k}`} className="lnk small" style={{ fontWeight: st === k ? 700 : 400 }}>{t}</Link>
          ))}
          <span className="small muted">· {shown.length} lines · {kg(kgSum)} kg</span>
          {g === 'BOUGHT_OUT' && edit && (
            <form action={act.syncBoAction}>{hidden}<button style={btn2}>Refresh bought-out lines from the BOMs</button></form>
          )}
        </div>
        <form>
          {hidden}
          <Tbl
            head={['', 'Item (as the supplier sees it)', g === 'BOUGHT_OUT' ? 'Qty' : 'Bars', 'kg', 'Indent', 'Status', 'Supplier · Tally PO', money ? 'Rate' : '', 'Delivery', 'Received / balance']}
            rows={shown.map((l) => {
              const [s, t] = STATUS_CHIP[l.status] ?? ['grey', l.status];
              return [
                edit ? <input key="c" type="checkbox" name="refs" value={l.key} /> : '',
                <span key="i"><b>{l.item}</b>{l.markNo ? <span className="small muted"> · {l.markNo}</span> : null}{l.superseded ? <> <Chip s="amber">BOM changed</Chip></> : null}{l.state.alt?.status === 'PROPOSED' ? <> <Chip s="amber">Alt. {l.state.alt.section} proposed</Chip></> : null}{l.state.closeReq ? <> <Chip s="amber">Close asked</Chip></> : null}</span>,
                `${l.qty.toLocaleString('en-IN')}${l.src === 'BO' ? ` ${l.qtyUnit}` : ''}`,
                kg(l.kg),
                <span key="o" className="small">{l.indentNo ? <Lnk href={indentRegisterHref(l.indentNo)}>{l.indentNo}</Lnk> : <span className="muted">{NO_INDENT_BO}</span>}{l.orderCancelled ? <> <Chip s="grey">order closed</Chip></> : null}</span>,
                <Chip key="s" s={s}>{t}</Chip>,
                l.tallyPo ? <span key="p" className="small">{l.vendorName} · <b>{l.tallyPo}</b> {dmy(l.poDate)}</span> : <span className="small muted">{l.vendorName ?? '–'}</span>,
                money ? (l.rate != null ? `${l.rate}/${l.rateUnit === 'KG' ? 'kg' : 'no.'}` : '–') : '',
                dmy(l.deliveryDate),
                <span key="r" className="small">
                  {l.ordered ? <>{kg(l.receivedQty)} / <b>{kg(l.balance)}</b>{l.autoClose ? <> <Chip s="green" title={l.autoClose}>can close</Chip></> : null}</> : l.src === 'BO' && l.receivedQty ? <>{kg(l.receivedQty)} recd</> : '–'}
                  {/* User 14-12-2026: bought-out receipt typed here ("received now", added to the qty received to date). */}
                  {edit && l.src === 'BO' && !l.orderCancelled ? <><br /><input name={`rcv_${l.id}`} type="number" min={0.001} step="any" placeholder="+ recd now" style={{ ...inp, width: 96 }} /></> : null}
                </span>,
              ];
            })}
            empty="Nothing here."
          />
          {edit && shown.some((l) => l.src === 'BO') && (
            <div style={{ ...row, marginTop: 8 }}>
              <input name="rcvNote" placeholder="Note (challan / bill no.)" style={{ ...inp, width: 220 }} />
              <button formAction={act.boReceiptsAction} style={btn2}>Save bought-out received qty</button>
              <span className="small muted">Type “+ recd now” on the bought-out lines that came in, then Save.</span>
            </div>
          )}
          {edit && (
            <Card title="With the ticked lines" style={{ marginTop: 12 }}>
              <div style={row}>
                <b className="small" style={{ minWidth: 150 }}>1. Enquiry to vendors</b>
                <span className="small muted">Tick every suitable vendor – one enquiry goes to all at once (no client names).</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', maxHeight: 140, overflow: 'auto', border: '1px solid #E2E8F0', borderRadius: 6, padding: 6 }}>
                {vendors.map((v) => (
                  <label key={v.id} className="small"><input type="checkbox" name="vendorIds" value={v.id} /> {v.name}{v.email ? '' : ' (no PO e-mail)'}</label>
                ))}
              </div>
              <div style={row}>
                <F label="Reply by"><input style={inp} type="date" name="replyBy" /></F>
                <F label="Note to vendors"><input style={{ ...inp, width: 320 }} name="note" placeholder="e.g. mill TC, IS 2062 E250" /></F>
                <button style={btn} formAction={act.createEnquiryAction}>Send enquiry</button>
              </div>
              <hr style={{ margin: '10px 0', borderColor: '#E2E8F0' }} />
              <div style={row}>
                <b className="small" style={{ minWidth: 150 }}>2. Tally PO made</b>
                <F label="Vendor">
                  <select style={inp} name="vendorId" defaultValue="">
                    <option value="">– choose –</option>
                    {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </F>
                <F label="Tally PO no."><input style={inp} name="tallyPoNo" /></F>
                <F label="PO date"><input style={inp} type="date" name="poDate" defaultValue={todayYmd()} /></F>
                <F label="Rate (excl. GST)"><input style={{ ...inp, width: 90 }} name="rate" inputMode="decimal" /></F>
                <F label="Per">
                  <select style={inp} name="rateUnit" defaultValue={g === 'BOUGHT_OUT' ? 'NOS' : 'KG'}><option value="KG">kg</option><option value="NOS">no.</option><option value="SET">set</option></select>
                </F>
                <F label="Delivery by"><input style={inp} type="date" name="deliveryDate" /></F>
                <button style={btn} formAction={act.tallyPoAction}>Record Tally PO</button>
              </div>
              <hr style={{ margin: '10px 0', borderColor: '#E2E8F0' }} />
              <div style={row}>
                <b className="small" style={{ minWidth: 150 }}>3. Close / short-close</b>
                <F label="">
                  <select style={inp} name="kind" defaultValue="SHORT_CLOSED"><option value="SHORT_CLOSED">Short-close</option><option value="CLOSED">Close</option></select>
                </F>
                <F label="Reason (needed outside Puja's rules)"><input style={{ ...inp, width: 300 }} name="reason" /></F>
                <button style={btn2} formAction={act.requestCloseAction}>Close / ask Admin</button>
              </div>
              <p className="small muted" style={{ margin: 0 }}>Within Puja&apos;s rules (balance within the tolerance, indent / client order cancelled, replaced by an approved alternate) a line closes at once as &quot;Auto - within Puja rules&quot;; otherwise Admin approves.</p>
            </Card>
          )}
        </form>
        <p className="small muted">Standard = bars of the standard length on a nested line; differential = exact / other lengths; bought-out = BOM lines with category Bought-out, listed under the order's issued indent by themselves (in nos.). Plates and flats: thickness is the section, width and length are dimensions. Received kg comes from the RM receipts (GRN) of the order + section.</p>
      </>
    );
  }

  // ------------------------------------------------------------ enquiries + comparative
  async function enquiriesView() {
    const list = await ps.listEnquiries();
    if (!list.length) return <p className="muted">No enquiries yet. Tick lines on &quot;Indent lines to buy&quot; and send one enquiry to all suitable vendors.</p>;
    return (
      <>
        {list.map((e) => (
          <Card key={e.id} title={<span>{e.no} <span className="small muted">reply by {dmy(e.replyBy)} · {e.by ?? ''}</span> <Chip s={e.status === 'OPEN' ? 'amber' : 'grey'}>{e.status}</Chip></span>} style={{ marginBottom: 12 }}>
            <p className="small" style={{ margin: '0 0 6px' }}>
              Sent to: {e.vendors.map((v) => <span key={v.id} style={{ marginRight: 10 }}>{v.name} <Chip s={v.sendStatus === 'SENT' ? 'green' : 'grey'} title={v.sendError ?? ''}>{v.sendStatus ?? '–'}</Chip></span>)}
            </p>
            <Tbl
              head={['Item', 'Qty', money ? 'Target' : '', 'Quotes (L1 first)', 'L1']}
              rows={e.compare.map((c) => [
                <b key="i">{c.item}</b>,
                <span key="q" className="small">{c.qtyNos ?? '–'} nos · {kg(c.qtyKg)} kg</span>,
                money ? (c.target ? <span key="t" className="small">{c.target.rate}/kg<br /><span className="muted">{c.target.source}</span></span> : <span className="small muted">no rate</span>) : '',
                <span key="qs" className="small">
                  {c.quotes.length
                    ? c.quotes.map((q) => (
                        <span key={q.vendorId} style={{ display: 'block' }}>
                          L{q.rank} {q.vendorName}: {money ? `${q.rate}/${q.rateUnit === 'KG' ? 'kg' : 'no.'}` : '•'}{q.deliveryDays != null ? ` · ${q.deliveryDays} d` : ''}
                          {money && q.vsTargetPct != null ? <> <Chip s={q.vsTargetPct > 0 ? 'red' : 'green'}>{q.vsTargetPct > 0 ? '+' : ''}{q.vsTargetPct} % vs target</Chip></> : null}
                        </span>
                      ))
                    : 'awaited'}
                </span>,
                c.l1 ? <b key="l">{c.l1.vendorName}{money && c.l1.value != null ? ` · ${rs(c.l1.value)}` : ''}</b> : '–',
              ])}
            />
            {edit && e.status === 'OPEN' && (
              <form action={act.saveQuoteAction} style={row}>
                {hidden}
                <F label="Line"><select style={inp} name="enquiryLineId">{e.compare.map((c) => <option key={c.enquiryLineId} value={c.enquiryLineId}>{c.item}</option>)}</select></F>
                <F label="Vendor"><select style={inp} name="vendorId">{e.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></F>
                <F label="Rate"><input style={{ ...inp, width: 80 }} name="rate" inputMode="decimal" /></F>
                <F label="Per"><select style={inp} name="rateUnit"><option value="KG">kg</option><option value="NOS">no.</option><option value="SET">set</option></select></F>
                <F label="Delivery days"><input style={{ ...inp, width: 60 }} name="deliveryDays" inputMode="numeric" /></F>
                <F label="Valid till"><input style={inp} type="date" name="validTill" /></F>
                <F label="Remarks"><input style={inp} name="remarks" /></F>
                <button style={btn}>Save quote</button>
              </form>
            )}
            {edit && e.status === 'OPEN' && (
              <form action={act.closeEnquiryAction}>{hidden}<input type="hidden" name="id" value={e.id} /><button style={btn2}>Close enquiry</button></form>
            )}
          </Card>
        ))}
        <p className="small muted">Target price = latest approved PO rate of the section, else the Costing Master rate of the day. Order the L1 (or a better-delivery vendor with a reason) by recording its Tally PO on the lines.</p>
      </>
    );
  }

  // ------------------------------------------------------------ Tally PO + annexure
  async function poView() {
    const [lines, ann] = await Promise.all([ps.purchaseLines({ includeClosed: true }), ps.listAnnexures()]);
    const pos = new Map<string, { po: string; vendorId: number; vendor: string; lines: number; kg: number; has: boolean }>();
    for (const l of lines) {
      if (!l.tallyPo || !l.vendorId) continue;
      const k = `${l.tallyPo}|${l.vendorId}`;
      const c = pos.get(k) ?? { po: l.tallyPo, vendorId: l.vendorId, vendor: l.vendorName ?? '', lines: 0, kg: 0, has: ann.some((a) => a.tallyPo === l.tallyPo && a.status !== 'CANCELLED') };
      c.lines++;
      c.kg += l.src === 'RM' ? l.orderedQty : (l.kg ?? 0);
      pos.set(k, c);
    }
    return (
      <>
        <Card title="Tally POs recorded on indent lines" style={{ marginBottom: 12 }}>
          <Tbl
            head={['Tally PO', 'Supplier', 'Lines', 'kg', 'Annexure', '']}
            rows={[...pos.values()].map((p) => [
              <b key="p">{p.po}</b>, p.vendor, p.lines, kg(p.kg), p.has ? <Chip key="a" s="green">made</Chip> : <Chip key="a" s="red">to make</Chip>,
              edit ? (
                <form key="f" action={act.makeAnnexureAction} style={{ display: 'flex', gap: 6 }}>
                  {hidden}
                  <input type="hidden" name="tallyPoNo" value={p.po} />
                  <input type="hidden" name="vendorId" value={p.vendorId} />
                  <input style={{ ...inp, width: 200 }} name="terms" placeholder="Other terms (optional)" />
                  <button style={p.has ? btn2 : btn}>{p.has ? 'Re-make' : 'Make annexure'}</button>
                </form>
              ) : '',
            ])}
            empty="No Tally PO recorded yet – tick lines on Indent lines to buy, then Record Tally PO."
          />
        </Card>
        <Card title="PO annexures (what the supplier gets – never the Tally PO)">
          <Tbl
            head={['Annexure', 'Tally PO', 'Supplier', 'Lines', 'kg', money ? 'Value' : '', 'Delivery', 'Status', '']}
            rows={ann.map((a) => [
              <b key="n">{a.no}</b>, a.tallyPo, a.vendor, a.lines, kg(a.totalKg), money ? rs(a.totalValue) : '', dmy(a.delivery),
              <span key="s"><Chip s={a.status === 'SENT' ? 'green' : a.status === 'CANCELLED' ? 'grey' : 'amber'}>{a.status === 'CANCELLED' ? 'Replaced' : a.status}</Chip>{a.sendStatus && a.sendStatus !== 'SENT' ? <span className="small muted" title={a.sendError ?? ''}> {a.sendStatus}</span> : null}</span>,
              <span key="x" style={{ display: 'flex', gap: 8 }}>
                {money && <a className="lnk small" href={`/api/purchase/annexure/${a.id}`} target="_blank" rel="noreferrer">PDF</a>}
                {edit && a.status !== 'CANCELLED' && (
                  <form action={act.sendAnnexureAction}>{hidden}<input type="hidden" name="id" value={a.id} /><button style={btn2}>Send to supplier</button></form>
                )}
              </span>,
            ])}
            empty="No annexure yet."
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>Tally (not Lighthouse) makes the PO; its number is recorded on the indent lines. The annexure lists sizes, lengths, bars, kg, rate, delivery, the 4 supply conditions and approved makes – checked so no client / order name goes out. Mail goes only when vendor messages are switched on (VENDOR_NOTIFY); otherwise it is logged as not sent – download the PDF.</p>
        </Card>
      </>
    );
  }

  // ------------------------------------------------------------ pending as on date + follow-up
  async function pendingView() {
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(sp.asOf ?? '') ? sp.asOf! : todayYmd();
    const list = await ps.pendingAsOn(asOf);
    const due = list.filter((p) => p.followUpDue).length;
    return (
      <>
        <form style={row}>
          <input type="hidden" name="v" value="pending" />
          <F label="Pending as on"><input style={inp} type="date" name="asOf" defaultValue={asOf} /></F>
          <button style={btn2}>Show</button>
          <span className="small muted">{list.length} Tally POs pending · {kg(list.reduce((t, p) => t + p.balanceKg, 0))} kg balance · <b style={{ color: due ? 'var(--bad, #b91c1c)' : undefined }}>{due} follow-up due</b></span>
        </form>
        <Tbl
          head={['Tally PO', 'Supplier', 'PO date', 'Delivery', 'Ordered kg', 'Received', 'Balance', money ? 'Value' : '', 'Last follow-up', edit ? 'Follow-up' : '']}
          rows={list.map((p) => {
            const [s, t] = PEND_CHIP[p.state];
            return [
              <span key="p"><b>{p.tallyPo}</b>{p.annexure ? <span className="small muted"> · {p.annexure.no}</span> : <> <Chip s="red">no annexure</Chip></>}</span>,
              p.vendor, dmy(p.poDate),
              <span key="d">{dmy(p.deliveryDate)} <Chip s={s}>{t}</Chip></span>,
              kg(p.orderedKg), kg(p.receivedKg), <b key="b">{kg(p.balanceKg)}</b>, money ? rs(p.value) : '',
              p.lastNote ? <span key="n" className="small">{dmy(p.lastNote.on)} {p.lastNote.note}{p.lastNote.promised ? ` (promised ${dmy(p.lastNote.promised)})` : ''}</span> : <span className="small muted">none</span>,
              edit ? (
                <form key="f" action={act.followupAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {hidden}
                  <input type="hidden" name="tallyPoNo" value={p.tallyPo} />
                  {p.followUpDue && <Chip s="red">due</Chip>}
                  <input style={{ ...inp, width: 160 }} name="note" placeholder="What the supplier said" />
                  <input style={inp} type="date" name="promisedDate" title="Promised delivery" />
                  <input style={inp} type="date" name="nextDate" title="Next follow-up" />
                  <button style={btn2}>Save</button>
                </form>
              ) : '',
            ];
          })}
          empty="Nothing pending on this date."
        />
      </>
    );
  }

  // ------------------------------------------------------------ alternate sizes
  async function altView() {
    const lines = await ps.purchaseLines({ includeClosed: true });
    const props = lines.filter((l) => l.state.alt);
    const rmOpen = lines.filter((l) => l.src === 'RM' && !['CLOSED', 'SHORT_CLOSED', 'CANCELLED', 'RECEIVED'].includes(l.status));
    return (
      <>
        {edit && (
          <Card title="Propose an alternate size (Admin approves; approval changes the indent line)" style={{ marginBottom: 12 }}>
            <form action={act.proposeAltAction} style={row}>
              {hidden}
              <F label="Indent line">
                <select style={{ ...inp, maxWidth: 420 }} name="ref">{rmOpen.map((l) => <option key={l.key} value={l.key}>{l.item} · {l.qty} bars · {l.indentNo}</option>)}</select>
              </F>
              <F label="Alternate section"><input style={inp} name="altSection" placeholder="e.g. ISA 50x50x6" /></F>
              <F label="Reason"><input style={{ ...inp, width: 260 }} name="reason" placeholder="size not available / mill date" /></F>
              <button style={btn}>Propose</button>
            </form>
          </Card>
        )}
        <Tbl
          head={['Line', 'Now', 'Alternate', 'kg/m', 'Reason', 'By', 'Status', admin ? 'Admin' : '']}
          rows={props.map((l) => {
            const a = l.state.alt!;
            return [
              <span key="l" className="small">{l.indentNo ? <Lnk href={indentRegisterHref(l.indentNo)}>{l.indentNo}</Lnk> : NO_INDENT_BO}</span>,
              a.status === 'APPROVED' ? (a.oldSection ?? '–') : l.section, <b key="a">{a.section}</b>, a.kgPerM ?? '–', a.reason ?? '', a.by ?? '',
              <span key="s"><Chip s={a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'grey' : 'amber'}>{a.status}</Chip>{a.remark ? <span className="small muted"> {a.remark}</span> : null}</span>,
              admin && a.status === 'PROPOSED' ? (
                <form key="f" action={act.decideAltAction} style={{ display: 'flex', gap: 4 }}>
                  {hidden}
                  <input type="hidden" name="ref" value={l.key} />
                  <input style={{ ...inp, width: 140 }} name="remark" placeholder="Remark" />
                  <button style={btn} name="decision" value="approve">Approve</button>
                  <button style={btn2} name="decision" value="reject">Reject</button>
                </form>
              ) : '',
            ];
          })}
          empty="No alternate size proposed."
        />
      </>
    );
  }

  // ------------------------------------------------------------ close / short-close
  async function closeView() {
    const lines = await ps.purchaseLines({ includeClosed: true });
    const auto = lines.filter((l) => l.autoClose);
    const asked = lines.filter((l) => l.state.closeReq && !['CLOSED', 'SHORT_CLOSED', 'CANCELLED'].includes(l.status));
    const closed = lines.filter((l) => ['CLOSED', 'SHORT_CLOSED', 'CANCELLED'].includes(l.status)).slice(0, 200);
    return (
      <>
        <Card title={`Within Puja's rules – can close now (${auto.length})`} style={{ marginBottom: 12 }} right={edit && auto.length ? <form action={act.applyAutoCloseAction}>{hidden}<button style={btn}>Close all {auto.length} (auto)</button></form> : null}>
          <Tbl head={['Item', 'Tally PO', 'Ordered', 'Received', 'Balance', 'Rule']} rows={auto.map((l) => [l.item, l.tallyPo ?? '–', kg(l.orderedQty), kg(l.receivedQty), kg(l.balance), <span key="r" className="small">{l.autoClose}</span>])} empty="None today." />
        </Card>
        <Card title={`Asked by the purchaser – Admin to decide (${asked.length})`} style={{ marginBottom: 12 }}>
          <Tbl
            head={['Item', 'Tally PO', 'Balance', 'Asked', 'Reason', admin ? 'Admin' : '']}
            rows={asked.map((l) => [
              l.item, l.tallyPo ?? '–', kg(l.balance), <span key="a" className="small">{CLOSE_LABELS[l.state.closeReq!.kind]} · {l.state.closeReq!.by}</span>, l.state.closeReq!.reason ?? '',
              admin ? (
                <form key="f" action={act.decideCloseAction} style={{ display: 'flex', gap: 4 }}>
                  {hidden}
                  <input type="hidden" name="ref" value={l.key} />
                  <input style={{ ...inp, width: 140 }} name="remark" placeholder="Remark" />
                  <button style={btn} name="decision" value="approve">Approve</button>
                  <button style={btn2} name="decision" value="reject">Reject</button>
                </form>
              ) : '',
            ])}
            empty="No request waiting."
          />
        </Card>
        <Card title="Closed lines">
          <Tbl head={['Item', 'Tally PO', 'Status', 'Balance written off', 'Reason', 'Basis', 'By']} rows={closed.map((l) => [l.item, l.tallyPo ?? '–', CLOSE_LABELS[l.status] ?? l.status, kg(l.orderedQty - l.receivedQty), <span key="r" className="small">{l.state.closeReason}</span>, <Chip key="b" s={l.state.closeBasis?.startsWith('Auto') ? 'green' : 'amber'}>{l.state.closeBasis ?? '–'}</Chip>, l.state.closedBy ?? ''])} empty="None closed yet." />
        </Card>
      </>
    );
  }

  // ------------------------------------------------------------ purchase by indent
  // Puja 11-12-2026 (rule 240, "tracking only through indent no against clients"): per indent no., no client order /
  // client name (was "Indent ↔ client order"; ?v=mapping still opens it).
  async function mappingView() {
    const lines = await ps.purchaseLines({ includeClosed: true });
    const m = indentMapping(lines);
    return (
      <>
        <Tbl
          head={['Indent', 'Lines', 'Indent kg', 'Ordered kg', 'Received kg', money ? 'Purchase value' : '', 'To order']}
          rows={m.map((o) => [o.indentNo ? <Lnk key="o" href={indentRegisterHref(o.indentNo)}>{o.indentNo}</Lnk> : <span key="o" className="muted">{NO_INDENT_BO}</span>, o.lines, kg(o.kg), kg(o.orderedKg), kg(o.receivedKg), money ? rs(o.value) : '', o.toOrder ? <Chip key="t" s="red">{o.toOrder}</Chip> : <Chip key="t" s="green">0</Chip>])}
          empty="No indent lines."
        />
        <p className="small muted">Each purchase line is booked to the indent it was raised on, at its Tally PO rate – tracked by the indent no. only. Bought-out lines from the BOM have no indent and are one row.</p>
      </>
    );
  }

  async function settingsView() {
    const s = await ps.purchaseSettings();
    return (
      <Card title="Purchase settings (Admin)">
        <form action={act.purchaseSettingsAction} style={row}>
          {hidden}
          <F label="Auto-close tolerance %"><input style={{ ...inp, width: 80 }} name="closeTolPct" defaultValue={s.closeTolPct} disabled={!admin} /></F>
          <F label="Enquiry reply days"><input style={{ ...inp, width: 80 }} name="enquiryReplyDays" defaultValue={s.enquiryReplyDays} disabled={!admin} /></F>
          <F label="Follow-up after days"><input style={{ ...inp, width: 80 }} name="followupDays" defaultValue={s.followupDays} disabled={!admin} /></F>
          {admin && <button style={btn}>Save</button>}
        </form>
      </Card>
    );
  }

  return (
    <Screen>
      <PageHead eyebrow="Purchase" title="Purchase section" action={<Link className="lnk small" href="/purchase">Stock & indents overview →</Link>} />
      <Msg msg={sp.msg ? sp.msg : sp.err ? `ERR:${sp.err}` : undefined} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(170px, 210px) 1fr', gap: 14, alignItems: 'start', marginTop: 8 }}>
        <nav aria-label="Purchase functions" style={{ display: 'flex', flexDirection: 'column', gap: 2, position: 'sticky', top: 8, background: '#fff', border: '1px solid #E1E5EE', borderRadius: 12, padding: 6 }}>
          {VIEWS.map(([k, t]) => (
            <Link key={k} href={`/purchase/section?v=${k}`} style={{ padding: '8px 10px', borderRadius: 8, fontSize: 14, fontWeight: view === k ? 700 : 500, background: view === k ? 'rgb(var(--cb-blue-100))' : 'transparent', color: view === k ? 'rgb(var(--cb-blue-800))' : '#18202F' }}>
              {t}
            </Link>
          ))}
        </nav>
        <div style={{ minWidth: 0 }}>
          {sp.from === 'home' && <div style={{ marginBottom: 6 }}><BackButton fallback="/purchase/home" label="← Back to Purchase home" /></div>}
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{VIEWS.find((v) => v[0] === view)?.[1]}</h2>
          {missing ? <div className="rounded p-2 text-sm bg-red-50 text-red-800">{missing}</div> : body}
        </div>
      </div>
    </Screen>
  );
}
