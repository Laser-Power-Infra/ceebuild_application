import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { fetchFacet, fetchPage, plain, type FieldSql, type TableSpec } from '@/lib/serverTable';
import { planIndent, type CutSettings, type IndentPlan, type ReplanResult } from '@/lib/planning/cutting';
import { mapLots, type DemandPiece, type LotMapping, type MapLotInput, type MapResult } from '@/lib/planning/lotMapping';
import { familyOf, pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { getPlanSettings } from '@/modules/settings/server';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import {
  OVERRIDE_DECISIONS,
  USABLE_DECISIONS,
  type CuttingPlanView,
  type LotDecision,
  type LotRow,
  type LotsMeta,
  type ReceiptLotView,
  type ReceiptMappingView,
  type ReceiptOptions,
  type ReceiptView,
} from '../columns';
import { ORDERED_TO_KINDS, matchReceipts, orderedToLabel, type OrderedTo, type OrderedToKind } from '@/lib/planning/indentView';
import { assertItemsVerified, audit, loadPlanningInput, lockOrder, type PlanningInput, type Tx } from './common';
import { readTcOnUpload } from '@/modules/stores/server/tcReadHook';
import { saveIndent } from './indents';
import { requireVendor } from '@/modules/vendor/server/master';
import { nablOpenLots } from '@/modules/qa/server/service';
import { assertPlausibleWeights, hasWeighedKgColumn, kgPerMOf, saveWeighedKg, supplyStepMm } from './receiptWeight';
import { supplyLengthStatus } from '@/lib/rm/supplyLength';
import { lotWeights } from '@/lib/stores/inward';
import { pendingReasonOf } from '@/lib/rm/lotAllocate';
import { allocateAndReserve, lotAllocationViews, orderLotIds, type LotAllocView } from './lotAllocations';
import { autoPartDrawingsAfterReceipt } from './receiptDrawings';
import { BACKFILL_NO_PREFIX } from '@/lib/inspection/inspectionBackfill';

const yesNo = (v: unknown): boolean | null => (v === true || v === 'YES' || v === 'yes' ? true : v === false || v === 'NO' || v === 'no' ? false : null);
const sql = Prisma.sql;
/** Planning a large BOM can take longer than Prisma's 5 s default. */
const PLAN_TX = { timeout: 60_000, maxWait: 10_000 };
type Input = Record<string, unknown>;

const str = (v: unknown, max = 200) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
const int = (v: unknown, label: string, min: number, max: number) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  const n = Number(s);
  if (!s || !Number.isInteger(n) || n < min || n > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
};
const optKg = (v: unknown, label: string) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`${label} must be a positive number.`);
  return Math.round(n * 1000) / 1000;
};
const reqDate = (v: unknown, label: string) => {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new UserError(`${label} is required.`);
  return new Date(`${s}T00:00:00Z`);
};

/**
 * OK / SHORT (below ordered: no negative tolerance) / OVER_TOL (above the ordered length rounded UP to the supplier
 * step (exec_settings RM_SUPPLY_STEP_MM) + plus tolerance – Puja 06-12-2026: 5510 against 5496 = OK).
 */
export function lengthStatusOf(ordered: number, measured: number, tolPlusMm: number, stepMm = 0): 'OK' | 'SHORT' | 'OVER_TOL' {
  return supplyLengthStatus(ordered, measured, tolPlusMm, stepMm).status;
}

/** Sections the order's current BOM uses (key -> label), GTP label first. */
async function bomSections(tx: Tx | typeof prisma, orderId: number) {
  const rows = await tx.$queryRaw<{ key: string; label: string }[]>(sql`SELECT p.section_key AS key,
      coalesce(max(s.label), max(p.section), p.section_key) AS label
    FROM bom_pieces p LEFT JOIN section_master s ON s.section_key = p.section_key
    WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = ${orderId}) AND p.section_key IS NOT NULL AND NOT p.scope_removed AND NOT p.client_supply
    GROUP BY p.section_key ORDER BY 2`);
  return new Map(rows.map((r) => [r.key, r.label]));
}

export async function receiptOptions(orderId: number): Promise<ReceiptOptions> {
  const [sections, indents, settings, order, masters] = await Promise.all([
    bomSections(prisma, orderId),
    prisma.rmIndent.findMany({
      where: { orderId, status: { not: 'CANCELLED' } },
      orderBy: { id: 'desc' },
      select: { id: true, indentNo: true, kind: true, status: true, lines: { orderBy: { id: 'asc' }, select: { id: true, sectionKey: true, sectionLabel: true, barLengthMm: true, orderedToKind: true, orderedToName: true, orderRef: true, orderedBars: true, bars: true, bufferBars: true, vendorId: true, orderNote: true } } },
    }),
    getPlanSettings(),
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
  ]);
  const lengths = new Map<string, { sectionKey: string; barLengthMm: number }>();
  for (const i of indents) for (const l of i.lines) lengths.set(`${l.sectionKey}|${l.barLengthMm}`, l);
  return {
    sections: [...sections].map(([sectionKey, label]) => ({ sectionKey, label })),
    indents: indents.map((i) => ({ id: i.id, indentNo: i.indentNo, kind: i.kind, status: i.status })),
    orderedLengths: [...lengths.values()].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey) || b.barLengthMm - a.barLengthMm),
    tolPlusMm: settings.tolPlusMm,
    orderLabel: order ? `${order.poNumber}${orderClientLabel(order) ? ` · ${orderClientLabel(order)}` : ''}` : `Order ${orderId}`,
    sectionKgm: Object.fromEntries(masters.map((m) => [m.sectionKey, m.kgPerM.toNumber()])),
    poLines: indents.flatMap((i) =>
      i.lines
        .filter((l) => l.orderedToKind === 'SUPPLIER' || l.orderedToKind === 'LOCAL_PURCHASE')
        .map((l) => ({
          id: l.id,
          indentId: i.id,
          sectionKey: l.sectionKey,
          barLengthMm: l.barLengthMm,
          vendorId: l.vendorId,
          label: `${i.indentNo} · ${l.sectionLabel ?? l.sectionKey} ${l.barLengthMm} mm x ${l.orderedBars ?? l.bars + l.bufferBars}${l.orderedToName ? ` · ${l.orderedToName}` : ''}${l.orderRef ? ` PO ${l.orderRef}` : ''}${l.orderNote ? ` (${l.orderNote})` : ''}`,
        })),
    ),
  };
}

// ------------------------------------------------------------- auto-mapping (Puja 28-11-2026)

interface MappingRun {
  input: PlanningInput;
  result: MapResult;
  scrapLimitPct: number;
}

type LotRowDb = Awaited<ReturnType<typeof prisma.rmReceiptLot.findMany>>[number];

/**
 * Mapping input of the order's lots: kg/m, the planned pattern of the ordered length (latest
 * primary indent), the RM rate for the debit note, and any Admin override / old debit-note decision.
 */
