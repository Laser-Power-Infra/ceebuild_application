import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { agedForDecision, buildStockTree, classifyRow, stockAgeDays, cutDone, markBuckets, orderProgress, stageOf, stockValue, stripTreeMoney, type ReassignTarget, type StockItem } from '@/lib/satya/stock';
import { isSquareBar } from '@/lib/outsideJob/rules';
import { stockRemark } from '@/lib/factory/stockFigures';
import { cutPieceUse, holdReasonOf, isGalvanisedPiece } from '@/lib/factory/readyParts';
import { cutKgOf, loadOrderFacts, type OrderFacts } from './facts';
import { assignedEnquiryNo, reservationLabel, assignedOrderId, reservationOrderId, uncutLotKg } from '@/lib/stores/stockReservation';
import { normaliseClientName } from '@/lib/orders/clientRef';
import { getSatyaSettings, vehicleLoads } from './settings';
import { istDay, markEntryChunks, markGroupDates, uncutLotsSince, type MarkStockGroup } from '@/lib/factory/stockDates';
import { loadStockDateFacts } from './stockDates';
import type { ExecLogRow, ProgressRow, SectionListRow, SummaryData } from '../types';

const sql = Prisma.sql;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Latest RM rate (Costing Master RM_RATE, Rs/kg) per section key, plus the DEFAULT row. */
export async function rmRates(): Promise<{ bySection: Map<string, number>; fallback: number | null }> {
  const rows = await prisma.$queryRaw<{ subject: string; value: number }[]>(sql`
    SELECT DISTINCT ON (subject) subject, value::float AS value FROM cost_rates
    WHERE kind = 'RM_RATE' AND withdrawn_at IS NULL AND effective_from <= CURRENT_DATE AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
    ORDER BY subject, effective_from DESC, id DESC`);
  const bySection = new Map(rows.map((r) => [r.subject, r.value]));
  return { bySection, fallback: bySection.get('DEFAULT') ?? null };
}

/** Orders still needing pieces of each part code (BOM qty - cut), for "Can go to". */
export function targetsByPartCode(orders: OrderFacts[]): Map<string, ReassignTarget[]> {
  const out = new Map<string, ReassignTarget[]>();
  for (const o of orders)
    for (const m of o.marks) {
      if (!m.partCode) continue;
      const open = Math.max(0, m.bomQty - cutDone(m));
      if (open <= 0) continue;
      out.set(m.partCode, [...(out.get(m.partCode) ?? []), { orderId: o.orderId, poNumber: o.poNumber, markNo: m.markNo, openPcs: open }]);
    }
  return out;
}

