import { tallyFreshLine } from '@/lib/finance/tallyFreshness';
import { tallyFreshness } from '@/modules/finance/server/tallyFreshness';

/** One small line under an Accounts page title: Tally period + last import; amber when older than the setting. */
export async function TallyFreshLine() {
  const f = await tallyFreshness().catch(() => null);
  if (!f) return null;
  const { text, stale } = tallyFreshLine(f, new Date(), f.staleDays);
  return (
    <p className={`text-[11px] ${stale ? 'font-semibold text-amber-700' : 'text-slate-500'}`} title={stale ? `Last Tally import is older than ${f.staleDays} days` : undefined}>
      {text}
    </p>
  );
}
