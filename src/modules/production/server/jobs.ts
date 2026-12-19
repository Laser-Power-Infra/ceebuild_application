import 'server-only';
import { addToBin, isSquareSection, marksNeedingOutside } from '@/modules/outsideJob/server/service';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { mapLots, type DemandPiece, type LotMapping, type MapLotInput, type MapSettings } from '@/lib/planning/lotMapping';
import { fitOnIndentBars, newRmPatterns } from '@/lib/production/indentBars';
import { cutStep, cutsPerBar, FEATURE_KINDS, machineFor, splitMark, stepsFromFeatures, type FeatureRow, type JobStep, type MachineRate } from '@/lib/planning/jobSteps';
import { getPlanSettings } from '@/modules/settings/server';
import { audit, loadPlanningInput, lockOrder, type Tx } from '@/modules/rm/server/common';
import { lotInputs } from '@/modules/rm/server/receipts';
import { consumedBars, consumedOf, lotShares } from '@/modules/rm/server/lotAllocationRead';
import { USABLE_DECISIONS } from '@/modules/rm/columns';
import { activeCodesFor } from '@/modules/partcodes/server/partCodes';
import { refId } from '@/lib/planning/partCodes';
import { nablOpenLots } from '@/modules/qa/server/service';
import { partFor } from '@/lib/assembly/partNo';
import { partIndexFor } from '@/modules/assembly/server/partNos';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { lineApprovedNo } from '@/lib/drawingmap/approvedLink';
import { parseLabour } from '@/lib/planning/entryDetails';
import { resolveLabour } from './labour';
import { reservedToOther } from '@/lib/stores/stockReservation';
import { holesFromSteps, jobCardBarGroups, nextStep, pickHoles, type JobLineLite } from '@/lib/planning/cutNextStep';
import { plannedRoute } from '@/lib/planning/prodStages';
import { routeFromRegister } from '@/lib/planning/dailyPlan';
import { holeKey, markHoleSources } from './cutHoles';
import { suppliedBeyondCutByMark } from './suppliedSoFar';
import { netSupplied } from '@/lib/satya/openNeed';
import type { FeatureInput, JobCardPrint, JobLineView, JobStatus, JobView, NotToBeCut, PlanSummary, ProductionPlanView, StartOption, StepProgress } from '../jobTypes';

// Stock-based production plan (Puja 28-11-2026): store stock first, then accepted receipt lots,
// then new RM. Each job = one source bar size with its cutting pattern; job lines = marks with the
// operations read from the approved drawing; the factory books done work against the lines.

const PLAN_TX = { timeout: 60_000, maxWait: 10_000 };
type Input = Record<string, unknown>;
const day = (d: Date) => d.toISOString().slice(0, 10);

interface MarkInfo {
  description: string | null;
  drawingNo: string | null;
  drawingRev: string | null;
  drawingMark: string;
  drawingId: number | null;
  steps: JobStep[];
  hold: string | null;
}

