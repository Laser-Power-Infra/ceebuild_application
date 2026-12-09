import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { lotIdsInText, sameSectionKey, trailTotal, type TrailMarkInput, type TrailTotal } from '@/lib/registers/galvRmTrail';
import { placeholderChallanNo } from '@/lib/registers/galvTallyChallan';
import { splitKg, weightCheck, type WeightCheck } from '@/lib/factory/kantaSlip';
import { receiptWtLimitPct } from '@/modules/rm/server/receiptWeight';
import { linkMovement, movementView, type MovementView } from '@/modules/factory/server/kantaSlips';
import { addRegisterEntry } from './mutations';

/**
 * Galvanising OUT with kanta slips instead of a challan no. (Puja 09-12-2026). The OUT lot (galv_out_lots) carries the
 * picked marks, the kanta net (loaded − empty slips) and the black kg by RM inward backward mapping; one galvanising
 * OUT challan per order is saved under the placeholder no. "TP-G<lot>" (status "Challan pending – from Tally") and a
 * packing list per order is made from it. The Tally job-work OUT / delivery note fills the challan later.
 * Migration 20261215090000_kanta_slips_galv_tally.
 */

const sql = Prisma.sql;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export async function galvOutLotsReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('galv_out_lots') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}

export interface PickLine {
  orderId: number;
  markNo: string;
  pieces: number;
}

/**
 * Black kg of the picked pieces by RM inward backward mapping: per mark the receipt lots named on its cutting entries
 * ("… lot #N", share = pieces cut), else the order's active lot allocations of the mark's section (share = bars),
 * × the lot's actual kg/m × BOM piece length; no trail = standard kg/m ("std (no RM trail)").
 */
export async function galvOutWeights(lines: PickLine[]): Promise<TrailTotal> {
  if (!lines.length) return trailTotal([]);
  const orderIds = [...new Set(lines.map((l) => l.orderId))];
  const [orders, bom, entries, allocs] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }),
    prisma.$queryRaw<{ order_id: number; mark: string; length_mm: number | null; section_key: string | null; kg_per_m: number | null; unit_wt_kg: number | null }[]>(sql`
      SELECT DISTINCT ON (order_id, upper(btrim(mark_no))) order_id, upper(btrim(mark_no)) AS mark, length_mm, section_key, kg_per_m::float AS kg_per_m, unit_wt_kg::float AS unit_wt_kg
      FROM bom_pieces WHERE order_id IN (${Prisma.join(orderIds)}) AND mark_no IS NOT NULL ORDER BY order_id, upper(btrim(mark_no)), id`).catch(() => []),
    prisma.$queryRaw<{ order_id: number; mark: string; qty: number; text: string | null; cut_mm: number | null; card_sk: string | null }[]>(sql`
      SELECT l.order_id, upper(btrim(coalesce(e.manual_mark_no, l.mark_no))) AS mark, e.qty_made AS qty, concat_ws(' | ', e.remark, e.material_source) AS text, l.cut_length_mm AS cut_mm, c.section_key AS card_sk
      FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id JOIN production_card c ON c.card_id = l.card_id
      WHERE l.order_id IN (${Prisma.join(orderIds)})`).catch(() => []),
    prisma.$queryRaw<{ order_id: number; lot_id: number; bars: number }[]>(sql`
      SELECT order_id, lot_id, sum(bars)::int AS bars FROM rm_lot_allocations WHERE active AND order_id IN (${Prisma.join(orderIds)}) GROUP BY 1, 2`).catch(() => []),
  ]);
  const lotIds = [...new Set([...entries.flatMap((e) => lotIdsInText(e.text)), ...allocs.map((a) => a.lot_id)])];
  const lots = lotIds.length
    ? await prisma.$queryRaw<{ id: number; section_key: string; wt_kg: number | null; nos: number; measured_length_mm: number; receipt_no: string; invoice_no: string | null }[]>(sql`
        SELECT l.id, l.section_key, l.wt_kg::float AS wt_kg, l.nos, l.measured_length_mm, r.receipt_no, r.invoice_no FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE l.id IN (${Prisma.join(lotIds)})`).catch(() => [])
    : [];
  const lotBy = new Map(lots.map((l) => [l.id, l]));
  const sectionKeys = [...new Set([...bom.map((b) => b.section_key), ...entries.map((e) => e.card_sk)].filter((x): x is string => !!x))];
  const master = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: sectionKeys } }, select: { sectionKey: true, kgPerM: true } }).catch(() => [])).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const merged = new Map<string, PickLine>();
  for (const l of lines) {
    const k = `${l.orderId}|${l.markNo.trim().toUpperCase()}`;
    const cur = merged.get(k);
    merged.set(k, { orderId: l.orderId, markNo: l.markNo.trim(), pieces: (cur?.pieces ?? 0) + l.pieces });
  }
  const inputs: TrailMarkInput[] = [];
  for (const [k, l] of merged) {
    const mark = k.split('|').slice(1).join('|');
    const b = bom.find((x) => x.order_id === l.orderId && x.mark === mark);
    const ents = entries.filter((e) => e.order_id === l.orderId && e.mark === mark);
    const sk = b?.section_key ?? ents.find((e) => e.card_sk)?.card_sk ?? null;
    const lengthMm = b?.length_mm ?? ents.find((e) => e.cut_mm)?.cut_mm ?? null;
    const lotShare = (id: number, share: number) => {
      const x = lotBy.get(id);
      if (!x || (sk && !sameSectionKey(x.section_key, sk))) return null;
      return { lotId: id, label: x.invoice_no ? `${x.receipt_no} / inv ${x.invoice_no}` : x.receipt_no, wtKg: x.wt_kg, bars: x.nos, measuredLengthMm: x.measured_length_mm, share };
    };
    // 1. Lots named on the mark's cutting entries (pieces cut from each).
    const named = new Map<number, number>();
    for (const e of ents) for (const id of lotIdsInText(e.text)) named.set(id, (named.get(id) ?? 0) + Math.max(1, e.qty));
    let trail = [...named].map(([id, s]) => lotShare(id, s)).filter((x): x is NonNullable<typeof x> => !!x);
    // 2. Else the order's lots of the mark's section (bars allocated).
    if (!trail.length && sk) trail = allocs.filter((a) => a.order_id === l.orderId).map((a) => lotShare(a.lot_id, a.bars)).filter((x): x is NonNullable<typeof x> => !!x);
    inputs.push({
      orderId: l.orderId,
      poNumber: orders.find((o) => o.id === l.orderId)?.poNumber ?? `#${l.orderId}`,
      markNo: l.markNo,
      pieces: l.pieces,
      lengthMm,
      stdKgPerM: (sk ? master.get(sk) : undefined) ?? b?.kg_per_m ?? null,
      stdUnitKg: b?.unit_wt_kg ?? null,
      lots: trail,
    });
  }
  return trailTotal(inputs);
}

