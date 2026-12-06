import { notFound } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { safeFrom } from '@/lib/ui/drill';
import { Screen } from '@/components/hub/ui';
import { DrillListView, DrillHead } from '@/components/hub/Drill';
import { DRILL_SOURCES } from '@/modules/drill/server/sources';

export const metadata = { title: 'List behind the tile · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * The list behind a tile (Puja 06-12-2026 tile rule): exactly the records that make up the number, heading = tile name +
 * figure + filter, each row opens its record, Back returns to the page the tile is on (browser back does the same).
 */
export default async function Page({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { key } = await params;
  const src = DRILL_SOURCES[key];
  if (!src) notFound();
  const role = await pageRequires(src.cap);
  const raw = await searchParams;
  const p: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) p[k] = Array.isArray(v) ? v[0] : v;
  const from = safeFrom(p.from);
  const money = can(role, 'money.view');
  const list = await src.load({ money, admin: isAdminRole(role), params: p }).catch((e) => {
    console.error(`[drill] ${key}`, e);
    return null;
  });
  return (
    <Screen>
      {list ? (
        <DrillListView list={list} from={from} money={money} />
      ) : (
        <DrillHead
          from={from}
          list={{ tile: key, filter: '', unit: 'count', noun: ['row', 'rows'], cols: [], rows: [], asOf: null, whyZero: '', basis: 'The source of this list could not be read.', notLoaded: 'source failed – see the server log' }}
        />
      )}
    </Screen>
  );
}
