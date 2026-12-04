import Link from 'next/link';
import { NAV_GROUPS } from '@/lib/navigation';
import { can, canSeeNav, pathCapability } from '@/lib/auth/permissions';
import { filterNavGroups, hiddenRules } from '@/lib/moduleVisibility';
import { currentRole } from '@/lib/useCanEdit';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'All pages · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Every page the role may open (the old sidebar list), so nothing is out of reach while the menu shows
 * only the role's screens (App Preview: never "…and N more" without a show-all).
 */
export default async function Page() {
  const role = await currentRole();
  const groups = filterNavGroups(NAV_GROUPS, hiddenRules())
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => !i.soon && (!i.roles || i.roles.includes(role)) && canSeeNav(role, i.key) && (() => {
        const cap = pathCapability(i.href.split('?')[0]);
        return !cap || can(role, cap);
      })()),
    }))
    .filter((g) => g.items.length);
  return (
    <Screen>
      <PageHead eyebrow="All pages" title="Every screen you can open" />
      <div className="grid three">
        {groups.map((g) => (
          <Card key={g.key} title={g.label}>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {g.items.map((i) => (
                <li key={i.key} className="small">
                  <Link className="lnk" href={i.href}>{i.label}</Link>
                  {i.sub && <span className="muted"> · {i.sub}</span>}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </Screen>
  );
}
