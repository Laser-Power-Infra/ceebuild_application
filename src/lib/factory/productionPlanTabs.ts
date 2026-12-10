// Production plan & machines (Puja 08-12-2026): tabs of /factory/production-plan and where each old route lands. Pure.

export const PRODUCTION_PLAN_TABS = [
  { key: 'orders', label: 'Orders on machines' },
  { key: 'master', label: 'Master plan' },
  { key: 'next5', label: 'Next 5 days' },
  { key: 'bom', label: 'BOM & drawings' },
  { key: 'rm', label: 'RM receipt & cutting plan' },
  // Backlog 3.7 (Puja 08-12-2026): the daily 6 am cutting-plan review and the drawing tolerance per mark.
  { key: 'review', label: '6 am cutting review' },
] as const;

export type ProductionPlanTab = (typeof PRODUCTION_PLAN_TABS)[number]['key'];

export function productionPlanTab(v: string | null | undefined): ProductionPlanTab {
  return (PRODUCTION_PLAN_TABS.find((t) => t.key === v)?.key ?? 'orders') as ProductionPlanTab;
}

/** Old Plan & job cards routes -> tab of the new page (redirects keep the other query values). */
export const OLD_PLAN_ROUTES: Record<string, ProductionPlanTab> = {
  '/production/plan': 'orders',
  '/planning/master-plan': 'master',
  '/factory/machine-plan': 'next5',
  '/planning/production': 'next5',
  '/factory/section-release': 'bom',
  '/factory/bom-drawings': 'bom',
  '/planning/receipt': 'rm',
};

/** Redirect target of an old route, keeping its query (?step=order&order=2 …). */
export function productionPlanHref(oldPath: string, query = ''): string {
  const tab = OLD_PLAN_ROUTES[oldPath] ?? 'orders';
  const q = query.replace(/^\?/, '');
  const rest = q
    .split('&')
    .filter((p) => p && !p.startsWith('tab='))
    .join('&');
  return `/factory/production-plan?tab=${tab}${rest ? `&${rest}` : ''}`;
}
