import { redirect } from 'next/navigation';

/** Moved to /approvals (APR-01, UI templates rev 1); old links (WhatsApp, mails, bookmarks) keep working with their query. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') q.set(k, v);
  const qs = q.toString();
  redirect(`/approvals${qs ? `?${qs}` : ''}`);
}
