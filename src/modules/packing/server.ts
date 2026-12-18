import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { partFor } from '@/lib/assembly/partNo';
import { partIndexFor } from '@/modules/assembly/server/partNos';
import { clientLabel, projectRef } from '@/lib/orders/clientRef';
import { actualZincPct, buildPackingLines, lineWeights, packingTotals, renderPackingListPdf, type PackingLine, type PackingSourceLine } from '@/lib/packing';
import { saleItemsToPack } from '@/lib/bom/saleItems';
import { saleBomMarksOfOrder, saleMarksOfOrder, saleMarksOfOrders } from '@/modules/bom/server/saleItems';
import { sortStageRows, stagePriority } from '@/lib/planning/stagePriority';
import { stagePriorityCtx } from '@/modules/production/server/stagePriority';

/** GALV_OUT = galvanising OUT lot saved with kanta slips (Puja 09-12-2026), made by saveGalvOutLot. */
export type PackingSource = 'CALL' | 'DI' | 'DISPATCH' | 'GALV_OUT';

export interface PackingListView {
  id: number;
  listNo: string;
  orderId: number;
  poNumber: string;
  sourceType: PackingSource;
  sourceLabel: string;
  callId: number | null;
  diId: number | null;
  dispatchId: number | null;
  listDate: string;
  zincPct: number | null;
  remarks: string | null;
  createdByName: string | null;
  /** markPriority / priorityWhy: the mark's priority at packing (dispatch list: dispatch) for the "P1" badge (backlog 3.9). */
  lines: (PackingLine & { id: number; markPriority?: number | null; priorityWhy?: string })[];
  totals: ReturnType<typeof packingTotals>;
  /** Kanta slips of the dispatch vehicle (Puja 09-12-2026): empty / loaded / net + slip nos.; null = none attached. */
  kanta: string | null;
}