export interface GalvOutPreview {
  weights: TrailTotal;
  movement: MovementView | null;
  tolPct: number;
  check: WeightCheck;
}

/** Live figures for the OUT screen: RM-trail kg per mark, kanta net and the difference vs the receipt weight tolerance. */
export async function galvOutPreview(lines: PickLine[], moveKey: string | null): Promise<GalvOutPreview> {
  const [weights, movement, tolPct] = await Promise.all([galvOutWeights(lines), moveKey ? movementView(moveKey) : Promise.resolve(null), receiptWtLimitPct()]);
  return { weights, movement, tolPct, check: weightCheck(movement?.net.netKg ?? null, weights.kg, tolPct) };
}

/**
 * Save a galvanising OUT without a challan no.: lot row, one OUT challan per order ("TP-G<lot>", black kg split by the
 * RM-trail kg of the order), vehicle / kanta net on the challan, slips linked, packing list per order.
 */
export async function saveGalvOutLot(input: Record<string, unknown>, lines: PickLine[], user: AuthUser): Promise<string> {
  if (!(await galvOutLotsReady())) throw new UserError('Galvanising OUT with kanta slips is not set up on the server yet (migration 20261215090000_kanta_slips_galv_tally) – ask Admin to apply it on the Maintenance page, or type the challan no.');
  const vendorId = Number(input.vendorId);
  const vendor = Number.isInteger(vendorId) && vendorId > 0 ? await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { id: true, name: true } }) : null;
  if (!vendor) throw new UserError('Pick the galvaniser.');
  const date = String(input.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Date is required.');
  const moveKey = typeof input.moveKey === 'string' ? input.moveKey : null;
  const vehicle = String(input.vehicleNo ?? '').trim().toUpperCase().replace(/[\s-]/g, '').slice(0, 20) || null;
  const pv = await galvOutPreview(lines, moveKey);
  const net = pv.movement?.net ?? null;
  const kanta = net?.state === 'COMPLETE' ? net.netKg : null;
  const basis = input.blackBasis === 'KANTA' ? 'KANTA' : 'RM_TRAIL';
  if (basis === 'KANTA' && kanta === null) throw new UserError('Kanta net is not known yet (both the empty and the loaded vehicle slip must be confirmed) – keep the RM-trail kg as the black kg.');
  const blackKg = basis === 'KANTA' ? kanta : pv.weights.kg;
  const slipVehicle = net?.vehicleNos[0] ?? null;
  const lotRow = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO galv_out_lots (move_key, vendor_id, galvaniser, out_date, vehicle_no, std_black_kg, slip_net_kg, rm_trail_kg, black_basis, weight_detail, status, created_by)
    VALUES (${moveKey}, ${vendor.id}, ${vendor.name}, ${new Date(`${date}T00:00:00Z`)}, ${vehicle ?? slipVehicle}, ${pv.weights.marks.some((m) => m.stdKg === null) ? null : r3(pv.weights.marks.reduce((t, m) => t + (m.stdKg ?? 0), 0))}, ${kanta}, ${pv.weights.kg}, ${basis},
      ${JSON.stringify({ marks: pv.weights.marks, check: pv.check, tolPct: pv.tolPct, slips: net ? { emptyKg: net.emptyKg, loadedKg: net.loadedKg, netKg: net.netKg, printedNetKg: net.printedNetKg, slipNos: net.slipNos } : null })}::jsonb, 'CHALLAN_PENDING', ${user.name}) RETURNING id`);
  const lotId = lotRow[0].id;
  const challanNo = placeholderChallanNo(lotId);
  // One challan per order; black kg split over the orders by their RM-trail kg.
  const byOrder = new Map<number, PickLine[]>();
  for (const l of lines) byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), l]);
  const orderIds = [...byOrder.keys()];
  const orderKg = orderIds.map((o) => pv.weights.marks.filter((m) => m.orderId === o).reduce((t, m) => t + (m.kg ?? 0), 0));
  const split = blackKg !== null ? splitKg(blackKg, orderKg) : orderIds.map(() => null);
  const challanIds: number[] = [];
  const remarks = `Kanta slips – challan from Tally (lot ${challanNo})${net?.slipNos.length ? `; slip ${net.slipNos.join(', ')}` : ''}${input.remarks ? `; ${String(input.remarks).slice(0, 300)}` : ''}`;
  try {
    for (const [i, orderId] of orderIds.entries()) {
      const r = await addRegisterEntry('galv', orderId, { direction: 'OUT', challanNo, date, vendorId: vendor.id, blackWtKg: split[i], remarks, lines: byOrder.get(orderId)!.map((l) => ({ markNo: l.markNo, pieces: l.pieces })) }, user);
      challanIds.push(r.id);
    }
  } catch (e) {
    // Nothing half-saved: the lot row without challans is removed again (only when no challan was made).
    if (!challanIds.length) await prisma.$executeRaw(sql`DELETE FROM galv_out_lots WHERE id = ${lotId}`).catch(() => null);
    else await prisma.$executeRaw(sql`UPDATE galv_out_lots SET challan_ids = ${challanIds} WHERE id = ${lotId}`).catch(() => null);
    throw e;
  }
  for (const id of challanIds) {
    await prisma.galvChallanExt
      .upsert({ where: { challanId: id }, create: { challanId: id, vehicleNo: vehicle ?? slipVehicle, weighbridgeKg: kanta, weighbridgeSlip: net?.slipNos.join(', ') || null, updatedByName: user.name }, update: { vehicleNo: vehicle ?? slipVehicle, weighbridgeKg: kanta, weighbridgeSlip: net?.slipNos.join(', ') || null, updatedByName: user.name } })
      .catch(() => null);
  }
  await linkMovement(moveKey, 'GALV_OUT_LOT', [lotId], user);
  await linkMovement(moveKey, 'GALV_CHALLAN', challanIds, user);
  const packIds = await galvOutPackingLists(lotId, pv.weights, { galvaniser: vendor.name, vehicle: vehicle ?? slipVehicle, date, net, challanNo }, user).catch(() => [] as number[]);
  await prisma.$executeRaw(sql`UPDATE galv_out_lots SET challan_ids = ${challanIds}, packing_list_ids = ${packIds} WHERE id = ${lotId}`);
  await prisma.editLog.create({ data: { tableName: 'galv_out_lots', recordId: lotId, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ challanNo, galvaniser: vendor.name, date, vehicle, rmTrailKg: pv.weights.kg, kantaNetKg: kanta, blackBasis: basis, challanIds, packIds, check: pv.check.text }).slice(0, 5000), ...auditUser(user) } }).catch(() => null);
  const pcs = lines.reduce((t, l) => t + l.pieces, 0);
  return `Galvanising OUT lot ${challanNo} saved – challan pending from Tally. ${orderIds.length} order(s), ${pcs} pcs, black ${blackKg ?? '–'} kg (${basis === 'KANTA' ? 'kanta net' : 'RM inward trail'}). ${pv.check.text}.${packIds.length ? ` Packing list made (${packIds.length}).` : ''}${net?.state !== 'COMPLETE' ? ' Kanta slip pending – add / confirm both slips on the lot.' : ''}`;
}

type LotHead = { galvaniser: string; vehicle: string | null; date: string; net: MovementView['net'] | null; challanNo: string };
/** Packing list remarks of a galvanising OUT lot: galvaniser, vehicle, kanta empty / loaded / net + slip nos. */
function packingRemarks(h: LotHead) {
  const slipText = h.net && h.net.state !== 'NONE' ? `Kanta: empty ${h.net.emptyKg ?? '–'} kg, loaded ${h.net.loadedKg ?? '–'} kg, net ${h.net.state === 'COMPLETE' ? (h.net.netKg ?? '–') : '– (slip pending)'} kg${h.net.slipNos.length ? `, slip ${h.net.slipNos.join(' / ')}` : ''}` : 'Kanta slip pending';
  return `Galvanising OUT ${h.challanNo}${/^TP-G/i.test(h.challanNo) ? ' (challan pending – from Tally)' : ''} to ${h.galvaniser}${h.vehicle ? `, vehicle ${h.vehicle}` : ''}. ${slipText}. Black kg = RM inward trail (std where no trail).`.slice(0, 1000);
}

/** After a slip is confirmed: lots of that movement take the kanta net (challan weighbridge fields + packing list remarks). */
export async function refreshLotsOfMovement(mv: MovementView, user: AuthUser): Promise<void> {
  if (!(await galvOutLotsReady())) return;
  const lots = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM galv_out_lots WHERE move_key = ${mv.moveKey}`);
  for (const { id } of lots) {
    const [lot] = await galvOutLots({ ids: [id] });
    if (!lot) continue;
    const net = mv.net.state === 'COMPLETE' ? mv.net.netKg : null;
    if (net !== lot.slipNetKg) {
      await prisma.$executeRaw(sql`UPDATE galv_out_lots SET slip_net_kg = ${net}, vehicle_no = coalesce(vehicle_no, ${mv.net.vehicleNos[0] ?? null}) WHERE id = ${id}`);
      await prisma.editLog.create({ data: { tableName: 'galv_out_lots', recordId: id, fieldName: 'slip_net_kg', oldValue: lot.slipNetKg === null ? null : String(lot.slipNetKg), newValue: net === null ? null : `${net} (kanta slips ${mv.net.slipNos.join(', ')})`, ...auditUser(user) } }).catch(() => null);
    }
    for (const cid of lot.challanIds) {
      await prisma.galvChallanExt.upsert({ where: { challanId: cid }, create: { challanId: cid, weighbridgeKg: net, weighbridgeSlip: mv.net.slipNos.join(', ') || null, vehicleNo: lot.vehicleNo ?? mv.net.vehicleNos[0] ?? null, updatedByName: user.name }, update: { weighbridgeKg: net, weighbridgeSlip: mv.net.slipNos.join(', ') || null, updatedByName: user.name } }).catch(() => null);
    }
    const remarks = packingRemarks({ galvaniser: lot.galvaniser, vehicle: lot.vehicleNo ?? mv.net.vehicleNos[0] ?? null, date: lot.date, net: mv.net, challanNo: lot.challanNo });
    if (lot.packingListIds.length) await prisma.packingList.updateMany({ where: { id: { in: lot.packingListIds } }, data: { remarks } }).catch(() => null);
  }
}

