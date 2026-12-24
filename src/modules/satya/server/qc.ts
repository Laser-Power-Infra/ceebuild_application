import 'server-only';
import { prisma } from '@/lib/prisma';
import { GALV_RELEASE_CHECKPOINT } from '@/lib/qap/rules';
import { gradeLot, type Grade } from '@/lib/stores/trace';
import { orderQaFlags } from '@/modules/qa/server/service';
import { loadOrderFacts } from './facts';

// QC tab overview (template SAT-04, /factory/qc): order-wise and item / check-wise summary of checks and internal
// tests across the live orders, read from the existing QA registers (sampling status per check line and lot,
// TO BE ARRANGED flags, NCRs, hold point 4.1, inspection notices) and the RM lots with their mill TC heats.

export interface QcSummaryRow {
  key: string;
  orderId: number;
  poNumber: string;
  item: string;
  stage: string;
  required: number;
  checked: number;
  pass: number;
  ncr: number;
  flags: number;
}
export interface QcLotRow {
  key: string;
  orderId: number;
  poNumber: string;
  lot: string;
  heatNo: string | null;
  tcRoute: string;
  grade: Grade;
  chemical: string;
  mechanical: string;
  /** Incoming weight check (user 05-12-2026): actual kg/m weighed at incoming vs the section standard. */
  weight: string;
  status: string;
}
export interface QcOverview {
  tiles: { checksDue: number; checksDone: number; ncrsOpen: number; flags: number; awaiting41: number; readyOffer: number; readyOfferKg: number };
  summary: QcSummaryRow[];
  lots: QcLotRow[];
  /** Orders with open TO BE ARRANGED flags (an inspection call is blocked for them). */
  flaggedOrders: { orderId: number; poNumber: string; flags: number }[];
  /** The records behind the tiles (tile drill-down lists, Puja 06-12-2026): the same rows the tiles count. */
  detail: {
    flags: { orderId: number; poNumber: string; lot: string; label: string; detail: string | null }[];
    ncrs: { id: number; ncrNo: string; orderId: number; poNumber: string; markNo: string | null; stage: string | null; raisedDate: string; defect: string }[];
    holds41: { orderId: number; poNumber: string; title: string; plannedDate: string | null; callStatus: string | null }[];
    ready: { orderId: number; poNumber: string; status: string; readyKg: number; on: string }[];
  };
}

const fmtJson = (o: unknown, keys: string[]) => {
  const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  return keys
    .filter((k) => r[k] !== undefined && r[k] !== null && r[k] !== '')
    .map((k) => `${k} ${r[k]}`)
    .join(' · ');
};