export async function lotInputs(tx: Tx | typeof prisma, orderId: number, input: PlanningInput, lots: LotRowDb[]): Promise<MapLotInput[]> {
  const keys = [...new Set(lots.map((l) => l.sectionKey))];
  const indent = await tx.rmIndent.findFirst({ where: { orderId, status: { not: 'CANCELLED' }, kind: 'PRIMARY' }, orderBy: { id: 'desc' }, select: { plan: true } });
  const patterns = ((indent?.plan as unknown as IndentPlan | null)?.patterns ?? []).filter((p) => p.lineType !== 'STOCK');
  const plannedFor = (key: string, len: number) => {
    const m = patterns.filter((p) => p.sectionKey === key && p.barLengthMm === len).sort((a, b) => b.count - a.count)[0];
    return m ? m.cuts.map((c) => c.lengthMm) : null;
  };
  const rates = await allRates();
  const t = new Date().toISOString().slice(0, 10);
  const rateOf = (key: string) => (pickRate(rates, 'RM_RATE', key, t, false) ?? pickRate(rates, 'RM_RATE', familyOf(key), t, false))?.value ?? null;
  const kgm = new Map((await tx.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  return lots.map((l) => ({
    id: l.id,
    sectionKey: l.sectionKey,
    sectionLabel: l.sectionLabel ?? l.sectionKey,
    orderedLengthMm: l.orderedLengthMm,
    measuredLengthMm: l.measuredLengthMm,
    nos: l.nos,
    kgPerM: input.sections[l.sectionKey]?.kgPerM ?? kgm.get(l.sectionKey) ?? null,
    plannedCuts: plannedFor(l.sectionKey, l.orderedLengthMm),
    ratePerKg: rateOf(l.sectionKey),
    // An Admin override (remark set) keeps its decision; old DEBIT_NOTE entries and lots on hold for the vendor's reply
    // (VENDOR_HOLD, Puja 06-12-2026) keep theirs too.
    overrideDecision: l.overrideRemark || l.decision === 'DEBIT_NOTE' || l.decision === 'VENDOR_HOLD' ? (l.decision as Exclude<LotDecision, 'DELETED'>) : null,
  }));
}

/**
 * Map every lot of the order against the open demand of its section: this order's BOM pieces
 * first, then the other open orders (✓ Correct BOM, not cancelled) using that section. Returns
 * an error text instead when the order cannot be planned yet (no / draft BOM).
 */
async function computeMapping(tx: Tx | typeof prisma, orderId: number): Promise<MappingRun | { error: string }> {
  // Deleted lots (entry delete approved, Puja 07-12-2026) are never mapped / re-decided again.
  const lots = await tx.rmReceiptLot.findMany({ where: { receipt: { orderId }, decision: { not: 'DELETED' } }, orderBy: { id: 'asc' } });
  let input: PlanningInput;
  try {
    input = await loadPlanningInput(tx, orderId);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const settings = await getPlanSettings();
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  const demand: Record<string, DemandPiece[]> = {};
  for (const p of input.pieces) (demand[p.sectionKey] ??= []).push({ orderId, poNumber: order?.poNumber ?? '', markNo: p.markNo, lengthMm: p.lengthMm, qty: p.qty, sectionKey: p.sectionKey });
  const keys = [...new Set(lots.map((l) => l.sectionKey))];
  if (keys.length) {
    const other = await tx.$queryRaw<{ orderId: number; poNumber: string; markNo: string | null; sectionKey: string; lengthMm: number; qty: number }[]>(sql`
      SELECT o.id AS "orderId", o.po_number AS "poNumber", p.mark_no AS "markNo", p.section_key AS "sectionKey", p.length_mm AS "lengthMm", round(p.total_qty)::int AS qty
      FROM orders o
      JOIN bom_uploads u ON u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND u.status = 'CORRECT'
      JOIN bom_pieces p ON p.upload_id = u.id
      WHERE o.id <> ${orderId} AND o.cancel_status IS NULL AND p.section_key IN (${Prisma.join(keys)}) AND p.length_mm > 0 AND p.total_qty > 0 AND NOT p.scope_removed AND NOT p.client_supply
      ORDER BY o.po_date, o.id, p.row_no`);
    for (const p of other) (demand[p.sectionKey] ??= []).push({ orderId: p.orderId, poNumber: p.poNumber, markNo: (p.markNo ?? '').toUpperCase(), lengthMm: p.lengthMm, qty: p.qty, sectionKey: p.sectionKey });
  }
  const mapIn = await lotInputs(tx, orderId, input, lots);
  const result = mapLots(mapIn, demand, {
    kerfMm: settings.kerfMm,
    endAllowanceMm: settings.endAllowanceMm,
    minOffcutMm: settings.minOffcutMm,
    scrapLimitPct: settings.replanScrapLimitPct,
    ownOrderId: orderId,
  });
  return { input, result, scrapLimitPct: settings.replanScrapLimitPct };
}

/** Re-run the mapping and store each lot's decision, reason, mapping and debit note value. */
export async function remapOrder(tx: Tx, orderId: number) {
  const run = await computeMapping(tx, orderId);
  if ('error' in run) {
    // Not swallowed (Puja 06-12-2026): the reason is stored on every lot still pending, e.g. "Pending – BOM draft (validate BOM)".
    const reason = `${pendingReasonOf(run.error)}: ${run.error}`.slice(0, 2000);
    await tx.rmReceiptLot.updateMany({ where: { receipt: { orderId }, decision: 'PENDING', overrideRemark: null }, data: { decisionReason: reason } });
    return run;
  }
  for (const m of run.result.lots) {
    await tx.rmReceiptLot.update({
      where: { id: m.lotId },
      data: {
        decision: m.decision,
        autoDecision: m.autoDecision,
        decisionReason: m.reason.slice(0, 2000),
        mapping: m as unknown as Prisma.InputJsonValue,
        debitKg: m.debitKg || null,
        debitAmount: m.debitAmount,
      },
    });
  }
  return run;
}

/** Result screen data: rejected lengths, shortfall after mapping (+ proposed indent), debit notes. */
export async function receiptMapping(orderId: number): Promise<ReceiptMappingView> {
  const settings = await getPlanSettings();
  const empty: ReceiptMappingView = { error: null, scrapLimitPct: settings.replanScrapLimitPct, rejected: [], debitNotes: [], shortfall: [], proposed: [], proposedWtKg: 0 };
  const n = await prisma.rmReceiptLot.count({ where: { receipt: { orderId } } });
  if (n === 0) return empty;
  const run = await computeMapping(prisma, orderId);
  if ('error' in run) return { ...empty, error: run.error };
  const own = run.result.shortfall.filter((p) => p.orderId === orderId);
  const label = (k: string) => run.input.sections[k]?.label ?? k;
  const byMark = new Map<string, ReceiptMappingView['shortfall'][number]>();
  for (const p of own) {
    const sk = p.sectionKey ?? '';
    const id = `${sk}|${p.markNo}|${p.lengthMm}`;
    const cur = byMark.get(id);
    if (cur) cur.qty += p.qty;
    else byMark.set(id, { sectionKey: sk, sectionLabel: label(sk), markNo: p.markNo, lengthMm: p.lengthMm, qty: p.qty });
  }
  const shortfall = [...byMark.values()].sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || b.lengthMm - a.lengthMm);
  let proposed: ReceiptMappingView['proposed'] = [];
  let proposedWtKg = 0;
  if (shortfall.length) {
    try {
      const plan = planIndent(
        shortfall.map((s) => ({ markNo: s.markNo, sectionKey: s.sectionKey, lengthMm: s.lengthMm, qty: s.qty })),
        run.input.sections,
        run.input.settings,
        'MIXED',
      );
      proposed = plan.lines.map((l) => ({ sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, bars: l.bars + l.bufferBars, wtKg: l.wtKg }));
      proposedWtKg = plan.totals.wtKg;
    } catch (e) {
      return { ...empty, rejected: run.result.rejected, debitNotes: run.result.debitNotes, shortfall, error: `Shortfall indent: ${(e as Error).message}` };
    }
  }
  return { error: null, scrapLimitPct: run.scrapLimitPct, rejected: run.result.rejected, debitNotes: run.result.debitNotes, shortfall, proposed, proposedWtKg };
}

/** GRN with its lots. Every lot is saved as "Received – pending mapping", then auto-mapped (no rejection at entry). */
export async function addReceipt(orderId: number, i: Input, user: AuthUser, opts: { partDrawings?: boolean } = {}) {
  const settings = await getPlanSettings();
  const [stepMm, weighedCol] = await Promise.all([supplyStepMm().catch(() => 0), hasWeighedKgColumn()]);
  const rawSections = (Array.isArray(i.lots) ? (i.lots as Input[]) : []).map((l) => String(l?.section ?? '').trim()).filter(Boolean);
  const kgm = await kgPerMOf([...rawSections, ...rawSections.map((s) => toSectionKey(s) ?? '')]);
  const saved = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const receiptNo = str(i.receiptNo, 100)?.toUpperCase();
    if (!receiptNo) throw new UserError('Receipt / GRN no is required.');
    if (await tx.rmReceipt.findUnique({ where: { orderId_receiptNo: { orderId, receiptNo } }, select: { id: true } })) {
      throw new UserError(`Receipt ${receiptNo} is already entered on this order.`);
    }
    let indentId: number | null = null;
    if (i.indentId !== null && i.indentId !== undefined && i.indentId !== '') {
      const ind = await tx.rmIndent.findUnique({ where: { id: Number(i.indentId) || 0 }, select: { id: true, orderId: true, status: true, indentNo: true } });
      if (!ind || ind.orderId !== orderId) throw new UserError('That indent is not on this order.');
      if (ind.status === 'CANCELLED') throw new UserError('That indent is cancelled.');
      // Fix 18 (Puja 06-12-2026, IND-2-2 / IND-2-3 Lanarsy): no receipt against a Draft indent; a legacy indent is a record only.
      if (ind.status === 'DRAFT') throw new UserError(`Indent ${ind.indentNo} is still a Draft – issue the indent first, then enter the receipt.`);
      if (ind.status === 'LEGACY') throw new UserError(`Indent ${ind.indentNo} is a legacy record (old closed contract) – no receipt can be entered on it.`);
      indentId = ind.id;
    }
    // Vendor master (Puja 01-12-2026): the supplier is picked from the master, never typed.
    const vendor = await requireVendor(tx, i.vendorId, ['RM_SUPPLIER', 'BOUGHT_OUT'], 'Supplier');
    const lineIds = new Set(indentId ? (await tx.rmIndentLine.findMany({ where: { indentId }, select: { id: true } })).map((l) => l.id) : []);
    const photos = (Array.isArray(i.photos) ? i.photos : [])
      .map((p) => (p && typeof p === 'object' ? (p as Input) : {}))
      .filter((p) => /^rm-receipts\//.test(String(p.key ?? '')))
      .slice(0, 20)
      .map((p) => ({ key: String(p.key), name: String(p.name ?? '').slice(0, 200) }));
    const millTcKey = /^rm-receipts\//.test(String(i.millTcKey ?? '')) ? String(i.millTcKey) : null;
    const invoiceRate = optKg(i.invoiceRate, 'Invoice rate (Rs/kg)');
    const sections = await bomSections(tx, orderId);
    const rawLots = (Array.isArray(i.lots) ? i.lots : []) as Input[];
    const lots = rawLots
      .filter((l) => l && (String(l.section ?? '').trim() || String(l.measuredLengthMm ?? '').trim() || String(l.nos ?? '').trim()))
      .map((l, n) => {
        const label = `Lot ${n + 1}`;
        const rawSection = String(l.section ?? '').trim();
        const key = sections.has(rawSection) ? rawSection : toSectionKey(rawSection);
        if (!key) throw new UserError(`${label}: section is required.`);
        if (!sections.has(key)) throw new UserError(`${label}: section ${l.section} is not in this order's BOM.`);
        const ordered = int(l.orderedLengthMm, `${label}: ordered length (mm)`, 100, 20000);
        const measured = int(l.measuredLengthMm, `${label}: measured length (mm)`, 100, 20000);
        const nos = int(l.nos, `${label}: nos`, 1, 1_000_000);
        const status = lengthStatusOf(ordered, measured, settings.tolPlusMm, stepMm);
        const lineId = Number(l.indentLineId) || null;
        if (lineId && !lineIds.has(lineId)) throw new UserError(`${label}: that PO line is not on the chosen indent.`);
        return {
          indentLineId: lineId,
          sectionKey: key,
          sectionLabel: sections.get(key) ?? key,
          orderedLengthMm: ordered,
          measuredLengthMm: measured,
          nos,
          wtKg: optKg(l.wtKg, `${label}: wt`),
          heatNo: str(l.heatNo, 50),
          location: str(l.location, 100),
          lengthStatus: status,
          decision: 'PENDING',
          debitNoteNo: null,
          remarks: str(l.remarks, 500),
        };
      });
    if (lots.length === 0) throw new UserError('Add at least one lot (section, lengths, nos).');
    // Fix 16: a typed weight far from the standard (MT typed as kg, truck total on each row) is refused.
    await assertPlausibleWeights(lots.map((l, n) => ({ label: `Lot ${n + 1} (${l.sectionLabel})`, sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.nos, wtKg: l.wtKg })));

    // Lot kg = standard kg (length × nos × section master kg/m); the typed weighbridge kg is kept apart (weighed_kg).
    const weighed = lots.map((l) => {
      const w = lotWeights({ typedKg: l.wtKg, lengthMm: l.measuredLengthMm, nos: l.nos, kgPerM: kgm.get(l.sectionKey) ?? null });
      l.wtKg = w.wtKg;
      return w.weighedKg;
    });
    const receipt = await tx.rmReceipt.create({
      data: {
        orderId,
        indentId,
        receiptNo,
        receiptDate: reqDate(i.date, 'Receipt date'),
        supplier: vendor.name,
        vendorId: vendor.id,
        vehicleNo: str(i.vehicleNo, 30)?.toUpperCase() ?? null,
        invoiceNo: str(i.invoiceNo, 100),
        invoiceRate,
        millTcKey,
        millTcName: millTcKey ? str(i.millTcName, 200) : null,
        millTcMake: str(i.millTcMake, 100),
        // Supply conditions at unloading (Satya 01-12-2026): YES / NO / blank (not checked / n.a.).
        bundlingOk: yesNo(i.bundlingOk),
        spacersOk: yesNo(i.spacersOk),
        handlingRemarks: str(i.handlingRemarks, 500),
        photos,
        remarks: str(i.remarks, 1000),
        createdById: user.id,
        createdByName: user.name,
        lots: { create: lots },
      },
      select: { id: true },
    });
    await audit(tx, user, 'rm_receipts', receipt.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, receiptNo, indentId, vendorId: vendor.id, vendor: vendor.name, vehicleNo: i.vehicleNo ?? null, millTc: !!millTcKey, bundlingOk: yesNo(i.bundlingOk), spacersOk: yesNo(i.spacersOk), photos: photos.length, lots, weighbridgeKg: weighed });
    if (weighedCol && weighed.some((w) => w !== null)) {
      const ids = (await tx.rmReceiptLot.findMany({ where: { receiptId: receipt.id }, orderBy: { id: 'asc' }, select: { id: true } })).map((l) => l.id);
      await saveWeighedKg(tx, ids.map((id, n) => ({ lotId: id, kg: weighed[n] ?? null })));
    }

    const notes: string[] = [];
    const run = await remapOrder(tx, orderId);
    if ('error' in run) notes.push(`Lots saved as "Received – pending mapping": ${run.error}`);
    else {
      const newIds = new Set((await tx.rmReceiptLot.findMany({ where: { receiptId: receipt.id }, select: { id: true } })).map((l) => l.id));
      const mine = run.result.lots.filter((m) => newIds.has(m.lotId));
      const rp = mine.filter((m) => m.decision === 'ACCEPTED_REPLANNED');
      const rj = mine.filter((m) => m.decision === 'REJECTED');
      if (rp.length) notes.push(`${rp.length} short lot(s) accepted re-planned (debit note for the short length).`);
      if (rj.length) notes.push(`${rj.length} lot(s) rejected in whole: ${rj.map((m) => `${m.sectionLabel} ${m.measuredLengthMm} mm x ${m.nos}`).join(', ')}. See the reason on the lot.`);
    }
    const over = lots.filter((l) => l.lengthStatus === 'OVER_TOL');
    if (over.length) notes.push(`${over.length} lot(s) longer than ordered + ${settings.tolPlusMm} mm: accepted, check the supplier's invoice weight.`);
    return { id: receipt.id, warning: notes.length ? notes.join(' ') : null };
  });
  // Puja 11-12-2026 (always on, read on upload): the mill TC attached on the receipt gets its TC record and is read at
  // once – in the background, after the save (never waits, never fails the receipt).
  if (/^rm-receipts\//.test(String(i.millTcKey ?? ''))) readTcOnUpload({ receiptIds: [saved.id] }, user);
  // Lots -> orders (Puja 06-12-2026): indent line's order first, then other orders by priority, the rest Free stock. The
  // receipt's own order is reserved by the caller.
  const lotIds = (await prisma.rmReceiptLot.findMany({ where: { receiptId: saved.id }, select: { id: true } })).map((l) => l.id);
  const a = await allocateAndReserve(lotIds, user, [orderId]);
  // Backlog 1.9: material indented (ISSUED indent) + received = the order's missing part drawings are generated
  // (never fails the receipt). opts.partDrawings false = the caller does it once per order (stores inward).
  const pd = opts.partDrawings === false ? null : await autoPartDrawingsAfterReceipt(orderId, user);
  // Mill TC uploaded with the purchase line (Puja 17-12-2026) goes on this receipt by itself.
  const ptc = await (await import('@/modules/stores/server/purchaseTc')).attachPurchaseTcs(orderId, user).catch(() => 0);
  const warning = [saved.warning, a, pd, ptc ? `Mill TC from the purchase attached (${ptc}).` : null].filter(Boolean).join(' ');
  return warning ? { ...saved, warning } : saved;
}

/**
 * BOM marked ✓ Correct (DRAFT -> CORRECT, Puja 06-12-2026): lots left "Pending – BOM draft" are mapped now, allocated,
 * and the order's bars reserved. Never throws (the BOM confirmation stands); returns a note when a step failed.
 */
export async function afterBomCorrect(orderId: number, user: AuthUser): Promise<string | null> {
  const notes: string[] = [];
  try {
    if (!(await prisma.rmReceiptLot.count({ where: { receipt: { orderId } } }))) return null;
    const run = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      return remapOrder(tx, orderId);
    }, PLAN_TX);
    if ('error' in run) notes.push(`Lots not mapped: ${run.error}`);
    const a = await reallocateOrder(orderId, user);
    if (a) notes.push(a);
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(orderId, user, 'INCREMENTAL').catch((e) => notes.push(`Reservation not updated: ${(e as Error).message}`));
  } catch (e) {
    notes.push(`RM lots not re-mapped: ${(e as Error).message}`);
  }
  return notes.length ? notes.join(' ') : null;
}

