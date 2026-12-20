import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { Prisma } from '@prisma/client';
import { isRecheckHeld } from '@/lib/rm/metFromStock';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { matchOpenStock, startNowSummary, type Allocation, type StockSource, type UncoveredNeed } from '@/lib/satya/openStock';
import { cutStep } from '@/lib/planning/jobSteps';
import { stockEarmark } from '@/lib/stores/earmark';
import { orderPriorities } from '@/modules/production/server/priority';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { nablOpenLots } from '@/modules/qa/server/service';
import { getPlanSettings } from '@/modules/settings/server';
import { getSatyaSettings } from './settings';
import { cutPieceUse } from '@/lib/factory/readyParts';
import { keepForOf } from '@/lib/factory/galvReuse1112';
import { sourceWords } from '@/lib/rm/stockFirst';
import type { OpenStockData } from '../types';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';

// Open stock for immediate start (spec 7D, Puja 02-12-2026). The match is computed live on every view
// (so it follows every inward, new order, BOM revision and production entry). Satya asks for the
// allocation of one order; Puja approves it once per order (approval_requests STOCK_ALLOCATION); the bars
// are then reserved to the order ("Uncut assigned", IND-<order>-STOCK), the RM indent is netted ("From
// stock") and grade / heat / NABL flag and "physical verification pending" travel with the allocation.

type Tx = Prisma.TransactionClient;
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
import { canonicalStockKey } from '@/lib/stores/cutPieceKey';

const HELD = ['PENDING'];

/** Free uncut bars, usable offcuts and unassigned cut pieces, less what pending allocations hold. */
async function loadSources(): Promise<(StockSource & { label: string })[]> {
  const [store, cut, held, ps] = await Promise.all([
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, reservedIndentNo: null, id: { notIn: await (await import('./assign')).heldStockIds() } } }),
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } } }),
    prisma.stockAllocation.groupBy({ by: ['sourceKind', 'sourceId'], where: { status: { in: HELD } }, _sum: { bars: true } }),
    getPlanSettings(),
  ]);
  const grades = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(store.map((s) => s.sectionKey))] } }, select: { sectionKey: true, grade: true } })).map((m) => [m.sectionKey, m.grade]));
  const nabl = await nablOpenLots(prisma, { stockIds: store.map((s) => s.id) }).catch(() => ({ stock: new Set<number>() }));
  const heldBy = new Map(held.map((h) => [`${h.sourceKind === 'CUT_PIECE' ? 'C' : 'S'}|${h.sourceId}`, h._sum.bars ?? 0]));
  // Earmarked stock (Puja 11-12-2026, rule 235): "UPCL – DO NOT USE FOR OTHER ORDERS" / noted for a listed order –
  // matched only to the orders of its tag (src/lib/stores/earmark.ts).
  const { earmarkOrders, earmarkSetting } = await import('@/modules/production/server/openNeed');
  const [setting, eOrders] = await Promise.all([earmarkSetting().catch(() => []), earmarkOrders().catch(() => [])]);
  const onlyFor = (note: string | null) => stockEarmark({ note }, setting, eOrders)?.orderIds ?? null;
  // Bare-size cut-piece keys ("50X6", "100X50X6") matched as their section (Puja 20-12-2026, rule 294).
  const masterKeys = new Set((await prisma.sectionMaster.findMany({ select: { sectionKey: true } })).map((m) => m.sectionKey));
  const out: (StockSource & { label: string })[] = [];
  for (const s of store) {
    // Usable offcuts only (plan settings minimum offcut length).
    if (s.kind === 'OFFCUT' && s.lengthMm < ps.minOffcutMm) continue;
    const nos = s.qty - (heldBy.get(`S|${s.id}`) ?? 0);
    if (nos <= 0) continue;
    out.push({ kind: s.kind === 'OFFCUT' ? 'OFFCUT' : 'FREE_BAR', id: s.id, sectionKey: s.sectionKey, grade: grades.get(s.sectionKey) ?? null, lengthMm: s.lengthMm, nos, nablOpen: nabl.stock.has(s.id), verificationPending: true, onlyOrderIds: onlyFor(s.note), label: `Store #${s.id} ${s.section} ${s.lengthMm} mm${s.kind === 'OFFCUT' ? ' (offcut)' : ''}${s.location ? ` @ ${s.location}` : ''}` });
  }
  for (const c of cut) {
    const nos = c.pcs - (heldBy.get(`C|${c.id}`) ?? 0);
    // Finished parts ([FINISHED]) only for the same mark, [ON HOLD] rows never (Puja 09-12-2026, readyParts.ts).
    const use = cutPieceUse(c.note);
    if (nos <= 0 || c.lengthMm <= 0 || use === 'HOLD' || isRecheckHeld(c.note, c.physicalVerificationPending)) continue; // on the recheck list: held until counted
    // [KEEP FOR …] (GALV sheet rows for UPCL NC26Y-00008 / NC26Y-00016, Puja 11-12-2026): never matched to another order.
    out.push({ kind: 'CUT_PIECE', id: c.id, sectionKey: canonicalStockKey(c.sectionKey, masterKeys), grade: c.grade, lengthMm: c.lengthMm, nos, partCode: c.partCode, heatNo: c.heatNo, nablOpen: c.nablOpen, verificationPending: c.physicalVerificationPending, markNo: c.markNo, use, keepFor: keepForOf(c.note), onlyOrderIds: onlyFor(c.note), label: `${use === 'SAME_MARK' ? 'Finished part' : 'Cut piece'} #${c.id} ${c.sectionLabel ?? c.sectionKey} ${c.lengthMm} mm${c.markNo ? ` ${c.markNo}` : ''}${c.partCode ? ` ${c.partCode}` : ''}` });
  }
  return out;
}

