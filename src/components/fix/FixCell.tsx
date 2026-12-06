import Link from 'next/link';
import { fixStates } from '@/modules/fix/server/records';

// The shared Fix button (Puja 06-12-2026): every flag / gap / pending row gets this instead of a raw "open" link.
// Closed rows show who fixed them and when; a fix that broke a rule shows "Waiting for Admin".

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

export async function FixState({ list, k }: { list: string; k: string }) {
  const s = (await fixStates(list)).get(k);
  if (!s) return null;
  const tone = s.state === 'CLOSED' ? 'text-emerald-700' : s.state === 'WAITING_ADMIN' ? 'text-amber-700' : s.state === 'REJECTED' ? 'text-red-700' : 'text-slate-600';
  return (
    <div className={`text-[11px] ${tone}`}>
      {s.state === 'CLOSED' ? '✓ ' : ''}
      {s.text} · {s.by}, {when(s.at)}
    </div>
  );
}

/** "Fix" button (or the closed state) for one row. `back` = page to return to after the fix. */
export async function FixButton({ list, k, back, label = 'Fix' }: { list: string; k: string; back: string; label?: string }) {
  const s = (await fixStates(list)).get(k);
  const href = `/fix?list=${encodeURIComponent(list)}&k=${encodeURIComponent(k)}&back=${encodeURIComponent(back)}`;
  return (
    <span className="inline-flex flex-col gap-0.5">
      {s && <FixState list={list} k={k} />}
      {(!s || s.state === 'REJECTED' || s.state === 'NOTED') && (
        <Link href={href} className="inline-flex w-fit items-center rounded border border-blue-600 bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-blue-700">
          {label}
        </Link>
      )}
      {s && (s.state === 'CLOSED' || s.state === 'WAITING_ADMIN') && (
        <Link href={href} className="text-[11px] text-blue-700 underline">details</Link>
      )}
    </span>
  );
}

/** Same, as a table cell. */
export async function FixCell(p: { list: string; k: string; back: string; className?: string }) {
  return (
    <td className={p.className ?? 'border-b border-slate-200 px-2 py-1 align-top text-[13px]'}>
      <FixButton list={p.list} k={p.k} back={p.back} />
    </td>
  );
}