/** Re-run the allocation of the order's lots after a remap (other orders' reservations re-run; this order's by the caller). */
export async function reallocateOrder(orderId: number, user: AuthUser) {
  return allocateAndReserve(await orderLotIds(orderId), user, [orderId]);
}

/**
 * Lot decision change. "AUTO" (or the same decision) only sets the debit note no; "AUTO" also
 * clears an override. Any other decision is an Admin override of the WHOLE lot with a remark (audited).
 */
export async function updateLot(lotId: number, i: Input, user: AuthUser) {
  const out = await prisma.$transaction(async (tx) => {
    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true } } } });
    if (!lot) throw new UserError('Lot not found.');
    if (lot.decision === 'DELETED') throw new UserError('This lot was deleted (approved) – it is kept only for the audit.');
    await lockOrder(tx, lot.receipt.orderId);
    const wanted = String(i.decision ?? 'AUTO').toUpperCase();
    const debitNoteNo = str(i.debitNoteNo, 100);
    const remark = str(i.remark, 1000);
    if (wanted === 'AUTO' || wanted === lot.decision) {
      const clear = wanted === 'AUTO' && (!!lot.overrideRemark || lot.decision === 'VENDOR_HOLD');
      if (clear && !isAdminRole(user.role)) throw new UserError('Only an Admin can clear an override.');
      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { debitNoteNo, ...(clear ? { overrideRemark: null, overrideByName: null, decision: 'PENDING' } : {}) } });
      if (debitNoteNo !== lot.debitNoteNo) await audit(tx, user, 'rm_receipt_lots', lotId, 'debit_note_no', lot.debitNoteNo, debitNoteNo);
      if (clear) await audit(tx, user, 'rm_receipt_lots', lotId, 'override', `${lot.decision}: ${lot.overrideRemark}`, 'cleared (auto decision)');
    } else {
      if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the lot decision.');
      if (!(OVERRIDE_DECISIONS as readonly string[]).includes(wanted)) throw new UserError('Choose Accept, Accept – re-planned or Reject.');
      if (!remark) throw new UserError('Give the reason for the override (remark).');
      if (lot.lengthStatus === 'SHORT' && wanted === 'ACCEPTED') throw new UserError('A short lot cannot be accepted as is (no negative tolerance). Use Accept – re-planned (debit note) or Reject.');
      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: wanted, overrideRemark: remark, overrideByName: user.name, debitNoteNo } });
      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (Admin override)', `${lot.decision} (auto ${lot.autoDecision ?? '–'})`, `${wanted}: ${remark}`);
    }
    await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
    await remapOrder(tx, lot.receipt.orderId);
    return { id: lotId, orderId: lot.receipt.orderId };
  }, PLAN_TX);
  await reallocateOrder(out.orderId, user);
  return out;
}

