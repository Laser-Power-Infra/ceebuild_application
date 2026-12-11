'use server';

import { read, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { latestCuttingReview, reviewMarkTolerances, runCuttingReview, saveMarkTolerance } from '@/modules/production/server/cuttingReview';
import { prisma } from '@/lib/prisma';
import { worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Rule 241 (Puja 11-12-2026): the 6 am review is a factory screen (Production plan & machines) – every client PO no. in
 * it (order of a row, card notes, approval summaries) is shown as the order's works order no. WO-<id>. The stored
 * report and the approval requests to Puja keep the PO; only what this screen receives is changed.
 */
async function asFactory<T>(v: T): Promise<T> {
  const s = JSON.stringify(v);
  if (!s) return v;
  const pos = new Set<string>();
  const ids = new Set<number>();
  const walk = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      if (typeof o.poNumber === 'string' && o.poNumber.trim()) pos.add(o.poNumber); // party-ok: lookup only
      if (typeof o.orderId === 'number' && o.orderId > 0) ids.add(o.orderId);
      Object.values(o).forEach(walk);
    }
  };
  walk(v);
  if (!pos.size && !ids.size) return v;
  const orders = await prisma.order.findMany({ where: { OR: [{ poNumber: { in: [...pos] } }, { id: { in: [...ids] } }] }, select: { id: true, poNumber: true } }).catch(() => []);
  let out = s;
  // Longest PO first; very short refs (< 3 characters) are never replaced (marks such as "A1").
  for (const o of [...orders].filter((x) => x.poNumber.trim().length >= 3).sort((a, b) => b.poNumber.length - a.poNumber.length)) {
    out = out.split(JSON.stringify(o.poNumber).slice(1, -1)).join(worksOrderNo(o.id));
  }
  return JSON.parse(out) as T;
}

// 6 am cutting review (backlog 3.7, Puja 08-12-2026): the latest review, a manual run (dry run = report only) and the
// drawing tolerance per mark (Admin, logged).
export async function cuttingReviewDataAction(date?: unknown) {
  return read(async () => asFactory({ ...(await latestCuttingReview()), tolerances: await reviewMarkTolerances(date) }));
}

export async function runCuttingReviewAction(input: unknown) {
  const i = (input && typeof input === 'object' ? input : {}) as { date?: unknown; dryRun?: unknown };
  return write(async (user) => asFactory(await runCuttingReview({ date: i.date, dryRun: i.dryRun === true, user, trigger: 'MANUAL' })), { roles: rolesWith('production.edit') });
}

export async function saveMarkToleranceAction(input: unknown) {
  return write((user) => saveMarkTolerance((input && typeof input === 'object' ? input : {}) as Record<string, unknown>, user), { roles: ADMIN_ROLES });
}