/** Drawing, member name, steps and hold of every mark of the order's current BOM. */
export async function markInfos(tx: Tx | typeof prisma, orderId: number, uploadId: number): Promise<Map<string, MarkInfo>> {
  const rows = await tx.bomPiece.findMany({ where: { uploadId, scopeRemoved: false, clientSupply: false }, select: { markNo: true, description: true, sectionKey: true, lengthMm: true, raw: true } });
  const parts = rows
    .filter((r) => r.markNo && r.sectionKey)
    .map((r) => {
      // Rule 249: the same drawing-no. logic as the rest of the app (fix > confirmed > Drawing column > mark prefix).
      const s = splitMark(r.markNo!, r.lengthMm, lineApprovedNo(r.markNo, r.raw, r.lengthMm));
      return { key: `${r.markNo!.trim().toUpperCase()}|${r.lengthMm}`, ...s, lengthMm: r.lengthMm, description: r.description, sectionKey: r.sectionKey! };
    });
  const drawingNos = [...new Set(parts.map((p) => p.drawingNo).filter((x): x is string => !!x))];
  // Drawing nos. matched by key (spaces / dashes / case), not only exactly.
  const keys = new Set(drawingNos.map((n) => drawingKey(n)));
  const drawings = drawingNos.length
    ? (await tx.approvedDrawing.findMany({ where: { status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true, revision: true, lines: { select: { markNo: true, sectionKey: true } } } })).filter((d) => keys.has(drawingKey(d.drawingNo)))
    : [];
  const dwg = new Map<string, (typeof drawings)[number]>();
  for (const d of drawings) if (!dwg.has(drawingKey(d.drawingNo))) dwg.set(drawingKey(d.drawingNo), d);
  const feats = drawings.length ? await tx.drawingFeature.findMany({ where: { drawingId: { in: [...dwg.values()].map((d) => d.id) } }, orderBy: { id: 'asc' } }) : [];
  const featBy = new Map<string, FeatureRow[]>();
  for (const f of feats) {
    const k = `${f.drawingId}|${f.markNo.trim().toUpperCase()}`;
    featBy.set(k, [...(featBy.get(k) ?? []), { kind: f.kind, count: f.count, positions: f.positions, diaMm: f.diaMm?.toNumber() ?? null, bendAngle: f.bendAngle?.toNumber() ?? null, weldType: f.weldType, note: f.note }]);
  }
  // Rule 249: features read from the order's own drawing (no library row) – order_id rows.
  const orderFeat = new Map<string, FeatureRow[]>();
  // Read only when the column exists (an error inside the caller's transaction would abort it).
  const hasOrderCol = (await tx.$queryRawUnsafe<{ n: number }[]>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'drawing_features' AND column_name = 'order_id'"))[0]?.n > 0;
  const ofs = !hasOrderCol ? [] : await tx.$queryRawUnsafe<{ mark_no: string; kind: string; count: number | null; positions: string | null; dia_mm: string | null; bend_angle: string | null; weld_type: string | null; note: string | null }[]>(
    'SELECT mark_no, kind, count, positions, dia_mm, bend_angle, weld_type, note FROM drawing_features WHERE order_id = $1 ORDER BY id',
    orderId,
  );
  for (const f of ofs) {
    const k = f.mark_no.trim().toUpperCase();
    orderFeat.set(k, [...(orderFeat.get(k) ?? []), { kind: f.kind, count: f.count, positions: f.positions, diaMm: f.dia_mm === null ? null : Number(f.dia_mm), bendAngle: f.bend_angle === null ? null : Number(f.bend_angle), weldType: f.weld_type, note: f.note }]);
  }
  const subs = await tx.sectionSubstitution.findMany({ where: { OR: [{ orderId: null }, { orderId }] } });
  const out = new Map<string, MarkInfo>();
  for (const p of parts) {
    const d = p.drawingNo ? dwg.get(drawingKey(p.drawingNo)) : undefined;
    // A mark used for two pieces of one drawing (R03 = 385 mm bracket + 75 mm flat) keeps its features as "<mark>-<length>"
    // (PD_FEATURES_1312, Puja 13-12-2026); the plain mark otherwise.
    // Library drawing features first, then the order's own (drawing read without a library row).
    const lib = d ? (featBy.get(`${d.id}|${p.mark}-${p.lengthMm}`) ?? featBy.get(`${d.id}|${p.mark}`) ?? []) : [];
    const fs = lib.length ? lib : (orderFeat.get(`${p.mark}-${p.lengthMm}`) ?? orderFeat.get(p.mark) ?? []);
    const ms = stepsFromFeatures(p.sectionKey, !!d || fs.length > 0, fs);
    let hold = ms.hold;
    // Section check: a drawing line of this mark must have the BOM section, or an approved substitution to it.
    // (Clients reuse one mark code for different pieces, so any line of the mark may match.)
    const dls = (d?.lines ?? []).filter((l) => (l.markNo ?? '').trim().toUpperCase() === p.mark && l.sectionKey);
    const ok = dls.some((l) => l.sectionKey === p.sectionKey || subs.some((s) => s.fromKey === l.sectionKey && s.toKey === p.sectionKey));
    if (dls.length && !ok) {
      hold = `Section mismatch: drawing ${[...new Set(dls.map((l) => l.sectionKey))].join(' / ')}, BOM ${p.sectionKey} – no approved substitution`;
    }
    out.set(p.key, { description: p.description, drawingNo: d?.drawingNo ?? p.drawingNo, drawingRev: d?.revision ?? null, drawingMark: p.mark, drawingId: d?.id ?? null, steps: ms.steps, hold });
  }
  return out;
}

/**
 * Reserve material to BOM items (Puja 28-11-2026: bars are reserved as soon as the material is in
 * the plant). INCREMENTAL (automatic, after a receipt / stock change): existing reservations stay;
 * only reservations whose source is gone (lot rejected / deleted, stock line short) are released,
 * and new material is reserved to the uncovered BOM items. REPLAN (Admin-approved re-plan): every
 * reservation without bookings or job cards is planned again.
 */
export async function generateProductionPlan(orderId: number, user: AuthUser, mode: 'INCREMENTAL' | 'REPLAN' = 'INCREMENTAL') {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const input = await loadPlanningInput(tx, orderId);
    const settings = await getPlanSettings();
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
    const existing = await tx.productionJob.findMany({ where: { orderId }, include: { cards: { select: { id: true } }, lines: { include: { _count: { select: { bookings: true } } } } } });
    // Lots with a share for this order (Puja 06-12-2026, rm_lot_allocations): its own receipts' lots and lots received on
    // another order's receipt but allocated here; each lot only up to this order's bars. Read outside the transaction.
    const sharedIds = (await prisma.$queryRaw<{ lot_id: number }[]>`SELECT lot_id FROM rm_lot_allocations WHERE active AND order_id = ${orderId}`.catch(() => [] as { lot_id: number }[])).map((r) => r.lot_id);
    // A lot still "pending mapping" only because the receipt's order cannot be planned (e.g. its BOM is a draft) but with
    // the length OK is usable for the shares of other orders.
    // Puja 07-12-2026: lots waiting for delete approval are on hold – never planned / cut.
    const delLots = await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'RM_LOT');
    const lotWhere = {
      AND: [
        { OR: [{ receipt: { orderId } }, ...(sharedIds.length ? [{ id: { in: sharedIds } }] : [])] },
        { OR: [{ decision: { in: [...USABLE_DECISIONS] } }, { decision: 'PENDING', lengthStatus: 'OK' }] },
        ...(delLots.length ? [{ id: { notIn: delLots } }] : []),
      ],
    };
    const usableAll = await tx.rmReceiptLot.findMany({ where: lotWhere, select: { id: true } });
    const shares = await lotShares(usableAll.map((l) => l.id));
    // Rule 227: bars used up by an inspection backfill (cut for pieces inspected before) are never planned again.
    const usedUp = await consumedBars(usableAll.map((l) => l.id));
    const myBars = new Map(usableAll.map((l) => [l.id, Math.max(0, (shares.get(l.id) ?? []).filter((s) => s.orderId === orderId).reduce((a, s) => a + s.bars, 0) - (usedUp.get(l.id)?.get(orderId) ?? 0))]));
    const usableLotIds = new Set(usableAll.filter((l) => (myBars.get(l.id) ?? 0) > 0).map((l) => l.id));
    const stockNow = new Map((await tx.rmStoreStock.findMany({ where: { id: { in: existing.filter((j) => j.sourceType === 'STOCK' && j.sourceId).map((j) => j.sourceId!) } }, select: { id: true, qty: true, active: true, notToCut: true } })).map((s) => [s.id, s]));
    const busy = (j: (typeof existing)[number]) => j.cards.length > 0 || j.lines.some((l) => l._count.bookings > 0);
    const sourceGone = (j: (typeof existing)[number]) =>
      (j.sourceType === 'RECEIPT' && (!j.sourceId || !usableLotIds.has(j.sourceId))) || (j.sourceType === 'STOCK' && (!j.sourceId || !stockNow.get(j.sourceId)?.active || !!stockNow.get(j.sourceId)?.notToCut));
    const keep = existing.filter((j) => busy(j) || (mode === 'INCREMENTAL' && j.sourceType !== 'NEW_RM' && !sourceGone(j)));
    const drop = existing.filter((j) => !keep.includes(j)).map((j) => j.id);
    if (drop.length) await tx.productionJob.deleteMany({ where: { id: { in: drop } } });

    // Open demand = BOM pieces less pieces in kept jobs.
    const kept = new Map<string, number>();
    for (const j of keep) for (const l of j.lines) kept.set(`${l.markNo}|${l.lengthMm}`, (kept.get(`${l.markNo}|${l.lengthMm}`) ?? 0) + l.piecesPlanned);
    // Stock first (Puja 10-12-2026): pieces approved from stock as cut pieces / finished / galvanised parts need no
    // cutting – netted after the kept jobs (those were reduced by the same pieces on approval). Bars / offcuts reserved
    // to the order are planned below as store stock.
    const stockPcs = new Map<string, number>();
    for (const a of await tx.stockAllocation.groupBy({ by: ['markNo', 'cutLengthMm'], where: { orderId, status: 'APPROVED', sourceKind: 'CUT_PIECE' }, _sum: { pcs: true } }))
      stockPcs.set(`${a.markNo.trim().toUpperCase()}|${a.cutLengthMm}`, (stockPcs.get(`${a.markNo.trim().toUpperCase()}|${a.cutLengthMm}`) ?? 0) + (a._sum.pcs ?? 0));
    // Rule 235 extended (Puja 11-12-2026, OZ26826-003): pieces supplied without a cutting entry (order_mark_supply SUPPLIED,
    // dispatch packing lists, supplied_trace; pro rata to the dispatched / Tally kg when no mark-wise record) need no
    // cutting – netted per mark in BOM order after the kept jobs and the stock pieces (pieces cut in the app are in the
    // kept jobs). SHORT_SUPPLY marks stay open. An order without supply records = as before.
    const beyond = await suppliedBeyondCutByMark(tx, [orderId]);
    const afterJobs = input.pieces.map((p) => {
      const k = `${p.markNo}|${p.lengthMm}`;
      const used = Math.min(p.qty, kept.get(k) ?? 0);
      kept.set(k, (kept.get(k) ?? 0) - used);
      const sk = `${p.markNo.trim().toUpperCase()}|${p.lengthMm}`;
      const stocked = Math.min(p.qty - used, stockPcs.get(sk) ?? 0);
      stockPcs.set(sk, (stockPcs.get(sk) ?? 0) - stocked);
      return { orderId, markNo: p.markNo, qty: p.qty - used - stocked };
    });
    const net = netSupplied(afterJobs, beyond);
    let demand: Record<string, DemandPiece[]> = {};
    let suppliedPcs = 0;
    input.pieces.forEach((p, i) => {
      suppliedPcs += net[i].supplied;
      if (net[i].open > 0) (demand[p.sectionKey] ??= []).push({ orderId, poNumber: order?.poNumber ?? '', markNo: p.markNo, lengthMm: p.lengthMm, qty: net[i].open, sectionKey: p.sectionKey });
    });
    const regroup = (pieces: DemandPiece[]) => {
      const d: Record<string, DemandPiece[]> = {};
      for (const p of pieces) (d[p.sectionKey!] ??= []).push(p);
      return d;
    };
    const ms: MapSettings = { kerfMm: settings.kerfMm, endAllowanceMm: settings.endAllowanceMm, minOffcutMm: settings.minOffcutMm, scrapLimitPct: 100, ownOrderId: orderId };
    const info = await markInfos(tx, orderId, input.uploadId);
    let n = existing.reduce((m, j) => Math.max(m, Number(j.jobNo.split('-').pop()) || 0), 0);
    const jobNo = () => `J-${orderId}-${++n}`;
    const label = (k: string) => input.sections[k]?.label ?? k;

    const saveJob = async (src: { type: 'STOCK' | 'RECEIPT'; id: number; ref: string; location: string | null }, m: LotMapping) => {
      for (const p of m.patterns) {
        const lens = p.cuts.map((c) => c.lengthMm);
        const lines = p.takes.filter((t) => t.orderId === orderId);
        if (lines.length === 0) continue;
        await tx.productionJob.create({
          data: {
            orderId,
            jobNo: jobNo(),
            sourceType: src.type,
            sourceId: src.id,
            sourceRef: src.ref,
            sectionKey: m.sectionKey,
            sectionLabel: label(m.sectionKey),
            barLengthMm: m.measuredLengthMm,
            bars: p.bars,
            pattern: lens as unknown as Prisma.InputJsonValue,
            cutsPerBar: cutsPerBar(m.measuredLengthMm, lens, settings.kerfMm, settings.endAllowanceMm),
            remnantMm: p.remnantMm,
            scrapMm: p.scrapMm,
            cutMethod: cutStep(m.sectionKey).label,
            location: src.location,
            createdByName: user.name,
            lines: {
              create: lines.map((t) => {
                const mi = info.get(`${t.markNo}|${t.lengthMm}`);
                return {
                  markNo: t.markNo,
                  drawingNo: mi?.drawingNo ?? null,
                  drawingRev: mi?.drawingRev ?? null,
                  drawingMark: mi?.drawingMark ?? null,
                  memberName: mi?.description ?? null,
                  lengthMm: t.lengthMm,
                  piecesPlanned: t.qty,
                  steps: (mi?.steps ?? [cutStep(m.sectionKey)]) as unknown as Prisma.InputJsonValue,
                  holdReason: mi?.hold ?? null,
                };
              }),
            },
          },
        });
      }
    };

    // 1. Store stock (offcuts first, then spare bars, longest first). Stock kept for another order's indent is skipped.
    const keys = Object.keys(demand);
    const stock = keys.length
      ? await tx.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, notToCut: null, sectionKey: { in: keys }, id: { notIn: await (await import('@/modules/satya/server/assign')).heldStockIds(tx) } }, orderBy: [{ kind: 'desc' }, { lengthMm: 'desc' }, { id: 'asc' }] })
      : [];
    // Bars already reserved (this order's kept jobs and every other order's jobs) are not free.
    const pendingStockBars = new Map<number, number>();
    const reservedElsewhere = await tx.productionJob.findMany({ where: { sourceType: 'STOCK', orderId: { not: orderId } }, select: { sourceId: true, bars: true, barsPulled: true } });
    for (const j of [...keep, ...reservedElsewhere]) if (j.sourceId) pendingStockBars.set(j.sourceId, (pendingStockBars.get(j.sourceId) ?? 0) + j.bars - j.barsPulled);
    const keptStockBars = (sec: string, len: number) => keep.filter((j) => j.sourceType === 'STOCK' && j.sectionKey === sec && j.barLengthMm === len).reduce((a, j) => a + j.bars, 0);
    // When the order's indent already decided its store-stock reuse (Rev 4 / Satya mapping), only that
    // stock is used, for the piece length decided. Otherwise any free stock of the section.
    const ind = await tx.rmIndent.findFirst({ where: { orderId, status: { not: 'CANCELLED' }, kind: 'PRIMARY' }, orderBy: { id: 'desc' }, select: { indentNo: true, plan: true, status: true } });
    const uses = ((ind?.plan as { stock?: { sectionKey: string; lengthMm: number; barsUsed: number; forLengthMm?: number | null }[] } | null)?.stock ?? []).filter((u) => u.barsUsed > 0);
    const candidates: { s: (typeof stock)[number]; nos: number; forLen: number | null; why: string }[] = [];
    if (uses.length) {
      const left = new Map(stock.map((s) => [s.id, s.qty - (pendingStockBars.get(s.id) ?? 0)]));
      const already = new Map<string, number>();
      for (const u of uses) {
        const k = `${u.sectionKey}|${u.lengthMm}`;
        if (!already.has(k)) already.set(k, keptStockBars(u.sectionKey, u.lengthMm));
        const covered = Math.min(u.barsUsed, already.get(k)!);
        already.set(k, already.get(k)! - covered);
        let need = u.barsUsed - covered;
        if (need <= 0) continue;
        // Puja 09-12-2026: never a row reserved to another order (IND-<other>-…).
        for (const s of stock.filter((x) => x.sectionKey === u.sectionKey && x.lengthMm === u.lengthMm && !reservedToOther(x.reservedIndentNo, orderId))) {
          const n = Math.min(need, left.get(s.id) ?? 0);
          if (n <= 0) continue;
          left.set(s.id, left.get(s.id)! - n);
          need -= n;
          candidates.push({ s, nos: n, forLen: u.forLengthMm ?? s.forPieceLengthMm ?? null, why: `as decided in ${ind!.indentNo}` });
          if (need <= 0) break;
        }
      }
      // Stock reserved to this order's indent after it was made (e.g. Rev 4 additions).
      const inUse = new Set(candidates.map((c) => c.s.id));
      for (const s of stock) {
        if (inUse.has(s.id) || !s.reservedIndentNo?.startsWith(`IND-${orderId}-`)) continue;
        const nos = s.qty - (pendingStockBars.get(s.id) ?? 0);
        if (nos > 0) candidates.push({ s, nos, forLen: s.forPieceLengthMm, why: `reserved to ${s.reservedIndentNo}` });
      }
    } else {
      // Stock mapped to this order by hand (lot plan, e.g. LCC 30-11): only that stock is used, so the
      // plan does not take free stock proposed for other orders.
      const mine = stock.some((s) => s.reservedIndentNo?.startsWith(`IND-${orderId}-`));
      for (const s of stock) {
        if (s.reservedIndentNo && !s.reservedIndentNo.startsWith(`IND-${orderId}-`)) continue;
        if (mine && !s.reservedIndentNo) continue;
        candidates.push({ s, nos: s.qty - (pendingStockBars.get(s.id) ?? 0), forLen: s.forPieceLengthMm, why: 'free store stock' });
      }
    }
    let fromStock = 0;
    for (const { s, nos, forLen, why } of candidates) {
      if (nos <= 0 || !demand[s.sectionKey]?.length) continue;
      const all = demand[s.sectionKey];
      const want = forLen ? all.filter((p) => p.lengthMm === forLen) : all;
      const rest = forLen ? all.filter((p) => p.lengthMm !== forLen) : [];
      if (!want.length) continue;
      const lot: MapLotInput = { id: s.id, sectionKey: s.sectionKey, sectionLabel: label(s.sectionKey), orderedLengthMm: s.lengthMm, measuredLengthMm: s.lengthMm, nos, kgPerM: input.sections[s.sectionKey]?.kgPerM ?? null, plannedCuts: null, ratePerKg: null, overrideDecision: 'ACCEPTED' };
      // Pieces already cut to the wanted length (e.g. 1737 from UPCL bracing bars) need no trim or kerf.
      const preCut = !!forLen && s.lengthMm >= forLen && s.lengthMm < forLen * 2;
      const r = mapLots([lot], { [s.sectionKey]: want }, preCut ? { ...ms, endAllowanceMm: 0, kerfMm: 0 } : ms);
      const m = r.lots[0];
      if (!m.patterns.length) continue;
      await saveJob({ type: 'STOCK', id: s.id, ref: `Store stock #${s.id} ${s.kind === 'FULL' ? 'bar' : 'offcut'} ${s.lengthMm} mm × ${nos} (${why})`, location: s.location }, m);
      fromStock += m.piecesGot;
      demand[s.sectionKey] = [...r.shortfall.filter((p) => p.sectionKey === s.sectionKey), ...rest];
    }

    // 2. Accepted receipt lots (as decided by the receipt mapping), on what stock left over.
    const lots = await tx.rmReceiptLot.findMany({ where: lotWhere, include: { receipt: { select: { receiptNo: true } } }, orderBy: { id: 'asc' } });
    const usedLotBars = new Map<number, number>();
    for (const j of keep) if (j.sourceType === 'RECEIPT' && j.sourceId) usedLotBars.set(j.sourceId, (usedLotBars.get(j.sourceId) ?? 0) + j.bars);
    const free = lots.map((l) => ({ ...l, nos: Math.min(l.nos, myBars.get(l.id) ?? 0) - (usedLotBars.get(l.id) ?? 0) })).filter((l) => l.nos > 0);
    let fromReceipts = 0;
    if (free.length) {
      const inputs = (await lotInputs(tx, orderId, input, free)).map((l) => ({ ...l, overrideDecision: free.find((x) => x.id === l.id)!.decision as MapLotInput['overrideDecision'] }));
      const r = mapLots(inputs, demand, { ...ms, scrapLimitPct: settings.replanScrapLimitPct });
      for (const m of r.lots) {
        const l = free.find((x) => x.id === m.lotId)!;
        await saveJob({ type: 'RECEIPT', id: l.id, ref: `GRN ${l.receipt.receiptNo} lot ${l.measuredLengthMm} mm x ${l.nos}`, location: null }, m);
        fromReceipts += m.patterns.reduce((a, p) => a + p.takes.filter((t) => t.orderId === orderId).reduce((b, t) => b + t.qty, 0), 0);
      }
      demand = regroup(r.shortfall.filter((p) => p.orderId === orderId));
    }

    // 3. What is left comes from new RM: pending lines, held until the material is in.
    // Puja 19-12-2026 ("cutting plan m new indents ko ghusane wala logic built in kro"): the pieces go on the ISSUED indent's
    // bars – one job per indent bar pattern (bar length, cuts per bar, bars) – so the cutting plan shows the indent's
    // lengths (common 6–7 m bars too) before the material arrives. Pieces no indent bar holds stay on the section job.
    let pendingNew = 0;
    const indentPatterns = ind?.status === 'ISSUED' ? newRmPatterns(ind.plan) : [];
    for (const [key, all] of Object.entries(demand)) {
      const fit = fitOnIndentBars(all.filter((p) => p.qty > 0), indentPatterns.filter((p) => p.sectionKey === key));
      for (const b of fit.jobs) {
        pendingNew += b.lines.reduce((a, t) => a + t.qty, 0);
        await tx.productionJob.create({
          data: {
            orderId,
            jobNo: jobNo(),
            sourceType: 'NEW_RM',
            sourceRef: `New RM – ${ind!.indentNo} bar ${b.barLengthMm} mm × ${b.bars}`,
            sectionKey: key,
            sectionLabel: label(key),
            barLengthMm: b.barLengthMm,
            bars: b.bars,
            pattern: b.pattern as unknown as Prisma.InputJsonValue,
            cutsPerBar: cutsPerBar(b.barLengthMm, b.pattern, settings.kerfMm, settings.endAllowanceMm),
            remnantMm: b.offcutMm,
            cutMethod: cutStep(key).label,
            holdReason: 'Material to come (new RM)',
            createdByName: user.name,
            lines: {
              create: b.lines.map((t) => {
                const mi = info.get(`${t.markNo}|${t.lengthMm}`);
                return {
                  markNo: t.markNo,
                  drawingNo: mi?.drawingNo ?? null,
                  drawingRev: mi?.drawingRev ?? null,
                  drawingMark: mi?.drawingMark ?? null,
                  memberName: mi?.description ?? null,
                  lengthMm: t.lengthMm,
                  piecesPlanned: t.qty,
                  steps: (mi?.steps ?? [cutStep(key)]) as unknown as Prisma.InputJsonValue,
                  holdReason: mi?.hold ?? null,
                };
              }),
            },
          },
        });
      }
      const lines = fit.rest;
      if (!lines.length) continue;
      pendingNew += lines.reduce((a, p) => a + p.qty, 0);
      await tx.productionJob.create({
        data: {
          orderId,
          jobNo: jobNo(),
          sourceType: 'NEW_RM',
          sourceRef: 'New RM (indent / supplementary indent)',
          sectionKey: key,
          sectionLabel: label(key),
          cutMethod: cutStep(key).label,
          holdReason: 'Material to come (new RM)',
          createdByName: user.name,
          lines: {
            create: lines.map((t) => {
              const mi = info.get(`${t.markNo}|${t.lengthMm}`);
              return {
                markNo: t.markNo,
                drawingNo: mi?.drawingNo ?? null,
                drawingRev: mi?.drawingRev ?? null,
                drawingMark: mi?.drawingMark ?? null,
                memberName: mi?.description ?? null,
                lengthMm: t.lengthMm,
                piecesPlanned: t.qty,
                steps: (mi?.steps ?? [cutStep(key)]) as unknown as Prisma.InputJsonValue,
                holdReason: mi?.hold ?? null,
              };
            }),
          },
        },
      });
    }
    await audit(tx, user, 'production_jobs', orderId, 'PLAN GENERATED', `${existing.length} job(s), ${keep.length} kept (booked)`, { fromStock, fromReceipts, pendingNewRm: pendingNew, ...(suppliedPcs ? { suppliedNotPlanned: suppliedPcs } : {}) });
    return { fromStock, fromReceipts, pendingNewRm: pendingNew, kept: keep.length, suppliedPcs };
  }, PLAN_TX);
}

