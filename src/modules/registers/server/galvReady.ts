import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { addRegisterEntry } from './mutations';
import { blockReasons, isPoAwaitedNo, type BlockReason } from '@/lib/orders/poAwaited';
import { rankStageRows } from '@/lib/planning/stagePriority';
import { stagePriorityCtx } from '@/modules/production/server/stagePriority';

// Galvanising job work entry (user 04-12-2026): the material live for an entry, picked from a searchable multi-select
// list instead of typed – OUT = pieces made at the last in-house stage of the mark less pieces already sent; IN =
// pieces sent and not yet back. Saving makes one galvanising challan per order (same challan no., register 'galv';
// hold point 4.1 and "IN never more than OUT" are checked there as before).
// Puja 09-12-2026 (OZ26826-003 M1 / M2 not offered): pieces made on DRAFT-plan cards and manual entries mapped to a BOM
// mark count as made too (orderMarkStages forGalv) – only the pieces made, never planned ones.

// Backlog 3.10 (Puja 08-12-2026): pieces cut outside that passed the receipt check are ready too; every row carries the
// exact reasons its pieces cannot all go out (not cleared at 4.1 / BOM balance 0 / receipt check pending) – shown on the
// pick list instead of a silent refusal on save.
// Stage priority (backlog 3.9, Puja 08/09-12-2026): rows in galvanising OUT priority – the mark's priority for
// galvanising OUT, else its all-stages priority (marks offered to the client = P1), else the order priority (Admin's,
// else the delivery forecast) – with a "P1" badge (sortStageRows, src/lib/planning/stagePriority.ts).
export interface GalvReadyRow { orderId: number; poNumber: string; markNo: string; section: string | null; unitWtKg: number | null; readyOut: number; pendingIn: number; with: string | null; outsideReady?: number; reasons?: BlockReason[]; markPriority?: number | null; priorityWhy?: string; partNo?: string | null; bomQty?: number | null }