export async function summaryData(role: string): Promise<SummaryData> {
  const money = can(role, 'money.view');
  const [s, orders, rates, freeStock, cutPieces, logs, pendingReassign, pendingSettings, reservedStock] = await Promise.all([
    getSatyaSettings(),
    loadOrderFacts(),
    rmRates(),
    // Free store rows incl. those on hold ("Not to be cut" – wrong material / to return): still steel stock, never free
    // (fix list 13, Puja 06-12-2026).
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null } }),
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } } }),
    prisma.execPlanLog.findMany({ orderBy: { id: 'desc' }, take: 200 }),
    prisma.approvalRequest.count({ where: { type: 'STOCK_REASSIGN', status: 'PENDING' } }),
    prisma.satyaSetting.findMany({ where: { pendingInput: true }, select: { label: true } }),
    // Store rows reserved to an order (IND-<order>-STOCK = assigned by Puja, IND-<order>-<n> = kept for an issued
    // indent): listed one by one under "Assigned (uncut, on an order)" with the order's PO no. (Puja 09-12-2026 –
    // KESCo Flat 40x5 × 6000 × 10 assigned bars were in no group at all).
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: { not: null } } }),
  ]);
  // Stock dates (Puja 11-12-2026): in stock since + production entry per row, one grouped read per source, read while
  // the rest loads (src/lib/factory/stockDates.ts). A failed read leaves the dates "–", never the stock.
  const datesP = loadStockDateFacts(
    orders.map((o) => o.orderId),
    [...freeStock, ...reservedStock],
  );
  // Pending scrap requests per free stock row (Scrap needs Puja's approval).
  const scrapReqs = await prisma.approvalRequest.findMany({ where: { type: 'STOCK_SCRAP', status: 'PENDING' }, select: { id: true, refTable: true, refId: true } });
  const scrapReq = new Map(scrapReqs.map((r) => [`${r.refTable}:${r.refId}`, r.id]));
  // Rows held by a pending STOCK_ASSIGN request (same rule as heldStockIds in ./assign).
  const assignHeld = new Set((await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', status: 'PENDING', refTable: 'rm_store_stock' }, select: { refId: true } })).map((r) => r.refId));
  // Cut pieces / finished parts held by a pending STOCK_ALLOCATION (stock_allocations PENDING) – shown as a remark, never given to another order.
  // Source pieces held = bars (a galvanised piece re-cut into several pieces, GALV_REUSE_1112; bars = pcs before).
  const cutPieceHeld = new Map(
    (await prisma.stockAllocation.groupBy({ by: ['sourceId'], where: { sourceKind: 'CUT_PIECE', status: 'PENDING' }, _sum: { bars: true } })).map((g) => [g.sourceId, g._sum.bars ?? 0]),
  );
  // Puja 07-12-2026: rows waiting for delete approval carry a remark.
  const deleteHeld = new Set(await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'STORE_STOCK'));
  const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const kgpm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set([...freeStock.map((f) => f.sectionKey), ...reservedStock.map((f) => f.sectionKey), ...cutPieces.map((c) => c.sectionKey)])] } }, select: { sectionKey: true, kgPerM: true, label: true, sectionType: true } })).map((m) => [m.sectionKey, m]));
  const secRate = (k: string | null) => (k ? (rates.bySection.get(k.toUpperCase()) ?? rates.fallback) : rates.fallback);
  const items: StockItem[] = [];
  const rows: SectionListRow[] = [];
  const targets = targetsByPartCode(orders);
  const loads = await vehicleLoads(orders.map((o) => o.orderId), s.vehicleMt);
  const progress: ProgressRow[] = [];
  const dates = await datesP;
  const storeDatesOf = (id: number) => dates.store.get(id) ?? { inStockSince: null, lastEntryDate: null };

  for (const o of orders) {
    const orderRate = o.lotsRate;
    // ---- per mark buckets
    let readyGross = 0;
    let fabKg = 0;
    let galvKg = 0;
    let offeredKg = 0;
    const markRows: { m: (typeof o.marks)[number]; b: ReturnType<typeof markBuckets> }[] = [];
    for (const m of o.marks) {
      const b = markBuckets(m, s.readyDefinition);
      const uw = m.unitWtKg ?? 0;
      readyGross += b.ready * uw;
      fabKg += (m.route.includes('NUMBERING') || (m.made.NUMBERING ?? 0) > 0 ? b.marked : b.cut) * uw;
      galvKg += Math.min(m.galvIn, b.cut || m.galvIn) * uw;
      offeredKg += m.offered * uw;
      markRows.push({ m, b });
    }
    const readyNet = Math.max(0, readyGross - o.dispatchedKg);
    const readyScale = readyGross > 0 ? readyNet / readyGross : 0;
    for (const { m, b } of markRows) {
      const uw = m.unitWtKg ?? 0;
      const tg = (m.partCode ? (targets.get(m.partCode) ?? []) : []).filter((t) => t.orderId !== o.orderId);
      const readyPcs = Math.floor(b.ready * readyScale);
      // Pieces in cutting order: ready (dispatched first), for modification, cut assigned (src/lib/factory/stockDates.ts).
      const md = markGroupDates(markEntryChunks(dates.entries.get(`${o.orderId}|${m.markNo}`) ?? []), b, readyPcs);
      const add = (group: MarkStockGroup, pcs: number, stage: string) => {
        if (pcs <= 0) return;
        const markedPcs = Math.min(pcs, group === 'READY' ? pcs : Math.max(0, b.marked - b.ready));
        const c = classifyRow({ pcs, markedPcs, markNo: m.markNo, partCode: m.partCode }, tg);
        const kg = r3(pcs * uw);
        rows.push({
          key: `${group}|${o.orderId}|${m.markNo}`,
          group,
          orderId: o.orderId,
          poNumber: o.poNumber,
          party: o.party,
          markNo: m.markNo,
          partCode: m.partCode,
          section: m.sectionLabel ?? m.sectionKey ?? '–',
          lengthMm: m.lengthMm,
          pcs,
          kg,
          stage,
          marking: m.made.NUMBERING ? `Marked ${Math.min(b.marked, b.cut)}/${b.cut}` : 'Not marked',
          markedPcs,
          divertiblePcs: c.divertible,
          divertibleKg: r3(c.divertible * uw),
          lockedKg: r3(c.locked * uw),
          status: c.status,
          canGoTo: c.canGoTo,
          sourceId: null,
          note: null,
          ...md[group],
        });
        items.push({ group, orderId: o.orderId, poNumber: o.poNumber, party: o.party, kg, valueRs: stockValue(kg, orderRate ?? secRate(m.sectionKey), true, s) });
      };
      add('CUT_ASSIGNED', b.cutAssigned, stageOf(m, b));
      add('READY', readyPcs, 'Ready');
      add('FOR_MODIFICATION', b.forModification, 'For modification');
    }
    // ---- uncut assigned (estimate: accepted RM lots − cut kg). Reserved store bars are listed row by row below
    // (measured; bars cut from them leave the row), no longer hidden inside this estimate.
    const cutKg = cutKgOf(o);
    const uncut = uncutLotKg(o.lotsKg, cutKg);
    if (uncut > 0) {
      items.push({ group: 'UNCUT_ASSIGNED', orderId: o.orderId, poNumber: o.poNumber, party: o.party, kg: r3(uncut), valueRs: stockValue(uncut, orderRate ?? rates.fallback, false, s) });
      // In stock since = receipt date of the earliest accepted lot not yet cut (lots cut in receipt order).
      rows.push({ key: `UNCUT_ASSIGNED|${o.orderId}`, group: 'UNCUT_ASSIGNED', orderId: o.orderId, poNumber: o.poNumber, party: o.party, markNo: null, partCode: null, section: 'All sections (RM lots)', lengthMm: null, pcs: 0, kg: r3(uncut), stage: 'Uncut', marking: '–', markedPcs: 0, divertiblePcs: 0, divertibleKg: 0, lockedKg: r3(uncut), status: 'Assigned', canGoTo: [], sourceId: null, note: 'estimate: accepted RM lots − cut kg', inStockSince: uncutLotsSince(dates.lots.get(o.orderId) ?? [], cutKg), lastEntryDate: null });
    }
    const p = orderProgress({ totalKg: o.bomKg, fabricatedKg: fabKg, galvanisedKg: galvKg, dispatchedKg: o.dispatchedKg });
    const l = loads.get(o.orderId)!;
    progress.push({ orderId: o.orderId, poNumber: o.poNumber, party: o.party, deliveryDue: o.deliveryDue, ...p, readyNotOfferedMt: Math.round(Math.max(0, readyGross - Math.max(offeredKg, o.dispatchedKg))) / 1000, vehicleMt: l.mt, vehicleOwn: l.own });
  }

  // ---- free stock: uncut free bars, unassigned offcuts, unassigned cut pieces
  for (const f of freeStock) {
    const m = kgpm.get(f.sectionKey);
    const kg = m ? r3((f.qty * f.lengthMm * m.kgPerM.toNumber()) / 1000) : 0;
    const group = f.kind === 'OFFCUT' ? 'CUT_NOT_ASSIGNED' : 'UNCUT_FREE';
    const remark = stockRemark({ notToCut: f.notToCut, assignPending: assignHeld.has(f.id), deletePending: deleteHeld.has(f.id) });
    items.push({ group, orderId: null, poNumber: null, party: null, kg, valueRs: stockValue(kg, secRate(f.sectionKey), false, s) });
    const cna = group === 'CUT_NOT_ASSIGNED';
    const age = cna ? stockAgeDays(f.createdAt.toISOString(), todayIst) : null;
    const aged = !remark && agedForDecision(age, s.cutUnassignedFlagDays);
    rows.push({ key: `STORE|${f.id}`, group, remark, orderId: null, poNumber: null, party: null, markNo: null, partCode: null, section: f.section || m?.label || f.sectionKey, lengthMm: f.lengthMm, pcs: f.qty, kg, stage: f.kind === 'OFFCUT' ? 'Offcut' : 'Uncut bar', marking: '–', markedPcs: 0, divertiblePcs: 0, divertibleKg: 0, lockedKg: 0, status: remark ?? (aged ? `Free · over ${s.cutUnassignedFlagDays} d – decide reuse or scrap` : 'Free'), canGoTo: [], sourceId: f.id, note: [f.location, f.note].filter(Boolean).join(' · ') || null, ageDays: age, aged, stockSource: cna ? 'STORE_OFFCUT' : null, scrapRequestId: cna ? (scrapReq.get(`rm_store_stock:${f.id}`) ?? null) : null, keyway: isSquareBar(f.sectionKey, m?.sectionType), ...storeDatesOf(f.id) });
  }
  // ---- store rows reserved to an order: uncut, on that order (every order, BOM validated or not).
  const factsBy = new Map(orders.map((o) => [o.orderId, o]));
  const resOrderIds = [...new Set(reservedStock.map((r) => reservationOrderId(r.reservedIndentNo)).filter((x): x is number => !!x && !factsBy.has(x)))];
  const resOrders = new Map(
    resOrderIds.length
      ? (await prisma.order.findMany({ where: { id: { in: resOrderIds } }, select: { id: true, poNumber: true, client: true, docket: { select: { partyName: true } } } })).map((o) => [o.id, { poNumber: o.poNumber, party: normaliseClientName(o.client || o.docket?.partyName) ?? null }])
      : [],
  );
  for (const f of reservedStock) {
    const m = kgpm.get(f.sectionKey);
    const kg = m ? r3((f.qty * f.lengthMm * m.kgPerM.toNumber()) / 1000) : 0;
    const orderId = reservationOrderId(f.reservedIndentNo);
    const fo = orderId ? factsBy.get(orderId) : undefined;
    const ro = orderId ? resOrders.get(orderId) : undefined;
    const enq = assignedEnquiryNo(f.reservedIndentNo);
    const poNumber = fo?.poNumber ?? ro?.poNumber ?? (enq ? `Enquiry ${enq}` : f.reservedIndentNo);
    const party = fo?.party ?? ro?.party ?? null;
    const remark = stockRemark({ notToCut: f.notToCut, assignPending: assignHeld.has(f.id), deletePending: deleteHeld.has(f.id) });
    items.push({ group: 'UNCUT_ASSIGNED', orderId, poNumber, party, kg, valueRs: stockValue(kg, fo?.lotsRate ?? secRate(f.sectionKey), false, s) });
    const how = reservationLabel(f.reservedIndentNo);
    rows.push({ key: `STORE|${f.id}`, group: 'UNCUT_ASSIGNED', remark, orderId, poNumber, party, markNo: null, partCode: null, section: f.section || m?.label || f.sectionKey, lengthMm: f.lengthMm, pcs: f.qty, kg, stage: f.kind === 'OFFCUT' ? 'Offcut' : 'Uncut bar', marking: '–', markedPcs: 0, divertiblePcs: 0, divertibleKg: 0, lockedKg: kg, status: remark ?? how, canGoTo: [], sourceId: f.id, note: [f.location, f.note].filter(Boolean).join(' · ') || null, keyway: isSquareBar(f.sectionKey, m?.sectionType), ...storeDatesOf(f.id) });
  }
  for (const c of cutPieces) {
    const m = kgpm.get(c.sectionKey);
    const kg = m ? r3((c.pcs * c.lengthMm * m.kgPerM.toNumber()) / 1000) : 0;
    // Finished parts ([FINISHED], e.g. Satya's planning 65) and pieces on hold ([ON HOLD]) – Puja 09-12-2026.
    const use = cutPieceUse(c.note);
    const held = cutPieceHeld.get(c.id) ?? 0;
    // No length on record (GALV sheet rows) = to be measured; it never matches an order till then.
    const remark = c.lengthMm <= 0 ? 'Length and weight to be measured' : use === 'HOLD' ? holdReasonOf(c.note) : held >= c.pcs ? 'Chosen for an order – with Puja' : undefined;
    items.push({ group: 'CUT_NOT_ASSIGNED', orderId: null, poNumber: null, party: null, kg, valueRs: stockValue(kg, secRate(c.sectionKey), true, s) });
    const age = stockAgeDays(c.createdAt.toISOString(), todayIst);
    const aged = !remark && agedForDecision(age, s.cutUnassignedFlagDays);
    const freeTxt = [held > 0 && held < c.pcs ? `${held} pcs allocation pending Puja` : null, c.physicalVerificationPending ? 'Free · physical verification pending' : 'Free'].filter(Boolean).join(' · ');
    rows.push({ key: `CUTPIECE|${c.id}`, group: 'CUT_NOT_ASSIGNED', remark, orderId: null, poNumber: null, party: null, markNo: c.markNo, partCode: c.partCode, section: c.sectionLabel || m?.label || c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, kg, stage: /\[MADE( OK)?\]/.test(c.note ?? '') ? 'Work done (stock take)' : use === 'SAME_MARK' ? (isGalvanisedPiece(c.note) ? 'Finished part (galvanised)' : 'Finished part') : use === 'HOLD' ? 'Finished part' : 'Cut piece', marking: c.markNo ? `Marked ${c.markNo}` : 'Not marked', markedPcs: c.markNo ? c.pcs : 0, divertiblePcs: 0, divertibleKg: 0, lockedKg: 0, status: remark ?? [freeTxt, aged && `over ${s.cutUnassignedFlagDays} d – decide reuse or scrap`].filter(Boolean).join(' · '), canGoTo: [], sourceId: c.id, note: [c.grade, c.heatNo && `heat ${c.heatNo}`, c.nablOpen && 'NABL to be arranged', c.location, use !== 'ANY' ? c.note : null].filter(Boolean).join(' · ') || null, ageDays: age, aged, stockSource: 'CUT_PIECE', scrapRequestId: scrapReq.get(`cut_piece_stock:${c.id}`) ?? null, keyway: isSquareBar(c.sectionKey, m?.sectionType), inStockSince: istDay(c.createdAt), lastEntryDate: null });
  }

  const tree = buildStockTree(items);
  const po = new Map(orders.map((o) => [o.orderId, o.poNumber]));
  const missing = [...new Set(logs.map((l) => l.orderId).filter((id) => !po.has(id)))];
  if (missing.length) for (const o of await prisma.order.findMany({ where: { id: { in: missing } }, select: { id: true, poNumber: true } })) po.set(o.id, o.poNumber);
  const log: ExecLogRow[] = logs.map((l) => ({ id: l.id, orderId: l.orderId, poNumber: po.get(l.orderId) ?? null, kind: l.kind, loadNo: l.loadNo, readyMt: l.readyKg ? Math.round(l.readyKg.toNumber()) / 1000 : null, recipient: l.recipient, status: l.status, reason: l.reason, message: l.message, createdAt: l.createdAt.toISOString(), createdByName: l.createdByName }));
  return {
    money,
    tree: money ? tree : stripTreeMoney(tree),
    rows: rows.sort((a, b) => (a.poNumber ?? '~').localeCompare(b.poNumber ?? '~') || b.kg - a.kg),
    progress: progress.sort((a, b) => (a.deliveryDue ?? '9999').localeCompare(b.deliveryDue ?? '9999')),
    log,
    pendingReassign,
    cutFlagDays: s.cutUnassignedFlagDays,
    cutAged: (() => {
      const a = rows.filter((r) => r.aged);
      return { rows: a.length, pcs: a.reduce((t, r) => t + r.pcs, 0), kg: r3(a.reduce((t, r) => t + r.kg, 0)) };
    })(),
    settingsPending: pendingSettings.map((p) => p.label),
    readyDefinition: s.readyDefinition,
    valuation: s.valuation,
    canEdit: can(role, 'production.edit'),
  };
}

/** Execution plan log of one order (order page / Summary). */
export async function orderExecLog(orderId: number): Promise<ExecLogRow[]> {
  const rows = await prisma.execPlanLog.findMany({ where: { orderId }, orderBy: { id: 'desc' }, take: 200 });
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  return rows.map((l) => ({ id: l.id, orderId: l.orderId, poNumber: o?.poNumber ?? null, kind: l.kind, loadNo: l.loadNo, readyMt: l.readyKg ? Math.round(l.readyKg.toNumber()) / 1000 : null, recipient: l.recipient, status: l.status, reason: l.reason, message: l.message, createdAt: l.createdAt.toISOString(), createdByName: l.createdByName }));
}