/**
 * Edit a received lot from "Entries done" (user 05-12-2026): length received, pieces, actual weight, heat no.
 * Each changed field goes to edit_logs (shown as "last edit by"); the length check and the order's mapping /
 * reservation are re-run. Refused once the lot has QA records or NCRs.
 */
export async function editReceiptLot(lotId: number, i: Input, user: AuthUser) {
  const settings = await getPlanSettings();
  const out = await prisma.$transaction(async (tx) => {
    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true, receiptNo: true } } } });
    if (!lot) throw new UserError('Lot not found.');
    await lockOrder(tx, lot.receipt.orderId);
    const [qa, ncr] = await Promise.all([tx.qaRecord.count({ where: { lotType: 'RM_LOT', lotId } }), tx.qaNcr.count({ where: { lotType: 'RM_LOT', lotId } })]);
    if (qa || ncr) throw new UserError(`Lot of ${lot.receipt.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s)) – it cannot be edited.`);
    const measured = int(i.measuredLengthMm, 'Length received (mm)', 100, 20000);
    const nos = int(i.nos, 'Pieces', 1, 1_000_000);
    const wtKg = optKg(i.wtKg, 'Actual weight (kg)');
    const heatNo = str(i.heatNo, 50);
    const location = i.location === undefined ? lot.location : str(i.location, 100);
    await assertPlausibleWeights([{ label: lot.receipt.receiptNo, sectionKey: lot.sectionKey, lengthMm: measured, nos, wtKg }]);
    // Lot kg = standard kg; the typed figure is the weighbridge kg (kept apart, information only).
    const lw = lotWeights({ typedKg: wtKg, lengthMm: measured, nos, kgPerM: (await kgPerMOf([lot.sectionKey])).get(lot.sectionKey) ?? null });
    if (lw.weighedKg !== null && (await hasWeighedKgColumn())) {
      await saveWeighedKg(tx, [{ lotId, kg: lw.weighedKg }]);
      await audit(tx, user, 'rm_receipt_lots', lotId, 'weighbridge kg (information)', null, lw.weighedKg);
    }
    const next ={ measuredLengthMm: measured, nos, wtKg: lw.wtKg, heatNo, location, lengthStatus: lengthStatusOf(lot.orderedLengthMm, measured, settings.tolPlusMm, await supplyStepMm().catch(() => 0)) };
    const was: Record<string, unknown> = { measuredLengthMm: lot.measuredLengthMm, nos: lot.nos, wtKg: lot.wtKg === null ? null : Number(lot.wtKg), heatNo: lot.heatNo, location: lot.location };
    const names: Record<string, string> = { measuredLengthMm: 'length received (mm)', nos: 'pieces', wtKg: 'lot kg (standard)', heatNo: 'heat no', location: 'location (yard / rack)' };
    const changed = Object.keys(names).filter((k) => String(was[k] ?? '') !== String((next as Record<string, unknown>)[k] ?? ''));
    if (!changed.length) throw new UserError('Nothing changed.');
    await tx.rmReceiptLot.update({ where: { id: lotId }, data: next });
    for (const k of changed) await audit(tx, user, 'rm_receipt_lots', lotId, names[k], was[k], (next as Record<string, unknown>)[k]);
    await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
    await remapOrder(tx, lot.receipt.orderId);
    return { orderId: lot.receipt.orderId, receiptNo: lot.receipt.receiptNo, changed: changed.map((k) => names[k]) };
  }, PLAN_TX);
  let note: string | null = await reallocateOrder(out.orderId, user);
  try {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(out.orderId, user, 'INCREMENTAL');
  } catch (e) {
    note = [note, `Reservation not re-run: ${(e as Error).message}`].filter(Boolean).join(' ');
  }
  return { ...out, note };
}