/**
 * Live orders' OPEN BOM pieces – the shared open need (rule 235, Puja 11-12-2026, src/modules/production/server/openNeed.ts):
 * not dispatched / closed / balance moved; net of dispatched, ready, open cards and cutting jobs, bars reserved to the
 * order, pending allocations / stock-assign requests and issued indent lines not yet received. The same numbers as
 * Assign to order, Auto-assign and the RM indent stock first.
 */
async function loadNeeds(): Promise<UncoveredNeed[]> {
  const { openNeeds, orderOpenFacts } = await import('@/modules/production/server/openNeed');
  const facts = await orderOpenFacts();
  const prio = await orderPriorities(facts.map((o) => o.id));
  const { lines } = await openNeeds({ prio, facts });
  const open = lines.filter((l) => l.need.open > 0);
  if (!open.length) return [];
  const grades = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(open.map((l) => l.sectionKey))] } }, select: { sectionKey: true, grade: true } });
  const gradeBy = new Map(grades.map((g) => [g.sectionKey, g.grade]));
  return open.map((l) => ({ orderId: l.orderId, poNumber: l.poNumber, bomPieceId: l.bomPieceId, markNo: l.markNo, sectionKey: l.sectionKey, grade: gradeBy.get(l.sectionKey) ?? null, cutLengthMm: l.lengthMm, openPcs: l.need.open, unitWtKg: l.unitWtKg, partCode: l.partCode, priorityRank: l.priority ?? 2, due: l.deliveryDue }));
}

/** Inputs of the open-stock match (free sources, uncovered needs, settings) – also read by STOCK_FIRST_1012. */
export async function openStockInputs(): Promise<{ sources: (StockSource & { label: string })[]; needs: UncoveredNeed[]; settings: { allowanceMm: number; sameGrade: boolean } }> {
  const [s, sources, needs] = await Promise.all([getSatyaSettings(), loadSources(), loadNeeds()]);
  return { sources, needs, settings: { allowanceMm: s.cutAllowanceMm, sameGrade: s.sameGrade } };
}

/** Current match (sources x uncovered needs). */
export async function computeOpenStock(): Promise<{ allocations: (Allocation & { sourceLabel: string; priorityRank: number })[]; summary: { mt: number; orders: number; kg: number }; allowanceMm: number }> {
  const [s, sources, needs] = await Promise.all([getSatyaSettings(), loadSources(), loadNeeds()]);
  const labels = new Map(sources.map((x) => [`${x.kind}|${x.id}`, x.label]));
  // Order priority (1 High, 2 Normal, 3 Low) carried for the SAT-05 "Order (priority)" column.
  const prio = new Map(needs.map((n) => [n.orderId, n.priorityRank]));
  const allocations = matchOpenStock(sources, needs, { allowanceMm: s.cutAllowanceMm, sameGrade: s.sameGrade }).map((a) => ({ ...a, sourceLabel: labels.get(`${a.sourceKind}|${a.sourceId}`) ?? `#${a.sourceId}`, priorityRank: prio.get(a.orderId) ?? 2 }));
  return { allocations, summary: startNowSummary(allocations), allowanceMm: s.cutAllowanceMm };
}

