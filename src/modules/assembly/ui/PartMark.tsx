import { HOLD_NOTE } from '@/lib/assembly/partNo';

// Part No. (4P-5 / BO-n / JB-n) as the key next to the mark – only when set. Works in server and client components.
export function PartMark({ markNo, partNo, hold }: { markNo: string | null | undefined; partNo?: string | null; hold?: boolean }) {
  const p = partNo?.trim();
  const m = markNo ?? '';
  return (
    <>
      {p && p.toUpperCase() !== m.trim().toUpperCase() && (
        <span className="mr-1 rounded bg-indigo-100 px-1 font-bold text-indigo-900" title="Part No. (assembly drawing)">{p}</span>
      )}
      {m}
      {hold && <span className="ml-1 rounded bg-red-100 px-1 text-xs font-semibold text-red-800" title="DISCLAIMER line – excluded from supply until the client confirms in writing">{HOLD_NOTE}</span>}
    </>
  );
}