async function machineRates(): Promise<MachineRate[]> {
  const m = await prisma.machine.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
  return m.map((x) => ({ code: x.code, operation: x.operation, ratePerHour: x.ratePerHour.toNumber(), units: x.units }));
}

const statusOf = (hold: string | null, planned: number, done: number, anyWork: boolean): JobStatus => (hold ? 'ON_HOLD' : planned > 0 && done >= planned ? 'DONE' : anyWork ? 'IN_PROGRESS' : 'NOT_STARTED');

/** Plan with done / pending per job line, summary bar and the marks waiting for drawing detail. */
export async function orderProductionPlan(orderId: number): Promise<ProductionPlanView> {
  const [order, jobs, machines] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } }),
    prisma.productionJob.findMany({ where: { orderId }, orderBy: { id: 'asc' }, include: { lines: { orderBy: { id: 'asc' }, include: { bookings: { orderBy: { id: 'asc' } } } } } }),
    machineRates(),
  ]);
  if (!order) throw new UserError('Order not found.');
  const codes = await activeCodesFor([orderId]);
  const parts = await partIndexFor([orderId]);
  const nabl = await nablOpenLots(prisma, {
    stockIds: jobs.filter((j) => j.sourceType === 'STOCK' && j.sourceId).map((j) => j.sourceId!),
    rmLotIds: jobs.filter((j) => j.sourceType === 'RECEIPT' && j.sourceId).map((j) => j.sourceId!),
  });
  const views: JobView[] = jobs.map((j) => {
    const perBar = Array.isArray(j.pattern) ? (j.pattern as number[]).length : 0;
    const lines: JobLineView[] = j.lines.map((l) => {
      const steps = (l.steps as unknown as JobStep[]) ?? [];
      const done: Record<string, number> = {};
      let cut = 0;
      for (const b of l.bookings) {
        cut += b.piecesCut;
        for (const [k, v] of Object.entries((b.stepsDone as Record<string, number>) ?? {})) done[k] = (done[k] ?? 0) + Number(v || 0);
      }
      const sp: StepProgress[] = steps.map((s) => {
        const planned = s.key === 'CUT' ? l.piecesPlanned : s.perPiece * l.piecesPlanned;
        const units = s.key === 'CUT' ? (perBar ? Math.round((l.piecesPlanned / perBar) * j.cutsPerBar) : l.piecesPlanned) : planned;
        const mf = machineFor(s.op, units, machines);
        return { ...s, planned, done: s.key === 'CUT' ? cut : (done[s.key] ?? 0), machineCode: mf.code, hours: mf.hours };
      });
      const total = sp.reduce((a, s) => a + s.planned, 0);
      const did = sp.reduce((a, s) => a + Math.min(s.done, s.planned), 0);
      const last = l.bookings.at(-1);
      const hold = l.holdReason ?? (j.sourceType === 'NEW_RM' ? j.holdReason : null);
      return {
        id: l.id,
        markNo: l.markNo,
        partNo: partFor(parts, orderId, l.markNo)?.partNo ?? null,
        drawingNo: l.drawingNo,
        drawingRev: l.drawingRev,
        drawingMark: l.drawingMark,
        memberName: l.memberName,
        lengthMm: l.lengthMm,
        piecesPlanned: l.piecesPlanned,
        piecesCut: cut,
        steps: sp,
        holdReason: hold,
        status: statusOf(hold, total, did, l.bookings.length > 0),
        lastUpdate: last ? { date: day(last.entryDate), shift: last.shift, by: last.bookedByName } : null,
        partCode: ((c) => (c ? `${c.code}${c.status === 'CONFIRMED' ? '' : ' (suggested)'}` : null))(codes.get(refId(orderId, l.markNo, l.lengthMm))),
      };
    });
    const piecesCut = lines.reduce((a, l) => a + l.piecesCut, 0);
    const piecesPlanned = lines.reduce((a, l) => a + l.piecesPlanned, 0);
    const cutsPlanned = j.bars * j.cutsPerBar;
    const statuses = lines.map((l) => l.status);
    const status: JobStatus = statuses.every((s) => s === 'DONE') && lines.length ? 'DONE' : statuses.some((s) => s === 'IN_PROGRESS' || s === 'DONE') ? 'IN_PROGRESS' : statuses.some((s) => s === 'ON_HOLD') ? 'ON_HOLD' : 'NOT_STARTED';
    return {
      id: j.id,
      jobNo: j.jobNo,
      sourceType: j.sourceType as JobView['sourceType'],
      sourceRef: j.sourceRef,
      nablFlag: !!j.sourceId && ((j.sourceType === 'STOCK' && nabl.stock.has(j.sourceId)) || (j.sourceType === 'RECEIPT' && nabl.rmLots.has(j.sourceId))),
      sectionKey: j.sectionKey,
      sectionLabel: j.sectionLabel,
      barLengthMm: j.barLengthMm,
      bars: j.bars,
      barsPulled: j.barsPulled,
      pattern: (j.pattern as number[] | null) ?? [],
      cutsPerBar: j.cutsPerBar,
      cutsPlanned,
      cutsDone: piecesPlanned ? Math.min(cutsPlanned, Math.round((piecesCut / piecesPlanned) * cutsPlanned)) : 0,
      remnantMm: j.remnantMm,
      scrapMm: j.scrapMm,
      cutMethod: j.cutMethod,
      location: j.location,
      plannedDate: j.plannedDate ? day(j.plannedDate) : null,
      shift: j.shift,
      holdReason: j.holdReason,
      status,
      lines,
    };
  });
  const allLines = views.flatMap((v) => v.lines.map((l) => ({ ...l, job: v })));
  const holes = new Map<string, { label: string; planned: number; done: number }>();
  const hours = new Map<string, { op: string; machineCode: string | null; hours: number }>();
  for (const l of allLines)
    for (const s of l.steps) {
      if (s.key.startsWith('HOLE_')) {
        const h = holes.get(s.key) ?? { label: s.label, planned: 0, done: 0 };
        h.planned += s.planned;
        h.done += s.done;
        holes.set(s.key, h);
      }
      if (s.hours) {
        const k = `${s.op}|${s.machineCode}`;
        const h = hours.get(k) ?? { op: s.op, machineCode: s.machineCode, hours: 0 };
        h.hours = Math.round((h.hours + s.hours) * 100) / 100;
        hours.set(k, h);
      }
    }
  const stockJobs = views.filter((v) => v.sourceType === 'STOCK');
  const summary: PlanSummary = {
    piecesTotal: allLines.reduce((a, l) => a + l.piecesPlanned, 0),
    piecesDone: allLines.reduce((a, l) => a + Math.min(l.piecesCut, l.piecesPlanned), 0),
    cutsTotal: views.reduce((a, v) => a + v.cutsPlanned, 0),
    cutsDone: views.reduce((a, v) => a + v.cutsDone, 0),
    holes: [...holes.values()],
    stockLines: {
      fullyUsed: stockJobs.filter((j) => j.barsPulled >= j.bars).length,
      partlyUsed: stockJobs.filter((j) => j.barsPulled > 0 && j.barsPulled < j.bars).length,
      notPulled: stockJobs.filter((j) => j.barsPulled === 0).length,
    },
    piecesFromStock: stockJobs.reduce((a, j) => a + j.lines.reduce((b, l) => b + l.piecesPlanned, 0), 0),
    piecesFromReceipts: views.filter((v) => v.sourceType === 'RECEIPT').reduce((a, j) => a + j.lines.reduce((b, l) => b + l.piecesPlanned, 0), 0),
    piecesPendingNewRm: views.filter((v) => v.sourceType === 'NEW_RM').reduce((a, j) => a + j.lines.reduce((b, l) => b + l.piecesPlanned - l.piecesCut, 0), 0),
    machineHours: [...hours.values()],
    marksOnHold: new Set(allLines.filter((l) => l.holdReason && l.job.sourceType !== 'NEW_RM').map((l) => l.markNo)).size,
  };
  // Marks held for drawing detail (one row per mark) with the drawing id for the editor.
  const held = new Map<string, ProductionPlanView['heldMarks'][number]>();
  const heldLines = allLines.filter((l) => l.holdReason && /Drawing/.test(l.holdReason));
  const dnos = [...new Set(heldLines.map((l) => l.drawingNo).filter((x): x is string => !!x))];
  const dwg = dnos.length ? await prisma.approvedDrawing.findMany({ where: { drawingNo: { in: dnos }, status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } }) : [];
  for (const l of heldLines) {
    const k = `${l.drawingNo}|${l.drawingMark}`;
    if (!held.has(k)) held.set(k, { markNo: l.markNo, drawingNo: l.drawingNo, drawingMark: l.drawingMark, drawingId: dwg.find((d) => d.drawingNo === l.drawingNo)?.id ?? null, reason: l.holdReason! });
  }
  const first = jobs[0];
  // Coverage of every BOM item by reserved bars, and the material with no planned job (not to be cut).
  const input = await loadPlanningInput(prisma, orderId).catch(() => null);
  const coverage: ProductionPlanView['coverage'] = [];
  if (input) {
    const cov = new Map<string, { pcs: number; refs: Set<string> }>();
    for (const j of views)
      if (j.sourceType !== 'NEW_RM')
        for (const l of j.lines) {
          const k = `${l.markNo}|${l.lengthMm}`;
          const c = cov.get(k) ?? { pcs: 0, refs: new Set<string>() };
          c.pcs += l.piecesPlanned;
          c.refs.add(`${j.jobNo} (${j.sourceType === 'STOCK' ? 'stock' : 'lot'} ${j.barLengthMm} mm)`);
          cov.set(k, c);
        }
    for (const p of input.pieces) {
      const c = cov.get(`${p.markNo}|${p.lengthMm}`);
      const covered = Math.min(p.qty, c?.pcs ?? 0);
      if (c) c.pcs -= covered;
      coverage.push({ markNo: p.markNo, sectionLabel: input.sections[p.sectionKey]?.label ?? p.sectionKey, lengthMm: p.lengthMm, required: p.qty, covered, balance: p.qty - covered, refs: [...(c?.refs ?? [])].join(', ') });
    }
  }
  const keys = [...new Set([...jobs.map((j) => j.sectionKey), ...(input?.pieces.map((p) => p.sectionKey) ?? [])])];
  const notToBeCut = keys.length ? await notToBeCutList(keys) : [];
  const cards = await prisma.productionCard.findMany({ where: { job: { orderId } }, orderBy: { id: 'desc' }, include: { job: { select: { jobNo: true } } } });
  const drawings = await generatedDrawingLinks(orderId);
  return {
    orderId,
    poNumber: order.poNumber,
    generatedAt: first ? first.createdAt.toISOString() : null,
    generatedBy: first?.createdByName ?? null,
    jobs: views,
    summary,
    heldMarks: [...held.values()],
    coverage,
    notToBeCut,
    cards: cards.map((c) => ({
      id: c.id,
      cardNo: c.cardNo,
      jobId: c.jobId,
      jobNo: c.job.jobNo,
      bars: c.bars,
      status: c.status as 'IN_PROGRESS' | 'CLOSED',
      machineCode: c.machineCode,
      startedBy: c.startedByName,
      startedAt: c.startedAt.toISOString(),
      closedAt: c.closedAt?.toISOString() ?? null,
      closeNote: c.closeNote,
      combinedNo: c.combinedNo,
    })),
    drawings,
  };
}

