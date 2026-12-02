import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { cockpitData } from '@/modules/cockpit/server/cockpit';
import { CockpitPage } from '@/modules/cockpit/ui/CockpitPage';
import { StatutoryExpiredStrip } from '@/modules/accounts/ui/StatutoryExpiredStrip';

export const metadata = { title: 'Home · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Home cockpit (Puja 01-12-2026, msgs 10-12): KPIs, actions, follow-ups, deliveries at risk, order board, factory. */
export default async function Page() {
  const role = await pageRequires('overview.view');
  const money = can(role, 'money.view');
  const admin = role === 'Admin';
  const data = await cockpitData({ money, admin });
  return (
    <>
      {/* Statutory licences / insurance expired = red on Home (agreed 01-12-2026, Accounts area). */}
      {money && <StatutoryExpiredStrip />}
      <CockpitPage data={data} admin={admin} />
    </>
  );
}
