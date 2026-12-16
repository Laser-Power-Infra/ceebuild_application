import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { sectionKey } from '@/lib/bom/parse';
import { lessAsked } from '@/lib/rm/pendingHold';
import type { StockLot, StockUse } from '@/lib/planning/cutting';
import { stockLineKg, stockTonnage } from '@/lib/planning/indentView';
import { nablOpenLots } from '@/modules/qa/server/service';
import { addToBin, isSquareSection } from '@/modules/outsideJob/server/service';
import { assignedOrderId, reservationOrderId, rowsForIndent } from '@/lib/stores/stockReservation';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Rev 2 §10 "offcut / stock first": the store's usable offcuts and spare full bars. The indent plan
// takes active stock of the order's sections before ordering new bars (Excel sheet OFFCUT USED).
// Reservation rule: a draft or preview never touches the register; stock is deducted only when the
// indent is ISSUED (then it is committed to that order), so two drafts cannot both "use" one bar
// for good. A cancelled issued indent does not put stock back automatically (the store recounts).

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
const TAG = /store#(\d+)/;

export interface StoreStockRow {
  id: number;
  sectionKey: string;
  section: string;
  lengthMm: number;
  qty: number;
  kind: string;
  forPieceLengthMm: number | null;
  location: string | null;
  note: string | null;
  active: boolean;
  reservedIndentNo: string | null;
  /** PO no. + party of the reservation (plain words, never the raw code). */
  reservedLabel: string | null;
  /** Set = never planned / cut, listed "Not to be cut" with this reason. */
  notToCut: string | null;
  /** No mill TC / NABL report on record: "NABL TEST TO BE ARRANGED" (QAP 1.2), not a block. */
  nablFlag: boolean;
  updatedByName: string | null;
  updatedAt: string;
  /** GTP kg/m (null = section not in the GTP list: no weight). */
  kgPerM: number | null;
  /** length x nos x kg/m, computed on every read so it follows use / remnant returns / additions. */
  kg: number;
  /** Bars reserved to production jobs (planned, not yet pulled). */
  reservedNos: number;
  reservedKg: number;
}

export interface StoreStockList {
  rows: StoreStockRow[];
  tonnage: ReturnType<typeof stockTonnage>;
}

/** Register with weights: kg per line, per section and overall, in store and reserved (Puja 28-11). */
export async function listStoreStock(): Promise<StoreStockList> {
  // Rule 241 (Puja 11-12-2026): the store register (Factory › Stock › store, Purchase store stock) names the order a bar
  // was kept for by its works order no. + our indent no. ("WO-29 · IND-29-STOCK") – never the client PO / party.
  const label = (ind: string | null) => {
    const id = reservationOrderId(ind);
    return ind ? (id ? `${worksOrderNo(id)} · ${ind}` : ind) : null;
  };
  const [rows, masters, jobs] = await Promise.all([
    prisma.rmStoreStock.findMany({ orderBy: [{ active: 'desc' }, { sectionKey: 'asc' }, { lengthMm: 'desc' }] }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    prisma.productionJob.findMany({ where: { sourceType: 'STOCK', sourceId: { not: null } }, select: { sourceId: true, bars: true, barsPulled: true } }),
  ]);
  const kgm: Record<string, number> = Object.fromEntries(masters.map((m) => [m.sectionKey, m.kgPerM.toNumber()]));
  // Puja 01-12-2026: stock without a mill TC / NABL report on record is flagged, never blocked.
  const nabl = await nablOpenLots(prisma, { stockIds: rows.filter((r) => r.active).map((r) => r.id) });
  const reserved = new Map<number, number>();
  for (const j of jobs) if (j.sourceId) reserved.set(j.sourceId, (reserved.get(j.sourceId) ?? 0) + Math.max(0, j.bars - j.barsPulled));
  const out = rows.map((r) => {
    const k = kgm[r.sectionKey] ?? null;
    const res = r.active ? Math.min(r.qty, reserved.get(r.id) ?? 0) : 0;
    return { r, k, res };
  });
  const tonnage = stockTonnage(
    out.map(({ r, res }) => ({ sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty: r.qty, reservedNos: res, active: r.active })),
    kgm,
  );
  return { rows: out.map(({ r, k, res }) => ({
    id: r.id,
    sectionKey: r.sectionKey,
    section: r.section,
    lengthMm: r.lengthMm,
    qty: r.qty,
    kind: r.kind,
    forPieceLengthMm: r.forPieceLengthMm,
    location: r.location,
    note: r.note,
    active: r.active,
    reservedIndentNo: r.reservedIndentNo,
    reservedLabel: label(r.reservedIndentNo),
    notToCut: r.notToCut,
    nablFlag: nabl.stock.has(r.id),
    updatedByName: r.updatedByName,
    updatedAt: r.updatedAt.toISOString(),
    kgPerM: k,
    kg: stockLineKg(r.lengthMm, r.qty, k),
    reservedNos: res,
    reservedKg: stockLineKg(r.lengthMm, res, k),
  })), tonnage };
}

const int = (v: unknown, label: string, min: number, max: number) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
};

