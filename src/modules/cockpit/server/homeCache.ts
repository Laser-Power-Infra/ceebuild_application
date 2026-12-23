import 'server-only';
import { swr } from '@/lib/cache/swr';
import { cockpitData } from './cockpit';
import { gapsTile, stockTile } from './homeTiles';
import { unbilledTile } from '@/modules/dispatch/server/unbilled';

/**
 * Home / cockpit heavy reads through the 10-minute stale-while-revalidate cache (each refresh pulls whole Tally tables from Neon) (speed 23-12-2026, Home ~85 s on Neon).
 * Keyed by access level (money / admin), so a login without money access never gets money figures.
 */
export const cachedCockpitData = (o: { money: boolean; admin: boolean }) => swr(`home:cockpit:${o.money ? 1 : 0}${o.admin ? 1 : 0}`, () => cockpitData(o));

export async function cachedGapsTile(warn: string[]) {
  const r = await swr('home:gaps', async () => {
    const w: string[] = [];
    return { v: await gapsTile(w), w };
  });
  warn.push(...r.w);
  return r.v;
}

export const cachedStockTile = () => swr('home:stock', () => stockTile());
export const cachedUnbilledTile = () => swr('home:unbilled', () => unbilledTile());

/** Fill the cache once after the server starts, so the first Home after a deploy is not the slow one. */
export async function warmHomeCache(): Promise<void> {
  const t = Date.now();
  await Promise.allSettled([cachedCockpitData({ money: true, admin: true }), cachedGapsTile([]), cachedStockTile(), cachedUnbilledTile()]);
  console.log(`[cache] Home warmed in ${Math.round((Date.now() - t) / 1000)} s`);
}