/** Home tile: "Can start now from stock – X MT across N orders" (never throws). */
export async function startNowTile(): Promise<{ mt: number; orders: number; kg: number } | null> {
  try {
    return (await computeOpenStock()).summary;
  } catch (e) {
    console.error('[open stock] tile', e);
    return null;
  }
}

export async function openStockData(): Promise<OpenStockData> {
  const [{ allocations, summary, allowanceMm }, pending, cut] = await Promise.all([
    computeOpenStock(),
    prisma.stockAllocation.findMany({ where: { status: { in: ['PENDING', 'APPROVED'] } }, orderBy: { id: 'desc' }, take: 300 }),
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } }, orderBy: { id: 'desc' }, take: 300 }),
  ]);
  const po = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set(pending.map((p) => p.orderId))] } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  return {
    summary,
    allocations,
    allowanceMm,
    pending: pending.map((p) => ({ id: p.id, orderId: p.orderId, poNumber: po.get(p.orderId) ?? `#${p.orderId}`, markNo: p.markNo, pcs: p.pcs, kg: p.kg?.toNumber() ?? null, status: p.status, requestId: p.approvalRequestId, verificationPending: p.physicalVerificationPending, nablOpen: p.nablOpen, grade: p.grade, heatNo: p.heatNo, sourceKind: p.sourceKind, sourceLengthMm: p.sourceLengthMm, bars: p.bars })),
    cutPieces: cut.map((c) => ({ id: c.id, section: c.sectionLabel ?? c.sectionKey, grade: c.grade, lengthMm: c.lengthMm, pcs: c.pcs, partCode: c.partCode, markNo: c.markNo, heatNo: c.heatNo, nablOpen: c.nablOpen, verificationPending: c.physicalVerificationPending, location: c.location })),
  };
}

/** Satya asks Puja to approve the open-stock allocation of one order (all its matched lines, once). */
export async function requestAllocation(orderId: number, reasonIn: unknown, user: AuthUser) {
  const open = await prisma.stockAllocation.findFirst({ where: { orderId, status: 'PENDING' } });
  if (open) throw new UserError(`An allocation for this order is already waiting for Puja (request #${open.approvalRequestId ?? '–'}).`);
  const { allocations } = await computeOpenStock();
  const mine = allocations.filter((a) => a.orderId === orderId);
  if (!mine.length) throw new UserError('No open stock matches this order now.');
  return raiseAllocationRequest(orderId, mine, reasonIn, user);
}

/**
 * Allocation lines (PENDING) + one STOCK_ALLOCATION request for Puja for one order – the Start-from-stock request, also
 * raised by Maintenance STOCK_FIRST_1012 (extra payload: job tag + "Puja decides"; no auto rule for this type).
 */
