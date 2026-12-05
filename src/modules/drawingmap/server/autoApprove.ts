import 'server-only';
import { prisma } from '@/lib/prisma';
import { pickRate } from '@/lib/costing/calc';
import { autoApproveCheck, markKey, type AutoResult } from '@/lib/drawingmap/autoApprove';
import type { MappingRow } from '@/lib/drawingmap/mapping';
import { allRates } from '@/modules/costing/server/master';
import { loadMapping } from './load';

// Indent auto-approve (Puja 05-12-2026, item 1): rules in src/lib/drawingmap/autoApprove.ts. Lines that pass are
// accepted as "Auto – rules" (part_validations + edit_logs); the rest stay in Satya's approval queue with reasons.

export const AUTO_BY = 'Auto – rules';

/** Today's auto-approve tolerance and the section master (kg/m + locked). */
export async function autoContext() {
  const date = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [rates, sections] = await Promise.all([allRates(), prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, kgLocked: true } })]);
  return {
    tolPct: pickRate(rates, 'BOM_CHECK', 'AUTO_APPROVE_WT_PCT', date, false)?.value ?? null,
    sections: new Map(sections.map((s) => [s.sectionKey.toUpperCase(), { kgPerM: s.kgPerM.toNumber(), locked: s.kgLocked }])),
  };
}
export type AutoContext = Awaited<ReturnType<typeof autoContext>>;

/** The rule result of every line of one BOM (pending / re-check lines only). */
export function checkRows(rows: MappingRow[], poNumber: string | null, ctx: AutoContext): Map<number, AutoResult> {
  const marks = new Map<string, number>();
  for (const r of rows) marks.set(markKey(r.markNo), (marks.get(markKey(r.markNo)) ?? 0) + 1);
  const out = new Map<number, AutoResult>();
  for (const r of rows) {
    if (r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED') continue;
    out.set(
      r.pieceId,
      autoApproveCheck(r, {
        section: r.sectionKey ? (ctx.sections.get(r.sectionKey.toUpperCase()) ?? null) : null,
        tolPct: ctx.tolPct,
        sameMarkCount: marks.get(markKey(r.markNo)) ?? 1,
        poNumber,
      }),
    );
  }
  return out;
}

/**
 * Runs the rules on every draft primary indent (or the given orders) and accepts the lines that pass. Never touches
 * an issued indent; a line already validated is left as it is. Scheduler job "indent-auto-approve".
 */
export async function runIndentAutoApprove(opts: { orderIds?: number[] } = {}) {
  const ctx = await autoContext();
  if (ctx.tolPct === null) return { orders: 0, accepted: 0, held: 0, note: 'Costing Master BOM_CHECK AUTO_APPROVE_WT_PCT not set – nothing auto-approved' };
  const drafts = await prisma.rmIndent.findMany({
    where: { kind: 'PRIMARY', status: 'DRAFT', ...(opts.orderIds ? { orderId: { in: opts.orderIds } } : {}), order: { cancelStatus: null } },
    select: { orderId: true, bomUploadId: true, indentNo: true, order: { select: { poNumber: true } } },
    orderBy: { id: 'desc' },
  });
  const seen = new Set<number>();
  let accepted = 0;
  let held = 0;
  const perOrder: { indentNo: string; accepted: number; held: number }[] = [];
  for (const d of drafts) {
    if (seen.has(d.orderId)) continue;
    seen.add(d.orderId);
    const issued = await prisma.rmIndent.findFirst({ where: { orderId: d.orderId, kind: 'PRIMARY', status: 'ISSUED', bomUploadId: d.bomUploadId }, select: { id: true } });
    if (issued) continue;
    const m = await loadMapping(d.orderId, { sync: false }).catch(() => null);
    if (!m?.bomUploadId) continue;
    const res = checkRows(m.rows, d.order.poNumber, ctx);
    const pass = m.rows.filter((r) => res.get(r.pieceId)?.ok);
    held += res.size - pass.length;
    if (!pass.length) continue;
    const already = new Set((await prisma.partValidation.findMany({ where: { bomPieceId: { in: pass.map((r) => r.pieceId) } }, select: { bomPieceId: true } })).map((v) => v.bomPieceId));
    const fresh = pass.filter((r) => !already.has(r.pieceId));
    if (!fresh.length) continue;
    const now = new Date();
    await prisma.$transaction(
      async (tx) => {
        const created = await tx.partValidation.createManyAndReturn({
          data: fresh.map((r) => ({
            orderId: d.orderId,
            bomUploadId: m.bomUploadId!,
            bomPieceId: r.pieceId,
            markNo: r.markNo,
            sectionKey: r.sectionKey,
            lengthMm: r.lengthMm,
            totalQty: r.totalQty,
            status: 'ACCEPTED',
            remark: `${AUTO_BY}: drawing match, weight ${res.get(r.pieceId)?.diffPct ?? 0}% vs standard (±${ctx.tolPct}%), mark unique, PO ${d.order.poNumber}`,
            drawingRefs: r.drawingRefs,
            validatedById: null,
            validatedByName: AUTO_BY,
            validatedAt: now,
          })),
          skipDuplicates: true,
          select: { id: true, markNo: true },
        });
        if (created.length)
          await tx.editLog.createMany({
            data: created.map((v) => ({ tableName: 'part_validations', recordId: v.id, fieldName: 'status', oldValue: 'PENDING', newValue: `ACCEPTED ${v.markNo} (${AUTO_BY})`, userName: AUTO_BY })),
          });
        accepted += created.length;
        perOrder.push({ indentNo: d.indentNo, accepted: created.length, held: res.size - pass.length });
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }
  return { orders: seen.size, accepted, held, perOrder };
}

/** Rule reasons per piece for the approval queue (why a line still waits for Satya). */
export async function autoReasonsFor(orderId: number, rows: MappingRow[], ctx?: AutoContext): Promise<Map<number, AutoResult>> {
  const c = ctx ?? (await autoContext());
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  return checkRows(rows, o?.poNumber ?? null, c);
}

