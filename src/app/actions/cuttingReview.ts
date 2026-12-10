'use server';

import { read, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { latestCuttingReview, reviewMarkTolerances, runCuttingReview, saveMarkTolerance } from '@/modules/production/server/cuttingReview';

// 6 am cutting review (backlog 3.7, Puja 08-12-2026): the latest review, a manual run (dry run = report only) and the
// drawing tolerance per mark (Admin, logged).
export async function cuttingReviewDataAction(date?: unknown) {
  return read(async () => ({ ...(await latestCuttingReview()), tolerances: await reviewMarkTolerances(date) }));
}

export async function runCuttingReviewAction(input: unknown) {
  const i = (input && typeof input === 'object' ? input : {}) as { date?: unknown; dryRun?: unknown };
  return write((user) => runCuttingReview({ date: i.date, dryRun: i.dryRun === true, user, trigger: 'MANUAL' }), { roles: rolesWith('production.edit') });
}

export async function saveMarkToleranceAction(input: unknown) {
  return write((user) => saveMarkTolerance((input && typeof input === 'object' ? input : {}) as Record<string, unknown>, user), { roles: ADMIN_ROLES });
}
