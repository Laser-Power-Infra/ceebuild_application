import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { bestMarkPriority } from '@/lib/planning/markPriority';
import { galvGate, istDay, piecesFromBars, stageTests, undoCheck } from '@/lib/factory/stageFlow';
import type { CheckLine } from '@/lib/qa/limits';

// Stage entry redesign (backlog 3.4): server side of the rules in src/lib/factory/stageFlow.ts – Undo of the last entry of
// a line, the galvanising OUT readiness list with hold point 4.1 inline, the order-wise split of the bars cut on a bar
// card, and the QA check lines (stage tests) of the screen.

const opLabel = (op: string) => OPERATION_LABELS[op as Operation] ?? op;
const istToday = () => istDay(new Date());

/**
 * Undo of the last entry of a card line + stage (same day, the maker or Admin, nothing later uses it): the same soft delete
 * as an approved delete (entry + order / mark booking to 0 pcs, line reopened, scrap row dropped, entry_deletes +
 * edit_logs with the original values).
 */
export async function undoStageEntry(entryIdIn: unknown, reasonIn: unknown, user: AuthUser): Promise<string> {
  const id = Number(entryIdIn);
  if (!Number.isSafeInteger(id) || id <= 0) throw new UserError('Entry missing.');
  const e = await prisma.cardEntry.findUnique({ where: { id } });
  if (!e || !e.cardLineId) throw new UserError('Entry not found (or not on a card line).');
  const { entryUses } = await import('@/modules/stores/server/entryDelete');
  const [newest, uses, pending] = await Promise.all([
    // Newest booked row of the line + stage (corrections count: an entry with a later correction is not the last one).
    prisma.cardEntry.findFirst({ where: { cardLineId: e.cardLineId, operation: e.operation, qtyMade: { not: 0 } }, orderBy: { id: 'desc' }, select: { id: true } }),
    entryUses('PROD_ENTRY', id),
    prisma.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', refTable: 'production_entry', refId: id, status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true } }).catch(() => null),
  ]);
  const chk = undoCheck({
    entry: { id, qty: e.qtyMade, enteredById: e.enteredById, enteredDay: istDay(e.enteredAt), remark: e.remark },
    lastId: newest?.id ?? null,
    user: { id: user.id, isAdmin: isAdminRole(user.role) },
    today: istToday(),
    laterUse: uses.length ? uses.join('; ') : null,
    pendingDelete: pending?.id ?? null,
  });
  if (!chk.ok) throw new UserError(chk.why);
  const reason = String(reasonIn ?? '').trim().slice(0, 300) || 'wrong entry – undone the same day';
  const { undoOwnEntry } = await import('@/modules/stores/server/entryDelete');
  await undoOwnEntry(id, reason, user);
  return `Undone: ${e.qtyMade} pcs ${opLabel(e.operation).toLowerCase()} on ${e.cardNo ?? 'the card'} (entry #${id}) – the pieces are off the order · mark, the entry is kept for the audit.`;
}

/**
 * Pieces of `bars` bars cut on a bar card, by the card's split (order-wise proportional booking): line id -> pcs, each mark
 * ≤ its balance at the operation. Refused when the bars give more pieces than the marks' balance.
 */