const num = (v: { toNumber(): number } | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

function log(user: AuthUser, id: number, field: string, oldValue: string | null, newValue: string | null) {
  return prisma.editLog.create({ data: { tableName: 'packing_lists', recordId: id, fieldName: field, oldValue, newValue, ...auditUser(user) } });
}

/** Actual zinc % of the order's galvanising IN challans (galv vs black kg), else null (typed on the list). */
async function orderZincPct(orderId: number) {
  const rows = await prisma.galvChallan.findMany({ where: { orderId, direction: 'IN' }, select: { blackWtKg: true, galvWtKg: true } });
  return actualZincPct(rows.map((r) => ({ blackKg: num(r.blackWtKg), galvKg: num(r.galvWtKg) })));
}

/** Marks cleared at inspection (accepted qty of the order's calls), less what other dispatch lists already packed. */
async function inspectedMarks(orderId: number, exceptListId?: number): Promise<PackingSourceLine[]> {
  const calls = await prisma.inspectionCall.findMany({ where: { orderId, status: { in: ['ACCEPTED', 'REWORK', 'MICC_RECEIVED'] } }, include: { lines: true } });
  const by = new Map<string, PackingSourceLine>();
  for (const l of calls.flatMap((c) => c.lines)) {
    const k = up(l.markNo);
    const cur = by.get(k) ?? { markNo: l.markNo, drawingNo: l.drawingNo, section: l.section, lengthMm: l.lengthMm, unitWtKg: num(l.unitWtKg), pieces: 0 };
    cur.pieces += l.acceptedQty ?? 0;
    by.set(k, cur);
  }
  const packed = await prisma.packingListLine.findMany({
    where: { packingList: { orderId, sourceType: { in: ['DI', 'DISPATCH'] }, ...(exceptListId ? { id: { not: exceptListId } } : {}) } },
    select: { markNo: true, pieces: true },
  });
  for (const p of packed) {
    const m = by.get(up(p.markNo));
    if (m) m.pieces = Math.max(0, m.pieces - p.pieces);
  }
  // Sale items of the BOM (supplied separately per set / nos, never fabricated or galvanised here) are not held back
  // by the "inspected pieces" rule: BOM qty less what earlier DI / dispatch lists packed, as their own lines.
  const saleBom = await saleBomMarksOfOrder(orderId);
  const extra = saleItemsToPack([...saleBom.values()], packed, new Set(by.keys()));
  return [...[...by.values()].filter((m) => m.pieces > 0), ...extra];
}

async function nextListNo(orderId: number, po: string) {
  const n = await prisma.packingList.count({ where: { orderId } });
  for (let i = n + 1; i < n + 50; i++) {
    const no = `PL/${po.replace(/\s+/g, '').slice(0, 40)}/${String(i).padStart(2, '0')}`;
    if (!(await prisma.packingList.findUnique({ where: { listNo: no }, select: { id: true } }))) return no;
  }
  return `PL/${orderId}/${Date.now().toString(36)}`;
}

/** Make the packing list of an inspection lot (call), DI or dispatch. One list per call / DI / dispatch. */
export async function createPackingList(input: Record<string, unknown>, user: AuthUser) {
  const source = String(input.source ?? '').toUpperCase() as PackingSource;
  if (!['CALL', 'DI', 'DISPATCH'].includes(source)) throw new UserError('Choose the source: inspection lot, DI or dispatch.');
  const sourceId = Number(input.sourceId);
  if (!Number.isInteger(sourceId) || sourceId <= 0) throw new UserError('Choose the inspection call / DI / dispatch.');
  let orderId: number;
  let src: PackingSourceLine[];
  let link: { callId?: number; diId?: number; dispatchId?: number };
  if (source === 'CALL') {
    const call = await prisma.inspectionCall.findUnique({ where: { id: sourceId }, include: { lines: { orderBy: { id: 'asc' } } } });
    if (!call) throw new UserError('Inspection call not found.');
    if (call.status === 'CANCELLED') throw new UserError('The call is cancelled.');
    orderId = call.orderId;
    link = { callId: call.id };
    src = call.lines.map((l) => ({ markNo: l.markNo, drawingNo: l.drawingNo, section: l.section, lengthMm: l.lengthMm, unitWtKg: num(l.unitWtKg), pieces: l.acceptedQty ?? l.inspQty }));
  } else if (source === 'DI') {
    const di = await prisma.dispatchInstruction.findUnique({ where: { id: sourceId }, select: { id: true, orderId: true } });
    if (!di) throw new UserError('DI not found.');
    orderId = di.orderId;
    link = { diId: di.id };
    src = await inspectedMarks(orderId);
  } else {
    const d = await prisma.dispatch.findUnique({ where: { id: sourceId }, select: { id: true, orderId: true, diId: true } });
    if (!d) throw new UserError('Dispatch not found.');
    orderId = d.orderId;
    link = { dispatchId: d.id, ...(d.diId ? { diId: d.diId } : {}) };
    // Mark-wise dispatch (Puja 18-12-2026): the list is exactly the marks loaded on this truck.
    const dl = await prisma.dispatchLine.findMany({ where: { dispatchId: d.id }, orderBy: { id: 'asc' } });
    src = dl.length
      ? dl.map((l) => ({ markNo: l.markNo, drawingNo: null, section: l.section, lengthMm: l.lengthMm, unitWtKg: num(l.unitWtKg), pieces: l.pieces }))
      : await inspectedMarks(orderId);
  }
  // DI / dispatch lists: the inspected marks in packing / dispatch priority (P1 first, backlog 3.9); a call's list keeps the call's order.
  if (source !== 'CALL') {
    const oid = orderId;
    src = sortStageRows(src, await stagePriorityCtx<PackingSourceLine>([oid], source === 'DI' ? 'PACKING' : 'DISPATCH', { orders: false, key: (l) => ({ orderId: oid, markNo: l.markNo }) }));
  }
  const dup = await prisma.packingList.findFirst({ where: { sourceType: source, ...(source === 'CALL' ? { callId: sourceId } : source === 'DI' ? { diId: sourceId, sourceType: 'DI' } : { dispatchId: sourceId }) }, select: { id: true, listNo: true } });
  if (dup) throw new UserError(`Packing list ${dup.listNo} already exists for this ${source === 'CALL' ? 'inspection lot' : source === 'DI' ? 'DI' : 'dispatch'}.`);
  if (!src.length) throw new UserError(source === 'CALL' ? 'The call has no marks.' : 'No inspected (accepted) pieces left to pack on this order: make the list from the inspection lot, or record the inspection result first.');
  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { poNumber: true } });
  const [parts, sale] = await Promise.all([partIndexFor([orderId]), saleMarksOfOrder(orderId)]);
  for (const l of src) {
    l.partNo = partFor(parts, orderId, l.markNo)?.partNo ?? null;
    l.saleItem = sale.get(up(l.markNo)) ?? null;
  }
  const zincPct = await orderZincPct(orderId);
  const lines = buildPackingLines(src, zincPct);
  const listNo = await nextListNo(orderId, order.poNumber);
  // Rule 228: client / other party supply rows of the BOM are named on the list (never packed / weighed by us).
  const bomUp = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const clientRows = bomUp ? await prisma.bomPiece.findMany({ where: { uploadId: bomUp.id, clientSupply: true, scopeRemoved: false }, orderBy: { rowNo: 'asc' }, select: { markNo: true, partNo: true, description: true, totalQty: true } }) : [];
  const clientNote = clientRows.length
    ? `Client supply – not supplied by us: ${clientRows.map((r) => `${[r.partNo, r.markNo].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ') || '–'}${r.description ? ` ${r.description}` : ''}${r.totalQty ? ` × ${num(r.totalQty)}` : ''}`).join('; ')}`.slice(0, 1500)
    : null;
  const pl = await prisma.packingList.create({
    data: {
      listNo,
      orderId,
      sourceType: source,
      ...link,
      zincPct,
      remarks: [zincPct === null ? 'Galvanised kg: no measured zinc % on the order yet – enter the zinc % on the list.' : null, clientNote].filter(Boolean).join(' · ') || null,
      createdById: user.id,
      createdByName: user.name,
      lines: { create: lines.map((l) => ({ slNo: l.slNo, partNo: l.partNo ?? null, markNo: l.markNo, drawingNo: l.drawingNo ?? null, section: l.section ?? null, lengthMm: l.lengthMm ?? null, pieces: l.pieces, unitWtKg: l.unitWtKg ?? null, blackKg: l.blackKg, galvKg: l.galvKg, bundleNo: l.bundleNo })) },
    },
  });
  await log(user, pl.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ listNo, orderId, source, sourceId, lines: lines.length }));
  return { id: pl.id, listNo };
}

