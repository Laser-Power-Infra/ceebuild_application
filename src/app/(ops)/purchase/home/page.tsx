import { Screen, PageHead, Tile } from '@/components/hub/ui';
import * as ps from '@/modules/purchase/server/section';
import { purchaseHomeFigures } from '@/lib/purchase/homeTiles';
import { getSessionUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { rmEnquiryPanel } from '@/modules/costing/server/rmEnquiry';
import { SteelRatePanel } from '@/modules/costing/ui/SteelRatePanel';
import { Msg } from '@/modules/stores/ui/kit';
import { sectionTiles } from '@/modules/orderExec/server/purchase';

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
  const [lines, pending, user, tiles] = await Promise.all([ps.purchaseLines().catch(() => null), ps.pendingAsOn(today).catch(() => null), getSessionUser().catch(() => null), sectionTiles().catch(() => null)]);
  // Raw material on indents by indent status (Puja 06-12-2026: Draft and legacy indents were not counted anywhere).
  const rm = tiles ? { issued: tiles.reduce((a, t) => a + t.requiredKg, 0), draft: tiles.reduce((a, t) => a + t.draftKg, 0), legacy: tiles.reduce((a, t) => a + t.legacyKg, 0) } : null;
  const f = purchaseHomeFigures(lines, pending);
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
          label="Raw material on indents (MT)"
          value={rm ? mtx(rm.issued + rm.draft + rm.legacy) : '–'}
          href="/purchase#pend-ind"
          asOf={today}
          today={today}
          src={rm ? 'RM indent lines of all indents: issued + draft + legacy' : 'Indent lines not loaded'}
          info={<>Steel on every RM indent, by indent status: Issued (open – counts in To order), Draft (not issued yet) and Legacy (old indents of closed contracts – record only, purchase traced via Tally, never pending). The table it opens lists the same figures by section.</>}
        >
          {rm && <span className="delta">Issued {mtx(rm.issued)} · Draft {mtx(rm.draft)} · Legacy {mtx(rm.legacy)}</span>}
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
      {steel && <SteelRatePanel p={steel} canEdit={!!user && can(user.role, 'purchase.edit')} offerMailId={sp.offer ? Number(sp.offer) || null : null} />}
    </Screen>
  );
}