/** Last edit per receipt lot (who + when + what), for the "Entries done" table. */
export async function lastLotEdits(lotIds: number[]) {
  if (!lotIds.length) return new Map<number, { at: Date; by: string | null; field: string; from: string | null; to: string | null }>();
  const logs = await prisma.editLog.findMany({ where: { tableName: 'rm_receipt_lots', recordId: { in: lotIds } }, orderBy: { id: 'desc' }, select: { recordId: true, createdAt: true, userName: true, fieldName: true, oldValue: true, newValue: true } });
  const m = new Map<number, { at: Date; by: string | null; field: string; from: string | null; to: string | null }>();
  for (const l of logs) if (!m.has(l.recordId)) m.set(l.recordId, { at: l.createdAt, by: l.userName, field: l.fieldName, from: l.oldValue, to: l.newValue });
  return m;
}

/**
 * Admin: delete a (trial) receipt and reverse what it added (user 04-12-2026): its lots (= the bars it put in stock and
 * their indent-line mapping), TC documents + heats, TC / NABL status, lot reviews, incoming checks, vendor notice,
 * lot grades and the unsent receipt-note messages; then the order's bar reservation is re-run. Refused when the lots
 * already carry QA records or NCRs (real use). Everything removed is snapshotted in edit_logs. No other receipt is touched.
 */
export async function deleteReceipt(id: number, user: AuthUser) {
  const out = await prisma.$transaction(async (tx) => {
    const r = await tx.rmReceipt.findUnique({ where: { id }, include: { lots: true } });
    if (!r) throw new UserError('Receipt not found.');
    await lockOrder(tx, r.orderId);
    const lotIds = r.lots.map((l) => l.id);
    const [qa, ncr] = lotIds.length
      ? await Promise.all([tx.qaRecord.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }), tx.qaNcr.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } })])
      : [0, 0];
    if (qa || ncr) throw new UserError(`Receipt ${r.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s) on its lots) – it cannot be deleted.`);
    const tcDocs = await tx.rmTcDoc.findMany({ where: { receiptId: id }, include: { heats: true } });
    const [nabl, checks, notice, reviews, grades, msgs] = await Promise.all([
      tx.rmReceiptNabl.findUnique({ where: { receiptId: id } }),
      tx.rmIncomingCheck.findMany({ where: { receiptId: id } }),
      tx.vendorNotice.findUnique({ where: { receiptId: id } }),
      lotIds.length ? tx.rmLotReview.findMany({ where: { lotId: { in: lotIds } } }) : Promise.resolve([]),
      lotIds.length ? tx.stockLotGrade.findMany({ where: { lotType: 'RECEIPT', lotId: { in: lotIds } } }) : Promise.resolve([]),
      tx.waOutbox.findMany({ where: { refTable: 'rm_receipts', refId: id } }),
    ]);
    if (lotIds.length) {
      await tx.rmLotReview.deleteMany({ where: { lotId: { in: lotIds } } });
      await tx.stockLotGrade.deleteMany({ where: { lotType: 'RECEIPT', lotId: { in: lotIds } } });
    }
    await tx.rmTcDoc.deleteMany({ where: { receiptId: id } }); // heats cascade
    await tx.rmReceiptNabl.deleteMany({ where: { receiptId: id } });
    await tx.rmIncomingCheck.deleteMany({ where: { receiptId: id } });
    if (notice) await tx.vendorNotice.delete({ where: { id: notice.id } }); // items cascade
    const unsent = msgs.filter((m) => !m.sentAt && m.status !== 'SENT' && m.status !== 'CANCELLED');
    if (unsent.length) await tx.waOutbox.updateMany({ where: { id: { in: unsent.map((m) => m.id) } }, data: { status: 'CANCELLED' } });
    await tx.rmReceipt.delete({ where: { id } }); // lots cascade (stock + indent-line mapping go with them)
    await audit(tx, user, 'rm_receipts', id, 'DELETED (trial receipt reversed)', { receipt: r, tcDocs, nabl, checks, notice, reviews, grades, cancelledMessages: unsent.map((m) => m.id), sentMessages: msgs.filter((m) => m.sentAt || m.status === 'SENT').map((m) => m.id) }, null);
    return {
      id,
      orderId: r.orderId,
      receiptNo: r.receiptNo,
      reversed: { lots: lotIds.length, bars: r.lots.reduce((t, l) => t + l.nos, 0), tcDocs: tcDocs.length, heats: tcDocs.reduce((t, d) => t + d.heats.length, 0), nabl: nabl ? 1 : 0, checks: checks.length, notice: notice ? 1 : 0, reviews: reviews.length, grades: grades.length, messagesCancelled: unsent.length, messagesAlreadySent: msgs.length - unsent.length - msgs.filter((m) => m.status === 'CANCELLED' && !m.sentAt).length },
    };
  });
  // Bars of the deleted lots leave the reservation: re-run the order's reservation (as after any lot change).
  let note: string | null = null;
  try {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(out.orderId, user, 'INCREMENTAL');
  } catch (e) {
    note = `Reservation not re-run: ${(e as Error).message}`;
  }
  return { ...out, note };
}

