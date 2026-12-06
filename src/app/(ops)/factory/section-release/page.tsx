import { SectionReleasePage } from '@/modules/factory/ui/SectionReleasePage';

export const metadata = { title: 'Section release · Ceebuild' };

/** Section release (Puja 06-12-2026): part list & bar lengths · part drawings to validate · production order (both drawings). */
export default async function Page({ searchParams }: { searchParams: Promise<{ step?: string; order?: string; mark?: string }> }) {
  const sp = await searchParams;
  return <SectionReleasePage step={sp.step} order={sp.order} mark={sp.mark} />;
}