/** Add a lot, or edit one (id given). */
export async function saveStoreStock(input: Record<string, unknown>, user: AuthUser) {
  const section = String(input.section ?? '').trim().slice(0, 100);
  const key = await import('@/modules/sections/server/keys').then((m) => m.keyWithMaster(section)).catch(() => sectionKey(section));
  if (!key) throw new UserError('Give the section (e.g. FLAT 50X8, ISA 50X50X6).');
  const data = {
    section,
    sectionKey: key,
    lengthMm: int(input.lengthMm, 'Length (mm)', 100, 20000),
    qty: int(input.qty, 'Nos', 1, 100000),
    kind: input.kind === 'FULL' ? 'FULL' : 'OFFCUT',
    forPieceLengthMm: input.forPieceLengthMm === '' || input.forPieceLengthMm === null || input.forPieceLengthMm === undefined ? null : int(input.forPieceLengthMm, 'For piece length (mm)', 50, 20000),
    location: String(input.location ?? '').trim().slice(0, 100) || null,
    note: String(input.note ?? '').trim().slice(0, 300) || null,
    ...('notToCut' in input ? { notToCut: String(input.notToCut ?? '').trim().slice(0, 200) || null } : {}),
    updatedByName: user.name,
  };
  if (data.forPieceLengthMm && data.forPieceLengthMm > data.lengthMm) throw new UserError('The piece length cannot be longer than the stock length.');
  const id = input.id ? Number(input.id) : null;
  // Square bar cut pieces are never scrap / store offcuts (Puja 01-12-2026): a new square bar offcut goes
  // to the "Square bar – keyway (G.M. Dalui)" bin, which leaves only on a challan to G.M. Dalui.
  if (!id && data.kind === 'OFFCUT' && (await isSquareSection(prisma, key))) {
    const r = await prisma.$transaction((tx) => addToBin(tx, { sectionKey: key, lengthMm: data.lengthMm, pieces: data.qty, source: 'OFFCUT_ENTRY', ref: data.note ?? data.location }, user));
    return { id: null as number | null, keywayBinMoveId: r.id, note: `Square bar: ${data.qty} piece(s) went to the keyway bin (G.M. Dalui), not to store stock / scrap.` };
  }
  return prisma.$transaction(async (tx) => {
    const before = id ? await tx.rmStoreStock.findUnique({ where: { id } }) : null;
    if (id && !before) throw new UserError('Stock row not found.');
    // Puja 07-12-2026: no edit while a delete waits for approval (the row is on hold).
    if (id && (await tx.approvalRequest.findFirst({ where: { type: 'ENTRY_DELETE', status: { in: ['PENDING', 'APPLYING'] }, refTable: 'rm_store_stock', refId: id }, select: { id: true } })))
      throw new UserError('This stock entry is on hold – delete pending approval. Withdraw the request or wait for Admin.');
    const row = id ? await tx.rmStoreStock.update({ where: { id }, data }) : await tx.rmStoreStock.create({ data: { ...data, createdByName: user.name } });
    await tx.editLog.create({
      data: { tableName: 'rm_store_stock', recordId: row.id, fieldName: id ? 'UPDATE' : 'ALL_FIELDS', oldValue: before ? JSON.stringify({ ...before, createdAt: undefined, updatedAt: undefined }) : 'NONE (New Record)', newValue: JSON.stringify(data), ...auditUser(user) },
    });
    return { id: row.id as number | null, keywayBinMoveId: null as number | null, note: null as string | null };
  });
}

