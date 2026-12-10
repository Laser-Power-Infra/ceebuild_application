// WELD_ROUTE_1012 (Puja 10-12-2026: "Welding stage data – why not showing?"), rule 221. Factory › Stage entry › Welding /
// assembly showed "0 line items": no released card line had WELDING in its route, because a card's route = edited route
// (mark_route_override) > approved-drawing steps > planning register PROCESS ROUTE > cutting only, and the welded marks
// (fencing gates / hinge kits of OZ26826-003 and the 33-set order, assemblies, junction-box stands …) had no WELD
// drawing feature, the register route was not used (the drawing route wins) or did not say it, and no route was edited.
//  Scope   = every live order (not cancelled / superseded / short-closed / closed / supply history) with a BOM; input
//            po=<PO>|<PO> limits it.
//  Rules   = src/lib/planning/weldRoute.ts (tests/weldRoute.test.ts): per mark of the latest BOM, firm sources (WELD
//            drawing features of the approved drawing / quotation BOM, register PROCESS ROUTE / welding done / final
//            stage, BOM weld / process / route / remarks columns, quotation BOM line category WELDED set by hand, order
//            routing weld joints) put welding on the route; wording only (description "weld / welded / fabricated
//            assembly / frame", item type WELDED, costing category from wording) is "To confirm" – listed, never applied,
//            unless Puja confirms it in the box: confirm=<PO>#<mark>|<PO>#* .
//  Dry run = report: Summary, Marks (order, mark, source, route old → new), To confirm, Cards updated (what apply does).
//  Apply   = WELDING added to the mark's route in stage order through mark_route_override (the route editor's storage;
//            the existing edited route gets WELDING, else the current drawing / register / cutting route + WELDING);
//            open card lines of the mark on DRAFT / RELEASED plans get WELDING in their route and their card a WELDING
//            operation (or more pieces on it; machine = the section's welding machine, else the first in the master;
//            operations re-numbered in shop order) – they appear on the Welding stage once the previous stage is done.
//            A line already closed, or with a later stage (e.g. marking) already entered, is left as it is (listed).
//            edit_logs per change.
//  Undo    = (maintenance.ts undoRun) overrides the run made go, overrides it changed come back from its copy; card-line
//            routes and card operations back from the copy, WELDING operations it added deleted – a line / card where
//            welding was entered since keeps it.
// No AI call.
import type { Prisma as PrismaNS } from '@prisma/client';
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { cutStep } from '@/lib/planning/jobSteps';
import { plannedRoute, stageLabel } from '@/lib/planning/prodStages';
import { routeFromRegister } from '@/lib/planning/dailyPlan';
import type { Operation } from '@/lib/planning/machines';
import { classifyFab } from '@/lib/costing/fab';
import { isNotFabricated } from '@/lib/bom/checks';
import {
  bomLineEvidence,
  cardLineWeld,
  evidenceText,
  featureEvidence,
  isConfirmed,
  itemBomEvidence,
  opSequence,
  parseWeldConfirm,
  parseWeldNames,
  weldNameMatch,
  pieceRoutingEvidence,
  registerEvidence,
  routeText,
  weldDecision,
  withWelding,
  WELD_SOURCE_LABEL,
  type WeldEvidence,
} from '@/lib/planning/weldRoute';

export const WELD_ROUTE_JOB = 'WELD_ROUTE_1012';
export const WELD_ROUTE_LABEL =
  'Welding on the route of welded marks (Puja 10-12-2026 "Welding stage data – why not showing?", rule 221): for every live order, the marks that need welding by rules only – WELD drawing features (approved drawing / quotation BOM), planning register PROCESS ROUTE / welding done / final stage, BOM weld / process / route / remarks columns, quotation BOM line category WELDED set by hand, order routing weld joints; description wording ("weld", "welded", "fabricated assembly", "frame"), item type WELDED and costing category from wording are TO CONFIRM (listed, never applied). Dry run = report (Summary, Marks with source and route old → new, To confirm, Cards updated). Apply = WELDING in stage order through mark_route_override (route editor storage) + open card lines of DRAFT / RELEASED plans get WELDING in their route and a WELDING card operation, so they show on Stage entry › Welding once the previous stage is entered; closed lines / lines with a later stage entered are listed, not changed; edit_logs. Undo restores the routes, card lines and card operations';
