import 'server-only';
import { prisma } from '@/lib/prisma';
import { REGISTER_SOURCE, poKey } from '@/lib/register/transform';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';

// Read-only views of the migrated planning register (source REGISTER_2811), for Satya to validate
// open orders. Nothing here writes: corrections go through the importer (--correction) or the app.

const n = (v: { toNumber(): number } | null) => (v === null ? null : v.toNumber());
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface RegisterLineView {
  id: number;
  sheetRow: number;
  planningNo: string;
  planningDate: string | null;
  mcNo: string | null;
  poNumber: string;
  poNumberRaw: string;
  splitCount: number;
  bomSlNo: string | null;
  item: string | null;
  member: string | null;
  markNo: string | null;
  rmType: string | null;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  cuttingLengthMm: number | null;
  prodUnitWtKg: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  reqNos: number | null;
  reqKg: number | null;
  combinedReqNos: number | null;
  combinedReqKg: number | null;
  rmIndentWtKg: number | null;
  indentKind: string;
  indentNo: string | null;
  indentNote: string | null;
  rmOrderLengthMm: number | null;
  rmKgPerM: number | null;
  rmKgPerMIs: number | null;
  kgmDiffPct: number | null;
  rmOrderQty: number | null;
  rmReceivedQty: number | null;
  route: string[];
  anlParty: string | null;
  giParty: string | null;
  jobAllocatedTo: string | null;
  jobTargetDate: string | null;
  jobActualReturnDate: string | null;
  processDone: Record<string, { nos: number | string | null; kg: number | string | null }>;
  jobWork: Record<string, { nos: number | string | null; kg: number | string | null }>;
  inspectionOffer: string | null;
  inspectionDone: string | null;
  diReceived: string | null;
  drawingUrl: string | null;
  estFinishWtKg: number | null;
  actualFinishWtKg: number | null;
  flags: string[];
  tbcFields: string[];
  bomPieceId: number | null;
}

export interface RegisterLotView {
  planningNo: string;
  poNumber: string;
  planningDate: string | null;
  planningQty: number | null;
  uom: string | null;
  mcNo: string | null;
  mcDate: string | null;
  mcQty: number | null;
  requireDate: string | null;
  lineCount: number;
  splitUnclear: boolean;
}

export interface RegisterView {
  lots: RegisterLotView[];
  /** Repeated lines (same planning no + PO + mark + item + qty) not shown and not counted (Puja 01-12-2026). */
  hiddenDuplicates: number;
  lines: RegisterLineView[];
  client: string | null;
  project: string | null;
  state: string | null;
}

async function load(where: { orderId?: number; poNumber?: string }): Promise<RegisterView> {
  const [lots, lines, hiddenDuplicates] = await Promise.all([
    prisma.registerPlanningLot.findMany({ where: { source: REGISTER_SOURCE, ...where }, orderBy: [{ planningDate: 'asc' }, { planningNo: 'asc' }] }),
    prisma.registerLine.findMany({
      where: { source: REGISTER_SOURCE, duplicateOfId: null, ...where },
      include: { lot: { select: { planningNo: true, planningDate: true, mcNo: true } } },
      orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }],
    }),
    prisma.registerLine.count({ where: { source: REGISTER_SOURCE, NOT: { duplicateOfId: null }, ...where } }),
  ]);
  return {
    hiddenDuplicates,
    client: lines[0]?.client ?? null,
    project: lines[0]?.project ?? null,
    state: lines[0]?.state ?? null,
    lots: lots.map((l) => ({
      planningNo: l.planningNo,
      poNumber: l.poNumber,
      planningDate: ymd(l.planningDate),
      planningQty: n(l.planningQty),
      uom: l.uom,
      mcNo: l.mcNo,
      mcDate: ymd(l.mcDate),
      mcQty: n(l.mcQty),
      requireDate: ymd(l.requireDate),
      // Lines shown (repeats not counted).
      lineCount: lines.filter((x) => x.lotId === l.id).length,
      splitUnclear: l.splitUnclear,
    })),
    lines: lines.map((l) => ({
      id: l.id,
      sheetRow: l.sheetRow,
      planningNo: l.lot.planningNo,
      planningDate: ymd(l.lot.planningDate),
      mcNo: l.lot.mcNo,
      poNumber: l.poNumber,
      poNumberRaw: l.poNumberRaw,
      splitCount: l.splitCount,
      bomSlNo: l.bomSlNo,
      item: l.itemDescription,
      member: l.memberDescription,
      markNo: l.markNo,
      rmType: l.rmType,
      section: l.section,
      lengthMm: n(l.lengthMm),
      unitWtKg: n(l.unitWtKg),
      cuttingLengthMm: n(l.cuttingLengthMm),
      prodUnitWtKg: n(l.prodUnitWtKg),
      qtyPerSet: n(l.qtyPerSet),
      sets: n(l.setsRequired),
      reqNos: n(l.reqNos),
      reqKg: n(l.reqKg),
      combinedReqNos: n(l.combinedReqNos),
      combinedReqKg: n(l.combinedReqKg),
      rmIndentWtKg: n(l.rmIndentWtKg),
      indentKind: l.indentKind,
      indentNo: l.indentNo,
      indentNote: l.indentNote,
      rmOrderLengthMm: n(l.rmOrderLengthMm),
      rmKgPerM: n(l.rmKgPerM),
      rmKgPerMIs: n(l.rmKgPerMIs),
      kgmDiffPct: n(l.kgmDiffPct),
      rmOrderQty: n(l.rmOrderQty),
      rmReceivedQty: n(l.rmReceivedQty),
      route: l.route,
      anlParty: l.anlParty,
      giParty: l.giParty,
      jobAllocatedTo: l.jobAllocatedTo,
      jobTargetDate: ymd(l.jobTargetDate),
      jobActualReturnDate: ymd(l.jobActualReturnDate),
      processDone: (l.processDone ?? {}) as RegisterLineView['processDone'],
      jobWork: (l.jobWork ?? {}) as RegisterLineView['jobWork'],
      inspectionOffer: l.inspectionOffer,
      inspectionDone: l.inspectionDone,
      diReceived: l.diReceived,
      drawingUrl: l.drawingUrl,
      estFinishWtKg: n(l.estFinishWtKg),
      actualFinishWtKg: n(l.actualFinishWtKg),
      flags: l.flags,
      tbcFields: l.tbcFields,
      bomPieceId: l.bomPieceId,
    })),
  };
}