const int = (v: unknown, label: string, max = 1_000_000) => {
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new UserError(`${label} must be a whole number from 0 to ${max}.`);
  return n;
};

/**
 * Factory booking against a job line: pieces cut, step units done, bars pulled from store,
 * remnants returned. Updates the store stock and feeds the production entries (order stage).
 */
export async function bookJobLine(lineId: number, i: Input, user: AuthUser) {
  // In-house / contractor labour (user 05-12-2026).
  const labour = await resolveLabour(parseLabour(i as Record<string, unknown>));
  return prisma.$transaction(async (tx) => {
    const line = await tx.productionJobLine.findUnique({ where: { id: lineId }, include: { job: true, bookings: true } });
    if (!line) throw new UserError('Job line not found.');
    await lockOrder(tx, line.job.orderId);
    const hold = line.holdReason ?? (line.job.sourceType === 'NEW_RM' ? line.job.holdReason : null);
    if (hold) throw new UserError(`This line is on hold: ${hold}.`);
    // Booking is done against a started job card of this job (Puja 28-11-2026).
    const cardId = Number(i.cardId) || 0;
    const card = cardId ? await tx.productionCard.findUnique({ where: { id: cardId } }) : await tx.productionCard.findFirst({ where: { jobId: line.jobId, status: 'IN_PROGRESS' }, orderBy: { id: 'asc' } });
    if (!card || card.jobId !== line.jobId) throw new UserError('Start production (job card) for this job first; bookings are made against the job card.');
    if (card.status !== 'IN_PROGRESS') throw new UserError(`Job card ${card.cardNo} is closed.`);
    const date = String(i.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Date is required.');
    const shift = ['A', 'B', 'C'].includes(String(i.shift)) ? String(i.shift) : 'A';
    const steps = (line.steps as unknown as JobStep[]) ?? [];
    const doneBefore: Record<string, number> = {};
    let cutBefore = 0;
    for (const b of line.bookings) {
      cutBefore += b.piecesCut;
      for (const [k, v] of Object.entries((b.stepsDone as Record<string, number>) ?? {})) doneBefore[k] = (doneBefore[k] ?? 0) + Number(v || 0);
    }
    const piecesCut = int(i.piecesCut, 'Pieces cut');
    if (cutBefore + piecesCut > line.piecesPlanned) throw new UserError(`Only ${line.piecesPlanned - cutBefore} piece(s) are still to cut on this line.`);
    const stepsIn = (i.stepsDone && typeof i.stepsDone === 'object' ? i.stepsDone : {}) as Record<string, unknown>;
    const stepsDone: Record<string, number> = {};
    for (const s of steps) {
      if (s.key === 'CUT') continue;
      const v = int(stepsIn[s.key], s.label);
      if (!v) continue;
      const max = s.perPiece * line.piecesPlanned - (doneBefore[s.key] ?? 0);
      if (v > max) throw new UserError(`${s.label}: only ${max} still pending.`);
      stepsDone[s.key] = v;
    }
    const barsPulled = int(i.barsPulled, 'Bars pulled');
    const remnantsReturned = int(i.remnantsReturned, 'Remnants returned');
    if (!piecesCut && !Object.keys(stepsDone).length && !barsPulled && !remnantsReturned) throw new UserError('Nothing to book.');
    if (barsPulled) {
      if (line.job.barsPulled + barsPulled > line.job.bars) throw new UserError(`Only ${line.job.bars - line.job.barsPulled} bar(s) left to pull on job ${line.job.jobNo}.`);
      if (line.job.sourceType === 'STOCK' && line.job.sourceId) {
        const st = await tx.rmStoreStock.findUnique({ where: { id: line.job.sourceId } });
        if (!st || st.qty < barsPulled) throw new UserError(`Store stock #${line.job.sourceId} has only ${st?.qty ?? 0} bar(s).`);
        await tx.rmStoreStock.update({ where: { id: st.id }, data: { qty: st.qty - barsPulled, active: st.qty - barsPulled > 0, updatedByName: user.name } });
        await audit(tx, user, 'rm_store_stock', st.id, 'qty (pulled for production)', st.qty, `${st.qty - barsPulled} (job ${line.job.jobNo})`);
      }
      await tx.productionJob.update({ where: { id: line.jobId }, data: { barsPulled: { increment: barsPulled } } });
    }
    if (remnantsReturned && (await isSquareSection(tx, line.job.sectionKey))) {
      // Square bar remnants of any length go to the keyway bin (G.M. Dalui), never scrap (Puja 01-12-2026).
      await addToBin(tx, { sectionKey: line.job.sectionKey, lengthMm: line.job.remnantMm || null, pieces: remnantsReturned, source: 'JOB_REMNANT', ref: `Job ${line.job.jobNo}` }, user);
    } else if (remnantsReturned) {
      const settings = await getPlanSettings();
      if (line.job.remnantMm < settings.minOffcutMm) throw new UserError(`This job's remnant (${line.job.remnantMm} mm) is below ${settings.minOffcutMm} mm: it is scrap, not returned to store.`);
      const st = await tx.rmStoreStock.create({
        data: { section: line.job.sectionLabel ?? line.job.sectionKey, sectionKey: line.job.sectionKey, lengthMm: line.job.remnantMm, qty: remnantsReturned, kind: 'OFFCUT', note: `Remnant of job ${line.job.jobNo}`, createdByName: user.name },
      });
      await audit(tx, user, 'rm_store_stock', st.id, 'ALL_FIELDS', 'NONE (New Record)', { remnantOf: line.job.jobNo, lengthMm: line.job.remnantMm, qty: remnantsReturned });
    }
    const b = await tx.productionJobBooking.create({
      data: { jobLineId: lineId, cardId: card.id, entryDate: new Date(`${date}T00:00:00Z`), shift, piecesCut, stepsDone, barsPulled, remnantsReturned, remarks: String(i.remarks ?? '').slice(0, 500) || null, bookedByName: user.name },
    });
    // Feed the machine-wise production entries (order stage and progress use them).
    const machines = await tx.machine.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
    const entry = async (op: string, pieces: number) => {
      const m = machines.find((x) => x.operation === op);
      if (!m || pieces <= 0) return;
      await tx.productionEntry.create({ data: { orderId: line.job.orderId, entryDate: new Date(`${date}T00:00:00Z`), shift, machineId: m.id, operation: op, markNo: line.markNo, pieces, labourBy: labour.labourBy, contractorPartyId: labour.contractorPartyId, remarks: `Job ${line.job.jobNo}`, createdById: user.id, createdByName: user.name } });
    };
    if (piecesCut) await entry(cutStep(line.job.sectionKey).op, piecesCut);
    for (const s of steps) if (stepsDone[s.key] && s.perPiece > 0) await entry(s.op, Math.floor(stepsDone[s.key] / s.perPiece));
    await audit(tx, user, 'production_job_bookings', b.id, 'ALL_FIELDS', 'NONE (New Record)', { job: line.job.jobNo, mark: line.markNo, piecesCut, stepsDone, barsPulled, remnantsReturned });
    return { id: b.id };
  });
}

/** Planned date / shift of a job. */
export async function scheduleJob(jobId: number, i: Input, user: AuthUser) {
  const job = await prisma.productionJob.findUnique({ where: { id: jobId } });
  if (!job) throw new UserError('Job not found.');
  const d = String(i.plannedDate ?? '').trim();
  if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new UserError('Planned date must be a date.');
  const shift = ['A', 'B', 'C'].includes(String(i.shift)) ? String(i.shift) : null;
  await prisma.$transaction(async (tx) => {
    await tx.productionJob.update({ where: { id: jobId }, data: { plannedDate: d ? new Date(`${d}T00:00:00Z`) : null, shift } });
    await audit(tx, user, 'production_jobs', jobId, 'planned date / shift', `${job.plannedDate ? day(job.plannedDate) : '–'} ${job.shift ?? ''}`, `${d || '–'} ${shift ?? ''}`);
  });
  return { id: jobId };
}

/**
 * Operations of one drawing mark, read from the approved drawing (replaces that mark's features).
 * The steps of every job line of that drawing mark on this order are updated right away; lines
 * with work already booked keep their steps and are flagged for review.
 */
export async function setMarkOperations(orderId: number, drawingId: number, drawingMark: string, features: FeatureInput[], user: AuthUser) {
  const mark = drawingMark.trim().toUpperCase();
  if (!mark) throw new UserError('Mark is required.');
  const drawing = await prisma.approvedDrawing.findUnique({ where: { id: drawingId }, select: { id: true, drawingNo: true, revision: true } });
  if (!drawing) throw new UserError('Drawing not found.');
  const rows = features.slice(0, 50).map((f, i) => {
    const kind = String(f.kind ?? '').toUpperCase();
    if (!(FEATURE_KINDS as readonly string[]).includes(kind)) throw new UserError(`Row ${i + 1}: choose the operation.`);
    const count = f.count === null || f.count === undefined || String(f.count) === '' ? null : Number(f.count);
    if (count !== null && !(Number.isInteger(count) && count > 0 && count < 1000)) throw new UserError(`Row ${i + 1}: count must be a whole number.`);
    const dia = f.diaMm === null || f.diaMm === undefined || String(f.diaMm) === '' ? null : Number(f.diaMm);
    if (kind === 'HOLE' && !(dia && dia > 0 && dia < 200)) throw new UserError(`Row ${i + 1}: hole diameter (mm) is required.`);
    if (kind !== 'NONE' && kind !== 'MARKING' && count === null) throw new UserError(`Row ${i + 1}: give the count per piece from the drawing.`);
    const angle = f.bendAngle === null || f.bendAngle === undefined || String(f.bendAngle) === '' ? null : Number(f.bendAngle);
    return { kind, count, diaMm: dia, bendAngle: angle, note: String(f.note ?? '').slice(0, 300) || null };
  });
  if (rows.length === 0) throw new UserError('Add at least one operation (or "No other operation" when the drawing shows cutting only).');
  if (rows.some((r) => r.kind === 'NONE') && rows.length > 1) throw new UserError('"No other operation" cannot be combined with other operations.');
  return prisma.$transaction(async (tx) => {
    const before = await tx.drawingFeature.findMany({ where: { drawingId, markNo: mark } });
    await tx.drawingFeature.deleteMany({ where: { drawingId, markNo: mark } });
    for (const r of rows) await tx.drawingFeature.create({ data: { drawingId, markNo: mark, kind: r.kind, count: r.count, diaMm: r.diaMm, bendAngle: r.bendAngle, note: r.note, source: 'DRAWING', createdByName: user.name } });
    await audit(tx, user, 'drawing_features', drawingId, `operations of ${drawing.drawingNo} rev ${drawing.revision} mark ${mark}`, before.map((b) => ({ kind: b.kind, count: b.count, dia: b.diaMm?.toString() ?? null })), rows);
    // Refresh the job lines of this drawing mark on the order.
    const lines = await tx.productionJobLine.findMany({ where: { job: { orderId }, drawingNo: drawing.drawingNo, drawingMark: mark }, include: { job: true, _count: { select: { bookings: true } } } });
    let updated = 0;
    for (const l of lines) {
      const ms = stepsFromFeatures(l.job.sectionKey, true, rows.map((r) => ({ ...r, positions: null })));
      const keepHold = l.holdReason && /Section mismatch/.test(l.holdReason) ? l.holdReason : null;
      const hold = keepHold ?? (l._count.bookings > 0 ? 'Drawing operations changed after work was booked – review' : ms.hold);
      await tx.productionJobLine.update({ where: { id: l.id }, data: { steps: ms.steps as unknown as Prisma.InputJsonValue, holdReason: hold } });
      updated++;
    }
    return { updated };
  });
}

/** Release a "review" hold (Admin) after checking pieces booked on an older drawing revision. */
export async function releaseLineHold(lineId: number, remark: string, user: AuthUser) {
  const l = await prisma.productionJobLine.findUnique({ where: { id: lineId } });
  if (!l) throw new UserError('Job line not found.');
  if (!l.holdReason || /Drawing detail missing|Drawing missing|Section mismatch/.test(l.holdReason)) throw new UserError('This hold clears itself when the drawing data / section is fixed.');
  if (!remark.trim()) throw new UserError('Give a remark.');
  await prisma.$transaction(async (tx) => {
    await tx.productionJobLine.update({ where: { id: lineId }, data: { holdReason: null } });
    await audit(tx, user, 'production_job_lines', lineId, 'hold released', l.holdReason, remark.trim().slice(0, 500));
  });
  return { id: lineId };
}

// ------------------------------------------------------------- reservations, start production, job cards

/** Bars of a job already taken by job cards: open cards hold all their bars, closed ones what was pulled. */
function barsInCards(cards: { status: string; bars: number; bookings: { barsPulled: number }[] }[]) {
  return cards.reduce((a, c) => a + (c.status === 'IN_PROGRESS' ? c.bars : Math.min(c.bars, c.bookings.reduce((b, x) => b + x.barsPulled, 0))), 0);
}

/** Store stock and received bars with no planned job: they stay in store, "Not to be cut". */
export async function notToBeCutList(sectionKeys?: string[]): Promise<NotToBeCut[]> {
  const where = sectionKeys ? { sectionKey: { in: sectionKeys } } : {};
  const [stock, stockJobs, lots, lotJobs] = await Promise.all([
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, ...where }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }] }),
    prisma.productionJob.findMany({ where: { sourceType: 'STOCK', ...where }, select: { sourceId: true, bars: true, barsPulled: true } }),
    prisma.rmReceiptLot.findMany({ where: { decision: { in: [...USABLE_DECISIONS] }, receipt: { order: { cancelStatus: null } }, ...where }, include: { receipt: { select: { receiptNo: true, order: { select: { poNumber: true } } } } } }),
    prisma.productionJob.findMany({ where: { sourceType: 'RECEIPT', ...where }, select: { sourceId: true, bars: true } }),
  ]);
  const out: NotToBeCut[] = [];
  // Rule 227: bars used up by an inspection backfill are gone (cut for pieces inspected before).
  const usedUp = await consumedBars(lots.map((l) => l.id));
  for (const s of stock) {
    const reserved = stockJobs.filter((j) => j.sourceId === s.id).reduce((a, j) => a + j.bars - j.barsPulled, 0);
    if (s.qty - reserved > 0) out.push({ source: `Store stock #${s.id}`, sectionKey: s.sectionKey, section: s.section, lengthMm: s.lengthMm, nos: s.qty - reserved, location: s.location, reason: s.notToCut ?? 'No planned job' });
  }
  for (const l of lots) {
    const reserved = lotJobs.filter((j) => j.sourceId === l.id).reduce((a, j) => a + j.bars, 0) + consumedOf(usedUp, l.id);
    if (l.nos - reserved > 0) out.push({ source: `GRN ${l.receipt.receiptNo} (PO ${l.receipt.order.poNumber})`, sectionKey: l.sectionKey, section: l.sectionLabel ?? l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.nos - reserved, location: null, reason: 'No planned job' });
  }
  return out;
}