export const WELD_ROUTE_INPUT_HELP =
  'po=<PO no.>|<PO no.> – only these orders (any spelling); confirm=<PO>#<mark>|<PO>#<mark> – marks Puja confirmed from the "To confirm" sheet are applied too (<PO>#* = every to-confirm mark of that order). name=<PO>#<mark>|<PO or *>#desc:<words> – marks Puja names although no record says weld (desc = BOM description starts with the words, e.g. *#desc:V CROSS ARM). JSON box for PO nos. with / or ,: {"confirm":"…","name":"…"}. Empty = every live order, firm sources only.';

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const r3 = (n: number) => Math.round(n * 1000) / 1000;

interface MarkWork {
  orderId: number;
  po: string;
  client: string | null;
  mark: string;
  pieces: { id: number; description: string | null; sectionKey: string | null; lengthMm: number | null; raw: Record<string, unknown> }[];
  evidence: WeldEvidence[];
}

export async function runWeldRoute1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { markInfos } = await import('@/modules/production/server/jobs');
  const { sectionMachineMap } = await import('@/modules/production/server/sectionMachines');
  const { mappedMachine } = await import('@/lib/factory/machineTypeBoard');

  const input = ctx.input ?? {};
  const pos = String(input.po ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
  const confirm = parseWeldConfirm(input.confirm);
  const names = parseWeldNames(input.name);

  // ---------------------------------------------------------------- read
  const live = await prisma.$queryRaw<{ id: number; po_number: string; client: string | null }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.client FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})
      AND EXISTS (SELECT 1 FROM bom_pieces p WHERE p.order_id = o.id)
    ORDER BY o.id`);
  const want = new Set(pos.map(poNoKey));
  const orders = live.filter((o) => !want.size || want.has(poNoKey(o.po_number)));
  const notFound = pos.filter((p) => !live.some((o) => poNoKey(o.po_number) === poNoKey(p)));
  const ids = orders.map((o) => o.id);
  const orderBy = new Map(orders.map((o) => [o.id, o]));

  const uploads = ids.length ? await prisma.$queryRaw<{ order_id: number; id: number }[]>(Prisma.sql`SELECT DISTINCT ON (order_id) order_id, id FROM bom_uploads WHERE order_id IN (${Prisma.join(ids)}) ORDER BY order_id, id DESC`) : [];
  const uploadOf = new Map(uploads.map((u) => [u.order_id, u.id]));
  const pieces = uploads.length
    ? await prisma.bomPiece.findMany({ where: { uploadId: { in: uploads.map((u) => u.id) } }, select: { id: true, orderId: true, markNo: true, description: true, sectionKey: true, lengthMm: true, raw: true }, orderBy: { rowNo: 'asc' } })
    : [];
  const [overrides, register, routings] = ids.length
    ? await Promise.all([
        prisma.markRouteOverride.findMany({ where: { orderId: { in: ids } } }),
        prisma.registerLine.findMany({ where: { orderId: { in: ids }, duplicateOfId: null }, select: { orderId: true, markNo: true, route: true, routeRaw: true, processDone: true, finalSfgStage: true, finalFgStage: true, memberDescription: true, itemDescription: true } }),
        prisma.pieceRouting.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, markNo: true, welds: true } }),
      ])
    : [[], [], []];
  const overrideOf = new Map(overrides.map((o) => [`${o.orderId}|${up(o.markNo)}`, o]));

  // Quotation (item) BOM lines the pieces were copied from (raw.itemBomLineId), else the item BOM named (raw.itemBomId).
  const rawOf = (r: unknown) => (r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, unknown>) : {});
  const posInt = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const lineIds = [...new Set(pieces.map((p) => posInt(rawOf(p.raw).itemBomLineId)).filter((x): x is number => !!x))];
  const bomIdsNamed = [...new Set(pieces.map((p) => posInt(rawOf(p.raw).itemBomId)).filter((x): x is number => !!x))];
  const itemLines = lineIds.length || bomIdsNamed.length
    ? await prisma.itemBomLine.findMany({
        where: { OR: [...(lineIds.length ? [{ id: { in: lineIds } }] : []), ...(bomIdsNamed.length ? [{ bomId: { in: bomIdsNamed } }] : [])] },
        select: { id: true, bomId: true, markNo: true, description: true, section: true, sectionKey: true, lengthMm: true, fabCat: true, group: { select: { name: true } } },
      })
    : [];
  const itemLineById = new Map(itemLines.map((l) => [l.id, l]));
  const itemBomIds = [...new Set([...itemLines.map((l) => l.bomId), ...bomIdsNamed])];
  const itemBoms = itemBomIds.length ? await prisma.itemBom.findMany({ where: { id: { in: itemBomIds } }, select: { id: true, fabType: true, structureType: true, drawingRef: true } }) : [];
  const itemBomById = new Map(itemBoms.map((b) => [b.id, b]));
  const itemFeats = itemBomIds.length ? await prisma.drawingFeature.findMany({ where: { itemBomId: { in: itemBomIds }, kind: { equals: 'WELD', mode: 'insensitive' } }, select: { itemBomId: true, markNo: true, kind: true } }) : [];

  // Approved drawing of each piece (same lookup as card generation) and its WELD features.
  const infos = new Map<number, Awaited<ReturnType<typeof markInfos>>>();
  for (const o of orders) {
    const u = uploadOf.get(o.id);
    if (u) infos.set(o.id, await markInfos(prisma, o.id, u).catch(() => new Map()));
  }
  const drawingIds = [...new Set([...infos.values()].flatMap((m) => [...m.values()].map((i) => i.drawingId).filter((x): x is number => !!x)))];
  const dwgFeats = drawingIds.length ? await prisma.drawingFeature.findMany({ where: { drawingId: { in: drawingIds }, kind: { equals: 'WELD', mode: 'insensitive' } }, select: { drawingId: true, markNo: true, kind: true } }) : [];

  // ---------------------------------------------------------------- evidence per mark
  const marks = new Map<string, MarkWork>();
  let skippedBoughtOut = 0;
  for (const p of pieces) {
    const mark = up(p.markNo);
    if (!mark) continue;
    const raw = rawOf(p.raw);
    if (isNotFabricated(raw)) {
      skippedBoughtOut++;
      continue;
    }
    const o = orderBy.get(p.orderId)!;
    const key = `${p.orderId}|${mark}`;
    const m = marks.get(key) ?? { orderId: p.orderId, po: o.po_number, client: o.client, mark, pieces: [], evidence: [] };
    marks.set(key, m);
    m.pieces.push({ id: p.id, description: p.description, sectionKey: p.sectionKey, lengthMm: p.lengthMm, raw });
    m.evidence.push(...bomLineEvidence({ description: p.description, raw }));
    // Quotation BOM line: own category / item type / auto category; WELD features entered on the item BOM.
    const bomNamed = posInt(raw.itemBomId);
    const line =
      itemLineById.get(posInt(raw.itemBomLineId) ?? 0) ??
      (bomNamed ? itemLines.filter((l) => l.bomId === bomNamed && up(l.markNo) === mark).sort((a, b) => Number(b.lengthMm === p.lengthMm) - Number(a.lengthMm === p.lengthMm))[0] : undefined);
    const bom = itemBomById.get(line?.bomId ?? bomNamed ?? 0);
    if (line && bom) {
      const ref = `quotation BOM #${bom.id}${bom.drawingRef ? ` (${bom.drawingRef})` : ''} line ${line.markNo ?? '–'}`;
      const auto = line.fabCat ? null : classifyFab({ sectionKey: line.sectionKey, section: line.section, description: line.description, lengthMm: line.lengthMm, structureType: line.group?.name ?? bom.structureType });
      m.evidence.push(...itemBomEvidence({ lineFabCat: line.fabCat, bomFabType: bom.fabType, autoFabCat: auto, ref }));
    }
    if (bom) {
      const featMark = up(line?.markNo) || mark;
      m.evidence.push(...featureEvidence(itemFeats.filter((f) => f.itemBomId === bom.id && up(f.markNo) === featMark), `quotation BOM #${bom.id} mark ${featMark}`));
    }
    const mi = infos.get(p.orderId)?.get(`${mark}|${p.lengthMm}`);
    if (mi?.drawingId) m.evidence.push(...featureEvidence(dwgFeats.filter((f) => f.drawingId === mi.drawingId && up(f.markNo) === mi.drawingMark), `approved drawing ${mi.drawingNo ?? ''} mark ${mi.drawingMark}`));
  }
  for (const r of register) {
    const m = r.orderId ? marks.get(`${r.orderId}|${up(r.markNo)}`) : undefined;
    if (m) m.evidence.push(...registerEvidence(r));
  }
  for (const r of routings) {
    const m = marks.get(`${r.orderId}|${up(r.markNo)}`);
    if (m) m.evidence.push(...pieceRoutingEvidence(r.welds));
  }
  // Marks Puja names in the box (name=<PO>#<mark> / <PO or *>#desc:<words>, Puja 10-12-2026 "V cross arms in order").
  if (names.length)
    for (const m of marks.values()) {
      const hit = weldNameMatch(names, m.po, m.mark, m.pieces.map((p) => p.description));
      if (hit) m.evidence.push({ source: 'NAMED_BY_PUJA', detail: `name=${hit}` });
    }

  // ---------------------------------------------------------------- route per mark
  type Plan = { m: MarkWork; state: 'WELD' | 'CONFIRMED' | 'TO_CONFIRM'; firm: WeldEvidence[]; toConfirm: WeldEvidence[]; source: string; old: Operation[]; next: Operation[]; has: boolean; cutOnly: boolean; editedBefore: string[] | null };
  const plans: Plan[] = [];
  const toConfirmRows: Row[] = [];
  for (const m of marks.values()) {
    const d = weldDecision(m.evidence);
    if (d.state === 'NONE') continue;
    const confirmed = d.state === 'TO_CONFIRM' && isConfirmed(confirm, m.po, m.mark);
    if (d.state === 'TO_CONFIRM' && !confirmed) {
      toConfirmRows.push({
        Order: m.po,
        Client: m.client ?? '',
        Mark: m.mark,
        Description: m.pieces.map((p) => p.description).find(Boolean) ?? '',
        Why: evidenceText(d.toConfirm),
        'To apply (job box)': `confirm=${m.po}#${m.mark}`,
      });
      continue;
    }
    const sec = m.pieces.find((p) => p.sectionKey)?.sectionKey ?? null;
    const cutOp = sec ? cutStep(sec).op : 'CROPPING';
    const ov = overrideOf.get(`${m.orderId}|${m.mark}`);
    const mi = m.pieces.map((p) => infos.get(m.orderId)?.get(`${m.mark}|${p.lengthMm}`)).find((x) => x && !x.hold && x.steps.length);
    const reg = register.find((r) => r.orderId === m.orderId && up(r.markNo) === m.mark && r.route.length);
    const pr = plannedRoute({ cutOp, edited: ov?.route ?? null, drawingOps: mi ? mi.steps.map((s) => s.op) : null, registerOps: reg ? routeFromRegister(reg.route) : null });
    const has = pr.ops.includes('WELDING');
    plans.push({
      m,
      state: confirmed ? 'CONFIRMED' : 'WELD',
      firm: d.firm,
      toConfirm: d.toConfirm,
      source: pr.source,
      old: pr.ops,
      next: has ? pr.ops : withWelding(pr.ops, cutOp),
      has,
      cutOnly: pr.source === 'CUT_ONLY',
      editedBefore: ov?.route ?? null,
    });
  }
  const applyKeys = new Set(plans.map((p) => `${p.m.orderId}|${p.m.mark}`));

  // ---------------------------------------------------------------- card lines of those marks
  const lines = applyKeys.size
    ? (
        await prisma.planCardLine.findMany({
          where: { orderId: { in: [...new Set(plans.map((p) => p.m.orderId))] }, card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
          select: { id: true, cardId: true, cardNo: true, orderId: true, poNumber: true, markNo: true, plannedPcs: true, unitWtKg: true, processRoute: true, status: true, card: { select: { status: true, sectionKey: true, plan: { select: { planNo: true, status: true } } } } },
          orderBy: [{ cardId: 'asc' }, { id: 'asc' }],
        })
      ).filter((l) => applyKeys.has(`${l.orderId}|${up(l.markNo)}`))
    : [];
  const madeRows = lines.length ? await prisma.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: lines.map((l) => l.id) } }, _sum: { qtyMade: true } }) : [];
  const made = new Map<number, Record<string, number>>();
  for (const r of madeRows) if (r.cardLineId) made.set(r.cardLineId, { ...(made.get(r.cardLineId) ?? {}), [r.operation]: r._sum.qtyMade ?? 0 });
  const lineWork = lines.map((l) => {
    const route = Array.isArray(l.processRoute) ? (l.processRoute as { op: string; label?: string | null }[]) : [];
    const w = cardLineWeld({ route, made: made.get(l.id) ?? {}, closed: l.status === 'CLOSED' || l.card.status === 'CLOSED' });
    return { l, route, w };
  });

  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const welders = machines.filter((x) => x.operation === 'WELDING');
  const secMap = await sectionMachineMap(prisma).catch(() => new Map<string, number>());

  // ---------------------------------------------------------------- apply
  const markResult = new Map<string, string>();
  const lineResult = new Map<number, string>();
  const cardOpResult = new Map<number, string>();
  let overridesNew = 0;
  let overridesChanged = 0;
  let linesUpdated = 0;
  let opsAdded = 0;
  let opsIncreased = 0;
  if (apply) {
    const log = (tx: PrismaNS.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: unknown) =>
      tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 4000), userId: user!.id, userName: user!.name } });
    // Routes (mark_route_override): one small transaction per mark.
    for (const p of plans) {
      const key = `${p.m.orderId}|${p.m.mark}`;
      if (p.has) {
        markResult.set(key, `already in the route (${p.source === 'EDITED' ? 'edited route' : p.source.toLowerCase()}) – card lines checked`);
        continue;
      }
      const reason = `${WELD_ROUTE_JOB}: ${p.state === 'CONFIRMED' ? 'confirmed by Puja (job box) – ' : ''}${evidenceText(p.state === 'CONFIRMED' ? p.toConfirm : p.firm)}`.slice(0, 300);
      await prisma.$transaction(async (tx) => {
        const before = await tx.markRouteOverride.findUnique({ where: { orderId_markNo: { orderId: p.m.orderId, markNo: p.m.mark } } });
        const route = before ? withWelding(before.route, p.next[0]) : p.next;
        if (before) {
          await tx.markRouteOverride.update({ where: { id: before.id }, data: { route, reason, setBy: user!.name, setById: user!.id, setAt: new Date() } });
          await log(tx, 'mark_route_override', before.id, 'route', before.route.join(' > '), `${route.join(' > ')} (${reason})`);
          overridesChanged++;
        } else {
          const row = await tx.markRouteOverride.create({ data: { orderId: p.m.orderId, markNo: p.m.mark, route, reason, setBy: user!.name, setById: user!.id } });
          await log(tx, 'mark_route_override', row.id, 'ALL_FIELDS', 'NONE (New Record)', { job: WELD_ROUTE_JOB, po: p.m.po, mark: p.m.mark, route: route.join(' > '), was: `${p.source}: ${p.old.join(' > ')}`, reason });
          overridesNew++;
        }
      });
      markResult.set(key, 'welding added to the route');
    }
    // Card lines + card operations: one transaction per card.
    const byCard = new Map<number, typeof lineWork>();
    for (const x of lineWork) if (x.w.action === 'ADD') byCard.set(x.l.cardId, [...(byCard.get(x.l.cardId) ?? []), x]);
    for (const [cardId, xs] of byCard) {
      await prisma.$transaction(
        async (tx) => {
          let pcs = 0;
          let kg: number | null = 0;
          for (const x of xs) {
            const cur = await tx.planCardLine.findUnique({ where: { id: x.l.id }, select: { processRoute: true, status: true } });
            const curRoute = Array.isArray(cur?.processRoute) ? (cur!.processRoute as { op: string; label?: string | null }[]) : [];
            if (!cur || cur.status === 'CLOSED' || curRoute.some((r) => r.op === 'WELDING')) {
              lineResult.set(x.l.id, 'changed meanwhile – left as it is');
              continue;
            }
            await tx.planCardLine.update({ where: { id: x.l.id }, data: { processRoute: x.w.route as unknown as PrismaNS.InputJsonValue } });
            await log(tx, 'production_card_line', x.l.id, 'process_route', JSON.stringify(curRoute), { job: WELD_ROUTE_JOB, route: x.w.route });
            lineResult.set(x.l.id, 'welding added');
            linesUpdated++;
            pcs += x.l.plannedPcs;
            const u = x.l.unitWtKg === null ? null : Number(x.l.unitWtKg);
            kg = kg === null || u === null ? null : r3(kg + u * x.l.plannedPcs);
          }
          if (!pcs) return;
          const ops = await tx.cardOperation.findMany({ where: { cardId }, orderBy: { sequence: 'asc' } });
          const weld = ops.find((o) => o.operation === 'WELDING');
          if (weld) {
            const newKg = weld.plannedKg === null || kg === null ? null : r3(Number(weld.plannedKg) + kg);
            await tx.cardOperation.update({ where: { id: weld.id }, data: { plannedPcs: weld.plannedPcs + pcs, plannedKg: newKg } });
            await log(tx, 'card_operation', weld.id, 'planned_pcs', String(weld.plannedPcs), { job: WELD_ROUTE_JOB, plannedPcs: weld.plannedPcs + pcs, plannedKg: newKg });
            cardOpResult.set(cardId, `Welding operation +${pcs} pcs (${weld.machineCode ?? 'no machine'})`);
            opsIncreased++;
            return;
          }
          const order = opSequence([...ops.map((o) => o.operation), 'WELDING']);
          const sectionKey = xs[0].l.card.sectionKey;
          const mch = mappedMachine(sectionKey, 'WELDING', secMap, machines) ?? welders[0] ?? null;
          const row = await tx.cardOperation.create({ data: { cardId, cardNo: xs[0].l.cardNo, operation: 'WELDING', machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: order.indexOf('WELDING') + 1, plannedPcs: pcs, plannedKg: kg } });
          await log(tx, 'card_operation', row.id, 'ALL_FIELDS', 'NONE (New Record)', { job: WELD_ROUTE_JOB, card: xs[0].l.cardNo, operation: 'WELDING', machine: mch?.code ?? null, plannedPcs: pcs, plannedKg: kg });
          for (const o of ops) {
            const seq = order.indexOf(o.operation) + 1;
            if (seq > 0 && seq !== o.sequence) {
              await tx.cardOperation.update({ where: { id: o.id }, data: { sequence: seq } });
              await log(tx, 'card_operation', o.id, 'sequence', String(o.sequence), String(seq));
            }
          }
          cardOpResult.set(cardId, `Welding operation added (${pcs} pcs, machine ${mch?.code ?? 'none – choose one before entry'})`);
          opsAdded++;
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    }
  }

  // ---------------------------------------------------------------- report
  const linesOf = (p: Plan) => lineWork.filter((x) => x.l.orderId === p.m.orderId && up(x.l.markNo) === p.m.mark);
  const markRows: Row[] = plans.map((p) => {
    const ls = linesOf(p);
    return {
      Order: p.m.po,
      Client: p.m.client ?? '',
      Mark: p.m.mark,
      Decision: p.state === 'CONFIRMED' ? 'Weld – confirmed by Puja (job box)' : 'Weld',
      Source: evidenceText(p.state === 'CONFIRMED' ? p.toConfirm : p.firm),
      'Also to confirm': p.state === 'CONFIRMED' ? '' : evidenceText(p.toConfirm),
      'Route source': p.source === 'EDITED' ? 'edited route' : p.source === 'DRAWING' ? 'drawing steps' : p.source === 'REGISTER' ? 'planning register' : 'cutting only',
      'Route old': routeText(p.old),
      'Route new': routeText(p.next),
      Action: apply ? (markResult.get(`${p.m.orderId}|${p.m.mark}`) ?? '') : p.has ? 'already in the route – card lines checked' : p.editedBefore ? 'add WELDING to the edited route' : 'save as edited route with WELDING',
      'Card lines': ls.length ? `${ls.length} (${ls.filter((x) => x.w.action === 'ADD').length} to add, ${ls.filter((x) => x.w.action === 'HAS').length} have it)` : 'none on a draft / released card',
      Note: p.cutOnly ? 'route was cutting only (no drawing steps / register route) – check holes / bends on the drawing in the route editor' : '',
    };
  });
  const cardRows: Row[] = lineWork.map((x) => ({
    Card: x.l.cardNo,
    Plan: `${x.l.card.plan.planNo} (${x.l.card.plan.status.toLowerCase()})`,
    Order: x.l.poNumber,
    Mark: x.l.markNo,
    'Planned pcs': x.l.plannedPcs,
    'Route old': x.route.map((r) => r.label ?? stageLabel(r.op)).join(' → '),
    'Route new': x.w.action === 'ADD' ? x.w.route.map((r) => r.label).join(' → ') : '',
    Action: apply ? (lineResult.get(x.l.id) ?? x.w.note) : x.w.action === 'ADD' ? 'add welding' : x.w.note,
    'Card operation': apply ? (cardOpResult.get(x.l.cardId) ?? '') : x.w.action === 'ADD' ? 'Welding operation added / more pieces on it' : '',
  }));
  const bySource = new Map<string, number>();
  for (const p of plans) for (const e of p.state === 'CONFIRMED' ? p.toConfirm : p.firm) bySource.set(WELD_SOURCE_LABEL[e.source], (bySource.get(WELD_SOURCE_LABEL[e.source]) ?? 0) + 1);
  const toAdd = lineWork.filter((x) => x.w.action === 'ADD');
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – routes (mark_route_override) and open card lines updated, edit_logs per change' : 'Dry run – report only' },
      { Item: 'Input', Value: `${pos.length ? `po=${pos.join('|')}${notFound.length ? ` (not a live order with a BOM: ${notFound.join(', ')})` : ''}` : 'every live order with a BOM'}${confirm.length ? ` · confirm=${confirm.map((c) => `${c.poKey}#${c.mark}`).join('|')}` : ''}${names.length ? ` · name=${names.map((n) => n.text).join('|')}` : ''}` },
      { Item: 'Live orders checked', Value: orders.length },
      { Item: 'BOM marks checked', Value: marks.size },
      { Item: 'Bought-out / sale-item lines skipped', Value: skippedBoughtOut },
      { Item: 'Marks that need welding (firm source)', Value: plans.filter((p) => p.state === 'WELD').length },
      { Item: 'Marks confirmed by Puja in the job box', Value: plans.filter((p) => p.state === 'CONFIRMED').length },
      { Item: '… already with WELDING in the route', Value: plans.filter((p) => p.has).length },
      { Item: apply ? '… routes saved (new / changed edited route)' : '… routes to save (edited route with WELDING)', Value: apply ? `${overridesNew} new, ${overridesChanged} changed` : plans.filter((p) => !p.has).length },
      { Item: 'Marks to confirm (wording only – listed, not applied)', Value: toConfirmRows.length },
      { Item: 'Firm sources found', Value: [...bySource.entries()].map(([k, n]) => `${k}: ${n}`).join('; ') || 'none' },
      { Item: 'Card lines of these marks (draft / released plans)', Value: lineWork.length },
      { Item: apply ? 'Card lines updated' : 'Card lines to update (welding added)', Value: apply ? linesUpdated : toAdd.length },
      { Item: apply ? 'Card welding operations added / increased' : 'Cards to get a welding operation', Value: apply ? `${opsAdded} added, ${opsIncreased} increased` : new Set(toAdd.map((x) => x.l.cardId)).size },
      { Item: 'Card lines left as they are', Value: `${lineWork.filter((x) => x.w.action === 'CLOSED').length} closed, ${lineWork.filter((x) => x.w.action === 'LATER_DONE').length} with a later stage already entered (see Cards updated)` },
      { Item: 'Welding machines in the machine master', Value: welders.length ? welders.map((w) => w.code).join(', ') : 'NONE – add one (Admin › Machines) so welding entries get a machine' },
      { Item: 'Stage entry', Value: 'Factory › Stage entry › Welding / assembly lists a line once its previous stage (cutting / holing / bending) is entered' },
      { Item: 'Undo', Value: 'routes made / changed by the run, card-line routes and card operations back from the run\'s copy (a line where welding was entered since keeps it)' },
    ],
    Marks: markRows,
    'To confirm': toConfirmRows,
    'Cards updated': cardRows,
  };
  return report;
}

