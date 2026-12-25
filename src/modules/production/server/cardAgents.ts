import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cardPrompt, cardReadersDiffer, CARD_SCHEMA, decideCard, doubleCutFails, type CardReading } from '@/lib/ai/cardValidate';
import { checkCard } from '@/lib/planning/cardCheck';
import { tolerancePlusMm } from '@/lib/planning/cuttingReview';
import { CARD_CHECK_BY } from '../cardCheckBy';
import { DEAD_ORDER_STATUSES } from './cuttingSheet';
import { cutPiecesByMark, CUT_OPERATIONS } from './cutSoFar';

// Puja 25-12-2026 ("admin k pas bhi ni chahie, agent bithao validation k lie double check wale"): nobody validates or
// releases a cutting plan by hand. Checker 1 = the fixed rules, incl. pieces already cut on any card (double cutting);
// checker 2 = two separate AI readers, a third decides when they differ. Every open card of the plan passes = the app
// releases it through releasePlan (machine, approved drawing, drawing validation stay). Else Draft, reason on the card.

const sql = Prisma.sql;
const up = (s: string) => s.trim().toUpperCase();
const AGENT: AuthUser = { id: 0, username: 'card-check', name: CARD_CHECK_BY, role: 'Admin' } as AuthUser;

async function draftPlans(planId?: number) {
  return prisma.dailyPlan.findMany({
    where: { status: 'DRAFT', ...(planId ? { id: planId } : {}), cards: { some: { status: { not: 'CLOSED' }, lines: { some: { status: 'OPEN' } } } } },
    orderBy: { id: 'asc' },
    include: { cards: { where: { status: { not: 'CLOSED' }, lines: { some: { status: 'OPEN' } } }, orderBy: { id: 'asc' }, include: { lines: { where: { status: 'OPEN' } } } } },
  });
}
type Plan = Awaited<ReturnType<typeof draftPlans>>[number];