/** Packing list per order of the lot (mark-wise pcs, kg from the RM trail; slip / vehicle / galvaniser in the remarks). */
async function galvOutPackingLists(lotId: number, w: TrailTotal, h: LotHead, user: AuthUser): Promise<number[]> {
  const ids: number[] = [];
  const orderIds = [...new Set(w.marks.map((m) => m.orderId))];
  for (const orderId of orderIds) {
    const ms = w.marks.filter((m) => m.orderId === orderId);
    const po = ms[0]?.poNumber ?? `#${orderId}`;
    const n = await prisma.packingList.count({ where: { orderId } });
    const listNo = `PL/${po.replace(/\s+/g, '').slice(0, 30)}/G${lotId}${n ? `-${n + 1}` : ''}`;
    const pl = await prisma.packingList.create({
      data: {
        listNo,
        orderId,
        sourceType: 'GALV_OUT',
        listDate: new Date(`${h.date}T00:00:00Z`),
        remarks: packingRemarks(h),
        createdById: user.id,
        createdByName: user.name,
        lines: {
          create: ms.map((m, i) => ({ slNo: i + 1, markNo: m.markNo, section: null, lengthMm: m.lengthMm, pieces: m.pieces, unitWtKg: m.kg !== null && m.pieces ? r3(m.kg / m.pieces) : null, blackKg: m.kg, galvKg: null, bundleNo: `B-${i + 1}` })),
        },
      },
    });
    ids.push(pl.id);
    await prisma.editLog.create({ data: { tableName: 'packing_lists', recordId: pl.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ listNo, orderId, source: 'GALV_OUT', galvOutLot: lotId, lines: ms.length }), ...auditUser(user) } }).catch(() => null);
  }
  return ids;
}

