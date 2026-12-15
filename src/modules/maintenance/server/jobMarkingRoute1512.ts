// MARKING_ROUTE_1512 (Puja 15-12-2026, Lanarsy PO 112: "iske badh marking me data kui nehi arah he – thik karo and
// future me asa na ho"). Factory › Stage entry › Marking / numbering listed nothing: only 11 of 211 card lines had
// NUMBERING in their route, because a route = edited > drawing steps > register > cutting only, and none of them added
// marking. Since 15-12-2026 `orderRoute` puts marking last on EVERY route (new cards get it with their card operation);
// this job brings the card lines made before that in line.
//  Scope   = card lines of DRAFT / RELEASED plans of live orders (not cancelled / superseded / short-closed / closed /
//            supply history); input po=<PO>|<PO> limits it.
//  Dry run = report: Summary, Card lines (card, order, mark, route old → new, action), Card operations (what apply does).
//  Apply   = open lines without marking get NUMBERING at the end of their route (labels kept); their card gets a
//            NUMBERING operation (or more pieces on it; machine = the section's marking machine, else the first marking
//            machine in the master; operations re-numbered in shop order) – the pieces show on Stage entry › Marking once
//            the stage before is entered. Closed lines (all their stages done) are listed; reopen=1 opens them again with
//            marking (their cut / punched pieces still need the mark stamped). edit_logs per change.
//  Undo    = card-line routes / status and card status back from the run's copy, NUMBERING operations the run added
//            deleted, operations it increased back from the copy.
// No AI call.
import type { Prisma as PrismaNS } from '@prisma/client';
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { MARK_OP, cardLineMarking, stageLabel } from '@/lib/planning/prodStages';
import { opSequence } from '@/lib/planning/weldRoute';

export const MARKING_ROUTE_JOB = 'MARKING_ROUTE_1512';
export const MARKING_ROUTE_LABEL =
  'Marking / numbering on every card line (Puja 15-12-2026 "marking me data kyu nahi aa raha", Lanarsy PO 112): new cards already end with marking; this job adds NUMBERING at the end of the route of the open card lines of DRAFT / RELEASED plans made before, and a Marking / numbering operation on their card (section\'s marking machine, else the first in the master), so the pieces show on Stage entry › Marking once the stage before is entered. Closed lines are listed (reopen=1 opens them again with marking). Dry run = report; apply writes edit_logs; Undo restores the card lines, cards and operations';
export const MARKING_ROUTE_INPUT_HELP = 'po=<PO no.>|<PO no.> – only these orders (any spelling). reopen=1 – closed card lines (pieces made, mark not stamped) open again with marking. Empty = every live order, open lines only.';

type Row = Record<string, unknown>;
const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;