/** Facts of every card + the fixed rules. */
async function ruleCheck(plans: Plan[]) {
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { markTolerances } = await import('./cuttingReview');
  const s = await getPlanSettings();
  const cards = plans.flatMap((p) => p.cards);
  const lines = cards.flatMap((c) => c.lines);
  const orderIds = [...new Set(lines.map((l) => l.orderId))];
  const [orders, boms, subs, cut, open, tol] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, cancelStatus: true } }),
    prisma.bomPiece.findMany({ where: { id: { in: lines.map((l) => l.bomLineId).filter((x): x is number => x != null) } }, select: { id: true, lengthMm: true, sectionKey: true, totalQty: true, supplyHold: true, scopeRemoved: true, clientSupply: true } }),
    prisma.sectionSubstitution.findMany({ select: { orderId: true, fromKey: true, toKey: true } }),
    cutPiecesByMark(prisma, orderIds),
    // Open lines of every card (draft + released): planned, and what is still to cut on the line.
    orderIds.length
      ? prisma.$queryRaw<{ orderId: number; mark: string; len: number; planned: number; balance: number }[]>(sql`SELECT l.order_id AS "orderId", upper(btrim(l.mark_no)) AS mark, l.cut_length_mm AS len, sum(l.planned_pcs)::int AS planned,
          sum(greatest(l.planned_pcs - coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation IN (${Prisma.join([...CUT_OPERATIONS])})), 0), 0))::int AS balance
        FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE l.status = 'OPEN' AND c.status <> 'CLOSED' AND p.status IN ('DRAFT', 'RELEASED') AND l.order_id IN (${Prisma.join(orderIds)}) GROUP BY 1, 2, 3`)
      : Promise.resolve([]),
    markTolerances(lines.map((l) => ({ orderId: l.orderId, markNo: l.markNo })), prisma),
  ]);
  const status = new Map(orders.map((o) => [o.id, o.cancelStatus]));
  const bom = new Map(boms.map((b) => [b.id, b]));
  // BOM qty of the whole mark in the order's latest BOM (all its rows): the cut count is per order + mark too.
  const bomQty = new Map(
    (orderIds.length
      ? await prisma.$queryRaw<{ orderId: number; mark: string; qty: number | null }[]>(sql`SELECT u.order_id AS "orderId", upper(btrim(b.mark_no)) AS mark, CASE WHEN count(*) = count(b.total_qty) THEN sum(b.total_qty)::float END AS qty
          FROM bom_pieces b JOIN (SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads WHERE order_id IN (${Prisma.join(orderIds)}) ORDER BY order_id, id DESC) u ON u.id = b.upload_id WHERE NOT b.scope_removed AND b.mark_no IS NOT NULL GROUP BY 1, 2`)
      : []
    ).map((r) => [`${r.orderId}|${r.mark}`, r.qty]),
  );
  const cutAll = new Map(cut.map((c) => [`${c.orderId}|${c.mark}`, c.pieces]));
  const balance = new Map<string, number>();
  const planned = new Map<string, number>();
  for (const o of open) {
    balance.set(`${o.orderId}|${o.mark}`, (balance.get(`${o.orderId}|${o.mark}`) ?? 0) + o.balance);
    planned.set(`${o.orderId}|${o.mark}|${o.len}`, o.planned);
  }
  // Only what is still to cut is checked: pieces already cut on the line need no bar any more.
  const lineIds = lines.map((l) => l.id);
  const made = new Map((lineIds.length ? await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lineIds }, operation: { in: [...CUT_OPERATIONS] } }, _sum: { qtyMade: true } }) : []).map((r) => [r.cardLineId, r._sum.qtyMade ?? 0]));
  const k = (x: string | null | undefined) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return new Map(
    cards.map((c) => {
      const pattern = (Array.isArray(c.cuttingPattern) ? c.cuttingPattern : []).map((p) => { const o = p as { bars?: number; cuts?: number[] }; return { bars: Number(o.bars ?? 0), cuts: (o.cuts ?? []).map(Number) }; });
      const toCut = c.lines.map((l) => ({ ...l, plannedPcs: l.plannedPcs - (made.get(l.id) ?? 0) })).filter((l, i) => l.plannedPcs > 0 || c.lines[i].plannedPcs <= 0);
      const inLines = toCut.map((l) => {
        const b = l.bomLineId != null ? bom.get(l.bomLineId) : undefined;
        const st = status.get(l.orderId) ?? null;
        const t = tol.get(`${l.orderId}|${up(l.markNo)}`) ?? null;
        return {
          id: l.id, orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, cutLengthMm: l.cutLengthMm, plannedPcs: l.plannedPcs,
          tolPlusMm: t && t.status === 'CONFIRMED' && t.appliesToLength && b?.lengthMm ? tolerancePlusMm(t, b.lengthMm) : null,
          orderDead: st && (DEAD_ORDER_STATUSES as readonly string[]).includes(st) ? st : null,
          bom: b
            ? {
                lengthMm: b.lengthMm, sectionKey: b.sectionKey, totalQty: b.totalQty == null ? null : Number(b.totalQty),
                hold: b.scopeRemoved ? 'removed from scope' : b.clientSupply ? 'client supply' : b.supplyHold ? 'on supply hold' : null,
                substitutionOk: subs.some((x) => (x.orderId == null || x.orderId === l.orderId) && k(x.fromKey) === k(b.sectionKey) && k(x.toKey) === k(c.sectionKey)),
              }
            : null,
          plannedAllOpenCards: planned.get(`${l.orderId}|${up(l.markNo)}|${l.cutLengthMm}`) ?? l.plannedPcs,
        };
      });
      const r = !toCut.length ? { fails: [] as string[], notes: ['all pieces of the card are cut'] } : checkCard({ cardNo: c.cardNo, sectionKey: c.sectionKey, barLengthMm: c.barLengthMm, barsUsed: c.barsUsed, pattern, lines: inLines }, s.kerfMm, s.tolPlusMm);
      const marks = [...new Map(c.lines.map((l) => [`${l.orderId}|${up(l.markNo)}`, l])).entries()].map(([key, l]) => ({ tag: `${l.poNumber} ${l.markNo}`, bomQty: bomQty.get(key) ?? null, cutAll: cutAll.get(key) ?? 0, openBalance: balance.get(key) ?? 0 }));
      const fails = [...r.fails, ...doubleCutFails(marks)];
      const facts = {
        cardNo: c.cardNo, section: c.sectionKey, barLengthMm: c.barLengthMm, kerfMm: s.kerfMm, patterns: pattern,
        lines: inLines.map((l) => ({ order: l.poNumber, mark: l.markNo, cutLengthMm: l.cutLengthMm, stillToCutPcs: l.plannedPcs, bomLengthMm: l.bom?.lengthMm ?? null, bomSection: l.bom?.sectionKey ?? null, plusToleranceMm: l.tolPlusMm ?? s.tolPlusMm })),
        marks: marks.map((m) => ({ mark: m.tag, bomQty: m.bomQty, alreadyCutAllCards: m.cutAll, stillToCutAllOpenCards: m.openBalance })),
        notes: r.notes,
      };
      return [c.id, { fails, facts }] as const;
    }),
  );
}