/** Pieces / bundle no per line and the zinc % (recomputes the weights). */
export async function updatePackingList(id: number, input: Record<string, unknown>, user: AuthUser) {
  const pl = await prisma.packingList.findUnique({ where: { id }, include: { lines: true } });
  if (!pl) throw new UserError('Packing list not found.');
  let zinc = num(pl.zincPct);
  if ('zincPct' in input) {
    const t = String(input.zincPct ?? '').trim();
    const z = t === '' ? null : Number(t);
    if (z !== null && (!Number.isFinite(z) || z < 0 || z > 30)) throw new UserError('Zinc % must be between 0 and 30.');
    zinc = z;
  }
  const given = new Map<number, Record<string, unknown>>();
  for (const l of Array.isArray(input.lines) ? input.lines : []) given.set(Number((l as Record<string, unknown>)?.id), l as Record<string, unknown>);
  const sale = await saleMarksOfOrder(pl.orderId);
  await prisma.$transaction(async (tx) => {
    for (const l of pl.lines) {
      const g = given.get(l.id);
      const pieces = g && 'pieces' in g ? Number(g.pieces) : l.pieces;
      if (!Number.isInteger(pieces) || pieces < 0) throw new UserError(`${l.markNo}: pieces must be a whole number.`);
      const bundleNo = g && 'bundleNo' in g ? String(g.bundleNo ?? '').trim().slice(0, 40) || null : l.bundleNo;
      // Sale items are supplied as they are: no zinc added to their weight.
      const w = lineWeights(num(l.unitWtKg), pieces, sale.has(up(l.markNo)) ? null : zinc);
      await tx.packingListLine.update({ where: { id: l.id }, data: { pieces, bundleNo, blackKg: w.black, galvKg: w.galv } });
    }
    await tx.packingList.update({ where: { id }, data: { zincPct: zinc, ...('remarks' in input ? { remarks: String(input.remarks ?? '').trim().slice(0, 1000) || null } : {}) } });
  });
  await log(user, id, 'UPDATE', null, JSON.stringify({ zincPct: zinc, lines: [...given.values()].slice(0, 200), remarks: input.remarks }).slice(0, 5000));
  return { id };
}

export async function deletePackingList(id: number, user: AuthUser) {
  const pl = await prisma.packingList.findUnique({ where: { id }, include: { lines: true } });
  if (!pl) throw new UserError('Packing list not found.');
  await log(user, id, 'DELETED', JSON.stringify({ ...pl, lines: pl.lines.length }).slice(0, 5000), null);
  await prisma.packingList.delete({ where: { id } });
  return { id };
}

