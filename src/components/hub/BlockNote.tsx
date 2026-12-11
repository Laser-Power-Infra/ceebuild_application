import Link from 'next/link';

/**
 * Why an action is blocked + where it is cleared (factory block reasons, 11-12-2026). Shown next to the disabled /
 * refused control, never instead of it. `href` null = the login cannot open the fix page: `who` is named instead.
 * Client-safe: server pages pass `href` through `fixHref()` (src/lib/ui/fixHref.ts) so no role lands on a dead end.
 */
export function BlockNote({ text, clears, href, label = 'Fix', who, tone = 'amber', inline }: {
  text: React.ReactNode;
  clears?: React.ReactNode;
  href?: string | null;
  label?: string;
  who?: string;
  tone?: 'amber' | 'red';
  inline?: boolean;
}) {
  const c = tone === 'red' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-900';
  return (
    <span className={`${inline ? 'inline-flex' : 'flex'} flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border px-2 py-1 text-xs ${c}`}>
      <span className="font-semibold">{text}</span>
      {clears && <span className="opacity-80">Clears when: {clears}</span>}
      {href ? (
        <Link href={href} className="font-semibold text-blue-700 underline">{label} →</Link>
      ) : who ? (
        <span className="opacity-80">({who})</span>
      ) : null}
    </span>
  );
}
