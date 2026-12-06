import Link from 'next/link';
import { drillHref } from '@/lib/ui/drill';
import { enquiryTileRows } from '@/lib/enquiry/tiles';
import { getSessionUser } from '@/lib/auth/server';
import { pageRequires } from '@/lib/useCanEdit';
import { enquiryTracker, type EnquiryRow } from '@/modules/enquiry/server/intake';
import { hubLang } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { inr, shortDate } from '@/lib/ui/format';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, RuleTag, Mod, Tile, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Enquiry & offer · Ceebuild' };
export const dynamic = 'force-dynamic';

function stageChip(r: EnquiryRow): [Status, string] {
  if (r.ordered || r.outcome === 'PO') return ['green', 'Ordered'];
  if (r.outcome === 'LOST' || r.outcome === 'REGRET') return ['grey', r.outcome === 'LOST' ? 'Lost' : 'Regret'];
  if (r.sentOn) return ['green', `Sent ${shortDate(r.sentOn)}`];
  if (r.quoted) return ['amber', 'Approved, not sent'];
  if (r.items && r.costed >= r.items) return ['amber', 'Costed · offer to approve'];
  if (r.items && r.bomReady < r.items) return ['red', 'BOM required'];
  return ['amber', r.stage];
}

/** Enquiry & offer (App Preview): every enquiry gets an offer; BOM ready, costed, quoted, sent; due dates. */
export default async function Page() {
  await pageRequires('dockets.view');
  const user = await getSessionUser().catch(() => null);
  const lang = await hubLang(user);
  const rows = await enquiryTracker().catch((e) => { console.error('[enquiry]', e); return [] as EnquiryRow[]; });
  // Tiles and their lists (/drill/enq-*) use the same filters (src/lib/enquiry/tiles.ts).
  const open = enquiryTileRows(rows, 'open');
  const noBom = enquiryTileRows(rows, 'bom').length;
  const toSend = enquiryTileRows(rows, 'tosend').length;
  const sent = enquiryTileRows(rows, 'sent').length;
  const won = enquiryTileRows(rows, 'won').length;
  return (
    <Screen>
      <PageHead eyebrow={`Enquiry & offer · ${tr(lang, 'Quotation', 'कोटेशन')}`} title="Every enquiry gets an offer" action={<Primary href="/costing/enquiries#new" icon="enquiry">New enquiry</Primary>} />
      <div className="grid tiles">
        <Tile label="Open enquiries" value={open.length} href={drillHref('enq-open', '/enquiry')} src="Enquiry tracker (mail → docket → BOM → costed → offer)" />
        <Tile label="BOM required" value={noBom} href={drillHref('enq-bom', '/enquiry')} src="No offer until every line has a BOM (C1–C12)" />
        <Tile label="Approved, not sent" value={toSend} href={drillHref('enq-tosend', '/enquiry')} src="Offer ready to go" />
        <Tile label="Offers out (waiting)" value={sent} href={drillHref('enq-sent', '/enquiry')} src="Follow up on day 3 and day 7" />
        <Tile label="Converted (all)" value={won} href={drillHref('enq-won', '/enquiry')} src="Enquiry pipeline" />
      </div>
      <Card id="enq-list" title="Open enquiries" icon="enquiry" right={<><RuleTag n={2} /><RuleTag n={27} /><RuleTag n={39} /></>} style={{ marginTop: 14 }}>
        <Tbl
          head={['Docket', 'Party', 'Subject', 'Due', 'Items', 'BOM', 'Costed', 'Draft value', 'Status']}
          rows={open.slice(0, 60).map((r) => {
            const c = stageChip(r);
            return [
              r.docketId ? <Lnk key="d" href={`/costing/docket/${r.docketId}`}>{r.docketNo ?? `#${r.docketId}`}</Lnk> : <Lnk key="d" href={`/costing/enquiries/${r.id}/offer`}>Make docket</Lnk>,
              r.partyName ?? r.sender ?? '–',
              <span key="s" className="small">{r.subject ?? r.enquiryNo ?? '–'}</span>,
              r.dueDate ? <Chip key="u" s={(r.daysToDue ?? 0) < 0 ? 'red' : (r.daysToDue ?? 9) <= 2 ? 'amber' : 'green'}>{shortDate(r.dueDate)}</Chip> : '–',
              r.items,
              r.items ? <Chip key="b" s={r.bomReady >= r.items ? 'green' : 'red'}>{r.bomReady}/{r.items}</Chip> : '–',
              r.items ? <Chip key="c" s={r.costed >= r.items ? 'green' : 'amber'}>{r.costed}/{r.items}</Chip> : '–',
              r.draftTotal != null ? <span key="v">{inr(r.draftTotal)}{r.budgetary ? <> <Chip s="amber">budgetary</Chip></> : null}</span> : '–',
              <Chip key="st" s={c[0]}>{c[1]}</Chip>,
            ];
          })}
          empty="No open enquiries."
        />
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          Lookup order for a drawing: this enquiry's mails → the approved gallery → an AI draft for approval <RuleTag n={28} /> <RuleTag n={30} />. A skipped check (N/A) never counts as a pass. Price per complete set includes bought-outs and bolts; per-set / piece / metre / sqm items go out at 25–30% VA first and never close under 20%.
        </p>
      </Card>
      <Card title="More" style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/costing/enquiries" icon="enquiry">Enquiries (all)</Mod>
          <Mod href="/?tab=dockets" icon="order">Dockets & offers</Mod>
          <Mod href="/growth/tenders" icon="rules">Tender tracking (EMD / BG)</Mod>
          <Mod href="/growth" icon="review">Growth pipeline</Mod>
          <Mod href="/admin/drawings" icon="drawing">Drawing gallery</Mod>
          <Mod href="/costing/items" icon="card">Item / standard BOM master</Mod>
          <Mod href="/?tab=terms" icon="rules">Terms & conditions</Mod>
        </div>
      </Card>
    </Screen>
  );
}