export async function splitBarsOnCard(lineId: number, operation: string, bars: number): Promise<{ pcs: Map<number, number>; text: string }> {
  const first = await prisma.planCardLine.findUnique({ where: { id: lineId }, select: { cardId: true } });
  if (!first) throw new UserError('Card line not found.');
  const card = await prisma.planCard.findUnique({ where: { id: first.cardId }, select: { cardNo: true, barsUsed: true, lines: { select: { id: true, plannedPcs: true } } } });
  if (!card) throw new UserError('Card not found.');
  const made = await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: card.lines.map((l) => l.id) }, operation }, _sum: { qtyMade: true } });
  const m = new Map(made.map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
  const r = piecesFromBars(bars, { plannedBars: card.barsUsed, lines: card.lines.map((l) => ({ key: String(l.id), planned: l.plannedPcs, balance: Math.max(0, l.plannedPcs - (m.get(l.id) ?? 0)) })) });
  if (!r) throw new UserError(`Card ${card.cardNo} has no planned bars – enter the pcs per mark.`);
  if (r.left > 0) throw new UserError(`${bars} bars give ${r.total} pcs by the card plan (${r.perBar} pcs per bar) – ${r.left} more than the marks still open on ${card.cardNo}. Enter fewer bars, or the pcs per mark.`);
  const pcs = new Map([...r.pcs].map(([k, v]) => [Number(k), v] as [number, number]).filter(([, v]) => v > 0));
  if (!pcs.size) throw new UserError(`Nothing open on ${card.cardNo} for these bars.`);
  return { pcs, text: `split by the card: ${bars} bars × ${r.perBar} pcs per bar = ${r.total} pcs` };
}

/** QA check lines (qa_check_lines) of the stage of an operation – the test grid of "+ Entry". */
export async function stageCheckLines(operations: string[]): Promise<Record<string, CheckLine[]>> {
  if (!operations.length) return {};
  const { loadCheckLines } = await import('@/modules/qa/server/phase2');
  const all = await loadCheckLines().catch(() => [] as CheckLine[]);
  return Object.fromEntries(operations.map((op) => [op, stageTests(all, op)]));
}

export interface GalvReadyLine {
  orderId: number;
  poNumber: string;
  markNo: string;
  section: string | null;
  unitWtKg: number | null;
  readyOut: number;
  /** Pieces at the galvaniser (sent, not back). */
  pendingIn: number;
  with: string | null;
  hasGate: boolean;
  orderReleased: boolean;
  released: number;
  sent: number;
  clear: number;
  waiting: number;
  gateLabel: string;
  markPriority: number | null;
}

/**
 * Galvanising OUT readiness (after the last in-house stage of each mark's route), with hold point 4.1 inline: pieces clear
 * to go OUT (released for the fab lot / order, or no QAP) and pieces waiting for the 4.1 release. The OUT challan itself is
 * made on Factory › Galvanising; its save checks 4.1 again (assertGalvLotReleased).
 */
export async function galvReadyView(): Promise<{ rows: GalvReadyLine[]; atGalvaniser: number }> {
  const { galvReady } = await import('@/modules/registers/server/galvReady');
  const { getFabReleases } = await import('@/modules/qa/server/phase2');
  const { markPriorityMap } = await import('@/modules/production/server/markPriority');
  const { rows } = await galvReady();
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const fab = new Map(await Promise.all(orderIds.map(async (o) => [o, await getFabReleases(o).catch(() => null)] as const)));
  const prio = await markPriorityMap(orderIds).catch(() => null);
  const hold41 = await import('@/modules/qa/server/galv41Hold').then((m) => m.galv41HoldOn());
  const out: GalvReadyLine[] = [];
  let atGalvaniser = 0;
  for (const r of rows) {
    atGalvaniser += r.pendingIn;
    if (r.readyOut <= 0) continue;
    const f = fab.get(r.orderId) ?? null;
    const bm = f?.byMark.find((m) => m.markNo === r.markNo.trim().toUpperCase());
    const hasGate = hold41 && !!f?.hasQap && !!f?.hasCheckpoint;
    const g = galvGate({ readyOut: r.readyOut, gate: hasGate, orderReleased: !!f?.orderReleased, released: bm?.released ?? 0, sent: bm?.sent ?? 0 });
    out.push({ ...r, hasGate, orderReleased: !!f?.orderReleased, released: bm?.released ?? 0, sent: bm?.sent ?? 0, clear: g.clear, waiting: g.waiting, gateLabel: g.label, markPriority: prio ? bestMarkPriority(prio, r.orderId, r.markNo) : null });
  }
  return { rows: out, atGalvaniser };
}
