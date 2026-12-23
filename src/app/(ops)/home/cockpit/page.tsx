import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { cachedCockpitData } from '@/modules/cockpit/server/homeCache';
import { CockpitPage } from '@/modules/cockpit/ui/CockpitPage';
import { StatutoryExpiredStrip } from '@/modules/accounts/ui/StatutoryExpiredStrip';
import { LcBgTile } from '@/modules/accounts/ui/LcBgTile';
import { startNowTile } from '@/modules/satya/server/openStock';
import { StartNowTile } from '@/modules/satya/ui/OpenStockPage';

export const metadata = { title: 'Full cockpit · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Home cockpit (Puja 01-12-2026, msgs 10-12): KPIs, actions, follow-ups, deliveries at risk, order board, factory. */
export default async function Page() {
  const role = await pageRequires('overview.view');
  const money = can(role, 'money.view');
  const admin = isAdminRole(role);
  const [data, startNow] = await Promise.all([cachedCockpitData({ money, admin }), startNowTile()]);
  return (
    <>
      {/* Statutory licences / insurance expired = red on Home (agreed 01-12-2026, Accounts area). */}
      {money && <StatutoryExpiredStrip />}
      {/* ACC-02: LC bills / BG actions due (Puja 02-12-2026). */}
      {money && <LcBgTile />}
      {/* Open stock for immediate start (spec 7D, Puja 02-12-2026) */}
      <StartNowTile summary={startNow} />
      <CockpitPage data={data} admin={admin} />
    </>
  );
}
