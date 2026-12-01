import { currentRole } from '@/lib/useCanEdit';
import { LegacyPage } from '@/modules/legacy/ui/LegacyPage';
import { masterCounts, ruleSummary, seedRules, sourceCounts } from '@/modules/legacy/server/differences';
import { historySummary } from '@/modules/legacy/server/history';

export const metadata = { title: 'Legacy data · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await seedRules();
  const [role, counts, rules, masters, history] = await Promise.all([currentRole(), sourceCounts(), ruleSummary(), masterCounts(), historySummary()]);
  return <LegacyPage role={role} counts={counts} rules={rules} masters={masters} history={history} />;
}
