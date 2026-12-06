import { SectionReleasePage } from '@/modules/factory/ui/SectionReleasePage';

export const metadata = { title: 'Part & approved drawings · Section release · Ceebuild' };

/** Old URL of Production & approved drawings: the Section release screen, step 3 (Puja 06-12-2026). */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const sp = await searchParams;
  return <SectionReleasePage step="order" order={sp.order} />;
}
