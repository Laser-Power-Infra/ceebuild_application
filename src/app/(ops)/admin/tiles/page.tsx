import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { TILE_INVENTORY, tileCounts, tilesWithoutList, type TileDrill } from '@/lib/ui/tileInventory';
import { Screen, PageHead, Card, Chip, Tbl, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Tiles without a list · Admin · Ceebuild' };
export const dynamic = 'force-dynamic';

const TONE: Record<TileDrill, Status> = { list: 'green', filter: 'green', page: 'amber', none: 'red' };
const WORD: Record<TileDrill, string> = { list: 'Opens its list', filter: 'Filters this page', page: 'Opens a page (not the exact list)', none: 'No drill-down' };

/**
 * Admin → Tiles without a list (Puja 06-12-2026 tile rule): every tile / count that does not yet open exactly the
 * records behind its number. Inventory: src/lib/ui/tileInventory.ts (kept with the code).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const role = await currentRole();
  if (!isAdminRole(role)) return <p className="p-6 text-sm text-slate-700">Admin only.</p>;
  const all = (await searchParams).all === '1';
  const rows = all ? TILE_INVENTORY : tilesWithoutList();
  const c = tileCounts();
  return (
    <Screen>
      <PageHead eyebrow="Admin" title={all ? `All tiles · ${TILE_INVENTORY.length}` : `Tiles without a list · ${c.page + c.none}`} />
      <p className="small muted" style={{ marginTop: -6 }}>
        Rule: tapping a tile opens exactly the records behind its number; the list heading repeats tile + figure + filter, Back returns to the page, a 0 tile still opens with
        “why 0”. {c.list} tiles open their list · {c.filter} filter the list on their own page · {c.page} open a page only · {c.none} have no drill-down.{' '}
        <Link className="lnk" href={all ? '/admin/tiles' : '/admin/tiles?all=1'}>{all ? 'Show only tiles without a list' : 'Show all tiles'}</Link>
      </p>
      <Card>
        <Tbl
          head={['Page', 'Tile', 'Goes to', 'Drill-down', 'Note']}
          rows={rows.map((t) => [
            t.page.includes(':') ? <span key="p">{t.pageName} <span className="small muted">({t.page})</span></span> : <Link key="p" className="lnk" href={t.page}>{t.pageName}</Link>,
            t.tile,
            t.href ?? '–',
            <Chip key="d" s={TONE[t.drill]}>{WORD[t.drill]}</Chip>,
            <span key="n" className="small muted">{t.note ?? ''}{t.note ? ' · ' : ''}{t.file}</span>,
          ])}
          empty="Every tile opens its list."
        />
      </Card>
    </Screen>
  );
}
