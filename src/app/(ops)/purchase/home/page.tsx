import { Screen, PageHead, Tile, Card, Tbl, Lnk, Chip } from '@/components/hub/ui';
import { inwardsPending } from '@/modules/stores/server/inward';
import { receiptsOnDraftIndents } from '@/modules/fix/server/draftReceiptProvider';
import * as ps from '@/modules/purchase/server/section';
import { purchaseHomeFigures } from '@/lib/purchase/homeTiles';
import { getSessionUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { rmEnquiryPanel } from '@/modules/costing/server/rmEnquiry';
import { SteelRatePanel } from '@/modules/costing/ui/SteelRatePanel';
import { Msg } from '@/modules/stores/ui/kit';
import { purchasePositionByIndent } from '@/modules/orderExec/server/purchase';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import { appPoPanel } from '@/modules/purchase/server/appPo';
import { AppPoPanel } from '@/modules/purchase/ui/AppPoPanel';

export const metadata = { title: 'Purchase · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => Math.round(n).toLocaleString('en-IN');
const mtx = (n: number) => (n / 1000).toFixed(1);
const todayYmd = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Purchase home (Puja 06-12-2026, seven roles): two tiles – "Indents to place" and "Open POs" – each opening exactly the
 * records behind its number (the list shows the same count), with Back to here. Steel rate logic (Puja 06-12-2026): two
 * more tiles – open steel rate enquiries and steel offers waiting for Puja – opening their tables below.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const today = todayYmd();
  const [lines, pending, user, pos] = await Promise.all([ps.purchaseLines().catch(() => null), ps.pendingAsOn(today).catch(() => null), getSessionUser().catch(() => null), purchasePositionByIndent().catch(() => null)]);
  // Purchase position: required = Issued indents only (Puja 11-12-2026: "indents not issued, still in Draft, are not to
  // appear under RM indents" – 06-12-2026 Draft counted); an order whose indent is still a draft shows under Not indented
  // ("Draft indent – not issued"); legacy record only; the /purchase card's totals row shows the same figures (same call).
  // Purchase screens track the client side by the indent no. only (Puja 11-12-2026, rule 240): no client PO no. / party /
  // order column or link here – an indent no. opens the RM indent register filtered to it.
  const rm = pos?.totals ?? null;
  const f = purchaseHomeFigures(lines, pending);
  // Inwards pending (Fix 19, Puja 06-12-2026): issued indent lines ordered to a party with bars still to receive.
  const [inw, draftRcpts] = await Promise.all([inwardsPending().catch(() => null), receiptsOnDraftIndents().catch(() => null)]);
  const inwKg = inw ? inw.reduce((a, r) => a + (r.balanceKg ?? 0), 0) : 0;
  // Steel rate enquiry (Puja 06-12-2026): open enquiries, Send for drafts, offers waiting for Puja, hand entry.
  const steel = user && can(user.role, 'purchase.view') ? await rmEnquiryPanel().catch(() => null) : null;
  return (
    <Screen>
      <PageHead eyebrow="Purchase" title="Purchase – today" />
      <Msg msg={sp.msg ? sp.msg : sp.err ? `ERR:${sp.err}` : undefined} />
      <div className="tiles" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
        <Tile
          label="Indents to place"
          value={f.toPlace ? String(f.toPlace.n) : '–'}
          href="/purchase/section?v=lines&g=all&s=toorder&from=home"
          asOf={today}
          today={today}
          src={f.toPlace ? 'Indent lines to order / quote awaited (all groups)' : 'Purchase lines not loaded'}
          info={<>Indent lines (RM, bought-out, consumables) with status &quot;To order&quot; or &quot;Quote awaited&quot;, all groups. The list it opens shows the same lines.</>}
        >
          {f.toPlace && <span className="delta">{kg(f.toPlace.kg)} kg</span>}
        </Tile>
        <Tile
          label="Open POs"
          value={f.openPos ? String(f.openPos.n) : '–'}
          href="/purchase/section?v=pending&from=home"
          asOf={today}
          today={today}
          src={f.openPos ? 'Tally POs with a balance to receive, as on today' : 'Pending POs not loaded'}
          info={<>Tally POs placed on or before today with a balance still to be received (one row per PO and supplier). {f.openPos ? `${f.openPos.followUpDue} follow-up due.` : ''}</>}
        >
          {f.openPos && <span className="delta">{kg(f.openPos.balanceKg)} kg balance</span>}
        </Tile>
        <Tile
          label="Inwards pending"
          value={inw ? String(inw.length) : '–'}
          href="/purchase/home#inwards-pending"
          asOf={today}
          today={today}
          src={inw ? 'Issued indent lines ordered to a party with bars still to receive' : 'Indent lines not loaded'}
          info={<>Issued indent lines with the order placed (PO no., marked ordered, routed to the supplier or local purchase) and bars still to be received in the app – the same lines the factory receives against on Material inwards pending. The table below lists the same lines.</>}
        >
          {inw && <span className="delta">{kg(inwKg)} kg balance</span>}
        </Tile>
        <Tile
          label="Raw material on indents (MT)"
          value={rm ? mtx(rm.requiredKg) : '–'}
          href="/purchase#pend-ind"
          asOf={today}
          today={today}
          src={rm ? 'RM indent lines of Issued indents of live orders' : 'Indent lines not loaded'}
          info={<>Steel required on the issued RM indents of live orders (a Draft – not issued – indent is not counted, Puja 11-12-2026; it stays on its order&apos;s RM Indent tab). Ordered includes POs placed by mail; received = lots not rejected at standard kg. Legacy indents (old closed contracts) are shown apart as a record, never pending. The card it opens shows the same totals by section and by indent no.</>}
        >
          {rm && <span className="delta">ordered {mtx(rm.orderedKg)} · received {mtx(rm.receivedKg)} · legacy {mtx(rm.legacyKg)} (record)</span>}
        </Tile>
        <Tile
          label="RM to order (MT)"
          value={rm ? mtx(rm.toOrderKg) : '–'}
          href="/purchase?pos=toorder#pend-ind-orders"
          asOf={today}
          today={today}
          src={rm ? 'Required (Issued indents) − ordered, per indent and section' : 'Indent lines not loaded'}
          info={<>Steel still to be ordered: per indent and section, required (Issued indents) less ordered (PO no. / supplier / local purchase / stock, mail POs included) – never negative. Not indented = the BOM with no issued indent yet (a Draft indent waiting = &quot;Draft indent – not issued&quot;), shown apart. The list it opens shows only the rows with To order, by indent no.; their total is this figure.</>}
        >
          {rm && <span className="delta">not indented {mtx(rm.notIndentedKg)}{rm.notIndentedOnHoldKg ? ` (BOM on hold ${mtx(rm.notIndentedOnHoldKg)})` : ''}</span>}
        </Tile>
        <Tile
          label="Steel rate enquiries"
          value={steel ? String(steel.enquiries.length) : '–'}
          href="/purchase/home#steel-enquiries"
          asOf={today}
          today={today}
          src={steel ? 'Open steel rate enquiries (draft / waiting for n8n / sent)' : 'Steel enquiries not loaded'}
          info={<>Enquiries made because a steel family&apos;s firm rate is older than the Costing Master limit (RM_FIRM_MAX_DAYS). The table below lists them, one line per supplier mail.</>}
        >
          {steel && steel.mails.some((m) => m.status === 'DRAFT') && <span className="delta">{steel.mails.filter((m) => m.status === 'DRAFT').length} to send</span>}
        </Tile>
        <Tile
          label="Steel offers for Puja"
          value={steel ? String(steel.pending.length) : '–'}
          href="/purchase/home#steel-offers"
          asOf={today}
          today={today}
          src={steel ? 'Supplier steel offers that failed a check or moved too much' : 'Steel offers not loaded'}
          info={<>Offers that failed a check (GST, basis, TC, quantity, validity, band) or moved more than RM_AUTO_MAX_MOVE_PCT from the last firm rate. Puja approves or rejects them in Approvals; the table below lists the same offers.</>}
        />
      </div>
      {inw && (
        <Card id="inwards-pending" title={`Inwards pending · ${inw.length} line(s) · ${kg(inwKg)} kg`} right={<Lnk href="/receive?home=purchase&tab=enter">Material inwards pending →</Lnk>}>
          <Tbl
            head={['Supplier', 'Indent', 'Section', 'Bar mm', 'Ordered', 'Received', 'Balance', 'Balance kg', 'Order placed (basis)', 'Status']}
            rows={inw.map((r) => [r.vendor, <Lnk key="i" href={indentRegisterHref(r.indentNo)}>{r.indentNo}</Lnk>, r.section, r.lengthMm, r.ordered, r.received, <b key="b">{r.balance}</b>, r.balanceKg === null ? '–' : kg(r.balanceKg), <span key="s" className="small">{r.basis}</span>, r.expected ? <Lnk key="e" href="/purchase/rolling">Expected on {r.expected.split('-').reverse().join('-')}</Lnk> : <span key="e" className="muted">Pending</span>])}
            empty="Nothing pending to receive."
          />
        </Card>
      )}
      {draftRcpts && draftRcpts.length > 0 && (
        <Card id="draft-receipts" title={`Receipts on Draft indents · ${draftRcpts.length}`}>
          <p className="small muted" style={{ margin: '0 0 8px' }}>Material entered against an indent that is still a Draft. New receipts on a Draft indent are refused (&quot;Issue the indent first&quot;). Issue the indent, or keep the receipt with a reason (Admin decides). Nothing is deleted.</p>
          <Tbl
            head={['Receipt', 'Date', 'Supplier', 'Draft indent', 'Lots', 'Kg', 'State', '']}
            rows={draftRcpts.map((r) => [r.receiptNo, r.date, r.supplier ?? '–', r.indents.join(', '), r.lots, kg(r.kg), r.state ? <Chip key="s" s="green">{r.state}</Chip> : <Chip key="s" s="red">Issue the indent</Chip>, <Lnk key="f" href={r.fixHref}>Fix</Lnk>])}
          />
        </Card>
      )}
      <AppPoPanel rows={await appPoPanel()} canEdit={!!user && can(user.role, 'purchase.edit')} />
      {steel && <SteelRatePanel p={steel} canEdit={!!user && can(user.role, 'purchase.edit')} offerMailId={sp.offer ? Number(sp.offer) || null : null} />}
    </Screen>
  );
}