/** What deleting a receipt would reverse (shown before the Admin confirms). */
export async function receiptDeletePreview(id: number) {
  const r = await prisma.rmReceipt.findUnique({ where: { id }, include: { lots: true, order: { select: { poNumber: true } } } });
  if (!r) throw new UserError('Receipt not found.');
  const lotIds = r.lots.map((l) => l.id);
  const [tc, nabl, qa, ncr] = await Promise.all([
    prisma.rmTcDoc.count({ where: { receiptId: id } }),
    prisma.rmReceiptNabl.count({ where: { receiptId: id } }),
    lotIds.length ? prisma.qaRecord.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }) : 0,
    lotIds.length ? prisma.qaNcr.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }) : 0,
  ]);
  return { id, receiptNo: r.receiptNo, date: day(r.receiptDate), supplier: r.supplier, poNumber: r.order.poNumber, lots: r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`), tcDocs: tc, nabl, blocked: qa || ncr ? `${qa} QA record(s), ${ncr} NCR(s)` : null };
}

const n = (v: Prisma.Decimal | null) => (v === null ? null : v.toNumber());
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Each lot matched against the supplier order of its indent line (same section + ordered length):
 * short / excess vs the ordered bars (Puja 28-11). Receipts without an indent go against the current
 * primary indent (issued, else the latest draft).
 */
async function supplierOrderMatch(orderId: number, receipts: { id: number; indentId: number | null; supplier: string | null; lots: { id: number; sectionKey: string; orderedLengthMm: number; nos: number; wtKg: Prisma.Decimal | null; decision: string }[] }[]) {
  const out = new Map<number, ReceiptLotView['orderMatch']>();
  const indents = await prisma.rmIndent.findMany({
    where: { orderId, status: { not: 'CANCELLED' } },
    orderBy: { id: 'desc' },
    select: { id: true, kind: true, status: true, lines: { select: { id: true, sectionKey: true, barLengthMm: true, bars: true, bufferBars: true, orderedBars: true, orderedToKind: true, orderedToName: true, orderRef: true, orderDate: true, orderRev: true, orderNote: true } } },
  });
  const current = indents.find((i) => i.kind === 'PRIMARY' && i.status === 'ISSUED') ?? indents.find((i) => i.kind === 'PRIMARY');
  for (const ind of indents) {
    const recs = receipts.filter((r) => r.indentId === ind.id || (r.indentId === null && current?.id === ind.id));
    if (!recs.length) continue;
    const ordered = new Map(
      ind.lines.map((l) => [
        l.id,
        { kind: (ORDERED_TO_KINDS as readonly string[]).includes(l.orderedToKind) ? (l.orderedToKind as OrderedToKind) : 'NOT_ORDERED', name: l.orderedToName, ref: l.orderRef, date: l.orderDate ? day(l.orderDate) : null, rate: null, bars: l.orderedBars, rev: l.orderRev, note: l.orderNote } satisfies OrderedTo,
      ]),
    );
    const { byLot } = matchReceipts(
      ind.lines.map((l) => ({ id: l.id, sectionKey: l.sectionKey, barLengthMm: l.barLengthMm, orderedBars: l.orderedBars ?? l.bars + l.bufferBars, kind: ordered.get(l.id)!.kind, supplier: l.orderedToName })),
      recs.flatMap((r) => r.lots.map((l) => ({ id: l.id, sectionKey: l.sectionKey, orderedLengthMm: l.orderedLengthMm, nos: l.nos, wtKg: n(l.wtKg), supplier: r.supplier, decision: l.decision }))),
    );
    for (const [lotId, m] of byLot) {
      const labels = [...new Set(m.lineIds.map((id) => orderedToLabel(ordered.get(id)!)))];
      out.set(lotId, { flag: m.flag, message: m.message, orderedTo: labels.join('; ') || null });
    }
  }
  return out;
}

export async function listOrderReceipts(orderId: number): Promise<ReceiptView[]> {
  const rows = await prisma.rmReceipt.findMany({
    where: { orderId },
    orderBy: [{ receiptDate: 'desc' }, { id: 'desc' }],
    include: { lots: { orderBy: { id: 'asc' } }, indent: { select: { indentNo: true } } },
  });
  const match = await supplierOrderMatch(orderId, rows);
  const nabl = await nablOpenLots(prisma, { rmLotIds: rows.flatMap((r) => r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => l.id)) });
  const weighed = await import('./receiptWeight').then((m) => m.weighedKgOf(rows.flatMap((r) => r.lots.map((l) => l.id)))).catch(() => new Map<number, number>());
  const allocs = await lotAllocationViews(rows.flatMap((r) => r.lots.map((l) => l.id))).catch(() => new Map<number, LotAllocView[]>());
  return rows.map((r) => ({
    id: r.id,
    receiptNo: r.receiptNo,
    receiptDate: day(r.receiptDate),
    supplier: r.supplier,
    invoiceNo: r.invoiceNo,
    indentNo: r.indent?.indentNo ?? null,
    remarks: r.remarks,
    createdByName: r.createdByName,
    vendorId: r.vendorId,
    vehicleNo: r.vehicleNo,
    millTc: !!r.millTcKey,
    photos: Array.isArray(r.photos) ? r.photos.length : 0,
    lots: r.lots.map((l) => ({
      id: l.id,
      sectionKey: l.sectionKey,
      sectionLabel: l.sectionLabel,
      orderedLengthMm: l.orderedLengthMm,
      measuredLengthMm: l.measuredLengthMm,
      nos: l.nos,
      wtKg: n(l.wtKg),
      weighedKg: weighed.get(l.id) ?? null,
      heatNo: l.heatNo,
      nablFlag: nabl.rmLots.has(l.id),
      lengthStatus: l.lengthStatus as 'OK' | 'SHORT' | 'OVER_TOL',
      decision: l.decision as LotDecision,
      autoDecision: (l.autoDecision as LotDecision | null) ?? null,
      decisionReason: l.decisionReason,
      overrideRemark: l.overrideRemark,
      overrideByName: l.overrideByName,
      mapping: (l.mapping as unknown as LotMapping | null) ?? null,
      debitKg: n(l.debitKg),
      debitAmount: n(l.debitAmount),
      debitNoteNo: l.debitNoteNo,
      remarks: l.remarks,
      orderMatch: match.get(l.id) ?? null,
      allocations: allocs.get(l.id) ?? [],
    })),
  }));
}

// ------------------------------------------------------------- re-plan

interface StoredPlanSettings extends CutSettings {
  bomUploadId: number;
  /** Usable lots at plan time; a different signature now means the plan is stale. */
  lotsSignature: string;
}

/** Usable lots: Accept, Accept – re-planned (debit note) and old debit-note lots. Rejected / pending lots are not cut. */
async function usableLots(tx: Tx | typeof prisma, orderId: number) {
  const lots = await tx.rmReceiptLot.findMany({
    // Rule 227: inspection-backfill receipts (BF-IC…) record RM already cut for inspected pieces – never re-planned.
    where: { receipt: { orderId, NOT: { receiptNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, decision: { in: [...USABLE_DECISIONS] } },
    select: { sectionKey: true, measuredLengthMm: true, nos: true },
    orderBy: [{ sectionKey: 'asc' }, { measuredLengthMm: 'asc' }, { id: 'asc' }],
  });
  const signature = lots.map((l) => `${l.sectionKey}:${l.measuredLengthMm}:${l.nos}`).join(',');
  return { lots: lots.map((l) => ({ sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.nos })), signature };
}

/**
 * Cutting plan from the lot mapping: patterns of the usable lots, marks balance of this order,
 * store remnants, and the shortfall as a supplementary indent in exact order lengths (MIXED rules).
 * Pieces cut for another open order are shown with "PO <no> /" before the mark (transfer).
 */
function replanFromMapping(run: MappingRun, orderId: number): ReplanResult {
  const usable = run.result.lots.filter((m) => (USABLE_DECISIONS as readonly string[]).includes(m.decision));
  const patterns: ReplanResult['patterns'] = [];
  const offcuts = new Map<string, ReplanResult['offcuts'][number]>();
  const unusedBars: ReplanResult['unusedBars'] = [];
  const label = (k: string) => run.input.sections[k]?.label ?? k;
  const warnings: string[] = [];
  for (const m of usable) {
    for (const p of m.patterns) {
      patterns.push({
        sectionKey: m.sectionKey,
        sectionLabel: label(m.sectionKey),
        barLengthMm: m.measuredLengthMm,
        lineType: 'STANDARD',
        cuts: p.cuts.map((c) => ({ markNo: c.orderId === orderId ? c.markNo : `PO ${c.poNumber} / ${c.markNo}`, lengthMm: c.lengthMm })),
        count: p.bars,
        offcutMm: p.remnantMm,
        source: m.method === 'AS_PLANNED' ? 'EXACT' : 'BEST_FIT',
      });
      if (p.remnantMm > 0) {
        const k = `${m.sectionKey}|${p.remnantMm}`;
        const cur = offcuts.get(k);
        if (cur) cur.count += p.bars;
        else offcuts.set(k, { sectionKey: m.sectionKey, sectionLabel: label(m.sectionKey), lengthMm: p.remnantMm, count: p.bars });
      }
      const other = p.takes.filter((t) => t.orderId !== orderId);
      if (other.length) warnings.push(`${label(m.sectionKey)} ${m.measuredLengthMm} mm: ${other.reduce((a, t) => a + t.qty, 0)} pcs cut for other orders (${[...new Set(other.map((t) => t.poNumber))].join(', ')}) – transfer.`);
    }
    if (m.unusedBars > 0) unusedBars.push({ sectionKey: m.sectionKey, sectionLabel: label(m.sectionKey), lengthMm: m.measuredLengthMm, count: m.unusedBars });
  }
  const short = new Map<string, number>();
  for (const p of run.result.shortfall) if (p.orderId === orderId) short.set(`${p.markNo}|${p.lengthMm}`, (short.get(`${p.markNo}|${p.lengthMm}`) ?? 0) + p.qty);
  const marks: ReplanResult['marks'] = run.input.pieces.map((p) => {
    const s = Math.min(p.qty, short.get(`${p.markNo}|${p.lengthMm}`) ?? 0);
    short.set(`${p.markNo}|${p.lengthMm}`, (short.get(`${p.markNo}|${p.lengthMm}`) ?? 0) - s);
    return { sectionKey: p.sectionKey, sectionLabel: label(p.sectionKey), markNo: p.markNo, lengthMm: p.lengthMm, required: p.qty, planned: p.qty - s, short: s };
  });
  const shortPieces = marks.filter((m) => m.short > 0).map((m) => ({ markNo: m.markNo, sectionKey: m.sectionKey, lengthMm: m.lengthMm, qty: m.short }));
  const supplementary = shortPieces.length ? planIndent(shortPieces, run.input.sections, run.input.settings, 'MIXED') : null;
  return {
    patterns,
    marks,
    offcuts: [...offcuts.values()],
    unusedBars,
    piecesPlanned: marks.reduce((a, m) => a + m.planned, 0),
    piecesShort: marks.reduce((a, m) => a + m.short, 0),
    supplementary,
    warnings,
  };
}

/** Plan the BOM on the RM actually received (accepted lots) and save it as the order's current cutting plan. */
export async function runReplan(orderId: number, user: AuthUser) {
  const out = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    // Latest receipts and the open demand decide every lot first (Puja 28-11).
    await remapOrder(tx, orderId);
    const input = await loadPlanningInput(tx, orderId);
    const { lots, signature } = await usableLots(tx, orderId);
    if (lots.length === 0) throw new UserError('No accepted RM lots: every lot is rejected or pending. See the reason on each lot.');
    // The cutting plan follows the lot mapping (same patterns the decision was taken on).
    const run = await computeMapping(tx, orderId);
    if ('error' in run) throw new UserError(run.error);
    let result: ReplanResult;
    try {
      result = replanFromMapping(run, orderId);
    } catch (e) {
      throw new UserError(`Re-plan failed: ${(e as Error).message}`);
    }
    result = { ...result, warnings: [...input.warnings, ...result.warnings] };
    const settings: StoredPlanSettings = { ...input.settings, bomUploadId: input.uploadId, lotsSignature: signature };
    const plan = await tx.cuttingPlan.create({
      data: {
        orderId,
        settings: settings as unknown as Prisma.InputJsonValue,
        result: result as unknown as Prisma.InputJsonValue,
        piecesPlanned: result.piecesPlanned,
        piecesShort: result.piecesShort,
        offcuts: result.offcuts.reduce((a, o) => a + o.count, 0),
        createdByName: user.name,
      },
      select: { id: true },
    });
    await audit(tx, user, 'cutting_plans', plan.id, 'ALL_FIELDS', 'NONE (New Record)', {
      orderId,
      piecesPlanned: result.piecesPlanned,
      piecesShort: result.piecesShort,
      lots: lots.length,
    });
    return { id: plan.id, piecesPlanned: result.piecesPlanned, piecesShort: result.piecesShort };
  }, PLAN_TX);
  await reallocateOrder(orderId, user);
  return out;
}

export async function latestCuttingPlan(orderId: number): Promise<CuttingPlanView | null> {
  const p = await prisma.cuttingPlan.findFirst({ where: { orderId }, orderBy: { id: 'desc' } });
  if (!p) return null;
  const settings = p.settings as unknown as StoredPlanSettings;
  const [{ signature }, upload, sup, jobLines, masters] = await Promise.all([
    usableLots(prisma, orderId),
    prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } }),
    p.supplementaryIndentId ? prisma.rmIndent.findUnique({ where: { id: p.supplementaryIndentId }, select: { indentNo: true } }) : null,
    prisma.productionJobLine.findMany({ where: { job: { orderId } }, select: { markNo: true, piecesPlanned: true, bookings: { select: { piecesCut: true } } } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
  ]);
  // Reserved (production plan) and cut (bookings) pieces per mark, for the cutting plan status.
  const markProgress: CuttingPlanView['markProgress'] = {};
  for (const j of jobLines) {
    const k = j.markNo.toUpperCase();
    const m = (markProgress[k] ??= { reserved: 0, cut: 0 });
    m.reserved += j.piecesPlanned;
    m.cut += j.bookings.reduce((a, b) => a + b.piecesCut, 0);
  }
  return {
    id: p.id,
    createdAt: p.createdAt.toISOString(),
    createdByName: p.createdByName,
    settings,
    result: p.result as unknown as ReplanResult,
    supplementaryIndentId: p.supplementaryIndentId,
    supplementaryIndentNo: sup?.indentNo ?? null,
    stale: signature !== settings.lotsSignature || upload?.id !== settings.bomUploadId,
    markProgress,
    sectionKgm: Object.fromEntries(masters.map((m) => [m.sectionKey, m.kgPerM.toNumber()])),
  };
}

/** Draft SUPPLEMENTARY indent from the shortfall of the order's current (latest, not stale) cutting plan. */
export async function createSupplementaryIndent(planId: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const p = await tx.cuttingPlan.findUnique({ where: { id: planId }, select: { id: true, orderId: true } });
    if (!p) throw new UserError('Cutting plan not found.');
    await lockOrder(tx, p.orderId);
    const latest = await tx.cuttingPlan.findFirst({ where: { orderId: p.orderId }, orderBy: { id: 'desc' } });
    if (!latest || latest.id !== planId) throw new UserError('A newer cutting plan exists. Use the latest one.');
    if (latest.supplementaryIndentId) throw new UserError('A supplementary indent was already made from this plan.');
    const settings = latest.settings as unknown as StoredPlanSettings;
    const { signature } = await usableLots(tx, p.orderId);
    if (signature !== settings.lotsSignature) throw new UserError('RM receipts changed after this plan. Re-plan first.');
    const result = latest.result as unknown as ReplanResult;
    if (!result.supplementary || result.piecesShort === 0) throw new UserError('Nothing is short: no supplementary indent needed.');
    // Item master "To verify" items stay blocked from new indents (legacy load step 5).
    await assertItemsVerified(tx, (await loadPlanningInput(tx, p.orderId)).pieces);
    const confirmed = (await getPlanSettings()).confirmed;
    const indent = await saveIndent(
      tx,
      p.orderId,
      result.supplementary,
      {
        kind: 'SUPPLEMENTARY',
        settings: { ...settings, confirmed },
        comparison: null,
        bomUploadId: settings.bomUploadId,
        remarks: `Shortfall of cutting plan #${planId}: ${result.piecesShort} pieces`,
      },
      user,
    );
    await tx.cuttingPlan.update({ where: { id: planId }, data: { supplementaryIndentId: indent.id } });
    return indent;
  }, PLAN_TX);
}

