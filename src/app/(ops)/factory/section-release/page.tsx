import { redirect } from 'next/navigation';
import { queryOf } from '@/lib/ui/factoryScreens';
import { productionPlanHref } from '@/lib/factory/productionPlanTabs';

// Moved into Production plan & machines (Puja 08-12-2026, Factory menu): old links keep working (query kept).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(productionPlanHref('/factory/section-release', queryOf(await searchParams)));
}