/** Overview of the live orders (the same order list as the Summary tab); `orderId` narrows it to one order. */
export async function qcOverview(orderId: number | null): Promise<QcOverview> {
  const orders = (await loadOrderFacts(orderId ? [orderId] : undefined)).map((o) => ({ id: o.orderId, poNumber: o.poNumber }));
  const ids = orders.map((o) => o.id);
  const summary: QcSummaryRow[] = [];
  const lots: QcLotRow[] = [];
  const flaggedOrders: QcOverview['flaggedOrders'] = [];
  let flagsTotal = 0;
  const detail: QcOverview['detail'] = { flags: [], ncrs: [], holds41: [], ready: [] };
  if (!ids.length) return { tiles: { checksDue: 0, checksDone: 0, ncrsOpen: 0, flags: 0, awaiting41: 0, readyOffer: 0, readyOfferKg: 0 }, summary, lots, flaggedOrders, detail };
  const poOf = new Map(orders.map((o) => [o.id, o.poNumber]));
  const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

  const [ncrs, holds, notices, heats, grades] = await Promise.all([
    prisma.qaNcr.findMany({ where: { orderId: { in: ids }, status: 'OPEN' }, orderBy: { raisedDate: 'asc' }, select: { id: true, ncrNo: true, orderId: true, lotType: true, lotId: true, markNo: true, stage: true, raisedDate: true, defect: true } }),
    prisma.orderQapCheckpoint.findMany({ where: { qap: { orderId: { in: ids } }, sl: GALV_RELEASE_CHECKPOINT }, select: { releasedDate: true, title: true, plannedDate: true, callStatus: true, qap: { select: { orderId: true } } } }),
    prisma.execPlanLog.findMany({ where: { orderId: { in: ids }, kind: 'INSPECTION_NOTICE' }, orderBy: { id: 'desc' }, select: { orderId: true, status: true, readyKg: true, createdAt: true } }),
    prisma.rmTcHeat.findMany({
      where: { tc: { active: true, receiptId: { in: (await prisma.rmReceipt.findMany({ where: { orderId: { in: ids } }, select: { id: true } })).map((r) => r.id) } } },
      select: { heatNo: true, grade: true, chem: true, mech: true, clear: true, lotId: true, flags: true, tc: { select: { mill: true, status: true, receiptId: true } } },
    }),
    prisma.stockLotGrade.findMany({ where: { lotType: 'RECEIPT' }, select: { lotId: true, manualGrade: true } }),
  ]);
  const manualGrade = new Map(grades.map((g) => [g.lotId, g.manualGrade]));

  // Speed 24-12-2026: per-order QA flags + lot weights read 8 orders side by side (was one by one, ~20 queries each);
  // results kept in the order list's order, so the rows / tiles come out the same.
  const loadOrder = async (oid: number) => {
    const f = await orderQaFlags(prisma, oid);
    const wl = f.lots.rmLots.length
      ? await prisma.rmReceiptLot.findMany({ where: { id: { in: f.lots.rmLots.map((x) => x.id) } }, select: { id: true, sectionKey: true, nos: true, measuredLengthMm: true, wtKg: true, receipt: { select: { remarks: true } } } })
      : [];
    const wsm = wl.length ? await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(wl.map((x) => x.sectionKey))] } }, select: { sectionKey: true, kgPerM: true } }) : [];
    return { f, wl, wsm };
  };
  const perOrder: Awaited<ReturnType<typeof loadOrder>>[] = new Array(orders.length);
  let nextOrder = 0;
  await Promise.all(Array.from({ length: Math.min(8, orders.length) }, async () => {
    while (nextOrder < orders.length) { const i = nextOrder++; perOrder[i] = await loadOrder(orders[i].id); }
  }));
  for (const [oi, o] of orders.entries()) {
    const { f, wl, wsm } = perOrder[oi];
    flagsTotal += f.flags.length;
    if (f.flags.length) flaggedOrders.push({ orderId: o.id, poNumber: o.poNumber, flags: f.flags.length });
    for (const x of f.flags) detail.flags.push({ orderId: o.id, poNumber: o.poNumber, lot: x.lotLabel, label: x.label, detail: x.detail ?? null });
    for (const s of f.sampling) {
      const lotNcr = ncrs.filter((n) => n.orderId === o.id && n.lotType === s.lotType && n.lotId === s.lotId).length;
      const lotFlags = f.flags.filter((x) => x.lotType === s.lotType && x.lotId === s.lotId).length;
      summary.push({
        key: `${o.id}-${s.code}-${s.lotType}-${s.lotId}`,
        orderId: o.id,
        poNumber: o.poNumber,
        item: s.lotLabel,
        stage: s.label,
        required: s.required,
        checked: Math.min(s.done, s.required),
        pass: Math.max(0, Math.min(s.done, s.required) - lotNcr),
        ncr: lotNcr,
        flags: lotFlags,
      });
    }
    // Incoming weight per RM lot: actual kg/m (weighed at the purchase entry) vs the section standard (user 05-12-2026).
    const weightOf = (lotId: number) => {
      const w = wl.find((x) => x.id === lotId);
      if (!w || !w.wtKg || !w.nos || !w.measuredLengthMm) return '–';
      const weighed = /Weight check: Actual/.test(w.receipt.remarks ?? '');
      if (!weighed) return 'not weighed (standard)';
      const avg = Math.round((Number(w.wtKg) / ((w.nos * w.measuredLengthMm) / 1000)) * 1000) / 1000;
      const std = wsm.find((x) => x.sectionKey === w.sectionKey)?.kgPerM;
      const dev = std ? Math.round(((avg - Number(std)) / Number(std)) * 10000) / 100 : null;
      return `${Number(w.wtKg)} kg · ${avg} kg/m${std ? ` vs ${Number(std)} (${dev! > 0 ? '+' : ''}${dev} %)` : ''}`;
    };
    for (const l of f.lots.rmLots) {
      const h = heats.find((x) => x.lotId === l.id) ?? (l.heatNo ? heats.find((x) => x.heatNo.replace(/\s+/g, '').toUpperCase() === l.heatNo!.replace(/\s+/g, '').toUpperCase()) : undefined);
      const hasNabl = f.records.some((r) => r.lotType === 'RM_LOT' && r.lotId === l.id && /NABL/i.test(r.form));
      const auto = gradeLot({ hasPurchaseRef: true, hasTc: l.hasTc || !!h, heatsClear: !!h?.clear, physicallyVerified: true }).grade;
      const lotFlags = f.flags.filter((x) => x.lotType === 'RM_LOT' && x.lotId === l.id);
      lots.push({
        key: `${o.id}-${l.id}`,
        orderId: o.id,
        poNumber: o.poNumber,
        lot: l.label,
        heatNo: h?.heatNo ?? l.heatNo,
        tcRoute: hasNabl ? 'NABL lab' : h ? `Mill TC${h.tc.mill ? ` (${h.tc.mill})` : ''}` : l.hasTc ? 'Mill TC (heats not entered)' : 'TC to be arranged',
        grade: (manualGrade.get(l.id) as Grade | null | undefined) ?? auto,
        chemical: h ? fmtJson(h.chem, ['C', 'Mn', 'S', 'P', 'Si', 'CE']) || '–' : '–',
        mechanical: h ? fmtJson(h.mech, ['YS', 'UTS', 'EL']) || '–' : '–',
        weight: weightOf(l.id),
        status: lotFlags.length ? `TO BE ARRANGED: ${lotFlags.map((x) => x.label).join(', ')}` : h ? (h.clear ? 'Clear' : 'Heat flag (internal)') : 'TC pending',
      });
    }
  }

  // Latest inspection notice per order: not held = ready for the inspection offer.
  const latest = new Map<number, { orderId: number; status: string; readyKg: number; on: string }>();
  for (const n of notices) if (!latest.has(n.orderId)) latest.set(n.orderId, { orderId: n.orderId, status: n.status, readyKg: Number(n.readyKg ?? 0), on: ymd(n.createdAt)! });
  const ready = [...latest.values()].filter((n) => ['SENT', 'WOULD_SEND'].includes(n.status));
  detail.ncrs = ncrs.map((n) => ({ id: n.id, ncrNo: n.ncrNo, orderId: n.orderId, poNumber: poOf.get(n.orderId) ?? '', markNo: n.markNo, stage: n.stage, raisedDate: ymd(n.raisedDate)!, defect: n.defect }));
  // QAP not required (Bihar / KESCo / Assam …) = 4.1 released automatically (Puja 20-12-2026).
  const { qapNotRequiredReason } = await import('@/modules/qa/server/qapScope');
  const notReq = new Set<number>();
  // Speed 24-12-2026: QAP-scope check for the held orders run side by side (was one by one).
  const heldIds = [...new Set(holds.filter((h) => !h.releasedDate).map((h) => h.qap.orderId))];
  const heldReasons = await Promise.all(heldIds.map((oid) => qapNotRequiredReason(oid).catch(() => null)));
  heldIds.forEach((oid, i) => { if (heldReasons[i]) notReq.add(oid); });
  const open41 = holds.filter((h) => !h.releasedDate && !notReq.has(h.qap.orderId));
  detail.holds41 = open41.map((h) => ({ orderId: h.qap.orderId, poNumber: poOf.get(h.qap.orderId) ?? '', title: h.title, plannedDate: ymd(h.plannedDate), callStatus: h.callStatus }));
  detail.ready = ready.map((n) => ({ ...n, poNumber: poOf.get(n.orderId) ?? '' }));
  return {
    tiles: {
      checksDue: summary.filter((s) => s.checked < s.required).length,
      checksDone: summary.filter((s) => s.checked >= s.required).length,
      ncrsOpen: ncrs.length,
      flags: flagsTotal,
      awaiting41: open41.length,
      readyOffer: ready.length,
      readyOfferKg: ready.reduce((a, n) => a + n.readyKg, 0),
    },
    summary,
    lots,
    flaggedOrders,
    detail,
  };
}