// ------------------------------------------------------------- cross-order lot list

const txt = (e: Prisma.Sql): FieldSql => ({ text: e, kind: 'text' });
const intf = (e: Prisma.Sql): FieldSql => ({ text: sql`(${e})::text`, raw: e, kind: 'number', searchable: false });
const LOT_SPEC: TableSpec = {
  from: sql`rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id JOIN "docket-party-name" d ON d.id = o.docket_id`,
  fallbackOrder: sql`r.receipt_date DESC, r.id DESC, l.id ASC`,
  fields: {
    id: { text: sql`l.id::text`, raw: sql`l.id`, kind: 'number', searchable: false },
    orderId: { text: sql`r.order_id::text`, raw: sql`r.order_id`, kind: 'number', searchable: false },
    // Works order no. (rule 241): the factory screen searches "WO-29"; the column shows it from orderId.
    wo: txt(sql`('WO-' || r.order_id::text)`),
    poNumber: txt(sql`o.po_number`),
    client: txt(CLIENT_LABEL_SQL),
    receiptNo: txt(sql`r.receipt_no`),
    receiptDate: { text: sql`to_char(r.receipt_date, 'YYYY-MM-DD')`, raw: sql`r.receipt_date`, kind: 'date', searchable: false },
    supplier: txt(sql`r.supplier`),
    section: txt(sql`coalesce(l.section_label, l.section_key)`),
    orderedLengthMm: intf(sql`l.ordered_length_mm`),
    measuredLengthMm: intf(sql`l.measured_length_mm`),
    diffMm: intf(sql`(l.measured_length_mm - l.ordered_length_mm)`),
    nos: intf(sql`l.nos`),
    wtKg: { text: sql`l.wt_kg::text`, raw: sql`l.wt_kg::float`, kind: 'number', searchable: false },
    heatNo: txt(sql`l.heat_no`),
    lengthStatus: txt(sql`(CASE l.length_status WHEN 'SHORT' THEN 'Short' WHEN 'OVER_TOL' THEN 'Over tolerance' ELSE 'OK' END)`),
    decision: txt(sql`(CASE l.decision WHEN 'REJECTED' THEN 'Reject (whole lot)' WHEN 'DEBIT_NOTE' THEN 'Accepted on debit note' WHEN 'ACCEPTED_REPLANNED' THEN 'Accept – re-planned' WHEN 'PENDING' THEN 'Pending mapping' WHEN 'VENDOR_HOLD' THEN 'Vendor hold' ELSE 'Accept' END)`),
    debitNoteNo: txt(sql`l.debit_note_no`),
    decisionReason: { text: sql`(CASE WHEN l.decision IN ('PENDING', 'VENDOR_HOLD') THEN coalesce(l.override_remark, l.decision_reason, '') ELSE '' END)`, kind: 'text', searchable: false },
  },
};

