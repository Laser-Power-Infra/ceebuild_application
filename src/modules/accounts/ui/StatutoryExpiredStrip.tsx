import Link from 'next/link';
import { expiredStatutory } from '@/modules/accounts/server/statutory';

/** Red strip on Home when a statutory licence / insurance policy has expired (agreed 01-12-2026). Server component. */
export async function StatutoryExpiredStrip() {
  const expired = await expiredStatutory().catch(() => [] as string[]); // tables not migrated yet = no strip
  if (!expired.length) return null;
  return (
    <Link href="/accounts/statutory" className="mb-3 block rounded-lg border border-rose-400 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
      Expired – renew now: {expired.slice(0, 6).join(', ')}{expired.length > 6 ? ` and ${expired.length - 6} more (see Statutory)` : ''}
    </Link>
  );
}
