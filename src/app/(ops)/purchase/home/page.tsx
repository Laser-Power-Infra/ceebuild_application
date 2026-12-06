import { Screen, PageHead, Tile } from '@/components/hub/ui';
import * as ps from '@/modules/purchase/server/section';
import { purchaseHomeFigures } from '@/lib/purchase/homeTiles';

export const metadata = { title: 'Purchase · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => Math.round(n).toLocaleString('en-IN');
const todayYmd = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Purchase home (Puja 06-12-2026, seven roles): two tiles – "Indents to place" and "Open POs" – each opening exactly the
 * records behind its number (the list shows the same count), with Back to here.
 */
export default async function Page() {
  const today = todayYmd();
  const [lines, pending] = await Promise.all([ps.purchaseLines().catch(() => null), ps.pendingAsOn(today).catch(() => null)]);
  const f = purchaseHomeFigures(lines, pending);
  return (
    <Screen>
      <PageHead eyebrow="Purchase" title="Purchase – today" />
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
      </div>
    </Screen>
  );
}
