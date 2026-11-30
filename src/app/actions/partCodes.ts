'use server';

import { read, write, toId } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan, currentCan } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { confirmCode, generateCodeDrawing, listPartCodes, removeMark, runSuggestions, splitCode } from '@/modules/partcodes/server/partCodes';
import { startOptions, startProduction } from '@/modules/production/server/jobs';
import type { PartCodesPageData } from '@/modules/partcodes/types';

// Common part codes (Puja 30-11, item 24): Production (Satya, parts.validate) confirms / rejects / splits.

export async function partCodesAction(includeSplit?: unknown) {
  return read(async (): Promise<PartCodesPageData> => {
    await assertCan('orders.view');
    return { codes: await listPartCodes({ includeSplit: !!includeSplit }), canValidate: await currentCan('parts.validate') };
  });
}

/** Compare the geometry of every mark of the open orders and suggest part codes (dry run = counts only). */
export async function runPartCodeSuggestionsAction(dryRun?: unknown) {
  return write((user) => runSuggestions(user, { dryRun: !!dryRun }), { roles: rolesWith('parts.validate') });
}
export async function confirmPartCodeAction(id: unknown) {
  return write((user) => confirmCode(toId(id, 'part code'), user), { roles: rolesWith('parts.validate') });
}
/** Reject a suggestion / split a confirmed code back to its marks. */
export async function splitPartCodeAction(id: unknown, reason: unknown) {
  return write((user) => splitCode(toId(id, 'part code'), String(reason ?? ''), user), { roles: rolesWith('parts.validate') });
}
export async function removePartCodeMarkAction(linkId: unknown, reason: unknown) {
  return write((user) => removeMark(toId(linkId, 'mark'), String(reason ?? ''), user), { roles: rolesWith('parts.validate') });
}
export async function generatePartCodeDrawingAction(id: unknown) {
  return write((user) => generateCodeDrawing(toId(id, 'part code'), user), { roles: rolesWith('parts.validate') });
}

/** Section / bar lengths that can be started for a confirmed part code (jobs holding its marks). */
export async function partCodeStartOptionsAction(id: unknown) {
  return read(async () => {
    await assertCan('orders.view');
    const marks = await prisma.partCodeMark.findMany({ where: { partCodeId: toId(id, 'part code'), status: 'CONFIRMED' }, select: { orderId: true, markNo: true, lengthMm: true } });
    if (!marks.length) return [];
    const jobs = await prisma.productionJob.findMany({ where: { OR: marks.map((m) => ({ orderId: m.orderId, lines: { some: { markNo: m.markNo, lengthMm: m.lengthMm } } })) }, select: { id: true } });
    const ids = new Set(jobs.map((j) => j.id));
    return (await startOptions())
      .map((o) => ({ ...o, jobs: o.jobs.filter((j) => ids.has(j.jobId)) }))
      .filter((o) => o.jobs.length)
      .map((o) => ({ ...o, freeBars: o.jobs.reduce((a, j) => a + j.freeBars, 0) }));
  });
}
/** One combined job card for the part code (its jobs across orders, one section + bar length). */
export async function startByPartCodeAction(id: unknown, input: unknown) {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return write((user) => startProduction({ ...o, partCodeId: toId(id, 'part code') }, user), { roles: rolesWith('production.edit') });
}