async function sourceLabels(rows: { id?: number; callId: number | null; diId: number | null; dispatchId: number | null; sourceType: string }[]) {
  const galvIds = rows.filter((r) => r.sourceType === 'GALV_OUT' && r.id).map((r) => r.id!);
  const galv = galvIds.length ? await (await import('@/modules/registers/server/galvOutLots')).galvOutLots({ packingListIds: galvIds }).catch(() => []) : [];
  const calls = await prisma.inspectionCall.findMany({ where: { id: { in: rows.map((r) => r.callId).filter((x): x is number => !!x) } }, select: { id: true, callNo: true } });
  const dis = await prisma.dispatchInstruction.findMany({ where: { id: { in: rows.map((r) => r.diId).filter((x): x is number => !!x) } }, select: { id: true, diNo: true } });
  const ds = await prisma.dispatch.findMany({ where: { id: { in: rows.map((r) => r.dispatchId).filter((x): x is number => !!x) } }, select: { id: true, invoiceNo: true, dispatchDate: true, vehicleNo: true } });
  return (r: { id?: number; callId: number | null; diId: number | null; dispatchId: number | null; sourceType: string }) => {
    if (r.sourceType === 'CALL') return `Inspection lot ${calls.find((c) => c.id === r.callId)?.callNo ?? `call #${r.callId}`}`;
    if (r.sourceType === 'GALV_OUT') {
      const g = galv.find((x) => r.id && x.packingListIds.includes(r.id));
      return g ? `Galvanising OUT ${g.tallyChallanNo ? `challan ${g.tallyChallanNo}` : `lot TP-G${g.id} (challan pending – from Tally)`} to ${g.galvaniser} dt ${g.date}${g.vehicleNo ? ` (${g.vehicleNo})` : ''}` : 'Galvanising OUT';
    }
    if (r.sourceType === 'DI') return `DI ${dis.find((d) => d.id === r.diId)?.diNo ?? `#${r.diId}`}`;
    const d = ds.find((x) => x.id === r.dispatchId);
    return `Dispatch ${d?.invoiceNo ? `inv ${d.invoiceNo}` : `#${r.dispatchId}`}${d ? ` dt ${ymd(d.dispatchDate)}` : ''}${d?.vehicleNo ? ` (${d.vehicleNo})` : ''}`;
  };
}

export async function listPackingLists(filter: { orderId?: number } = {}): Promise<PackingListView[]> {
  const rows = await prisma.packingList.findMany({ where: filter.orderId ? { orderId: filter.orderId } : {}, include: { lines: { orderBy: { slNo: 'asc' } } }, orderBy: { id: 'desc' }, take: 300 });
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const { reuseExMarks } = await import('@/modules/satya/server/exMarks');
  const [orders, sale, exMarks, prio] = await Promise.all([prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }), saleMarksOfOrders(orderIds), reuseExMarks(orderIds), stagePriorityCtx(orderIds, null, { orders: false })]);
  const label = await sourceLabels(rows);
  const { movementsOf } = await import('@/modules/factory/server/kantaSlips');
  const { kantaText } = await import('@/lib/factory/kantaSlip');
  const dispMoves = await movementsOf('DISPATCH', rows.map((r) => r.dispatchId).filter((x): x is number => !!x)).catch(() => new Map());
  return rows.map((r) => {
    const sm = sale.get(r.orderId);
    const em = exMarks.get(r.orderId);
    // Mark priority at packing (dispatch list: at dispatch) – "P1" badge on the line (backlog 3.9); the list keeps its sl. no. order.
    const stage = r.sourceType === 'DISPATCH' ? 'DISPATCH' : 'PACKING';
    const lines = r.lines.map((l) => {
      const p = stagePriority({ orderId: r.orderId, markNo: l.markNo, stage }, prio);
      return { id: l.id, slNo: l.slNo, partNo: l.partNo, markNo: l.markNo, drawingNo: l.drawingNo, section: l.section, lengthMm: l.lengthMm, pieces: l.pieces, unitWtKg: num(l.unitWtKg), blackKg: num(l.blackKg), galvKg: num(l.galvKg), bundleNo: l.bundleNo, saleItem: sm?.get(up(l.markNo)) ?? null, exMark: em?.get(up(l.markNo))?.ex || null, markPriority: p.markPriority, priorityWhy: p.why };
    });
    return {
      id: r.id,
      listNo: r.listNo,
      orderId: r.orderId,
      poNumber: orders.find((o) => o.id === r.orderId)?.poNumber ?? `#${r.orderId}`,
      sourceType: r.sourceType as PackingSource,
      sourceLabel: label(r),
      callId: r.callId,
      diId: r.diId,
      dispatchId: r.dispatchId,
      listDate: ymd(r.listDate)!,
      zincPct: num(r.zincPct),
      remarks: r.remarks,
      createdByName: r.createdByName,
      lines,
      totals: packingTotals(lines),
      kanta: r.sourceType === 'DISPATCH' && r.dispatchId ? ((dispMoves.get(r.dispatchId) ?? []) as { net: Parameters<typeof kantaText>[0] }[]).map((m) => kantaText(m.net)).join(' | ') || null : null,
    };
  });
}

