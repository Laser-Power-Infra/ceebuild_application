import { redirect } from 'next/navigation';

// Puja 21-12-2026: no separate page – the dispatch documents list is the "Documents" sub-tab of Dispatch.
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = String((await searchParams).q ?? '').trim();
  redirect(`/dispatch?tab=docs${q ? `&q=${encodeURIComponent(q)}` : ''}`);
}