export const getRegisterForOrder = (orderId: number) => load({ orderId });

/** One PO / planning ref of the register (also the ones with no order in the app). */
export async function getRegisterForPo(po: string) {
  const exact = await load({ poNumber: po });
  if (exact.lines.length) return exact;
  // Spacing / case differences in a typed link.
  const all = await prisma.registerPlanningLot.findMany({ where: { source: REGISTER_SOURCE }, select: { poNumber: true }, distinct: ['poNumber'] });
  const hit = all.find((l) => poKey(l.poNumber) === poKey(po));
  return hit ? load({ poNumber: hit.poNumber }) : exact;
}

export interface RegisterPoRow {
  poNumber: string;
  orderId: number | null;
  client: string | null;
  project: string | null;
  state: string | null;
  lots: number;
  lines: number;
  reqKg: number;
  tbc: number;
  splitUnclear: number;
  kgmDiff: number;
  lastPlanning: string | null;
}

/** Every PO in the register with its counts and flags. */
export async function listRegisterPos(): Promise<RegisterPoRow[]> {
  const rows = await prisma.$queryRaw<
    { po_number: string; order_id: number | null; client: string | null; project: string | null; state: string | null; lots: bigint; lines: bigint; req_kg: number | null; tbc: bigint; split_unclear: bigint; kgm_diff: bigint; last_planning: Date | null }[]
  >`SELECT l.po_number, max(l.order_id) AS order_id,
      coalesce((SELECT ${CLIENT_LABEL_SQL} FROM orders o WHERE o.id = max(l.order_id)), max(l.client)) AS client, max(l.project) AS project, max(l.state) AS state,
      count(DISTINCT l.lot_id) AS lots, count(*) AS lines, sum(l.req_kg)::float AS req_kg,
      count(*) FILTER (WHERE 'TBC' = ANY(l.flags)) AS tbc,
      count(*) FILTER (WHERE 'QTY_SPLIT_UNCLEAR' = ANY(l.flags)) AS split_unclear,
      count(*) FILTER (WHERE 'KGM_DIFF_IS' = ANY(l.flags)) AS kgm_diff,
      max(p.planning_date) AS last_planning
    FROM register_lines l JOIN register_planning_lots p ON p.id = l.lot_id
    WHERE l.source = ${REGISTER_SOURCE} AND l.duplicate_of_id IS NULL
    GROUP BY l.po_number
    ORDER BY max(p.planning_date) DESC NULLS LAST, l.po_number`;
  return rows.map((r) => ({
    poNumber: r.po_number,
    orderId: r.order_id,
    client: r.client,
    project: r.project,
    state: r.state,
    lots: Number(r.lots),
    lines: Number(r.lines),
    reqKg: Math.round(r.req_kg ?? 0),
    tbc: Number(r.tbc),
    splitUnclear: Number(r.split_unclear),
    kgmDiff: Number(r.kgm_diff),
    lastPlanning: ymd(r.last_planning),
  }));
}