/** Sections and bar lengths the factory can start: only bars reserved in the plan of open orders. */
export async function startOptions(): Promise<StartOption[]> {
  const jobs = await prisma.productionJob.findMany({
    where: { sourceType: { in: ['STOCK', 'RECEIPT'] }, order: { cancelStatus: null } },
    include: {
      order: { select: { poNumber: true, poDate: true } },
      lines: { select: { markNo: true, piecesPlanned: true, holdReason: true } },
      cards: { include: { bookings: { select: { barsPulled: true } } } },
    },
    orderBy: [{ order: { poDate: 'asc' } }, { id: 'asc' }],
  });
  const map = new Map<string, StartOption>();
  for (const j of jobs) {
    const free = j.bars - barsInCards(j.cards);
    if (free <= 0 || !j.barLengthMm) continue;
    const k = `${j.sectionKey}|${j.barLengthMm}`;
    const o = map.get(k) ?? { sectionKey: j.sectionKey, sectionLabel: j.sectionLabel ?? j.sectionKey, barLengthMm: j.barLengthMm, freeBars: 0, jobs: [] };
    o.freeBars += free;
    o.jobs.push({
      jobId: j.id,
      jobNo: j.jobNo,
      orderId: j.orderId,
      poNumber: j.order.poNumber,
      source: j.sourceRef ?? '',
      location: j.location,
      freeBars: free,
      pattern: (j.pattern as number[] | null) ?? [],
      remnantMm: j.remnantMm,
      marks: j.lines.map((l) => `${l.markNo} × ${l.piecesPlanned}${l.holdReason ? ' (HOLD)' : ''}`),
    });
    map.set(k, o);
  }
  return [...map.values()].sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || b.barLengthMm - a.barLengthMm);
}

