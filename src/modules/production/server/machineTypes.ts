import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isOperation } from '@/lib/planning/machines';
import { groupRows, isShortSupply, openAtStage, sortTypes, typeLoadPct, typeTiles, unmappedSections, type BoardRow, type TypeLine, type TypeTile } from '@/lib/factory/machineTypeBoard';
import { machineDayPlan } from './machineDays';
import { releasePlan } from './dailyPlan';
import { sectionMachineMap, sectionMapReady } from './sectionMachines';

// Orders on machines – machine-type tiles, lines per type, section -> machine mapping (backlog 3.3, Puja 08-12-2026).
// Lines = open lines of production cards on draft / released plans, one per stage of the line's route.

const day = (d: Date) => d.toISOString().slice(0, 10);

export interface BoardMachine {
  id: number;
  code: string;
  name: string;
  type: string;
  notWorking: boolean;
}

export interface MachineTypeBoardData {
  tiles: TypeTile[];
  rows: BoardRow[];
  machines: BoardMachine[];
  /** mapKey(section, type) -> machine id */
  mapping: Record<string, number>;
  mapReady: boolean;
  unmapped: { sectionKey: string; missing: string[]; pcs: number }[];
  loadError: string | null;
}

export async function machineTypeBoard(): Promise<MachineTypeBoardData> {
  const [machineRows, lines, mapReady, map] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true, machineStatus: true } }),
    prisma.planCardLine.findMany({
      where: { status: 'OPEN', card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
      select: {
        id: true,
        orderId: true,
        poNumber: true,
        client: true,
        markNo: true,
        member: true,
        bomLineId: true,
        plannedPcs: true,
        processRoute: true,
        card: { select: { id: true, cardNo: true, cardDate: true, sectionKey: true, sectionLabel: true, validatedAt: true, planId: true, plan: { select: { planNo: true, status: true } }, ops: { select: { operation: true, machineCode: true } } } },
      },
    }),
    sectionMapReady(),
    sectionMachineMap(),
  ]);
  const machines: BoardMachine[] = machineRows.map((m) => ({ id: m.id, code: m.code, name: m.name, type: m.operation.toUpperCase(), notWorking: /not\s*working/i.test(m.machineStatus ?? '') }));
  const typeOfMachine = new Map(machines.map((m) => [m.id, m.type]));

  const lineIds = lines.map((l) => l.id);
  const bomIds = [...new Set(lines.map((l) => l.bomLineId).filter((x): x is number => !!x))];
  const [made, boms] = await Promise.all([
    lineIds.length ? prisma.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: lineIds } }, _sum: { qtyMade: true } }) : Promise.resolve([]),
    bomIds.length ? prisma.bomPiece.findMany({ where: { id: { in: bomIds } }, select: { id: true, description: true } }) : Promise.resolve([]),
  ]);
  const madeBy = new Map<number, Map<string, number>>();
  for (const m of made) {
    if (!m.cardLineId) continue;
    const x = madeBy.get(m.cardLineId) ?? new Map<string, number>();
    x.set(m.operation.toUpperCase(), (x.get(m.operation.toUpperCase()) ?? 0) + (m._sum.qtyMade ?? 0));
    madeBy.set(m.cardLineId, x);
  }
  const descBy = new Map(boms.map((b) => [b.id, b.description]));

  const typeLines: TypeLine[] = [];
  for (const l of lines) {
    const route = Array.isArray(l.processRoute) ? (l.processRoute as { op?: string }[]) : [];
    const ops = [...new Set(route.map((r) => String(r?.op ?? '').toUpperCase()).filter((o) => isOperation(o) && o !== 'OTHER'))];
    const short = isShortSupply(l.bomLineId ? descBy.get(l.bomLineId) : null) || isShortSupply(l.member);
    for (const op of ops) {
      const pcsOpen = openAtStage(l.plannedPcs, op, madeBy.get(l.id) ?? new Map());
      if (pcsOpen <= 0) continue;
      typeLines.push({
        type: op,
        cardId: l.card.id,
        cardNo: l.card.cardNo,
        planId: l.card.planId,
        planNo: l.card.plan.planNo,
        planStatus: l.card.plan.status,
        cardDate: day(l.card.cardDate),
        validated: !!l.card.validatedAt,
        orderId: l.orderId,
        po: l.poNumber,
        client: l.client,
        sectionKey: l.card.sectionKey.trim().toUpperCase(),
        sectionLabel: l.card.sectionLabel ?? l.card.sectionKey,
        markNo: l.markNo,
        pcsOpen,
        machineCode: l.card.ops.find((o) => o.operation.toUpperCase() === op)?.machineCode ?? null,
        shortSupply: short,
      });
    }
  }
  const rows = groupRows(typeLines);

  // Load of the next working days per type (machine plan – next 5 days); "–" when it cannot be built.
  const loadOf = new Map<string, number | null>();
  let loadError: string | null = null;
  let openSections: { sectionKey: string; ops: string[]; pcs: number }[] = [];
  try {
    const plan = await machineDayPlan();
    const byType = new Map<string, typeof plan.machines>();
    for (const m of plan.machines) {
      const t = (typeOfMachine.get(m.id) ?? m.ops[0] ?? '').toUpperCase();
      if (!t) continue;
      byType.set(t, [...(byType.get(t) ?? []), m]);
    }
    for (const [t, ms] of byType) loadOf.set(t, typeLoadPct(ms));
    openSections = plan.openSections;
  } catch (e) {
    console.error('[orders on machines · load]', e);
    loadError = 'Load of the next 5 days could not be worked out – try again.';
  }
  // Sections on open cards count as open too (their stages).
  const cardSections = new Map<string, Set<string>>();
  for (const l of typeLines) cardSections.set(l.sectionKey, (cardSections.get(l.sectionKey) ?? new Set()).add(l.type));
  const open = [...openSections, ...[...cardSections].map(([sectionKey, ops]) => ({ sectionKey, ops: [...ops], pcs: 0 }))];

  const machinesOf = new Map<string, number>();
  for (const m of machines) machinesOf.set(m.type, (machinesOf.get(m.type) ?? 0) + 1);
  const types = sortTypes([...machinesOf.keys(), ...rows.map((r) => r.type)].filter((t) => isOperation(t) && t !== 'OTHER'));
  const tiles = typeTiles(types, machinesOf, rows, loadOf);
  const unmapped = mapReady ? unmappedSections(open, new Set(map.keys()), new Set(machinesOf.keys())) : [];
  return { tiles, rows, machines, mapping: Object.fromEntries(map), mapReady, unmapped, loadError };
}