export async function runMarkingRoute1512(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { sectionMachineMap } = await import('@/modules/production/server/sectionMachines');
  const { mappedMachine } = await import('@/lib/factory/machineTypeBoard');

  const input = ctx.input ?? {};
  const want = new Set(String(input.po ?? '').split('|').map((x) => poNoKey(x.trim())).filter(Boolean));
  const reopen = /^(1|yes|true)$/i.test(String(input.reopen ?? ''));

  const live = await prisma.$queryRaw<{ id: number; po_number: string }[]>(Prisma.sql`
    SELECT o.id, o.po_number FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})
    ORDER BY o.id`);
  const orders = want.size ? live.filter((o) => want.has(poNoKey(o.po_number))) : live;
  const lines = orders.length
    ? await prisma.planCardLine.findMany({
        where: { orderId: { in: orders.map((o) => o.id) }, card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
        select: { id: true, cardId: true, cardNo: true, poNumber: true, markNo: true, plannedPcs: true, unitWtKg: true, processRoute: true, status: true, card: { select: { status: true, sectionKey: true } } },
        orderBy: [{ cardId: 'asc' }, { id: 'asc' }],
      })
    : [];
  const work = lines.map((l) => {
    const route = Array.isArray(l.processRoute) ? (l.processRoute as { op: string; label?: string | null }[]) : [];
    return { l, route, w: cardLineMarking({ route, closed: l.status === 'CLOSED' || l.card.status === 'CLOSED', reopen }) };
  });

  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const markers = machines.filter((x) => x.operation === MARK_OP);
  const secMap = await sectionMachineMap(prisma).catch(() => new Map<string, number>());

  const lineResult = new Map<number, string>();
  const cardOpResult = new Map<number, string>();
  let linesUpdated = 0;
  let linesReopened = 0;
  let opsAdded = 0;
  let opsIncreased = 0;
  const byCard = new Map<number, typeof work>();
  for (const x of work) if (x.w.action === 'ADD') byCard.set(x.l.cardId, [...(byCard.get(x.l.cardId) ?? []), x]);

  if (apply) {
    const log = (tx: PrismaNS.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: unknown) =>
      tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 4000), userId: user!.id || null, userName: user!.name } });
    for (const [cardId, xs] of byCard) {
      await prisma.$transaction(
        async (tx) => {
          let pcs = 0;
          let kg: number | null = 0;
          let cardReopen = false;
          for (const x of xs) {
            const cur = await tx.planCardLine.findUnique({ where: { id: x.l.id }, select: { processRoute: true, status: true } });
            const curRoute = Array.isArray(cur?.processRoute) ? (cur!.processRoute as { op: string; label?: string | null }[]) : [];
            if (!cur || curRoute.some((r) => r.op === MARK_OP) || (cur.status === 'CLOSED' && !x.w.reopen)) {
              lineResult.set(x.l.id, 'changed meanwhile – left as it is');
              continue;
            }
            await tx.planCardLine.update({ where: { id: x.l.id }, data: { processRoute: x.w.route as unknown as PrismaNS.InputJsonValue, ...(x.w.reopen ? { status: 'OPEN', closedAt: null } : {}) } });
            await log(tx, 'production_card_line', x.l.id, 'process_route', JSON.stringify({ processRoute: curRoute, status: cur.status }), { job: MARKING_ROUTE_JOB, route: x.w.route, reopened: x.w.reopen });
            lineResult.set(x.l.id, x.w.reopen ? 'reopened + marking added' : 'marking added');
            linesUpdated++;
            if (x.w.reopen) {
              linesReopened++;
              cardReopen = true;
            }
            pcs += x.l.plannedPcs;
            const u = x.l.unitWtKg === null ? null : Number(x.l.unitWtKg);
            kg = kg === null || u === null ? null : r3(kg + u * x.l.plannedPcs);
          }
          if (!pcs) return;
          if (cardReopen) {
            const c = await tx.planCard.findUnique({ where: { id: cardId }, select: { status: true } });
            if (c?.status === 'CLOSED') {
              await tx.planCard.update({ where: { id: cardId }, data: { status: 'OPEN', closedAt: null } });
              await log(tx, 'production_card', cardId, 'status', 'CLOSED', { job: MARKING_ROUTE_JOB, status: 'OPEN', why: 'pieces made, mark no. still to be stamped' });
            }
          }
          const ops = await tx.cardOperation.findMany({ where: { cardId }, orderBy: { sequence: 'asc' } });
          const have = ops.find((o) => o.operation === MARK_OP);
          if (have) {
            const newKg = have.plannedKg === null || kg === null ? null : r3(Number(have.plannedKg) + kg);
            await tx.cardOperation.update({ where: { id: have.id }, data: { plannedPcs: have.plannedPcs + pcs, plannedKg: newKg } });
            await log(tx, 'card_operation', have.id, 'planned_pcs', String(have.plannedPcs), { job: MARKING_ROUTE_JOB, plannedPcs: have.plannedPcs + pcs, plannedKg: newKg });
            cardOpResult.set(cardId, `Marking operation +${pcs} pcs (${have.machineCode ?? 'no machine'})`);
            opsIncreased++;
            return;
          }
          const order = opSequence([...ops.map((o) => o.operation), MARK_OP]);
          const mch = mappedMachine(xs[0].l.card.sectionKey, MARK_OP, secMap, machines) ?? markers[0] ?? null;
          const row = await tx.cardOperation.create({ data: { cardId, cardNo: xs[0].l.cardNo, operation: MARK_OP, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: order.indexOf(MARK_OP) + 1, plannedPcs: pcs, plannedKg: kg } });
          await log(tx, 'card_operation', row.id, 'ALL_FIELDS', 'NONE (New Record)', { job: MARKING_ROUTE_JOB, card: xs[0].l.cardNo, operation: MARK_OP, machine: mch?.code ?? null, plannedPcs: pcs, plannedKg: kg });
          for (const o of ops) {
            const seq = order.indexOf(o.operation) + 1;
            if (seq > 0 && seq !== o.sequence) {
              await tx.cardOperation.update({ where: { id: o.id }, data: { sequence: seq } });
              await log(tx, 'card_operation', o.id, 'sequence', String(o.sequence), String(seq));
            }
          }
          cardOpResult.set(cardId, `Marking operation added (${pcs} pcs, machine ${mch?.code ?? 'none – choose one before entry'})`);
          opsAdded++;
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    }
  }

  const ACTION: Record<string, string> = { ADD: 'marking to add', HAS: 'marking already on the line', CLOSED: 'line / card closed – not changed (reopen=1 opens it with marking)' };
  const lineRows: Row[] = work.map(({ l, route, w }) => ({
    Card: l.cardNo,
    Order: l.poNumber,
    Mark: l.markNo,
    'Planned pcs': l.plannedPcs,
    'Route old': route.map((r) => r.label ?? stageLabel(r.op)).join(' → '),
    'Route new': w.action === 'ADD' ? w.route.map((r) => r.label).join(' → ') : '',
    Action: lineResult.get(l.id) ?? (w.action === 'ADD' && w.reopen ? 'reopen + marking to add' : ACTION[w.action]),
  }));
  const opRows: Row[] = [...byCard.entries()].map(([cardId, xs]) => ({
    Card: xs[0].l.cardNo,
    Section: xs[0].l.card.sectionKey,
    'Lines getting marking': xs.length,
    'Pieces for marking': xs.reduce((a, x) => a + x.l.plannedPcs, 0),
    Result: cardOpResult.get(cardId) ?? (apply ? 'no line changed' : `Marking operation to add / increase (machine ${mappedMachine(xs[0].l.card.sectionKey, MARK_OP, secMap, machines)?.code ?? markers[0]?.code ?? 'none in the master – add a marking machine first'})`),
  }));
  const count = (a: string) => work.filter((x) => x.w.action === a).length;
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – card lines and card operations updated, edit_logs per change' : 'Dry run – report only' },
      { Item: 'Orders', Value: want.size ? orders.map((o) => o.po_number).join('; ') || 'none found' : `${orders.length} live order(s)` },
      { Item: 'Card lines (draft / released plans)', Value: lines.length },
      { Item: 'Already with marking', Value: count('HAS') },
      { Item: apply ? 'Card lines updated' : 'Card lines to update', Value: apply ? linesUpdated : count('ADD') },
      { Item: 'of which reopened (closed, reopen=1)', Value: apply ? linesReopened : work.filter((x) => x.w.action === 'ADD' && x.w.reopen).length },
      { Item: 'Closed lines left as they are', Value: count('CLOSED') },
      { Item: 'Card operations', Value: apply ? `${opsAdded} added, ${opsIncreased} increased` : `${byCard.size} card(s) to get / increase a Marking operation` },
      { Item: 'Marking machines in the master', Value: markers.map((m) => m.code).join(', ') || 'none – add one (operation NUMBERING) before apply' },
      { Item: 'Undo', Value: 'card-line routes / status, card status and card operations back from the run\'s copy; added operations deleted' },
    ],
    'Card lines': lineRows,
    'Card operations': opRows,
  };
}