export interface GalvOutLotView {
  id: number;
  challanNo: string;
  galvaniser: string;
  date: string;
  vehicleNo: string | null;
  rmTrailKg: number | null;
  slipNetKg: number | null;
  blackBasis: string;
  status: string;
  tallyChallanNo: string | null;
  tallyChallanDate: string | null;
  tallyKg: number | null;
  linkSource: string | null;
  linkReason: string | null;
  linkedBy: string | null;
  challanIds: number[];
  packingListIds: number[];
  moveKey: string | null;
}

/** Lots for the packing-list label / galvanising page (newest first). Empty before the migration. */
export async function galvOutLots(filter: { ids?: number[]; packingListIds?: number[]; status?: string } = {}): Promise<GalvOutLotView[]> {
  if (!(await galvOutLotsReady())) return [];
  const where = filter.ids?.length ? sql`WHERE id IN (${Prisma.join(filter.ids)})` : filter.packingListIds?.length ? sql`WHERE packing_list_ids && ${filter.packingListIds}::int[]` : filter.status ? sql`WHERE status = ${filter.status}` : sql``;
  const rows = await prisma.$queryRaw<{ id: number; galvaniser: string; out_date: Date; vehicle_no: string | null; rm_trail_kg: number | null; slip_net_kg: number | null; black_basis: string; status: string; tally_challan_no: string | null; tally_challan_date: Date | null; tally_kg: number | null; link_source: string | null; link_reason: string | null; linked_by: string | null; challan_ids: number[]; packing_list_ids: number[]; move_key: string | null }[]>(sql`
    SELECT id, galvaniser, out_date, vehicle_no, rm_trail_kg::float AS rm_trail_kg, slip_net_kg::float AS slip_net_kg, black_basis, status, tally_challan_no, tally_challan_date, tally_kg::float AS tally_kg, link_source, link_reason, linked_by, challan_ids, packing_list_ids, move_key
    FROM galv_out_lots ${where} ORDER BY id DESC LIMIT 300`).catch(() => []);
  return rows.map((r) => ({
    id: r.id,
    challanNo: r.tally_challan_no ?? placeholderChallanNo(r.id),
    galvaniser: r.galvaniser,
    date: r.out_date.toISOString().slice(0, 10),
    vehicleNo: r.vehicle_no,
    rmTrailKg: r.rm_trail_kg,
    slipNetKg: r.slip_net_kg,
    blackBasis: r.black_basis,
    status: r.status,
    tallyChallanNo: r.tally_challan_no,
    tallyChallanDate: r.tally_challan_date ? r.tally_challan_date.toISOString().slice(0, 10) : null,
    tallyKg: r.tally_kg,
    linkSource: r.link_source,
    linkReason: r.link_reason,
    linkedBy: r.linked_by,
    challanIds: r.challan_ids ?? [],
    packingListIds: r.packing_list_ids ?? [],
    moveKey: r.move_key,
  }));
}
