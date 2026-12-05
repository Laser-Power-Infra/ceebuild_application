import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { growthHome } from '@/modules/growth/server/home';
import { GrowthHeader, Pending, Tile, pctTxt, rs } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Sales Pipeline · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Growth home (Puja 01-12-2026, 7D): horizontal tiles, each opens its list. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const money = can(role, 'money.view');
  const h = await growthHome();
  const f = h.funnel;
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Sales Pipeline" active="/growth">
        On top of Enquiries and the master production plan. Ceebuild quotes only to EPCs and Laser (no direct tendering). Each tile opens its list.
      </GrowthHeader>
      <div className="flex gap-3 overflow-x-auto pb-2">
        <Tile title="Free capacity 30/60/90 days" href="/home/pending-orders" value={h.capacity.windows ? `${h.capacity.windows[0].freeMt} MT` : '–'} tone={h.capacity.windows && h.capacity.windows[0].freeMt < 0 ? 'red' : 'green'}>
          {h.capacity.windows ? (
            h.capacity.windows.map((w) => (
              <div key={w.days}>
                {w.days} d: free {w.freeMt} MT · util. {pctTxt(w.utilisationPct)}
              </div>
            ))
          ) : (
            <Pending>capacity not set</Pending>
          )}
          <div className="text-[11px] text-slate-500">{h.capacity.mtPerDay ?? '–'} MT/day – {h.capacity.basis}</div>
        </Tile>
        <Tile title="Utilisation" href="/planning/master-plan" value={h.capacity.windows ? pctTxt(h.capacity.windows[0].utilisationPct) : '–'} tone={h.capacity.windows && (h.capacity.windows[0].utilisationPct ?? 0) > 100 ? 'red' : 'slate'}>
          {h.capacity.windows ? h.capacity.windows.map((w) => <div key={w.days}>{w.days} d: {pctTxt(w.utilisationPct)}</div>) : <Pending>capacity not set</Pending>}
        </Tile>
        <Tile title="Pipeline prospects→enquiries→quoted→converted" href="/costing/enquiries" value={`${f.laser.converted + f.outside.converted} converted`} tone="blue">
          <div>Prospects {f.outside.prospects}</div>
          <div>Laser: {f.laser.enquiries} enq → {f.laser.quoted} quoted → {f.laser.converted} PO</div>
          <div>Outside: {f.outside.enquiries} enq → {f.outside.quoted} quoted → {f.outside.converted} PO</div>
        </Tile>
        <Tile title="Target vs actual" href="/growth/settings" value={h.target.mt.pct !== null ? `${h.target.mt.pct} % of MT` : `${h.target.mt.actual} MT`} tone={h.target.mt.onTrack === false ? 'amber' : 'slate'}>
          <div>MT: {h.target.mt.actual} / {h.target.mt.target ?? <Pending />}</div>
          {money && <div>Value: {rs(h.target.value.actual)} / {h.target.value.target !== null ? rs(h.target.value.target) : <Pending />}</div>}
          <div>Outside-Laser share: {pctTxt(h.target.outsideShare.actual)} / {h.target.outsideShare.target !== null ? `${h.target.outsideShare.target} %` : <Pending />}</div>
        </Tile>
        <Tile title="Active states" href="/costing/enquiries" value={h.states.orders.length}>
          <div>Open orders: {h.states.orders.join(', ') || '–'}</div>
          <div>Enquiries (90 d): {h.states.enquiries.join(', ') || '–'}</div>
        </Tile>
        <Tile title="Vendor registrations" href="/growth/registrations" value={`${h.registrations.approved} / ${h.registrations.total}`} tone={h.registrations.expired ? 'red' : h.registrations.due ? 'amber' : 'slate'}>
          <div>Approved / registered of all tracked</div>
          <div>Renewal due: {h.registrations.due} · expired: {h.registrations.expired}</div>
        </Tile>
        <Tile title="New prospects (AI)" href="/growth/prospects" value={h.aiProspects.last30}>
          <div>Last 30 days (AI / tender scan)</div>
          <div>Total AI / tender prospects: {h.aiProspects.total}</div>
        </Tile>
        <Tile title="Quote follow-ups due" href="/growth/followups" value={h.quoteFollowups.due} tone={h.quoteFollowups.overdue ? 'amber' : 'slate'}>
          <div>Due today or earlier (day 3 / 7 / 15)</div>
          <div>Overdue: {h.quoteFollowups.overdue}</div>
        </Tile>
        <Tile title="Dormant clients" href="/growth/followups#dormant" value={h.dormant.count}>
          <div>No order in the dormant window</div>
          {money && <div>Past order value: {rs(h.dormant.value)}</div>}
        </Tile>
        <Tile title="Performance certs" href="/growth/credentials" value={h.certificates.toRequest} tone={h.certificates.toRequest ? 'amber' : 'slate'}>
          <div>To request · requested {h.certificates.requested} · received {h.certificates.received}</div>
          <div>References: {h.certificates.references}</div>
        </Tile>
        <Tile title="Campaigns" href="/growth/social#campaigns" value={h.campaigns.running}>
          <div>Running · planned {h.campaigns.planned}</div>
        </Tile>
        <Tile title="Posts awaiting approval" href="/growth/social" value={h.posts.awaitingApproval} tone={h.posts.awaitingApproval ? 'amber' : 'slate'}>
          <div>LinkedIn: {h.posts.linkedin} · all platforms awaiting Puja</div>
          <div>In publish queue: {h.posts.queued}</div>
        </Tile>
        <Tile title="Lost enquiries by reason" href="/growth/lost" value={h.lost.thisMonth}>
          <div>This month</div>
          <div>Top (3 months): {h.lost.top.map((x) => `${x.code} ${x.count}`).join(' · ') || '–'}</div>
        </Tile>
      </div>
    </div>
  );
}
