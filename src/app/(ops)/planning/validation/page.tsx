import { SectionReleasePage } from '@/modules/factory/ui/SectionReleasePage';

export const metadata = { title: 'Part Validation · Section release · Ceebuild' };

/** Old URL of Part validation: the Section release screen, step 1 (Puja 06-12-2026). */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const sp = await searchParams;
  return <SectionReleasePage step="parts" order={sp.order} />;
}