async function setCheck(card: Plan['cards'][number], pass: boolean, summary: string) {
  const mine = card.validatedBy === CARD_CHECK_BY && !!card.validatedAt;
  if (pass === mine && (pass || !card.validatedAt)) return;
  await prisma.planCard.update({ where: { id: card.id }, data: pass ? { validatedAt: new Date(), validatedBy: CARD_CHECK_BY, validatedById: null, validationNote: summary.slice(0, 300) } : { validatedAt: null, validatedBy: null, validatedById: null, validationNote: null } });
  await prisma.editLog.create({ data: { tableName: 'production_card', recordId: card.id, fieldName: 'double_check', oldValue: card.validatedBy ?? null, newValue: `${pass ? 'PASS' : 'HELD'} – ${summary}`.slice(0, 4000), ...auditUser(AGENT) } });
}

/** Scheduler job 'card-double-check': check every open card of the draft plans, release the plans whose cards all pass. */
export async function runCardAgents(opts: { planId?: number } = {}) {
  const { doubleChecksReady, inputHash, NONE, readerA, readerB, readerC, saveCheck, storedCheck } = await import('@/modules/aiGuard/server/twoReaders');
  if (!(await doubleChecksReady())) return { note: 'Migration 20261231140000_ai_double_checks not applied yet.' };
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const { numSetting } = await import('@/lib/orderExec/settings');
  const { releasePlan } = await import('./dailyPlan');
  let left = Math.max(1, Math.ceil(numSetting(await execSettings(), 'AI_DOUBLE_CHECK_MAX') / 3));
  const plans = await draftPlans(opts.planId);
  const rules = await ruleCheck(plans);
  const released: string[] = [];
  const held: string[] = [];
  for (const p of plans) {
    let all = true;
    for (const c of p.cards) {
      const { fails, facts } = rules.get(c.id)!;
      const hash = inputHash({ v: 1, fails, facts });
      let row: { result: string; summary: string | null } | null = await storedCheck('CARD', c.id, hash);
      if (!row && fails.length) {
        const summary = fails.slice(0, 6).join('; ');
        await saveCheck({ kind: 'CARD', refId: c.id, hash, result: 'FAIL', summary, diffs: fails, a: NONE, b: NONE, c: NONE, by: CARD_CHECK_BY });
        row = { result: 'FAIL', summary };
      } else if (!row && left > 0) {
        left--;
        const q = { prompt: cardPrompt(facts), schema: CARD_SCHEMA, purpose: 'card_double_check', refTable: 'production_card', refId: c.id };
        const [a, b] = await Promise.all([readerA<CardReading>(q), readerB<CardReading>(q)]);
        const third = cardReadersDiffer(a.r, b.r) ? await readerC<CardReading>(q) : NONE;
        const d = decideCard(a.r, b.r, third.r);
        await saveCheck({ kind: 'CARD', refId: c.id, hash, result: d.result, summary: d.summary, diffs: d.issues, a, b, c: third, by: CARD_CHECK_BY });
        row = d;
      }
      const pass = row?.result === 'PASS';
      if (!pass) {
        all = false;
        held.push(`${c.cardNo}: ${row?.summary ?? 'waits for the next run'}`.slice(0, 300));
      }
      await setCheck(c, pass, row?.summary ?? 'not checked yet');
    }
    if (!all) continue;
    try {
      await releasePlan(p.id, AGENT);
      released.push(p.planNo);
    } catch (e) {
      held.push(`${p.planNo}: ${(e as Error).message}`.slice(0, 300));
    }
  }
  if (released.length) await (await import('@/modules/orders/server/mcRelease')).retryMcRelease({ why: 'cutting plan released by the double check' }).catch(() => null);
  return { plans: plans.length, released, held: held.slice(0, 60) };
}

/** Last check of each card, for the plan screen. */
export async function cardCheckTexts(cardIds: number[]): Promise<Map<number, { result: string; text: string; at: string }>> {
  if (!cardIds.length) return new Map();
  const rows = await prisma
    .$queryRaw<{ ref_id: number; result: string; summary: string | null; created_at: Date }[]>(sql`SELECT DISTINCT ON (ref_id) ref_id, result, summary, created_at FROM ai_double_checks WHERE kind = 'CARD' AND ref_id IN (${Prisma.join(cardIds)}) ORDER BY ref_id, id DESC`)
    .catch(() => []);
  return new Map(rows.map((r) => [r.ref_id, { result: r.result, text: r.summary ?? '', at: r.created_at.toISOString() }]));
}