export async function galvReady(): Promise<{ rows: GalvReadyRow[]; vendors: { id: number; name: string }[] }> {
  const [orders, vendors] = await Promise.all([
    prisma.$queryRaw<{ orderId: number; poNumber: string }[]>(Prisma.sql`SELECT DISTINCT l.order_id AS "orderId", o.po_number AS "poNumber"
      FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id JOIN orders o ON o.id = l.order_id
      WHERE p.status IN ('DRAFT', 'RELEASED', 'CLOSED') AND o.cancel_status IS NULL`),
    prisma.partyMaster.findMany({ where: { vendorCode: { not: null }, vendorTypes: { hasSome: ['GALVANISER', 'JOB_WORKER'] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  // Orders with pieces cut outside (job work back IN / passed receipt checks) are listed even without a card line.
  const outsideOrders = await prisma.$queryRaw<{ orderId: number; poNumber: string }[]>(Prisma.sql`SELECT DISTINCT j.order_id AS "orderId", o.po_number AS "poNumber"
      FROM outside_challan_lines l JOIN outside_challans c ON c.id = l.challan_id JOIN outside_job_cards j ON j.id = l.card_id JOIN orders o ON o.id = j.order_id
      WHERE c.direction = 'IN' AND c.kind = 'JOB_WORK' AND o.cancel_status IS NULL`).catch(() => [] as { orderId: number; poNumber: string }[]);
  for (const x of outsideOrders) if (!orders.some((o) => o.orderId === x.orderId)) orders.push(x);
  if (!orders.length) return { rows: [], vendors };
  const { outsideCutTotals } = await import('@/modules/qa/server/outsideCut');
  const outside = await outsideCutTotals(orders.map((o) => o.orderId)).catch(() => new Map<string, { passed: number; pending: number }>());
  const { getFabReleases } = await import('@/modules/qa/server/phase2');
  const hold41 = await import('@/modules/qa/server/galv41Hold').then((m) => m.galv41HoldOn()); // GALV_41_HOLD (off for now)
  const totals = await prisma.$queryRaw<{ orderId: number; mark: string; out: number; inn: number; with: string | null }[]>(Prisma.sql`SELECT c.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark,
      coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'OUT'), 0)::int AS out,
      coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'IN'), 0)::int AS inn,
      string_agg(DISTINCT c.job_worker, ', ') FILTER (WHERE c.direction = 'OUT') AS with
    FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
    WHERE c.order_id IN (${Prisma.join(orders.map((o) => o.orderId))}) GROUP BY 1, 2`);
  const T = new Map(totals.map((t) => [`${t.orderId}|${t.mark}`, t]));
  const { orderMarkStages } = await import('@/modules/production/server/dailyPlan');
  const rows: GalvReadyRow[] = [];
  for (const o of orders) {
    const marks = await orderMarkStages(o.orderId, { forGalv: true }).catch(() => []);
    const fab = await getFabReleases(o.orderId).catch(() => null);
    const relBy = new Map((fab?.byMark ?? []).map((b) => [b.markNo.toUpperCase(), b.released]));
    const seen = new Set<string>();
    const push = (markNo: string, section: string | null, unitWtKg: number | null, made: number, bomQty: number | null) => {
      const key = markNo.trim().toUpperCase();
      seen.add(key);
      const t = T.get(`${o.orderId}|${key}`);
      const oc = outside.get(`${o.orderId}|${key}`);
      const sent = t?.out ?? 0;
      const readyOut = Math.max(0, made + (oc?.passed ?? 0) - sent);
      const pendingIn = Math.max(0, sent - (t?.inn ?? 0));
      // Reasons only for pieces that exist: ready ones (4.1 / BOM balance) or outside-cut ones waiting for the check.
      const reasons =
        readyOut > 0 || (oc?.pending ?? 0) > 0
          ? blockReasons('GALV_OUT', {
              poAwaited: isPoAwaitedNo(o.poNumber),
              poLines: 1,
              markNo,
              bomQty: readyOut > 0 ? bomQty : null,
              sentOut: sent,
              wanted: readyOut,
              qap41: hold41 && readyOut > 0 && fab?.hasCheckpoint ? { applies: true, orderReleased: !!fab.orderReleased, released: relBy.get(key) ?? 0 } : null,
              receiptCheckPending: oc?.pending ?? 0,
            })
          : [];
      if (readyOut || pendingIn || reasons.length) rows.push({ orderId: o.orderId, poNumber: o.poNumber, markNo, section, unitWtKg, readyOut, pendingIn, with: t?.with ?? null, outsideReady: oc?.passed ?? 0, reasons });
    };
    for (const m of marks) push(m.markNo, m.section, m.unitWtKg, m.finishedNos ?? m.stages[m.stages.length - 1]?.doneNos ?? 0, m.required);
    // Marks with outside-cut pieces only (no card line, e.g. cut wholly by a job worker).
    for (const [k, oc] of outside) {
      const [oid, mark] = [Number(k.split('|')[0]), k.split('|').slice(1).join('|')];
      if (oid === o.orderId && !seen.has(mark) && (oc.passed || oc.pending)) push(mark, null, null, 0, null);
    }
  }
  rows.sort((a, b) => a.poNumber.localeCompare(b.poNumber) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
  const ctx = await stagePriorityCtx<GalvReadyRow>(rows.map((r) => r.orderId), 'GALVANISING');
  // Puja 22-12-2026: the factory galvanising form shows each mark's part no. + BOM qty, like the order page form (latest BOM of the order).
  const ids = [...new Set(rows.map((r) => r.orderId))];
  const bomInfo = ids.length
    ? await prisma.$queryRaw<{ orderId: number; mark: string; qty: number; partNo: string | null }[]>(Prisma.sql`
        SELECT p.order_id AS "orderId", p.mark_no AS mark, coalesce(sum(p.total_qty), 0)::float AS qty, max(nullif(btrim(p.part_no), '')) AS "partNo"
        FROM bom_pieces p WHERE p.order_id = ANY(${ids}) AND p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = p.order_id)
          AND coalesce(p.mark_no, '') <> '' AND NOT p.scope_removed GROUP BY p.order_id, p.mark_no`).catch(() => [])
    : [];
  const bi = new Map(bomInfo.map((b) => [`${b.orderId}|${b.mark.toUpperCase()}`, b]));
  for (const r of rows) { const b = bi.get(`${r.orderId}|${r.markNo.toUpperCase()}`); r.partNo = b?.partNo ?? null; r.bomQty = b?.qty ?? null; }
  return { rows: rankStageRows(rows, ctx).map(({ row, priority }) => ({ ...row, markPriority: priority.markPriority, priorityWhy: priority.why })), vendors };
}

/** One challan per order for the picked marks (same challan no. / date / galvaniser). */
export async function saveGalvEntries(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  const direction = input.direction === 'IN' ? 'IN' : 'OUT';
  const lines = (Array.isArray(input.lines) ? input.lines : []) as { orderId: unknown; markNo: unknown; pieces: unknown }[];
  const clean = lines.map((l) => ({ orderId: Number(l.orderId), markNo: String(l.markNo ?? '').trim(), pieces: Math.floor(Number(l.pieces)) })).filter((l) => l.orderId && l.markNo && l.pieces > 0);
  if (!clean.length) throw new UserError('Tick at least one mark and enter its pieces.');
  // Puja 09-12-2026: OUT needs no challan no. – kanta slips + RM-trail kg, lot "Challan pending – from Tally".
  if (direction === 'OUT' && !String(input.challanNo ?? '').trim()) {
    const { saveGalvOutLot } = await import('./galvOutLots');
    return saveGalvOutLot(input, clean, user);
  }
  // 16-12-2026 (Puja): a receipt whose challan no. is not known yet is saved as "AWAITED-IN-…"; the no. is added later.
  if (!String(input.challanNo ?? '').trim()) {
    const vendorId = Number(input.vendorId);
    if (!(vendorId > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? ''))) throw new UserError('Pick the galvaniser and the date.');
    const { awaitedChallanNo } = await import('@/lib/registers/galv29Fix');
    input = { ...input, challanNo: awaitedChallanNo(vendorId, String(input.date)), remarks: ['Challan no. awaited', String(input.remarks ?? '').trim()].filter(Boolean).join('; ') };
  }
  const byOrder = new Map<number, typeof clean>();
  for (const l of clean) byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), l]);
  const ids: number[] = [];
  let n = 0;
  for (const [orderId, ls] of byOrder) {
    const r = await addRegisterEntry('galv', orderId, { direction, challanNo: input.challanNo, date: input.date, vendorId: input.vendorId, blackWtKg: byOrder.size === 1 ? input.blackWtKg : undefined, galvWtKg: byOrder.size === 1 ? input.galvWtKg : undefined, remarks: input.remarks, lines: ls.map((l) => ({ markNo: l.markNo, pieces: l.pieces })) }, user, n++ > 0);
    ids.push(r.id);
  }
  // Kanta slips of the return vehicle (Puja 09-12-2026) go with the IN challan(s).
  const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
  await linkMovement(input.moveKey, 'GALV_CHALLAN', ids, user).catch(() => 0);
  return `Challan ${String(input.challanNo ?? '')} ${direction}: ${byOrder.size} order(s), ${clean.reduce((t, l) => t + l.pieces, 0)} pcs saved.`;
}