export async function raiseAllocationRequest(orderId: number, mine: (Allocation & { sourceLabel: string })[], reasonIn: unknown, user: AuthUser, extra: Record<string, unknown> = {}) {
  const rows = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const a of mine) {
      const r = await tx.stockAllocation.create({
        data: { orderId, sourceKind: a.sourceKind, sourceId: a.sourceId, sectionKey: a.sectionKey, sourceLengthMm: a.sourceLengthMm, bars: a.bars, bomPieceId: a.bomPieceId, markNo: a.markNo, partCode: a.partCode, cutLengthMm: a.cutLengthMm, pcs: a.pcs, kg: a.kg, grade: a.grade, heatNo: a.heatNo, nablOpen: a.nablOpen, physicalVerificationPending: a.verificationPending, createdByName: user.name },
      });
      await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, source: a.sourceLabel, bars: a.bars, mark: a.markNo, pcs: a.pcs }), ...auditUser(user) } });
      out.push(r);
    }
    return out;
  });
  const pcs = mine.reduce((s, a) => s + a.pcs, 0);
  const kg = Math.round(mine.reduce((s, a) => s + (a.kg ?? 0), 0));
  const reason = String(reasonIn ?? '').trim() || `Start now from open stock: ${pcs} pcs / ${kg} kg`;
  let req: { id: number };
  try {
    req = await createApprovalRequest({ type: 'STOCK_ALLOCATION', orderId, reason, payload: { ...extra, allocationIds: rows.map((r) => r.id), pcs, kg } }, user);
  } catch (e) {
    await prisma.stockAllocation.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'WITHDRAWN' } });
    throw e;
  }
  await prisma.stockAllocation.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { approvalRequestId: req.id } });
  await prisma.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'REQUESTED', recipient: 'Puja', refId: req.id, message: `From stock: ${pcs} pcs / ${kg} kg (${rows.length} line(s)) – physical verification pending`, createdByName: user.name } });
  // Start from stock needs no approval (Puja 20-12-2026): the request is approved at once by the rule (same approve path,
  // recorded); if the approve path fails (stock changed …) it stays PENDING with the reason.
  let autoApproved = false;
  try {
    const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
    const { AUTO_RULE_USER } = await import('./stockAssignAuto');
    await decideApprovalRequest(req.id, true, 'Rule (Puja 20-12-2026): start from stock needs no approval', AUTO_RULE_USER);
    autoApproved = true;
  } catch (e) {
    await prisma.approvalRequest.updateMany({ where: { id: req.id, status: 'PENDING' }, data: { result: `Auto approve failed: ${(e as Error).message}`.slice(0, 1000) } });
  }
  if (!autoApproved) autoPartDrawingsOnEvent({ kind: 'STOCK_ALLOCATED', orderId, status: 'PENDING' }); // backlog 1.9 (approved = fired by applyAllocation)
  // Rule 295 (Puja 21-12-2026): offcuts allocated -> personal WhatsApp to Pandeyji (cut to length; holes = part drawing
  // via Tanmay), one at a time – the next after a reply. Never fails the allocation.
  if (autoApproved) {
    const labels = new Map(mine.map((a) => [`${a.sourceKind}|${a.sourceId}`, a.sourceLabel]));
    await import('./offcutCutWa').then((m) => m.queueOffcutCutMessages(orderId, rows, labels, user.name)).catch((e: Error) => console.error('[offcut cut WhatsApp]', e.message));
  }
  return { requestId: req.id, lines: rows.length, pcs, kg, autoApproved };
}

async function cuttingMachine(tx: Tx, sectionKey: string) {
  const op = cutStep(sectionKey).op;
  return (await tx.machine.findFirst({ where: { active: true, operation: op }, orderBy: { sortOrder: 'asc' } })) ?? (await tx.machine.findFirst({ where: { active: true, operation: { in: ['CROPPING', 'SHEARING'] } }, orderBy: { sortOrder: 'asc' } }));
}

