import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { checkReceipt, ownVehicleTrips, sampleResult, sampleSize, sentTree, thicknessOf, weighbridgeDiff, zincNormFor, zincNormKg, type ChallanItem, type SampleReading, type ZincNorm } from '@/lib/stores/galv';
import { assertOutItemsReleased, assertOwnTripAllowed } from '@/modules/tmpl/server/galv';
import { audit, getStoresSettings, num, optInt, optNum, reqDate, reqNum, reqStr, str, ymd } from './common';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export async function zincNorms(): Promise<(ZincNorm & { id: number; note: string | null })[]> {
  return (await prisma.galvZincNorm.findMany({ orderBy: [{ thkFromMm: 'asc' }, { effectiveFrom: 'desc' }] })).map((n) => ({ id: n.id, thkFromMm: Number(n.thkFromMm), thkToMm: num(n.thkToMm), zincPct: Number(n.zincPct), minDftUm: num(n.minDftUm), effectiveFrom: ymd(n.effectiveFrom)!, note: n.note }));
}

/** Admin: a new norm row (effective-dated; older rows stay for history). */
export async function addZincNorm(input: Record<string, unknown>, user: AuthUser) {
  const row = await prisma.galvZincNorm.create({
    data: {
      thkFromMm: reqNum(input.thkFromMm, 'Thickness from (mm)', 0, 200),
      thkToMm: optNum(input.thkToMm, 'Thickness to (mm)', 0, 200),
      zincPct: reqNum(input.zincPct, 'Zinc %', 0, 50),
      minDftUm: optNum(input.minDftUm, 'Min DFT (µm)', 0, 1000),
      effectiveFrom: reqDate(input.effectiveFrom, 'Effective from'),
      note: str(input.note, 200),
      updatedByName: user.name,
    },
  });
  await audit(prisma, user, 'galv_zinc_norms', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
}

/** Recent galvanising challans (OUT + IN) with their detail record. */
export async function galvChallanList(q = '') {
  const s = q.trim();
  const chs = await prisma.galvChallan.findMany({
    // Rule 241 (Puja 11-12-2026): WO-29 finds the order's challans; the list shows the works order no., never the PO.
    where: s ? { OR: [{ challanNo: { contains: s, mode: 'insensitive' } }, { jobWorker: { contains: s, mode: 'insensitive' } }, { order: { poNumber: { contains: s, mode: 'insensitive' } } }, { lines: { some: { markNo: { contains: s, mode: 'insensitive' } } } }, ...(parseWorksOrderNo(s) ? [{ orderId: parseWorksOrderNo(s)! }] : [])] } : {},
    orderBy: [{ challanDate: 'desc' }, { id: 'desc' }],
    take: 80,
  });
  const ext = await prisma.galvChallanExt.findMany({ where: { challanId: { in: chs.map((c) => c.id) } } });
  const em = new Map(ext.map((e) => [e.challanId, e]));
  return chs.map((c) => ({ id: c.id, challanNo: c.challanNo, direction: c.direction, date: ymd(c.challanDate), jobWorker: c.jobWorker, orderId: c.orderId, order: worksOrderNo(c.orderId), blackKg: num(c.blackWtKg), galvKg: num(c.galvWtKg), ext: em.get(c.id) ?? null }));
}

const itemOf = (i: { id: number; sectionType: string; size: string; lengthMm: number | null; markNo: string | null; pieces: number; weightKg: unknown; outItemId: number | null }): ChallanItem & { id: number } => ({
  id: i.id,
  sectionType: i.sectionType,
  size: i.size,
  lengthMm: i.lengthMm,
  markNo: i.markNo,
  pieces: i.pieces,
  weightKg: i.weightKg === null || i.weightKg === undefined ? null : Number(i.weightKg),
  outItemId: i.outItemId,
});

/** OUT items still at the same galvaniser (any order – mixed entry) for an IN challan. */
async function openOutItems(galv: { vendorId: number | null; jobWorker: string | null }) {
  const outs = await prisma.galvChallan.findMany({ where: { direction: 'OUT', ...(galv.vendorId ? { vendorId: galv.vendorId } : { jobWorker: galv.jobWorker ?? undefined }) }, select: { id: true, challanNo: true, orderId: true } });
  const items = await prisma.galvChallanItem.findMany({ where: { challanId: { in: outs.map((o) => o.id) }, direction: 'OUT' } });
  const back = await prisma.galvChallanItem.findMany({ where: { outItemId: { in: items.map((i) => i.id) }, direction: 'IN' } });
  const om = new Map(outs.map((o) => [o.id, o]));
  return { outs: items.map((i) => ({ ...itemOf(i), challanNo: om.get(i.challanId)?.challanNo ?? '', order: worksOrderNo(om.get(i.challanId)?.orderId) })), back: back.map(itemOf) };
}

export async function galvChallanDetail(id: number, markQ = '') {
  const c = await prisma.galvChallan.findUnique({ where: { id }, include: { lines: true } });
  if (!c) throw new UserError('Challan not found.');
  const [ext, items, s, norms, sample] = await Promise.all([
    prisma.galvChallanExt.findUnique({ where: { challanId: id } }),
    prisma.galvChallanItem.findMany({ where: { challanId: id }, orderBy: { id: 'asc' } }),
    getStoresSettings(),
    zincNorms(),
    prisma.galvSample.findUnique({ where: { inChallanId: id } }),
  ]);
  const date = ymd(c.challanDate)!;
  const its = items.map(itemOf);
  const zinc = c.direction === 'OUT' ? zincNormKg(its, norms, date, num(s.galvZincFallbackPct)) : null;
  const challanKg = c.direction === 'OUT' ? num(c.blackWtKg) : num(c.galvWtKg);
  const wb = weighbridgeDiff(challanKg, num(ext?.weighbridgeKg));
  const wbFlag = wb.diffPct !== null && Math.abs(wb.diffPct) > Number(s.weighbridgeTolPct);
  let open: Awaited<ReturnType<typeof openOutItems>> | null = null;
  if (c.direction === 'IN') open = await openOutItems(c);
  const q = markQ.trim().toUpperCase();
  const tree = open ? sentTree(open.outs, open.back) : null;
  const balances = open
    ? open.outs
        .map((o) => ({ ...o, balance: o.pieces - open!.back.filter((b) => b.outItemId === o.id).reduce((t, b) => t + b.pieces, 0) }))
        .filter((o) => o.balance > 0 && (!q || String(o.markNo ?? '').toUpperCase().includes(q)))
    : [];
  const recvPcs = its.reduce((t, i) => t + i.pieces, 0);
  const thk = its.map((i) => thicknessOf(i.size)).filter((x): x is number => x !== null);
  const minDft = thk.length ? (zincNormFor(Math.min(...thk), norms, date)?.minDftUm ?? null) : null;
  return {
    challan: { id: c.id, challanNo: c.challanNo, direction: c.direction, date, jobWorker: c.jobWorker, vendorId: c.vendorId, orderId: c.orderId, order: worksOrderNo(c.orderId), blackKg: num(c.blackWtKg), galvKg: num(c.galvWtKg), marks: c.lines.map((l) => ({ markNo: l.markNo, pieces: l.pieces })) },
    ext,
    items: its,
    zinc,
    weighbridge: { ...wb, flag: wbFlag, tolPct: Number(s.weighbridgeTolPct) },
    ownVehicle: { capacityKg: Number(s.ownVehicleCapacityKg), trips: challanKg ? ownVehicleTrips(challanKg, Number(s.ownVehicleCapacityKg)) : null },
    tree,
    balances,
    sample: sample ? { ...sample, readings: sample.readings as unknown as SampleReading[] } : null,
    sampleNeeded: c.direction === 'IN' ? sampleSize(recvPcs) : 0,
    minDft,
    recvPcs,
  };
}

/** Challan details: weighbridge out / in, own vehicle, zinc sent on the same OUT challan -> zinc ledger (zinc_issues). */
export async function saveChallanExt(id: number, input: Record<string, unknown>, user: AuthUser) {
  const c = await prisma.galvChallan.findUnique({ where: { id } });
  if (!c) throw new UserError('Challan not found.');
  const s = await getStoresSettings();
  // Own vehicle V-01: max trips per day (tmpl_settings.own_vehicle_max_trips_day).
  await assertOwnTripAllowed(id, input.ownVehicle === 'on');
  const zincSent = c.direction === 'OUT' ? optNum(input.zincSentKg, 'Zinc sent (kg)', 0, 1e6) : null;
  const items = (await prisma.galvChallanItem.findMany({ where: { challanId: id } })).map(itemOf);
  const zincNorm = c.direction === 'OUT' ? zincNormKg(items, await zincNorms(), ymd(c.challanDate)!, num(s.galvZincFallbackPct)).kg : null;
  await prisma.$transaction(async (tx) => {
    const before = await tx.galvChallanExt.findUnique({ where: { challanId: id } });
    let zincIssueId = before?.zincIssueId ?? null;
    if (c.direction === 'OUT' && zincSent !== null) {
      if (!c.vendorId) throw new UserError('Pick the galvaniser (vendor master) on the challan before booking zinc sent.');
      // The linked zinc issue may have been deleted on the lots page since: then a new one is booked.
      const updated = zincIssueId ? (await tx.zincIssue.updateMany({ where: { id: zincIssueId }, data: { kg: zincSent, issueDate: c.challanDate } })).count : 0;
      if (!updated) zincIssueId = (await tx.zincIssue.create({ data: { issueDate: c.challanDate, partyId: c.vendorId, kg: zincSent, outChallanId: id, lotRef: c.challanNo, docNo: c.challanNo, remarks: 'Sent with material on the same challan', createdByName: user.name } })).id;
    }
    const data = {
      zincSentKg: zincSent,
      zincNormKg: zincNorm,
      zincIssueId,
      weighbridgeName: str(input.weighbridgeName, 100),
      weighbridgeKg: optNum(input.weighbridgeKg, 'Weighbridge kg', 0, 1e7),
      weighbridgeSlip: str(input.weighbridgeSlip, 60),
      ownVehicle: input.ownVehicle === 'on',
      vehicleNo: str(input.vehicleNo, 30)?.toUpperCase() ?? null,
      mixed: input.mixed === 'on',
      remarks: str(input.remarks, 500),
      updatedByName: user.name,
      updatedAt: new Date(),
    };
    await tx.galvChallanExt.upsert({ where: { challanId: id }, create: { challanId: id, ...data }, update: data });
    await audit(tx, user, 'galv_challan_ext', id, before ? 'details' : 'ALL_FIELDS', before ?? 'NONE (New Record)', data);
  });
  // Zinc sent on the OUT challan is a zinc issue: re-map the galvaniser's zinc to its lots (09-12-2026).
  if (c.direction === 'OUT' && zincSent !== null) await import('@/modules/registers/server/zincMap').then((m) => m.remapZincQuiet(c.vendorId, user.name)).catch(() => undefined);
}

/**
 * Items of a challan. OUT: section type / size / length / mark / pcs / kg as sent. IN: only what was sent –
 * each row refers to an OUT item (any open challan of the same galvaniser: mixed entry) and stays within its balance.
 */
export async function addChallanItems(id: number, rows: Record<string, unknown>[], user: AuthUser) {
  const c = await prisma.galvChallan.findUnique({ where: { id } });
  if (!c) throw new UserError('Challan not found.');
  const clean = rows.filter((r) => Number(r.pieces) > 0);
  if (!clean.length) throw new UserError('Enter pieces on at least one line.');
  if (c.direction === 'OUT') {
    const data = clean.map((r, n) => ({
      challanId: id,
      direction: 'OUT',
      orderId: c.orderId,
      sectionType: reqStr(r.sectionType, `Line ${n + 1}: section type`, 30).toUpperCase(),
      size: reqStr(r.size, `Line ${n + 1}: size`, 60),
      lengthMm: optInt(r.lengthMm, `Line ${n + 1}: length`, 1, 20000),
      markNo: str(r.markNo, 40)?.toUpperCase() ?? null,
      pieces: optInt(r.pieces, `Line ${n + 1}: pcs`, 1, 1e6)!,
      weightKg: optNum(r.weightKg, `Line ${n + 1}: kg`, 0, 1e7),
      createdByName: user.name,
    }));
    // Hold point 4.1 (template FAC-01 "Out = lot from items cleared at 4.1"): checked when OUT items are typed.
    await assertOutItemsReleased(id, data);
    await prisma.$transaction(async (tx) => {
      await tx.galvChallanItem.createMany({ data });
      await audit(tx, user, 'galv_challan_items', id, 'OUT items added', null, data);
    });
    return;
  }
  const { outs, back } = await openOutItems(c);
  const incoming = clean.map((r) => {
    const o = outs.find((x) => x.id === Number(r.outItemId));
    return { sectionType: o?.sectionType ?? '', size: o?.size ?? '', lengthMm: o?.lengthMm ?? null, markNo: o?.markNo ?? null, pieces: Number(r.pieces), weightKg: optNum(r.weightKg, 'kg', 0, 1e7), outItemId: Number(r.outItemId) || null };
  });
  const errs = checkReceipt(outs, back, incoming);
  if (errs.length) throw new UserError(errs.join(' '));
  const orderOf = new Map((await prisma.galvChallanItem.findMany({ where: { id: { in: incoming.map((i) => i.outItemId!) } }, select: { id: true, orderId: true } })).map((x) => [x.id, x.orderId]));
  const data = incoming.map((i) => ({ challanId: id, direction: 'IN', orderId: orderOf.get(i.outItemId!) ?? null, sectionType: i.sectionType, size: i.size, lengthMm: i.lengthMm, markNo: i.markNo, pieces: i.pieces, weightKg: i.weightKg, outItemId: i.outItemId, createdByName: user.name }));
  await prisma.$transaction(async (tx) => {
    await tx.galvChallanItem.createMany({ data });
    const mixed = new Set(data.map((d) => d.orderId)).size > 1;
    if (mixed) await tx.galvChallanExt.upsert({ where: { challanId: id }, create: { challanId: id, mixed: true, updatedByName: user.name }, update: { mixed: true } });
    await audit(tx, user, 'galv_challan_items', id, 'IN items received', null, data);
  });
}

/** DFT / adhesion / visual on the automatic sample of an IN challan. */
export async function saveSample(inId: number, input: Record<string, unknown>, user: AuthUser) {
  const d = await galvChallanDetail(inId);
  if (d.challan.direction !== 'IN') throw new UserError('Samples are taken on received (IN) challans.');
  const need = d.sampleNeeded;
  const readings: SampleReading[] = [];
  for (let i = 1; i <= Math.max(need, 1); i++) {
    const dft = String(input[`dft_${i}`] ?? '')
      .split(/[\s,;]+/)
      .map(Number)
      .filter((x) => Number.isFinite(x) && x > 0);
    const a = String(input[`adh_${i}`] ?? '');
    const v = String(input[`vis_${i}`] ?? '');
    if (!dft.length && !a && !v) continue;
    readings.push({ pieceNo: i, dftUm: dft, adhesionOk: a === 'OK' ? true : a === 'FAIL' ? false : null, visualOk: v === 'OK' ? true : v === 'FAIL' ? false : null });
  }
  const r = sampleResult(readings, need, d.minDft);
  const data = { lotPcs: d.recvPcs, sampleSize: need, minDftUm: d.minDft, readings: readings as unknown as object, result: r.result, meanDftUm: r.meanDft, remarks: str(input.remarks, 500), checkedByName: user.name, updatedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    const prev = await tx.galvSample.findUnique({ where: { inChallanId: inId } });
    await tx.galvSample.upsert({ where: { inChallanId: inId }, create: { inChallanId: inId, ...data }, update: data });
    await audit(tx, user, 'galv_samples', inId, 'result', prev?.result ?? null, { result: r.result, reasons: r.reasons, meanDft: r.meanDft });
  });
  return r;
}
