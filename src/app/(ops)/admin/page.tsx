import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { can, pathCapability } from '@/lib/auth/permissions';
import { ADMIN_TEMPLATE_LINKS } from '@/lib/ui/officeTemplates';
import { ADMIN_GROUPS, mergedIndex, visibleEntries } from '@/lib/admin/registry';
import { isVaultOwner } from '@/modules/admin/server/settings';
import { prisma } from '@/lib/prisma';
import { filterLinks, hiddenRules } from '@/lib/moduleVisibility';

export const metadata = { title: 'Admin Home · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Admin / master panel: the single index of every master and register (spec 7C / 7D). */
export default async function AdminIndexPage() {
  const role = await pageRequires('admin.view');
  const user = await getSessionUser().catch(() => null);
  const owner = await isVaultOwner(user).catch(() => false);
  // Spec-only view (src/lib/moduleVisibility.ts): hidden routes leave the index too.
  const hidden = hiddenRules();
  // One index (Puja 05-12-2026: no duplicated segments): the template links (ADM-00) merged into the registry groups,
  // every page once.
  const okLink = (href: string) => (href === '/admin/digital-assets' ? owner : (() => { const c = pathCapability(href.split(/[?#]/)[0]); return !c || can(role, c); })());
  const templateLinks = filterLinks(ADMIN_TEMPLATE_LINKS, hidden).filter((l) => okLink(l.href));
  const entries = mergedIndex(filterLinks(visibleEntries((c) => can(role, c), owner), hidden), templateLinks);
  const pending = isAdminRole(role) ? await prisma.adminSetting.findMany({ where: { pending: true }, select: { key: true, label: true } }).catch(() => []) : [];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Admin Home – masters & registers</h1>
        <p className="text-xs text-slate-500">The one place for every master and register. Grey &quot;coming&quot; entries are not built yet.</p>
      </div>
      {pending.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span className="font-semibold">Pending inputs from management ({pending.length}):</span> {pending.map((p) => p.label ?? p.key).join(' · ')} –{' '}
          <Link href="/admin/settings" className="font-semibold underline">
            Admin settings
          </Link>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {ADMIN_GROUPS.map((g) => {
          const items = entries.filter((e) => e.group === g);
          if (!items.length) return null;
          return (
            <section key={g} className="rounded-xl border border-slate-200 bg-white">
              <h2 className="border-b border-slate-100 px-4 py-2 text-sm font-semibold text-slate-900">{g}</h2>
              <ul className="divide-y divide-slate-100">
                {items.map((e) => (
                  <li key={e.key} className="px-4 py-2 text-sm">
                    {e.live ? (
                      <Link href={e.href} className="font-medium text-blue-700 hover:underline">
                        {e.label}
                      </Link>
                    ) : (
                      <span className="text-slate-400">
                        {e.label} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-500">coming</span>
                      </span>
                    )}
                    {e.note && <div className="text-[11px] text-slate-500">{e.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