/** Applied on Puja's approval: bars reserved to the order (Uncut assigned), cut pieces booked to the mark. */
export async function applyAllocation(orderId: number, p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const ids = (Array.isArray(p.allocationIds) ? p.allocationIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const result = await prisma.$transaction(
    async (tx) => {
      // Lines that take source pieces first: a line with bars = 0 shares the pieces another line of the request took.
      const rows = (await tx.stockAllocation.findMany({ where: { id: { in: ids }, orderId, status: 'PENDING' } })).sort((x, y) => y.bars - x.bars || x.id - y.id);
      if (!rows.length) throw new UserError('No pending allocation lines.');
      const done: string[] = [];
      const skipped: string[] = [];
      const indentNo = `IND-${orderId}-STOCK`;
      const takenSources = new Set<number>();
      for (const a of rows) {
        if (a.sourceKind === 'CUT_PIECE') {
          // Source pieces taken = bars (GALV_REUSE_1112, Puja 11-12-2026: one galvanised 1445 mm piece re-cut into
          // 10 FH-1 + 1 FLP-2 – the FLP-2 line has bars 0, the same pieces). Every earlier line has bars = pcs.
          const used = Math.max(0, a.bars);
          const c = await tx.cutPieceStock.findUnique({ where: { id: a.sourceId } });
          if (!c || (used > 0 && (!c.active || c.pcs < used)) || (used === 0 && !takenSources.has(c.id))) {
            skipped.push(`#${a.id} cut piece no longer in stock`);
            await tx.stockAllocation.update({ where: { id: a.id }, data: { status: 'REJECTED', decidedAt: new Date() } });
            continue;
          }
          if (used > 0) {
            const left = c.pcs - used;
            await tx.cutPieceStock.update({ where: { id: c.id }, data: { pcs: left, active: left > 0, updatedAt: new Date() } });
            await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'pcs', oldValue: String(c.pcs), newValue: `${left} (${used === a.pcs ? `${a.pcs}` : `${used} source pc(s) → ${a.pcs} pcs`} allocated to order ${orderId} mark ${a.markNo}, allocation #${a.id})`, ...auditUser(admin) } });
            takenSources.add(c.id);
          }
          const m = await cuttingMachine(tx, a.sectionKey);
          const finished = cutPieceUse(c.note) === 'SAME_MARK';
          const recut = a.sourceLengthMm !== a.cutLengthMm;
          if (m) {
            const pe = await tx.productionEntry.create({ data: { orderId, entryDate: new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z'), machineId: m.id, operation: m.operation, markNo: up(a.markNo), pieces: a.pcs, remarks: `From stock (${finished ? 'finished part' : 'cut piece'} #${c.id}${recut ? ` ${a.sourceLengthMm} mm → ${a.cutLengthMm} mm` : ''}, allocation #${a.id}) – ${recut ? 're-cut / trim on the rework item' : 'no cutting done'}; physical verification pending`, createdById: admin.id, createdByName: admin.name, sectionKey: a.sectionKey, lengthMm: a.cutLengthMm } });
            await tx.editLog.create({ data: { tableName: 'production_entries', recordId: pe.id, fieldName: 'FROM_STOCK', oldValue: null, newValue: `allocation #${a.id}`, ...auditUser(admin) } });
          } else skipped.push(`#${a.id} ${a.markNo}: no active cutting machine in the machine master – pieces reserved and netted off the RM indent, but not yet counted as cut in the daily plan`);
        } else {
          const s = await tx.rmStoreStock.findUnique({ where: { id: a.sourceId } });
          if (!s || !s.active || s.qty < a.bars || s.reservedIndentNo || s.notToCut) {
            skipped.push(`#${a.id} store bar no longer free`);
            await tx.stockAllocation.update({ where: { id: a.id }, data: { status: 'REJECTED', decidedAt: new Date() } });
            continue;
          }
          const left = s.qty - a.bars;
          await tx.rmStoreStock.update({ where: { id: s.id }, data: { qty: left, active: left > 0, updatedByName: admin.name } });
          const res = await tx.rmStoreStock.create({
            data: {
              section: s.section,
              sectionKey: s.sectionKey,
              lengthMm: s.lengthMm,
              qty: a.bars,
              kind: s.kind,
              forPieceLengthMm: a.cutLengthMm,
              location: s.location,
              note: `From stock allocation #${a.id} (store #${s.id}) for ${a.markNo}: grade ${a.grade ?? '–'}${a.heatNo ? `, heat ${a.heatNo}` : ''}${a.nablOpen ? ', NABL TEST TO BE ARRANGED' : ''}; physical verification pending`.slice(0, 500),
              reservedIndentNo: indentNo,
              createdByName: admin.name,
              updatedByName: admin.name,
            },
          });
          await tx.editLog.createMany({
            data: [
              { tableName: 'rm_store_stock', recordId: s.id, fieldName: 'qty', oldValue: String(s.qty), newValue: `${left} (${a.bars} reserved to ${indentNo}, allocation #${a.id})`, ...auditUser(admin) },
              { tableName: 'rm_store_stock', recordId: res.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ reservedIndentNo: indentNo, qty: a.bars, from: s.id, allocation: a.id }), ...auditUser(admin) },
            ],
          });
          await tx.stockAllocation.update({ where: { id: a.id }, data: { reservedStockId: res.id } });
        }
        await tx.stockAllocation.update({ where: { id: a.id }, data: { status: 'APPROVED', decidedAt: new Date() } });
        await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'status', oldValue: 'PENDING', newValue: `APPROVED: ${remark}`, ...auditUser(admin) } });
        done.push(`${a.markNo} ${a.pcs} pcs`);
      }
      const msg = `Approved from stock: ${done.join(', ') || 'none'}${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}. Physical verification pending until stock take.`;
      await tx.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'APPROVED', recipient: FACTORY_OWNER_NAME, message: msg.slice(0, 1000), reason: remark, createdByName: admin.name } });
      return msg;
    },
    { timeout: 60_000 },
  );
  autoPartDrawingsOnEvent({ kind: 'STOCK_ALLOCATED', orderId, status: 'APPROVED' }); // backlog 1.9: after the commit
  return result;
}