/**
 * "Release selected cards": the existing release (releasePlan) for every draft plan holding a selected card.
 * A plan is released as a whole – the other cards of the same plan go with it (listed in the message).
 */
export async function releaseSelectedCards(cardIds: number[], user: AuthUser, overrideReason: string | null) {
  const ids = [...new Set(cardIds.filter((x) => Number.isSafeInteger(x) && x > 0))];
  if (!ids.length) throw new UserError('Tick at least one card line to release.');
  const cards = await prisma.planCard.findMany({ where: { id: { in: ids } }, select: { id: true, cardNo: true, planId: true, plan: { select: { planNo: true, status: true } } } });
  const draftPlans = [...new Set(cards.filter((c) => c.plan.status === 'DRAFT').map((c) => c.planId))];
  const already = cards.filter((c) => c.plan.status !== 'DRAFT').map((c) => c.cardNo);
  if (!draftPlans.length) throw new UserError(already.length ? `Already released: ${already.join(', ')}.` : 'Card not found.');
  const done: string[] = [];
  const failed: string[] = [];
  for (const planId of draftPlans) {
    const picked = cards.filter((c) => c.planId === planId).map((c) => c.cardNo);
    const others = (await prisma.planCard.findMany({ where: { planId, id: { notIn: ids } }, select: { cardNo: true } })).map((c) => c.cardNo);
    try {
      const r = await releasePlan(planId, user, overrideReason);
      done.push(`${r.planNo} released (${picked.join(', ')}${others.length ? `; with it ${others.join(', ')}` : ''}): ${r.operations} machine operation(s) logged${r.validationOverride.length ? `, released without validation of ${r.validationOverride.join(', ')} (override logged)` : ''}${r.outsideCards.length ? `, outside job-work card(s) ${r.outsideCards.join(', ')}` : ''}.`);
    } catch (e) {
      failed.push(`${cards.find((c) => c.planId === planId)?.plan.planNo ?? `plan #${planId}`}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!done.length) throw new UserError(`Not released – ${failed.join(' ')}`);
  return [...done, ...(failed.length ? [`Not released – ${failed.join(' ')}`] : []), ...(already.length ? [`Already released: ${already.join(', ')}.`] : [])].join(' ');
}