/**
 * Undo of an apply (called inside undoRun's transaction, pg client): overrides the run made are deleted, overrides it
 * changed and card-line routes / card operations it changed come back from the run's copy; WELDING operations it added
 * are deleted. A card line (and its card's operations) where welding was entered after the run keeps its welding.
 */
export async function undoWeldRoute(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const logged = async (table: string, extra = '') => (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${extra}`, [table, runUser])).rows.map((r) => Number(r.id));
  const ids = (rows: Record<string, unknown>[]) => rows.map((r) => Number(r.id));
  // Card lines with welding entered since keep it (and their cards keep the welding operation).
  const lineIds = await logged('production_card_line');
  const kept = lineIds.length ? ids((await c.query(`SELECT DISTINCT card_line_id AS id FROM production_entry WHERE card_line_id = ANY($1::int[]) AND operation = 'WELDING'`, [lineIds])).rows) : [];
  const keptCards = kept.length ? ids((await c.query('SELECT DISTINCT card_id AS id FROM production_card_line WHERE card_line_id = ANY($1::int[])', [kept])).rows) : [];
  const back = lineIds.filter((id) => !kept.includes(id));
  const bl = bk('production_card_line');
  const lr = bl && back.length ? ((await c.query(`UPDATE production_card_line x SET process_route = b.process_route FROM ${bl} b WHERE x.card_line_id = b.card_line_id AND x.card_line_id = ANY($1::int[])`, [back])).rowCount ?? 0) : 0;
  // Card operations: added ones go, changed ones (pieces / sequence) back from the copy – not on cards that keep welding.
  const added = await logged('card_operation', "AND old_value = 'NONE (New Record)'");
  const changed = (await logged('card_operation', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !added.includes(id));
  const notKept = async (opIds: number[]) => (opIds.length ? ids((await c.query('SELECT id FROM card_operation WHERE id = ANY($1::int[]) AND NOT (card_id = ANY($2::int[]))', [opIds, keptCards])).rows) : []);
  const delIds = await notKept(added);
  const od = delIds.length ? ((await c.query('DELETE FROM card_operation WHERE id = ANY($1::int[])', [delIds])).rowCount ?? 0) : 0;
  const bo = bk('card_operation');
  const chIds = await notKept(changed);
  const ob = bo && chIds.length ? ((await c.query(`UPDATE card_operation x SET planned_pcs = b.planned_pcs, planned_kg = b.planned_kg, sequence = b.sequence FROM ${bo} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [chIds])).rowCount ?? 0) : 0;
  // Routes: made by the run = deleted; changed by the run = back from the copy (a later hand edit changed set_by: kept).
  const made = await logged('mark_route_override', "AND old_value = 'NONE (New Record)'");
  const md = made.length ? ((await c.query('DELETE FROM mark_route_override WHERE id = ANY($1::int[]) AND set_by = $2', [made, runUser])).rowCount ?? 0) : 0;
  const bm = bk('mark_route_override');
  const ch = (await logged('mark_route_override', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !made.includes(id));
  const mb = bm && ch.length ? ((await c.query(`UPDATE mark_route_override x SET route = b.route, reason = b.reason, set_by = b.set_by, set_by_id = b.set_by_id, set_at = b.set_at FROM ${bm} b WHERE x.id = b.id AND x.id = ANY($1::int[]) AND x.set_by = $2`, [ch, runUser])).rowCount ?? 0) : 0;
  return `${md} route(s) made by the run deleted, ${mb} edited route(s) restored; ${lr} card line route(s) and ${ob} card operation(s) restored, ${od} welding operation(s) deleted${kept.length ? `; ${kept.length} card line(s) kept – welding already entered` : ''}`;
}