export async function onSatyaRequestRejected(type: string, orderId: number | null, p: Record<string, unknown>, requestId: number, remark: string, admin: AuthUser) {
  if (!orderId) return;
  if (type === 'STOCK_ALLOCATION') {
    const ids = (Array.isArray(p.allocationIds) ? p.allocationIds : []).map(Number);
    await prisma.stockAllocation.updateMany({ where: { id: { in: ids }, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
    for (const id of ids) await prisma.editLog.create({ data: { tableName: 'stock_allocations', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `REJECTED: ${remark}`, ...auditUser(admin) } });
  }
  await prisma.execPlanLog.create({ data: { orderId, kind: type === 'STOCK_ALLOCATION' ? 'ALLOCATION' : 'REASSIGN', status: 'REJECTED', recipient: FACTORY_OWNER_NAME, refId: requestId, reason: remark, message: `Request #${requestId} rejected – material stays as it was.`, createdByName: admin.name } });
}

/** Approved "from stock" pieces of an order (RM indent netting), with their source in business words (indent warning / Excel). */
export async function fromStockForOrder(db: Tx | typeof prisma, orderId: number): Promise<{ markNo: string; lengthMm: number; pcs: number; sectionKey: string; source: string }[]> {
  const rows = await db.stockAllocation.findMany({ where: { orderId, status: 'APPROVED' }, select: { markNo: true, cutLengthMm: true, pcs: true, sectionKey: true, sourceKind: true, sourceId: true, sourceLengthMm: true }, orderBy: { id: 'asc' } });
  return rows.map((r) => ({ markNo: r.markNo, lengthMm: r.cutLengthMm, pcs: r.pcs, sectionKey: r.sectionKey, source: sourceWords(r.sourceKind, null, { sectionKey: r.sectionKey, lengthMm: r.sourceLengthMm, sourceId: r.sourceId }) }));
}

/** Stock take: add unassigned cut pieces (physical verification pending until checked). */
export async function addCutPiece(input: Record<string, unknown>, user: AuthUser) {
  const typedKey = String(input.sectionKey ?? '').trim().toUpperCase().replace(/\s+/g, '');
  // Rule 294: a bare size ("50X6") is stored on its master section (FLAT50X6), never as typed.
  const sectionKey = typedKey ? canonicalStockKey(typedKey, new Set((await prisma.sectionMaster.findMany({ select: { sectionKey: true } })).map((r) => r.sectionKey.toUpperCase()))) : '';
  const lengthMm = Number(input.lengthMm);
  const pcs = Number(input.pcs);
  if (!sectionKey) throw new UserError('Section is required.');
  if (!Number.isInteger(lengthMm) || lengthMm <= 0) throw new UserError('Length (mm) must be a whole number.');
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  const m = await prisma.sectionMaster.findUnique({ where: { sectionKey }, select: { label: true, grade: true } });
  if (!m) throw new UserError(`Section ${sectionKey} is not in the section master.`);
  const t = (k: string, n = 100) => String(input[k] ?? '').trim().slice(0, n) || null;
  const r = await prisma.cutPieceStock.create({ data: { sectionKey, sectionLabel: m.label, grade: t('grade') ?? m.grade, lengthMm, pcs, partCode: t('partCode')?.toUpperCase() ?? null, markNo: t('markNo')?.toUpperCase() ?? null, heatNo: t('heatNo'), tcRef: t('tcRef'), nablOpen: input.nablOpen === true || input.nablOpen === 'true', physicalVerificationPending: true, location: t('location'), note: t('note', 500), createdByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ sectionKey, lengthMm, pcs, partCode: r.partCode, markNo: r.markNo }), ...auditUser(user) } });
  return { id: r.id };
}

/** Physical verification done (stock take) for a cut piece row. */
export async function verifyCutPiece(id: number, user: AuthUser) {
  const c = await prisma.cutPieceStock.findUnique({ where: { id } });
  if (!c) throw new UserError('Cut piece row not found.');
  if (!c.physicalVerificationPending) return { id };
  await prisma.cutPieceStock.update({ where: { id }, data: { physicalVerificationPending: false, updatedAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: id, fieldName: 'physical_verification_pending', oldValue: 'true', newValue: 'false (verified)', ...auditUser(user) } });
  return { id };
}
