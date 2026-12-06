import { pageRequires } from '@/lib/useCanEdit';
import { CostingMasterPage } from '@/modules/costing/ui/CostingMasterPage';

export const metadata = { title: 'Costing Master · Ceebuild' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  // Puja 06-12-2026: "Update rates" on a costing opens the master filtered to the rates that costing uses; Back returns.
  const ids = one(sp.ids)
    .split(',')
    .map((x) => Number(x))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  const back = one(sp.back);
  return <CostingMasterPage role={await pageRequires('costing.view')} onlyIds={ids.length ? ids : null} backHref={back.startsWith('/') && !back.startsWith('//') ? back : null} />;
}
