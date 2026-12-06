import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { TALLY_REPORTS } from '@/lib/finance/tally';
import type { TallyFreshness } from '@/lib/finance/tallyFreshness';

/** Period covered by the loaded Tally vouchers and the last (non dry-run) import – once per request. */
export const tallyFreshness = cache(async (): Promise<TallyFreshness & { staleDays: number }> => {
  const tables = [...new Set(Object.values(TALLY_REPORTS).filter((r) => r.kind === 'VOUCHER').map((r) => r.table))];
  // Table names are constants from the report list, never user input.
  const parts = await Promise.all(
    tables.map((t) => prisma.$queryRaw<{ lo: Date | null; hi: Date | null }[]>(Prisma.sql`SELECT min(voucher_date) AS lo, max(voucher_date) AS hi FROM ${Prisma.raw(t)}`).catch(() => [])),
  );
  let from: string | null = null;
  let to: string | null = null;
  for (const p of parts) {
    const lo = p[0]?.lo ? p[0].lo.toISOString().slice(0, 10) : null;
    const hi = p[0]?.hi ? p[0].hi.toISOString().slice(0, 10) : null;
    if (lo && (!from || lo < from)) from = lo;
    if (hi && (!to || hi > to)) to = hi;
  }
  const [last, setting] = await Promise.all([
    prisma.tlLoadRun.aggregate({ where: { dryRun: false }, _max: { finishedAt: true, startedAt: true } }).catch(() => null),
    prisma.accSetting.findUnique({ where: { key: 'TALLY_STALE_DAYS' } }).catch(() => null),
  ]);
  const lastAt = last?._max.finishedAt ?? last?._max.startedAt ?? null;
  return { from, to, lastAt, staleDays: setting?.numValue ? Number(setting.numValue) : 7 };
});