const LOT_AGG = sql`count(*)::int AS total, coalesce(sum(l.nos), 0)::int AS nos,
  coalesce(sum(l.wt_kg) FILTER (WHERE l.decision <> 'REJECTED'), 0)::float / 1000 AS "wtMt",
  count(*) FILTER (WHERE l.length_status = 'SHORT')::int AS "shortLots",
  coalesce(sum(l.nos) FILTER (WHERE l.decision = 'REJECTED'), 0)::int AS "rejectedNos"`;

/** "short" quick filter from the KPI tile. */
const lotExtra = (q: TableQuery) => (q.extra?.short === '1' ? [sql`l.length_status = 'SHORT'`] : []);

export async function listLots(query: TableQuery): Promise<TablePage<LotRow, LotsMeta>> {
  const { rows, agg } = await fetchPage<LotRow, LotsMeta & { total: number }>(LOT_SPEC, query, LOT_AGG, lotExtra(query));
  const { total, ...meta } = agg;
  const allocs = await lotAllocationViews(rows.map((r) => r.id)).catch(() => new Map<number, LotAllocView[]>());
  return { rows: plain(rows).map((r) => ({ ...r, allocations: allocs.get(r.id) ?? [] })), total, meta };
}
export const listLotsFacet = (key: string, query: TableQuery) => fetchFacet(LOT_SPEC, key, query, lotExtra(query));