async function nextCardNo(tx: Tx) {
  const d = new Date();
  const p = `JC-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-`;
  const last = await tx.productionCard.findMany({ where: { cardNo: { startsWith: p } }, select: { cardNo: true } });
  const n = last.reduce((m, c) => Math.max(m, Number(c.cardNo.slice(p.length)) || 0), 0);
  return (k: number) => `${p}${String(n + k).padStart(2, '0')}`;
}

/**
 * Start production: section, bar length and nos taken up now. Only bars reserved in the plan can be
 * started ("NOT TO BE CUT" otherwise). Bars are taken job by job (oldest PO first); one job card per
 * job portion, status In progress. The reservation itself does not change.
 */
export async function startProduction(i: Input, user: AuthUser) {
  const sectionKey = String(i.sectionKey ?? '').trim();
  const barLengthMm = Number(i.barLengthMm);
  const nos = int(i.nos, 'Nos', 100000);
  if (!sectionKey || !Number.isInteger(barLengthMm) || barLengthMm <= 0) throw new UserError('Choose the section and the bar length.');
  if (nos <= 0) throw new UserError('Give the nos of bars taken up now.');
  const machineCode = String(i.machineCode ?? '').trim().slice(0, 30) || null;
  const onlyJob = Number(i.jobId) || null;
  // Start by part code (item 24): only the jobs holding the code's confirmed marks, across orders.
  const partCodeId = Number(i.partCodeId) || null;
  const codeMarks = partCodeId ? await prisma.partCodeMark.findMany({ where: { partCodeId, status: 'CONFIRMED' }, select: { orderId: true, markNo: true, lengthMm: true } }) : [];
  if (partCodeId && !codeMarks.length) throw new UserError('This part code has no confirmed marks.');
  const codeFilter = partCodeId ? { OR: codeMarks.map((m) => ({ orderId: m.orderId, lines: { some: { markNo: m.markNo, lengthMm: m.lengthMm } } })) } : {};
  return prisma.$transaction(async (tx) => {
    const jobs = await tx.productionJob.findMany({
      where: { sourceType: { in: ['STOCK', 'RECEIPT'] }, sectionKey, barLengthMm, order: { cancelStatus: null }, ...(onlyJob ? { id: onlyJob } : {}), ...codeFilter },
      include: { order: { select: { id: true, poNumber: true } }, cards: { include: { bookings: { select: { barsPulled: true } } } }, lines: { select: { holdReason: true } } },
      orderBy: [{ order: { poDate: 'asc' } }, { id: 'asc' }],
    });
    const free = jobs.map((j) => ({ j, free: j.bars - barsInCards(j.cards) })).filter((x) => x.free > 0);
    if (!free.length) throw new UserError(`NOT TO BE CUT – no planned job for ${sectionKey} ${barLengthMm} mm. These bars stay in store; any change of use needs a re-plan approved by Admin.`);
    const total = free.reduce((a, x) => a + x.free, 0);
    if (nos > total) throw new UserError(`Only ${total} bar(s) of ${barLengthMm} mm are reserved in the plan; the rest is NOT TO BE CUT.`);
    const cardNo = await nextCardNo(tx);
    // One combined job card per start (section + bar length): the portions of every order share its no.
    const combinedNo = cardNo(1);
    let left = nos;
    let k = 0;
    const made: { id: number; cardNo: string; jobNo: string; orderId: number; poNumber: string; bars: number; holdLines: number }[] = [];
    for (const { j, free: f } of free) {
      if (left <= 0) break;
      const take = Math.min(left, f);
      const c = await tx.productionCard.create({ data: { cardNo: cardNo(++k), jobId: j.id, bars: take, machineCode, startedByName: user.name, combinedNo } });
      await audit(tx, user, 'production_cards', c.id, 'STARTED', null, { card: c.cardNo, job: j.jobNo, po: j.order.poNumber, section: sectionKey, barLengthMm, bars: take, machineCode });
      made.push({ id: c.id, cardNo: c.cardNo, jobNo: j.jobNo, orderId: j.orderId, poNumber: j.order.poNumber, bars: take, holdLines: j.lines.filter((l) => l.holdReason).length });
      left -= take;
    }
    return { cards: made, combinedNo };
  });
}