export async function setStoreStockActive(id: number, active: boolean, user: AuthUser) {
  const r = await prisma.rmStoreStock.findUnique({ where: { id } });
  if (!r) throw new UserError('Stock row not found.');
  // User 04-12-2026: physical stock is never deleted by the factory – it marks scrap / not available (HO approves).
  if (!active && !isAdminRole(user.role)) throw new UserError('Stock cannot be removed here. Mark it Scrap / Rusted / Not physically available – Head Office approves.');
  // Puja 07-12-2026: a deleted entry is not put back from here; management 11-12-2026: Admin restores it on Stock › Deleted.
  if (active) {
    const gone = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM entry_deletes WHERE ref_table = 'rm_store_stock' AND ref_id = ${id}`.catch(() => [{ n: 0 }]);
    if (gone[0]?.n) throw new UserError('This stock entry was deleted (approved) – restore it on Factory › Stock › Deleted entries (Admin, with a reason).');
  }
  await prisma.rmStoreStock.update({ where: { id }, data: { active, updatedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: id, fieldName: 'active', oldValue: String(r.active), newValue: String(active), ...auditUser(user) } });
  return { id };
}

/** Prisma filter: stock the planner may use ("Not to be cut" rows never). */
export const PLANNABLE_STOCK = { active: true, qty: { gt: 0 }, notToCut: null } as const;

/**
 * Store stock of these sections for the indent of `orderId`, as planner lots (the note carries store#id for the
 * deduction on issue). Puja 09-12-2026: the order's own assigned bars (IND-<order>-STOCK, approved stock assign) come
 * FIRST, flagged `assigned` (used whatever the yield); then free unreserved rows. Rows reserved to another order or
 * kept for an issued indent are never offered; assigned rows that are approved open-stock allocations are left out
 * (their pieces are already netted through fromStockForOrder). Rows on hold (delete / assign pending) never.
 */
export async function stockLotsFor(tx: Tx, sectionKeys: string[], orderId?: number): Promise<StockLot[]> {
  if (!sectionKeys.length) return [];
  // Puja 07-12-2026: rows waiting for delete approval are on hold – never planned / issued; same for a pending assign.
  const held = [
    ...(await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(tx, 'STORE_STOCK')),
    ...(await (await import('@/modules/satya/server/assign')).heldStockIds(tx)),
  ];
  const rows = await tx.rmStoreStock.findMany({ where: { ...PLANNABLE_STOCK, sectionKey: { in: sectionKeys }, ...(held.length ? { id: { notIn: held } } : {}) }, orderBy: [{ lengthMm: 'desc' }, { id: 'asc' }] });
  // Puja 16-12-2026 (NC26Y-00016: 5 of 7 free angle bars were counted although asked for WO-2): bars of a PENDING stock
  // allocation are held for it – only the rest of the row is planned.
  const askedRows = rows.length
    ? await tx.stockAllocation.groupBy({ by: ['sourceId'], where: { status: 'PENDING', sourceKind: { not: 'CUT_PIECE' }, sourceId: { in: rows.map((r) => r.id) } }, _sum: { bars: true } })
    : [];
  const asked = new Map(askedRows.map((a) => [a.sourceId, a._sum.bars ?? 0]));
  const allocated = orderId
    ? (await tx.stockAllocation.findMany({ where: { orderId, status: 'APPROVED', reservedStockId: { not: null } }, select: { reservedStockId: true } })).map((a) => a.reservedStockId!)
    : [];
  const { assigned, own, free } = rowsForIndent(lessAsked(rows, asked), orderId ?? 0, allocated);
  const lot = (r: (typeof rows)[number], mine: boolean): StockLot => ({
    sectionKey: r.sectionKey,
    lengthMm: r.lengthMm,
    nos: r.qty,
    forLengthMm: r.forPieceLengthMm,
    note: `store#${r.id}${r.location ? ` ${r.location}` : ''}${r.kind === 'FULL' ? ' (full bars)' : ' (offcuts)'}${mine ? ' (assigned)' : ''}`,
    ...(mine ? { assigned: true } : {}),
  });
  return [...(orderId ? [...assigned.map((r) => lot(r, true)), ...own.map((r) => lot(r, false))] : []), ...free.map((r) => lot(r, false))];
}

/** On issue: take the bars the plan used out of the register (reserved for this indent). */
export async function reserveStockForIndent(tx: Tx, uses: StockUse[] | undefined, indentNo: string, user: AuthUser) {
  const held = new Set(uses?.length ? await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(tx, 'STORE_STOCK') : []);
  for (const u of uses ?? []) {
    const id = Number(String(u.note ?? '').match(TAG)?.[1]);
    if (!id || !(u.barsUsed > 0)) continue;
    if (held.has(id)) throw new UserError(`Store stock #${id} is on hold – delete pending approval. Re-plan the indent without it, or decide the delete first.`);
    const r = await tx.rmStoreStock.findUnique({ where: { id } });
    if (!r) continue;
    // Puja 09-12-2026: bars already assigned to this order (IND-<order>-STOCK) stay reserved to it as they are –
    // never reserved a second time; bars reserved to another order meanwhile cannot be used.
    const orderId = reservationOrderId(indentNo);
    if (r.reservedIndentNo) {
      if (orderId && assignedOrderId(r.reservedIndentNo) === orderId) continue;
      if (!orderId || reservationOrderId(r.reservedIndentNo) !== orderId) throw new UserError(`Store stock #${id} (${r.section} ${r.lengthMm} mm) is now reserved for ${r.reservedIndentNo}. Generate the indent again.`);
    }
    const left = Math.max(0, r.qty - u.barsUsed);
    await tx.rmStoreStock.update({ where: { id }, data: { qty: left, active: left > 0 ? r.active : false, reservedIndentNo: indentNo, updatedByName: user.name } });
    await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: id, fieldName: 'qty', oldValue: String(r.qty), newValue: `${left} (${u.barsUsed} used by indent ${indentNo})`, ...auditUser(user) } });
  }
}
