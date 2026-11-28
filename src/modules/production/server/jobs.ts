import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { mapLots, type DemandPiece, type LotMapping, type MapLotInput, type MapSettings } from '@/lib/planning/lotMapping';
import { cutStep, cutsPerBar, FEATURE_KINDS, machineFor, splitMark, stepsFromFeatures, type FeatureRow, type JobStep, type MachineRate } from '@/lib/planning/jobSteps';
import { getPlanSettings } from '@/modules/settings/server';
import { audit, loadPlanningInput, lockOrder, type Tx } from '@/modules/rm/server/common';
import { lotInputs } from '@/modules/rm/server/receipts';
import { USABLE_DECISIONS } from '@/modules/rm/columns';
import type { FeatureInput, JobLineView, JobStatus, JobView, PlanSummary, ProductionPlanView, StepProgress } from '../jobTypes';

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
async function markInfos(tx: Tx | typeof prisma, orderId: number, uploadId: number): Promise<Map<string, MarkInfo>> {
  const rows = await tx.bomPiece.findMany({ where: { uploadId }, select: { markNo: true, description: true, sectionKey: true, lengthMm: true, raw: true } });
  const parts = rows
    .filter((r) => r.markNo && r.sectionKey)
    .map((r) => {
      const hint = (r.raw as Record<string, unknown> | null)?.Drawing;
      const s = splitMark(r.markNo!, r.lengthMm, typeof hint === 'string' ? hint : null);
      return { key: `${r.markNo!.trim().toUpperCase()}|${r.lengthMm}`, ...s, description: r.description, sectionKey: r.sectionKey! };
    });
  const drawingNos = [...new Set(parts.map((p) => p.drawingNo).filter((x): x is string => !!x))];
  const drawings = drawingNos.length
    ? await tx.approvedDrawing.findMany({ where: { drawingNo: { in: drawingNos }, status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true, revision: true, lines: { select: { markNo: true, sectionKey: true } } } })
    : [];
  const dwg = new Map<string, (typeof drawings)[number]>();
  for (const d of drawings) if (!dwg.has(d.drawingNo)) dwg.set(d.drawingNo, d);
  const feats = drawings.length ? await tx.drawingFeature.findMany({ where: { drawingId: { in: [...dwg.values()].map((d) => d.id) } }, orderBy: { id: 'asc' } }) : [];
  const featBy = new Map<string, FeatureRow[]>();
  for (const f of feats) {
    const k = `${f.drawingId}|${f.markNo.trim().toUpperCase()}`;
    featBy.set(k, [...(featBy.get(k) ?? []), { kind: f.kind, count: f.count, positions: f.positions, diaMm: f.diaMm?.toNumber() ?? null, bendAngle: f.bendAngle?.toNumber() ?? null, weldType: f.weldType, note: f.note }]);
  }
  const subs = await tx.sectionSubstitution.findMany({ where: { OR: [{ orderId: null }, { orderId }] } });
  const out = new Map<string, MarkInfo>();
  for (const p of parts) {
    const d = p.drawingNo ? dwg.get(p.drawingNo) : undefined;
    const ms = stepsFromFeatures(p.sectionKey, !!d, d ? (featBy.get(`${d.id}|${p.mark}`) ?? []) : []);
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

/** Regenerate the plan: jobs with bookings stay; the rest is planned again on stock, receipts, new RM. */
export async function generateProductionPlan(orderId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const input = await loadPlanningInput(tx, orderId);
    const settings = await getPlanSettings();
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
    const existing = await tx.productionJob.findMany({ where: { orderId }, include: { lines: { include: { _count: { select: { bookings: true } } } } } });
    const keep = existing.filter((j) => j.lines.some((l) => l._count.bookings > 0));
    const drop = existing.filter((j) => !keep.includes(j)).map((j) => j.id);
    if (drop.length) await tx.productionJob.deleteMany({ where: { id: { in: drop } } });

    // Open demand = BOM pieces less pieces in kept jobs.
    const kept = new Map<string, number>();
    for (const j of keep) for (const l of j.lines) kept.set(`${l.markNo}|${l.lengthMm}`, (kept.get(`${l.markNo}|${l.lengthMm}`) ?? 0) + l.piecesPlanned);
    let demand: Record<string, DemandPiece[]> = {};
    for (const p of input.pieces) {
      const k = `${p.markNo}|${p.lengthMm}`;
      const used = Math.min(p.qty, kept.get(k) ?? 0);
      kept.set(k, (kept.get(k) ?? 0) - used);
      if (p.qty - used > 0) (demand[p.sectionKey] ??= []).push({ orderId, poNumber: order?.poNumber ?? '', markNo: p.markNo, lengthMm: p.lengthMm, qty: p.qty - used, sectionKey: p.sectionKey });
    }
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
      ? await tx.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, sectionKey: { in: keys } }, orderBy: [{ kind: 'desc' }, { lengthMm: 'desc' }, { id: 'asc' }] })
      : [];
    const pendingStockBars = new Map<number, number>();
    for (const j of keep) if (j.sourceType === 'STOCK' && j.sourceId) pendingStockBars.set(j.sourceId, (pendingStockBars.get(j.sourceId) ?? 0) + j.bars - j.barsPulled);
    // When the order's indent already decided its store-stock reuse (Rev 4 / Satya mapping), only that
    // stock is used, for the piece length decided. Otherwise any free stock of the section.
    const ind = await tx.rmIndent.findFirst({ where: { orderId, status: { not: 'CANCELLED' }, kind: 'PRIMARY' }, orderBy: { id: 'desc' }, select: { indentNo: true, plan: true } });
    const uses = ((ind?.plan as { stock?: { sectionKey: string; lengthMm: number; barsUsed: number; forLengthMm?: number | null }[] } | null)?.stock ?? []).filter((u) => u.barsUsed > 0);
    const candidates: { s: (typeof stock)[number]; nos: number; forLen: number | null; why: string }[] = [];
    if (uses.length) {
      const left = new Map(stock.map((s) => [s.id, s.qty - (pendingStockBars.get(s.id) ?? 0)]));
      for (const u of uses) {
        let need = u.barsUsed;
        for (const s of stock.filter((x) => x.sectionKey === u.sectionKey && x.lengthMm === u.lengthMm)) {
          const n = Math.min(need, left.get(s.id) ?? 0);
          if (n <= 0) continue;
          left.set(s.id, left.get(s.id)! - n);
          need -= n;
          candidates.push({ s, nos: n, forLen: u.forLengthMm ?? s.forPieceLengthMm ?? null, why: `as decided in ${ind!.indentNo}` });
          if (need <= 0) break;
        }
      }
    } else {
      for (const s of stock) {
        if (s.reservedIndentNo && !s.reservedIndentNo.startsWith(`IND-${orderId}-`)) continue;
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
      const r = mapLots([lot], { [s.sectionKey]: want }, ms);
      const m = r.lots[0];
      if (!m.patterns.length) continue;
      await saveJob({ type: 'STOCK', id: s.id, ref: `Store stock #${s.id} ${s.kind === 'FULL' ? 'bar' : 'offcut'} ${s.lengthMm} mm × ${nos} (${why})`, location: s.location }, m);
      fromStock += m.piecesGot;
      demand[s.sectionKey] = [...r.shortfall.filter((p) => p.sectionKey === s.sectionKey), ...rest];
    }

    // 2. Accepted receipt lots (as decided by the receipt mapping), on what stock left over.
    const lots = await tx.rmReceiptLot.findMany({ where: { receipt: { orderId }, decision: { in: [...USABLE_DECISIONS] } }, include: { receipt: { select: { receiptNo: true } } }, orderBy: { id: 'asc' } });
    const usedLotBars = new Map<number, number>();
    for (const j of keep) if (j.sourceType === 'RECEIPT' && j.sourceId) usedLotBars.set(j.sourceId, (usedLotBars.get(j.sourceId) ?? 0) + j.bars);
    const free = lots.map((l) => ({ ...l, nos: l.nos - (usedLotBars.get(l.id) ?? 0) })).filter((l) => l.nos > 0);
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
    let pendingNew = 0;
    for (const [key, list] of Object.entries(demand)) {
      const lines = list.filter((p) => p.qty > 0);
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
    await audit(tx, user, 'production_jobs', orderId, 'PLAN GENERATED', `${existing.length} job(s), ${keep.length} kept (booked)`, { fromStock, fromReceipts, pendingNewRm: pendingNew });
    return { fromStock, fromReceipts, pendingNewRm: pendingNew, kept: keep.length };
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
  return { orderId, poNumber: order.poNumber, generatedAt: first ? first.createdAt.toISOString() : null, generatedBy: first?.createdByName ?? null, jobs: views, summary, heldMarks: [...held.values()] };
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
  return prisma.$transaction(async (tx) => {
    const line = await tx.productionJobLine.findUnique({ where: { id: lineId }, include: { job: true, bookings: true } });
    if (!line) throw new UserError('Job line not found.');
    await lockOrder(tx, line.job.orderId);
    const hold = line.holdReason ?? (line.job.sourceType === 'NEW_RM' ? line.job.holdReason : null);
    if (hold) throw new UserError(`This line is on hold: ${hold}.`);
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
    if (remnantsReturned) {
      const settings = await getPlanSettings();
      if (line.job.remnantMm < settings.minOffcutMm) throw new UserError(`This job's remnant (${line.job.remnantMm} mm) is below ${settings.minOffcutMm} mm: it is scrap, not returned to store.`);
      const st = await tx.rmStoreStock.create({
        data: { section: line.job.sectionLabel ?? line.job.sectionKey, sectionKey: line.job.sectionKey, lengthMm: line.job.remnantMm, qty: remnantsReturned, kind: 'OFFCUT', note: `Remnant of job ${line.job.jobNo}`, createdByName: user.name },
      });
      await audit(tx, user, 'rm_store_stock', st.id, 'ALL_FIELDS', 'NONE (New Record)', { remnantOf: line.job.jobNo, lengthMm: line.job.remnantMm, qty: remnantsReturned });
    }
    const b = await tx.productionJobBooking.create({
      data: { jobLineId: lineId, entryDate: new Date(`${date}T00:00:00Z`), shift, piecesCut, stepsDone, barsPulled, remnantsReturned, remarks: String(i.remarks ?? '').slice(0, 500) || null, bookedByName: user.name },
    });
    // Feed the machine-wise production entries (order stage and progress use them).
    const machines = await tx.machine.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
    const entry = async (op: string, pieces: number) => {
      const m = machines.find((x) => x.operation === op);
      if (!m || pieces <= 0) return;
      await tx.productionEntry.create({ data: { orderId: line.job.orderId, entryDate: new Date(`${date}T00:00:00Z`), shift, machineId: m.id, operation: op, markNo: line.markNo, pieces, remarks: `Job ${line.job.jobNo}`, createdById: user.id, createdByName: user.name } });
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
