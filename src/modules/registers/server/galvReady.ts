import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { addRegisterEntry } from './mutations';
import { rankStageRows } from '@/lib/planning/stagePriority';
import { stagePriorityCtx } from '@/modules/production/server/stagePriority';

// Galvanising job work entry (user 04-12-2026): the material live for an entry, picked from a searchable multi-select
// list instead of typed – OUT = pieces made at the last in-house stage of the mark less pieces already sent; IN =
// pieces sent and not yet back. Saving makes one galvanising challan per order (same challan no., register 'galv';
// hold point 4.1 and "IN never more than OUT" are checked there as before).
// Puja 09-12-2026 (OZ26826-003 M1 / M2 not offered): pieces made on DRAFT-plan cards and manual entries mapped to a BOM
// mark count as made too (orderMarkStages forGalv) – only the pieces made, never planned ones.

// Stage priority (backlog 3.9, Puja 08/09-12-2026): rows in galvanising OUT priority – the mark's priority for
// galvanising OUT, else its all-stages priority (marks offered to the client = P1), else the order priority (Admin's,
// else the delivery forecast) – with a "P1" badge (sortStageRows, src/lib/planning/stagePriority.ts).
export interface GalvReadyRow { orderId: number; poNumber: string; markNo: string; section: string | null; unitWtKg: number | null; readyOut: number; pendingIn: number; with: string | null; markPriority?: number | null; priorityWhy?: string }

export async function galvReady(): Promise<{ rows: GalvReadyRow[]; vendors: { id: number; name: string }[] }> {
  const [orders, vendors] = await Promise.all([
    prisma.$queryRaw<{ orderId: number; poNumber: string }[]>(Prisma.sql`SELECT DISTINCT l.order_id AS "orderId", o.po_number AS "poNumber"
      FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id JOIN orders o ON o.id = l.order_id
      WHERE p.status IN ('DRAFT', 'RELEASED', 'CLOSED') AND o.cancel_status IS NULL`),
    prisma.partyMaster.findMany({ where: { vendorCode: { not: null }, vendorTypes: { hasSome: ['GALVANISER', 'JOB_WORKER'] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  if (!orders.length) return { rows: [], vendors };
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
    for (const m of marks) {
      const last = m.stages[m.stages.length - 1];
      const made = last?.doneNos ?? 0;
      const t = T.get(`${o.orderId}|${m.markNo.trim().toUpperCase()}`);
      const readyOut = Math.max(0, made - (t?.out ?? 0));
      const pendingIn = Math.max(0, (t?.out ?? 0) - (t?.inn ?? 0));
      if (readyOut || pendingIn) rows.push({ orderId: o.orderId, poNumber: o.poNumber, markNo: m.markNo, section: m.section, unitWtKg: m.unitWtKg, readyOut, pendingIn, with: t?.with ?? null });
    }
  }
  rows.sort((a, b) => a.poNumber.localeCompare(b.poNumber) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
  const ctx = await stagePriorityCtx<GalvReadyRow>(rows.map((r) => r.orderId), 'GALVANISING');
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
  if (!String(input.challanNo ?? '').trim()) throw new UserError('Challan no. is required for a receipt IN.');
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