/** Sources to make a list from: the order's calls / DIs / dispatches without a list yet. */
export async function packingSources(orderId: number) {
  const [calls, dis, ds, lists] = await Promise.all([
    prisma.inspectionCall.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, select: { id: true, callNo: true, status: true }, orderBy: { id: 'desc' } }),
    prisma.dispatchInstruction.findMany({ where: { orderId }, select: { id: true, diNo: true, diDate: true }, orderBy: { id: 'desc' } }),
    prisma.dispatch.findMany({ where: { orderId }, select: { id: true, invoiceNo: true, dispatchDate: true }, orderBy: { id: 'desc' } }),
    prisma.packingList.findMany({ where: { orderId }, select: { sourceType: true, callId: true, diId: true, dispatchId: true } }),
  ]);
  return {
    calls: calls.filter((c) => !lists.some((l) => l.sourceType === 'CALL' && l.callId === c.id)).map((c) => ({ id: c.id, label: `${c.callNo ?? `Draft call #${c.id}`} (${c.status})` })),
    dis: dis.filter((d) => !lists.some((l) => l.sourceType === 'DI' && l.diId === d.id)).map((d) => ({ id: d.id, label: `DI ${d.diNo} dt ${ymd(d.diDate)}` })),
    dispatches: ds.filter((d) => !lists.some((l) => l.sourceType === 'DISPATCH' && l.dispatchId === d.id)).map((d) => ({ id: d.id, label: `${d.invoiceNo ? `Inv ${d.invoiceNo}` : `Dispatch #${d.id}`} dt ${ymd(d.dispatchDate)}` })),
  };
}

/** Open orders to pick from (PO no). */
export async function packingOrders() {
  return prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true }, orderBy: { id: 'desc' }, take: 500 });
}

export async function packingListPdf(id: number) {
  const head = await prisma.packingList.findUnique({ where: { id }, select: { orderId: true } });
  const view = head ? (await listPackingLists({ orderId: head.orderId })).find((x) => x.id === id) : undefined;
  if (!view) throw new UserError('Packing list not found.');
  const o = await prisma.order.findUniqueOrThrow({ where: { id: view.orderId }, include: { docket: { select: { partyName: true, utility: true } } } });
  const bytes = await renderPackingListPdf({
    listNo: view.listNo,
    listDate: view.listDate,
    sourceLabel: view.sourceLabel,
    poNumber: o.poNumber,
    poDate: ymd(o.poDate),
    client: clientLabel({ ...o, client: o.client || o.docket.partyName }),
    project: projectRef(o) || o.docket.utility || null,
    zincPct: view.zincPct,
    remarks: [view.remarks, view.kanta].filter(Boolean).join(' · ') || null,
    lines: view.lines,
  });
  return { fileName: `${view.listNo.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`, base64: Buffer.from(bytes).toString('base64') };
}

/**
 * Packing list of an inspection call kept in step with the call by itself (Puja 17-12-2026): made when the draft is
 * created, and rebuilt (same list no., bundle nos / zinc % kept per mark) when the draft's lot lines change.
 * Never touches a list once the call has left Draft. Returns the list no., or null (call cancelled / no marks).
 */
export async function syncCallPackingList(callId: number, user: AuthUser): Promise<string | null> {
  const call = await prisma.inspectionCall.findUnique({ where: { id: callId }, select: { status: true, lines: { select: { id: true } } } });
  if (!call || call.status === 'CANCELLED' || !call.lines.length) return null;
  const old = await prisma.packingList.findFirst({ where: { sourceType: 'CALL', callId }, include: { lines: true } });
  if (!old) return (await createPackingList({ source: 'CALL', sourceId: callId }, user)).listNo;
  if (call.status !== 'DRAFT') return old.listNo;
  const bundles = new Map(old.lines.map((l) => [up(l.markNo), l.bundleNo]));
  await prisma.packingList.delete({ where: { id: old.id } });
  const made = await createPackingList({ source: 'CALL', sourceId: callId }, user);
  await prisma.packingList.update({ where: { id: made.id }, data: { listNo: old.listNo } });
  for (const l of await prisma.packingListLine.findMany({ where: { packingListId: made.id }, select: { id: true, markNo: true } })) {
    const b = bundles.get(up(l.markNo));
    if (b) await prisma.packingListLine.update({ where: { id: l.id }, data: { bundleNo: b } });
  }
  await log(user, made.id, 'REBUILT', old.listNo, `rebuilt from the call's lot lines (call #${callId})`);
  return old.listNo;
}