/** Close a job card (done or part-done). Bars not pulled go back to the job (pending on the plan). */
export async function closeCard(cardId: number, note: string, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.productionCard.findUnique({ where: { id: cardId }, include: { bookings: true } });
    if (!c) throw new UserError('Job card not found.');
    if (c.status !== 'IN_PROGRESS') throw new UserError('This job card is already closed.');
    const pulled = c.bookings.reduce((a, b) => a + b.barsPulled, 0);
    await tx.productionCard.update({ where: { id: cardId }, data: { status: 'CLOSED', closedAt: new Date(), closeNote: note.trim().slice(0, 500) || null } });
    await audit(tx, user, 'production_cards', cardId, 'CLOSED', 'IN_PROGRESS', { pulled, of: c.bars, note });
    return { id: cardId, barsBack: c.bars - pulled };
  });
}

/**
 * Stock line found short at the time of cutting: correct the store qty; the reservation on the
 * missing bars is released and the plan re-reserves what it can (affected BOM items show uncovered).
 */
export async function markStockShort(jobId: number, found: unknown, user: AuthUser) {
  const job = await prisma.productionJob.findUnique({ where: { id: jobId } });
  if (!job || job.sourceType !== 'STOCK' || !job.sourceId) throw new UserError('Only a store-stock job can be marked short.');
  const n = int(found, 'Bars actually found');
  const st = await prisma.rmStoreStock.findUnique({ where: { id: job.sourceId } });
  if (!st) throw new UserError('Stock line not found.');
  if (n >= st.qty) throw new UserError(`The stock line shows ${st.qty}; enter fewer bars than that if it is short.`);
  await prisma.$transaction(async (tx) => {
    await tx.rmStoreStock.update({ where: { id: st.id }, data: { qty: n, active: n > 0, updatedByName: user.name } });
    await audit(tx, user, 'rm_store_stock', st.id, 'qty (found short at cutting)', st.qty, n);
    const cards = await tx.productionCard.count({ where: { jobId } });
    if (cards === 0) await tx.productionJob.delete({ where: { id: jobId } });
    else await tx.productionJob.update({ where: { id: jobId }, data: { bars: Math.max(job.barsPulled, Math.min(job.bars, n)) } });
  });
  const r = await generateProductionPlan(job.orderId, user, 'INCREMENTAL');
  return { released: true, ...r };
}

