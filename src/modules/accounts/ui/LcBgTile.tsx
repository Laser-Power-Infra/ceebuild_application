import Link from 'next/link';
import { lcBgActionsDue } from '@/modules/accounts/server/lcbg';

/** Puja Home tile (ACC-02): LC bills / BG actions due. Server component; nothing when nothing is due. */
export async function LcBgTile() {
  const d = await lcBgActionsDue().catch(() => null);
  if (!d) return null;
  const red = d.escalations > 0 || d.lines.some((l) => /overdue|passed|expired|matured|discrepancy/i.test(l));
  return (
    <Link href="/accounts/lc-bg" className={`mb-3 block rounded-lg border px-3 py-2 text-xs ${red ? 'border-rose-400 bg-rose-50 text-rose-800' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
      <span className="font-semibold">LC bills / BG actions due:</span> {d.bills} LC bill(s), {d.bgs} BG(s), {d.approvals} waiting for your approval{d.escalations ? `, ${d.escalations} bank submission(s) without response` : ''}
      {d.lines.length > 0 && <span className="text-[11px] opacity-80"> – {d.lines.slice(0, 3).join(' · ')}{d.lines.length > 3 ? ` and ${d.lines.length - 3} more` : ''}</span>}
    </Link>
  );
}
