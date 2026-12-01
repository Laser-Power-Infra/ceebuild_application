import { currentRole } from '@/lib/useCanEdit';
import { LegacyPage } from '@/modules/legacy/ui/LegacyPage';
import { masterCounts, ruleSummary, seedRules, sourceCounts } from '@/modules/legacy/server/differences';
import { historySummary } from '@/modules/legacy/server/history';
import { s11Overview } from '@/modules/powerbi/server/overview';
import { syncRuleSources } from '@/modules/powerbi/server/run';

export const metadata = { title: 'Legacy data · Ceebuild' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  await seedRules();
  await syncRuleSources();
  const [role, counts, rules, masters, history, s11] = await Promise.all([currentRole(), sourceCounts(), ruleSummary(), masterCounts(), historySummary(), s11Overview()]);
  return <LegacyPage role={role} counts={counts} rules={rules} masters={masters} history={history} s11={s11} />;
}