/** Latest (not superseded) auto part drawings of an order by mark, and its assembly drawing. */
export async function generatedDrawingLinks(orderId: number): Promise<{ parts: Record<string, number>; assembly: number | null; approvedFiles: string[] }> {
  const [rows, files, letters] = await Promise.all([
    prisma.generatedDrawing.findMany({ where: { orderId, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { id: true, kind: true, markNo: true } }),
    // Approved drawings with an uploaded sheet (same lookup as /api/drawings/open): no sheet = red "Approved drawing not available".
    prisma.drawingFile.findMany({ where: { kind: 'APPROVED', status: 'CURRENT', OR: [{ orderId: null }, { orderId }] }, select: { drawingNo: true } }),
    // Approved by the client's letter (no sheet yet) counts as approved – its link opens the approval page (Puja 07-12-2026).
    // Approved via (item) / with the approval's Drive copy count too (Puja 08-12-2026).
    prisma.approvedDrawing.findMany({ where: { status: 'APPROVED', OR: [{ approvalLetterNo: { not: null } }, { approvalDate: { not: null } }, { fileLink: { startsWith: 'http' } }] }, select: { drawingNo: true } }),
  ]);
  const parts: Record<string, number> = {};
  for (const r of rows) if (r.kind === 'PART' && r.markNo && !parts[r.markNo.toUpperCase()]) parts[r.markNo.toUpperCase()] = r.id;
  // User 14-12-2026 (OZ26D08-001): a mark whose current part drawing is a stored drawing file (generated Rev n / uploaded)
  // has a part drawing too – the links open /api/generated-drawings/part?orderId&mark (the newest, file or generated).
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const cur = await currentPartDrawings([orderId], prisma, { light: true }).catch(() => new Map<string, { id: number }>());
  for (const [k, d] of cur) {
    const mark = k.slice(k.indexOf('|') + 1);
    if (mark && !parts[mark]) parts[mark] = d.id;
  }
  return { parts, assembly: rows.find((r) => r.kind === 'ASSEMBLY')?.id ?? null, approvedFiles: [...new Set([...files, ...letters].map((f) => drawingKey(f.drawingNo)).filter(Boolean))] };
}

/**
 * One job card for printing: bars to pull, pattern, steps per mark, remnant. A combined card (one
 * start of a section + bar length) prints the portions of every order together, each piece tagged
 * with its works order no. and mark, with in-app links to the part and assembly drawings.
 * Rule 241 (Puja 11-12-2026): the factory card names an order by its works order no. WO-<id> only – no client PO,
 * party, project / site or State.
 */
export async function jobCardPrint(cardId: number): Promise<JobCardPrint> {
  const first = await prisma.productionCard.findUnique({ where: { id: cardId }, select: { combinedNo: true } });
  if (!first) throw new UserError('Job card not found.');
  const cards = await prisma.productionCard.findMany({
    where: first.combinedNo ? { combinedNo: first.combinedNo } : { id: cardId },
    orderBy: { id: 'asc' },
    include: { job: { include: { order: { select: { id: true, poNumber: true } }, lines: { orderBy: { id: 'asc' } } } } },
  });
  const c = cards.find((x) => x.id === cardId) ?? cards[0];
  const j = c.job;
  const links = new Map<number, Awaited<ReturnType<typeof generatedDrawingLinks>>>();
  for (const x of cards) if (!links.has(x.job.orderId)) links.set(x.job.orderId, await generatedDrawingLinks(x.job.orderId));
  const orders = [...new Map(cards.map((x) => [x.job.order.id, x.job.order])).values()];
  // Confirmed part codes: one setup per code, the mark / PO split listed under it.
  const codes = await activeCodesFor(orders.map((o) => o.id));
  const codeOf = (orderId: number, markNo: string, lengthMm: number | null) => {
    const c = codes.get(refId(orderId, markNo, lengthMm));
    return c && c.status === 'CONFIRMED' ? c.code : null;
  };
  const parts = await partIndexFor(orders.map((o) => o.id));
  // Approved drawing of each mark next to its part drawing (Puja 10-12-2026): latest approved revision, older ones
  // "Superseded", red "not available – upload", client files attached to confirm.
  const { approvedForOrderMarks } = await import('@/modules/drawingmap/server/approvedLink');
  const { jobCardApproved } = await import('@/lib/drawingmap/jobCardApproved');
  const apprBy = new Map<number, Awaited<ReturnType<typeof approvedForOrderMarks>>>();
  for (const o of orders) apprBy.set(o.id, await approvedForOrderMarks(o.id).catch(() => new Map()));
  const lines = cards.flatMap((x) => {
    const share = x.job.bars ? x.bars / x.job.bars : 0;
    const dl = links.get(x.job.orderId)!;
    return x.job.lines.map((l) => ({
      orderId: x.job.orderId,
      wo: worksOrderNo(x.job.orderId),
      jobNo: x.job.jobNo,
      cardNo: x.cardNo,
      partDrawingId: dl.parts[l.markNo.trim().toUpperCase()] ?? null,
      assemblyDrawingId: dl.assembly,
      markNo: l.markNo,
      partNo: partFor(parts, x.job.orderId, l.markNo)?.partNo ?? null,
      drawingNo: l.drawingNo,
      drawingRev: l.drawingRev,
      memberName: l.memberName,
      lengthMm: l.lengthMm,
      // Pieces this card's bars give (share of the job), whole pieces.
      pieces: Math.round(l.piecesPlanned * share),
      steps: (l.steps as unknown as JobStep[]) ?? [],
      holdReason: l.holdReason,
      partCode: codeOf(x.job.orderId, l.markNo, l.lengthMm),
      approved: jobCardApproved(apprBy.get(x.job.orderId)?.get(l.markNo.trim().toUpperCase()) ?? null),
    }));
  });
  const byCode = new Map<string, JobCardPrint['partCodes'][number]>();
  for (const l of lines) {
    if (!l.partCode) continue;
    const g = byCode.get(l.partCode) ?? { code: l.partCode, lengthMm: l.lengthMm, pieces: 0, split: [] };
    g.pieces += l.pieces;
    g.split.push({ wo: l.wo, markNo: l.markNo, partNo: l.partNo, pieces: l.pieces });
    byCode.set(l.partCode, g);
  }
  // Puja 01-12-2026: a card using a steel lot without a traceable TC shows "NABL TEST TO BE ARRANGED"
  // (production is not blocked).
  const nabl = await nablOpenLots(prisma, {
    stockIds: cards.filter((x) => x.job.sourceType === 'STOCK' && x.job.sourceId).map((x) => x.job.sourceId!),
    rmLotIds: cards.filter((x) => x.job.sourceType === 'RECEIPT' && x.job.sourceId).map((x) => x.job.sourceId!),
  });
  const qaFlags = cards
    .filter((x) => x.job.sourceId && ((x.job.sourceType === 'STOCK' && nabl.stock.has(x.job.sourceId)) || (x.job.sourceType === 'RECEIPT' && nabl.rmLots.has(x.job.sourceId))))
    .map((x) => `NABL TEST TO BE ARRANGED – ${x.job.sourceRef ?? `${x.job.sourceType.toLowerCase()} lot ${x.job.sourceId}`} (${worksOrderNo(x.job.orderId)})`);
  const jobsOut = await jobCardBars(cards, parts);
  return {
    qaFlags: [...new Set(qaFlags)],
    cardNo: c.combinedNo ?? c.cardNo,
    status: cards.some((x) => x.status === 'IN_PROGRESS') ? 'IN_PROGRESS' : 'CLOSED',
    startedAt: c.startedAt.toISOString(),
    startedBy: c.startedByName,
    machineCode: c.machineCode,
    // Rule 241 (Puja 11-12-2026): works order no(s). only – client, project ref. and State are not printed for the factory.
    wo: orders.map((o) => worksOrderNo(o.id)).join(' + '),
    jobNo: cards.map((x) => x.job.jobNo).join(', '),
    source: [...new Set(cards.map((x) => x.job.sourceRef).filter(Boolean))].join('; ') || null,
    location: j.location,
    section: j.sectionLabel ?? j.sectionKey,
    barLengthMm: j.barLengthMm,
    bars: cards.reduce((a, x) => a + x.bars, 0),
    pattern: (j.pattern as number[] | null) ?? [],
    cutsPerBar: j.cutsPerBar,
    cutMethod: j.cutMethod,
    remnantMm: j.remnantMm,
    scrapMm: j.scrapMm,
    combinedNo: c.combinedNo,
    orders: orders.map((o) => ({ id: o.id, wo: worksOrderNo(o.id) })),
    lines,
    partCodes: [...byCode.values()],
    jobs: jobsOut,
  };
}

type PrintCardRow = Prisma.ProductionCardGetPayload<{ include: { job: { include: { order: { select: { id: true; poNumber: true } }; lines: true } } } }>;

/**
 * Bar by bar of every job portion of a (combined) job card (Puja 10-12-2026): each card's own job pattern and bars,
 * each cut with its PO + mark and the next step after cutting – route: edited > drawing steps (job line) > register
 * PROCESS ROUTE > cutting only; holes: part drawing > drawing features > job line steps > routing (cutNextStep.ts).
 */
async function jobCardBars(cards: PrintCardRow[], parts: Awaited<ReturnType<typeof partIndexFor>>): Promise<JobCardPrint['jobs']> {
  const orderIds = [...new Set(cards.map((x) => x.job.orderId))];
  const allLines = cards.flatMap((x) => x.job.lines.map((l) => ({ x, l })));
  const [overrides, register, holes] = await Promise.all([
    prisma.markRouteOverride.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, markNo: true, route: true } }).catch(() => []),
    prisma.registerLine.findMany({ where: { orderId: { in: orderIds }, duplicateOfId: null }, select: { orderId: true, markNo: true, route: true } }).catch(() => []),
    markHoleSources(allLines.map(({ x, l }) => ({ orderId: x.job.orderId, markNo: l.markNo, drawingNo: l.drawingNo, drawingMark: l.drawingMark, lengthMm: l.lengthMm }))),
  ]);
  const mk = (orderId: number, markNo: string | null) => `${orderId}|${String(markNo ?? '').trim().toUpperCase()}`;
  const edited = new Map(overrides.filter((r) => r.route.length).map((r) => [mk(r.orderId, r.markNo), r.route]));
  const reg = new Map<string, string[]>();
  for (const r of register) if (r.orderId !== null && r.markNo && r.route.length && !reg.has(mk(r.orderId, r.markNo))) reg.set(mk(r.orderId, r.markNo), r.route);
  const outside = new Map<number, Map<string, { process: string }>>();
  for (const oid of orderIds) {
    const ms = allLines.filter(({ x }) => x.job.orderId === oid).map(({ l }) => ({ markNo: l.markNo, description: l.memberName }));
    outside.set(oid, await marksNeedingOutside(prisma, oid, ms).catch(() => new Map()));
  }
  const jobs = cards.map((x) => {
    const j = x.job;
    const share = j.bars ? x.bars / j.bars : 0;
    const cutOp = cutStep(j.sectionKey).op;
    const lines: JobLineLite[] = j.lines.map((l) => {
      const steps = (l.steps as unknown as JobStep[]) ?? [];
      // A line held for a missing drawing / drawing detail has no drawing steps (cutting only by default).
      const drawingKnown = !(l.holdReason && /Drawing (detail )?missing/i.test(l.holdReason));
      const k = mk(j.orderId, l.markNo);
      const route = plannedRoute({ cutOp, edited: edited.get(k) ?? null, drawingOps: drawingKnown && steps.length ? steps.map((s) => s.op) : null, registerOps: routeFromRegister(reg.get(k) ?? []) });
      const src = holes.get(holeKey(j.orderId, l.markNo));
      const h = pickHoles(src?.partDrawing, src?.features, holesFromSteps(steps, drawingKnown ? null : l.holdReason), src?.routing);
      const next = nextStep({ route: route.ops, routeSource: route.source, outsideProcess: outside.get(j.orderId)?.get(l.markNo.trim().toUpperCase())?.process ?? null, holes: h }).text;
      return { key: `${x.id}|${l.id}`, orderId: j.orderId, markNo: l.markNo, partNo: partFor(parts, j.orderId, l.markNo)?.partNo ?? null, lengthMm: l.lengthMm, pieces: Math.round(l.piecesPlanned * share), next };
    });
    return { jobNo: j.jobNo, barLengthMm: j.barLengthMm, bars: x.bars, pattern: (j.pattern as number[] | null) ?? [], lines };
  });
  // Bars numbered on across the portions of a combined card (one start = one bar count).
  const groups = jobCardBarGroups(jobs);
  return cards.map((x, k) => {
    const j = x.job;
    return { jobNo: j.jobNo, cardNo: x.cardNo, orderId: j.orderId, wo: worksOrderNo(j.orderId), source: j.sourceRef, location: j.location, barLengthMm: j.barLengthMm, bars: x.bars, pattern: jobs[k].pattern, cutsPerBar: j.cutsPerBar, cutMethod: j.cutMethod, remnantMm: j.remnantMm, scrapMm: j.scrapMm, barGroups: groups[k].groups };
  });
}
