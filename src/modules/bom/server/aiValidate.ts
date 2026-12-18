import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { aiValidateDecision, type AiValidateStatus } from '@/lib/bom/aiValidate';
import { compareBomToDrawing, diffText, type RevDiff } from '@/lib/orders/mailSync';
import { numSetting } from '@/lib/orderExec/settings';

// BOM validated through AI (Puja 18-12-2026: "validate ai k through krwao, re edit provision rkho user level pr").
// The latest DRAFT BOM of a live order: BOM rules (flags + order checks, as on the BOM tab) and a mark-by-mark compare
// (section, length, qty / set) with the line list of each approved drawing of the order (drawing capture = the AI reading,
// once per file hash, else the Approved Drawing Library lines). A drawing not read yet is sent for reading (cached) and the
// BOM stays Draft until the next run. All clear = confirmBom by "AI – auto validated" (the normal ✓ Correct path: draft
// indent re-made, RM mapped, part drawings). Never an override. Any BOM user can Reopen it and edit (user level).

const sql = Prisma.sql;
export const AI_USER = { id: 0, username: 'ai-validate', name: 'AI – auto validated', role: 'User' } as unknown as AuthUser;

export interface AiValidateResult {
  uploadId: number;
  orderId: number;
  status: AiValidateStatus | 'SKIP';
  reason: string;
  diffs: string[];
}

let ready: boolean | null = null;
async function tableReady() {
  if (ready) return true;
  const r = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('bom_ai_validations')::text AS t`);
  ready = !!r[0]?.t;
  return ready;
}

export async function aiValidateBom(uploadId: number, by: AuthUser = AI_USER, opts: { readMissing?: boolean } = {}): Promise<AiValidateResult> {
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { id: true, orderId: true, status: true } });
  if (!up) return { uploadId, orderId: 0, status: 'SKIP', reason: 'BOM not found', diffs: [] };
  const latest = await prisma.bomUpload.findFirst({ where: { orderId: up.orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const skip = (reason: string): AiValidateResult => ({ uploadId, orderId: up.orderId, status: 'SKIP', reason, diffs: [] });
  if (latest?.id !== uploadId) return skip('not the latest BOM of the order');
  if (up.status !== 'DRAFT') return skip('already ✓ Correct');
  const order = await prisma.order.findUnique({ where: { id: up.orderId }, select: { cancelStatus: true } });
  if (order?.cancelStatus) return skip(`order ${order.cancelStatus}`);

  // 1. BOM rules – the same checklist as the BOM tab.
  const { bomValidation } = await import('./validation');
  const v = await bomValidation(uploadId);
  const checksFailed = (v.orderChecks ?? []).filter((c) => c.status === 'FAIL').length;

  // 2. Approved drawings of the order and their line lists.
  const { drawingLines, bomRows } = await import('@/modules/orderMails/server/bomRevision');
  const dfs = await prisma.drawingFile.findMany({
    where: { orderId: up.orderId, kind: 'APPROVED', status: 'CURRENT' },
    select: { id: true, drawingNo: true, revision: true, orderDocumentId: true, approvedDrawingId: true },
    orderBy: { id: 'asc' },
  });
  const rows = await bomRows(uploadId);
  const tol = numSetting(await (await import('@/modules/orderExec/server/common')).execSettings(), 'BOM_REV_LENGTH_TOL_MM');
  let read = 0;
  let compared = 0;
  const diffs: RevDiff[] = [];
  const sources: string[] = [];
  const unread: number[] = [];
  for (const df of dfs) {
    const found = await drawingLines(up.orderId, df, {});
    if (!found) {
      unread.push(df.id);
      continue;
    }
    read++;
    sources.push(found.source);
    // Rows of this drawing (or with no drawing no. when the order has one approved drawing).
    const mine = rows.filter((r) => (r.drawingNo ? r.drawingNo.toUpperCase().replace(/\s+/g, '') === df.drawingNo.toUpperCase().replace(/\s+/g, '') : dfs.length === 1));
    const r = compareBomToDrawing(mine.length ? mine : rows, found.lines, { lengthTolMm: tol, drawingNo: dfs.length === 1 ? null : df.drawingNo });
    compared += r.compared;
    diffs.push(...r.diffs);
  }
  if (unread.length && opts.readMissing !== false) {
    const { readAllOnArrival } = await import('@/modules/drawingCapture/server/autoReadHook');
    readAllOnArrival(unread.map((id) => ({ kind: 'DRAWING_FILE' as const, drawingFileId: id, why: `BOM #${uploadId} validated through AI – approved drawing not read yet` })));
  }

  const d = aiValidateDecision({ openRows: v.open.rows, checksFailed, drawings: dfs.length, drawingsRead: read, diffs: diffs.length, compared });
  const lines = diffs.slice(0, 60).map(diffText);
  let status: AiValidateStatus = d.status;
  let reason = d.reason;
  if (status === 'VALIDATED') {
    const { confirmBom } = await import('./mutations');
    try {
      await confirmBom(uploadId, '', by.id ? by : AI_USER);
    } catch (e) {
      status = 'RULES_OPEN';
      reason = `✓ Correct refused: ${(e as Error).message}`;
    }
  }
  if (await tableReady())
    await prisma.$executeRaw(sql`INSERT INTO bom_ai_validations (upload_id, order_id, status, note, diffs, source, created_by_name)
      VALUES (${uploadId}, ${up.orderId}, ${status}, ${reason}, ${JSON.stringify(lines)}::jsonb, ${sources.join('; ').slice(0, 2000) || null}, ${by.name})`);
  await prisma.editLog.create({
    data: { tableName: 'bom_uploads', recordId: uploadId, fieldName: 'ai_validation', oldValue: 'DRAFT', newValue: `${status}: ${reason}${lines.length ? ` · ${lines.slice(0, 8).join('; ')}` : ''}`.slice(0, 4000), ...auditUser(by.id ? by : AI_USER) },
  });
  return { uploadId, orderId: up.orderId, status, reason, diffs: lines };
}

/** Last AI run of a BOM (BOM tab). */
export async function lastAiValidation(uploadId: number) {
  if (!(await tableReady())) return null;
  const r = await prisma.$queryRaw<{ status: AiValidateStatus; note: string | null; diffs: string[] | null; source: string | null; created_by_name: string | null; created_at: Date }[]>(
    sql`SELECT status, note, diffs, source, created_by_name, created_at FROM bom_ai_validations WHERE upload_id = ${uploadId} ORDER BY id DESC LIMIT 1`,
  );
  return r[0] ? { ...r[0], diffs: r[0].diffs ?? [], at: r[0].created_at.toISOString() } : null;
}

/** Job 'bom-ai-validate': the latest DRAFT BOM of every live order. */
export async function aiValidateAllDrafts(): Promise<string> {
  const ids = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT DISTINCT ON (u.order_id) u.id, u.status FROM bom_uploads u JOIN orders o ON o.id = u.order_id
    WHERE o.cancel_status IS NULL ORDER BY u.order_id, u.id DESC`);
  const drafts = (ids as { id: number; status?: string }[]).filter((r) => r.status === 'DRAFT');
  const count: Record<string, number> = {};
  for (const r of drafts) {
    const res = await aiValidateBom(r.id).catch((e) => ({ status: 'ERROR', reason: (e as Error).message }) as const);
    count[res.status] = (count[res.status] ?? 0) + 1;
  }
  return `${drafts.length} draft BOM(s): ${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`;
}