/** Undo (inside undoRun's transaction): see the header. */
export async function undoMarkingRoute(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const logged = async (table: string, extra = '') => (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${extra}`, [table, runUser])).rows.map((r) => Number(r.id));
  const lineIds = await logged('production_card_line');
  const bl = bk('production_card_line');
  const lr = bl && lineIds.length ? ((await c.query(`UPDATE production_card_line x SET process_route = b.process_route, status = b.status, closed_at = b.closed_at FROM ${bl} b WHERE x.card_line_id = b.card_line_id AND x.card_line_id = ANY($1::int[])`, [lineIds])).rowCount ?? 0) : 0;
  const cardIds = await logged('production_card');
  const bc = bk('production_card');
  const cr = bc && cardIds.length ? ((await c.query(`UPDATE production_card x SET status = b.status, closed_at = b.closed_at FROM ${bc} b WHERE x.card_id = b.card_id AND x.card_id = ANY($1::int[])`, [cardIds])).rowCount ?? 0) : 0;
  const added = await logged('card_operation', "AND old_value = 'NONE (New Record)'");
  const changed = (await logged('card_operation', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !added.includes(id));
  // An added Marking operation where marking was entered since stays (the entry needs it).
  const od = added.length ? ((await c.query(`DELETE FROM card_operation o WHERE o.id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM production_entry e WHERE e.card_id = o.card_id AND e.operation = o.operation)`, [added])).rowCount ?? 0) : 0;
  const bo = bk('card_operation');
  const ob = bo && changed.length ? ((await c.query(`UPDATE card_operation x SET planned_pcs = b.planned_pcs, planned_kg = b.planned_kg, sequence = b.sequence FROM ${bo} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [changed])).rowCount ?? 0) : 0;
  return `${lr} card line(s) back, ${cr} card(s) back; ${od} marking operation(s) deleted, ${ob} operation(s) back`;
}
