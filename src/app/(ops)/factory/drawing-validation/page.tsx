import { SectionReleasePage } from '@/modules/factory/ui/SectionReleasePage';

export const metadata = { title: 'Drawing Validation · Section release · Ceebuild' };

/**
 * Drawing validation (user 04-12-2026): opens on the list of drawings waiting for validation across all open orders;
 * a row (?order=<id>&mark=<mark>) opens the existing side-by-side page of that order. Puja 06-12-2026: shown inside the
 * Section release screen, step 2 (old URL kept).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; mark?: string }> }) {
  const sp = await searchParams;
  return <SectionReleasePage step="drawings" order={sp.order} mark={sp.mark} />;
}
