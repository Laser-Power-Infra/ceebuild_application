import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { numSetting } from '@/lib/orderExec/settings';
import { clearableFails } from '@/lib/ai/doubleValidate';
import type { CheckCode, CheckStatus } from '@/lib/bomCheck/types';
import { doubleChecksReady } from './twoReaders';

const sql = Prisma.sql;

/**
 * Scheduler job 'ai-double-checks' (Puja 23-12-2026): catches up what is waiting – enquiry items not yet named by two
 * readers, offers held on the BOM check, client drawing files without a drawing no. A third of the cap each, so one long
 * list never stops the others. The checks themselves are the same functions the normal flow calls.
 */
export async function runAiDoubleChecks() {
  if (!(await doubleChecksReady())) return { note: 'Migration 20261231140000_ai_double_checks not applied yet.' };
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const each = Math.max(1, Math.ceil(numSetting(await execSettings(), 'AI_DOUBLE_CHECK_MAX') / 3));
  const { DOCKET_NOT_CLOSED } = await import('@/modules/enquiry/server/autoLost');
  const notes: string[] = [];

  // 1. Enquiries of open dockets: items named again, then costed on the agreed names.
  const enq = await prisma.$queryRaw<{ id: number; docket_no: string | null }[]>(sql`SELECT i.id, i.docket_no FROM enquiry_intakes i
    WHERE i.docket_id IS NOT NULL AND i.classification = 'ENQUIRY' AND i.outcome IS NULL AND i.created_at > now() - interval '60 days' AND ${DOCKET_NOT_CLOSED(sql`i.docket_id`)}
      AND NOT EXISTS (SELECT 1 FROM offer_sends s WHERE s.docket_id = i.docket_id AND s.status = 'SENT')
      AND NOT EXISTS (SELECT 1 FROM ai_double_checks c WHERE c.kind = 'ITEM' AND c.ref_id = i.id AND (c.result <> 'NO_READ' OR c.created_at > now() - interval '6 hours'))
    ORDER BY i.id DESC LIMIT ${each}`);
  const { autoCostEnquiry } = await import('@/modules/enquiry/server/autoCost');
  for (const e of enq) {
    const r = await autoCostEnquiry(e.id).catch((x: Error) => ({ error: x.message }));
    notes.push(`${e.docket_no ?? `enquiry ${e.id}`}: items checked${r && 'error' in r ? ` – costing: ${r.error}` : r ? `, ${r.lines.filter((l) => l.ok).length} of ${r.lines.length} line(s) costed` : ''}`);
  }

  // 2. Offers held: latest check of each open docket, only what AI may decide.
  const runs = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string | null }[]>(sql`SELECT r.id, r.docket_id, r.docket_no FROM bom_check_runs r
    WHERE r.superseded_by_id IS NULL AND NOT r.hard_fail AND ${DOCKET_NOT_CLOSED(sql`r.docket_id`)}
      AND (r.status = 'PENDING_PUJA' OR (r.status = 'APPROVED_AUTO' AND EXISTS (SELECT 1 FROM offer_sends h WHERE h.docket_id = r.docket_id AND h.bom_check_run_id = r.id AND h.status = 'HELD')))
      AND NOT EXISTS (SELECT 1 FROM offer_sends s WHERE s.docket_id = r.docket_id AND s.status = 'SENT')
      AND NOT EXISTS (SELECT 1 FROM ai_double_checks c WHERE c.kind = 'OFFER' AND c.ref_id = r.docket_id AND c.created_at > r.created_at AND (c.result <> 'NO_READ' OR c.created_at > now() - interval '6 hours'))
    ORDER BY r.id DESC`);
  const { processOffer } = await import('@/modules/offer/server/send');
  let offers = 0;
  let blocked = 0;
  for (const r of runs) {
    if (offers >= each) break;
    const res = await prisma.bomCheckResult.findMany({ where: { runId: r.id }, select: { checkCode: true, status: true, hardFail: true } });
    if ('blocked' in clearableFails(res.map((x) => ({ code: x.checkCode as CheckCode, status: x.status as CheckStatus, hardFail: x.hardFail })))) {
      blocked++;
      continue;
    }
    offers++;
    const p = await processOffer(r.docket_id, r.id, 'AUTO', 'AI double check').catch((x: Error) => ({ error: x.message }));
    notes.push(`${r.docket_no ?? r.docket_id}: ${'error' in p ? `error ${p.error.slice(0, 200)}` : `${p.decision.action} – ${p.decision.reason.slice(0, 200)}`}`);
  }

  // 3. Client drawing files waiting for a drawing no.
  const { checkDrawingFiles } = await import('@/modules/drawingmap/server/fileCheck');
  const files = await checkDrawingFiles(each).catch((x: Error) => ({ checked: 0, notes: [`files: ${x.message}`] }));
  return { enquiries: enq.length, offers, offersOnlyPujaCanDecide: blocked, files: files.checked, notes: [...notes, ...files.notes].slice(0, 60) };
}
