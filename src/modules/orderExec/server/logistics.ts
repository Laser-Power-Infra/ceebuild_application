import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { N8N_USER } from '@/lib/n8n';
import { truckCapacityMt } from '@/lib/freight/lanes';
import {
  MOVEMENT_LABEL,
  bundleTickSummary,
  chooseVehicle,
  dispatchInvoiceProblem,
  isMovement,
  ownTripProblem,
  packagesCheck,
  quoteVsMaster,
  trackingMail,
  type VehicleTypeDef,
} from '@/lib/orderExec/logistics';
import { boolSetting, numSetting } from '@/lib/orderExec/settings';
import { execSettings, istToday, logEdit, num, optDate, optNum, optText, txt, ymd } from './common';
import { openDispatchHold, runCreditCheck } from './credit';
import { lcGateProblems } from '@/modules/accounts/server/lcbgGate';
import { gateMessage } from '@/lib/accounts/lcbg';

export async function vehicleTypes(): Promise<(VehicleTypeDef & { id: number; pendingInput: boolean; sort: number })[]> {
  const rows = await prisma.vehicleType.findMany({ orderBy: [{ sort: 'asc' }, { maxMt: 'asc' }] });
  return rows.map((r) => ({ id: r.id, code: r.code, label: r.label, maxMt: r.maxMt.toNumber(), maxLengthM: r.maxLengthM.toNumber(), ownVehicle: r.ownVehicle, isTrailer: r.isTrailer, active: r.active, pendingInput: r.pendingInput, sort: r.sort }));
}

export async function saveVehicleType(input: Record<string, unknown>, user: AuthUser) {
  const code = txt(input.code).toUpperCase();
  const label = txt(input.label);
  const maxMt = optNum(input.maxMt);
  const maxLengthM = optNum(input.maxLengthM);
  if (!code || !label || !maxMt || !maxLengthM) throw new UserError('Code, label, max MT and max length are required.');
  if (input.isTrailer === true) throw new UserError('Trailers are not used (Puja) – add rigid trucks only.');
  const before = await prisma.vehicleType.findUnique({ where: { code } });
  const data = { label, maxMt, maxLengthM, ownVehicle: input.ownVehicle === true, active: input.active !== false, pendingInput: false, sort: optNum(input.sort) ?? before?.sort ?? 0 };
  const r = await prisma.vehicleType.upsert({ where: { code }, create: { code, ...data }, update: data });
  await logEdit(user, 'vehicle_types', r.id, 'row', before ? JSON.stringify({ label: before.label, maxMt: before.maxMt, maxLengthM: before.maxLengthM, active: before.active }) : null, JSON.stringify(data));
}

export interface VehicleIndentView {
  id: number;
  indentNo: string;
  movementType: string;
  movementLabel: string;
  orderId: number | null;
  poNumber: string | null;
  dispatchId: number | null;
  fromPlace: string | null;
  toPlace: string | null;
  toState: string | null;
  weightMt: number;
  longestM: number;
  packages: number | null;
  vehicleType: string | null;
  ownVehicle: boolean;
  requiredDate: string | null;
  tripDate: string | null;
  status: string;
  transporter: string | null;
  vehicleNo: string | null;
  driverName: string | null;
  driverPhone: string | null;
  lrNo: string | null;
  approvedAmount: number | null;
  approvedByName: string | null;
  remarks: string | null;
  createdByName: string | null;
  quotes: { id: number; transporter: string; amount: number; masterAmount: number | null; masterSource: string | null; variancePct: number | null; flag: string; status: string }[];
}

/** Freight master for a lane (state + truck class): latest FREIGHT_LANE trip rate (Rs/trip). */
async function laneMaster(state: string | null, vehicleCode: string | null): Promise<{ amount: number | null; source: string | null }> {
  const cap = truckCapacityMt(vehicleCode);
  if (!state || !cap) return { amount: null, source: null };
  const subject = `${state.trim().toUpperCase()}|${cap}`;
  const r = await prisma.costRate.findFirst({ where: { kind: 'FREIGHT_LANE', subject, withdrawnAt: null, effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: 'desc' } });
  return r ? { amount: r.value.toNumber(), source: `${subject} Rs ${r.value} / trip, ${ymd(r.effectiveFrom)}` } : { amount: null, source: `No freight master for ${subject}` };
}

export async function listVehicleIndents(filter: { orderId?: number; open?: boolean } = {}): Promise<VehicleIndentView[]> {
  const [rows, s] = await Promise.all([
    prisma.vehicleIndent.findMany({
      where: { deletedAt: null, ...(filter.orderId ? { orderId: filter.orderId } : {}), ...(filter.open ? { status: { notIn: ['DONE', 'CANCELLED'] } } : {}) },
      orderBy: [{ requiredDate: 'asc' }, { id: 'desc' }],
      take: 500,
    }),
    execSettings(),
  ]);
  const ids = rows.map((r) => r.id);
  const orderIds = [...new Set(rows.map((r) => r.orderId).filter((x): x is number => !!x))];
  const [quotes, orders] = await Promise.all([
    prisma.transporterQuote.findMany({ where: { vehicleIndentId: { in: ids } }, orderBy: { amount: 'asc' } }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }),
  ]);
  const tol = numSetting(s, 'QUOTE_TOLERANCE_PCT');
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  return rows.map((r) => ({
    id: r.id,
    indentNo: r.indentNo,
    movementType: r.movementType,
    movementLabel: isMovement(r.movementType) ? MOVEMENT_LABEL[r.movementType] : r.movementType,
    orderId: r.orderId,
    poNumber: r.orderId ? (po.get(r.orderId) ?? null) : null,
    dispatchId: r.dispatchId,
    fromPlace: r.fromPlace,
    toPlace: r.toPlace,
    toState: r.toState,
    weightMt: r.weightMt.toNumber(),
    longestM: r.longestM.toNumber(),
    packages: r.packages,
    vehicleType: r.vehicleType,
    ownVehicle: r.ownVehicle,
    requiredDate: ymd(r.requiredDate),
    tripDate: ymd(r.tripDate),
    status: r.status,
    transporter: r.transporter,
    vehicleNo: r.vehicleNo,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    lrNo: r.lrNo,
    approvedAmount: num(r.approvedAmount),
    approvedByName: r.approvedByName,
    remarks: r.remarks,
    createdByName: r.createdByName,
    quotes: quotes
      .filter((q) => q.vehicleIndentId === r.id)
      .map((q) => {
        const v = quoteVsMaster(q.amount.toNumber(), num(q.masterAmount), tol);
        return { id: q.id, transporter: q.transporter, amount: q.amount.toNumber(), masterAmount: num(q.masterAmount), masterSource: q.masterSource, variancePct: v.variancePct, flag: v.flag, status: q.status };
      }),
  }));
}

async function ownTripsOn(date: Date, exceptId?: number) {
  return prisma.vehicleIndent.count({ where: { ownVehicle: true, tripDate: date, deletedAt: null, status: { not: 'CANCELLED' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
}

/** Vehicle indent for any movement: vehicle type chosen from weight + longest length (no trailers). */
export async function createVehicleIndent(input: Record<string, unknown>, user: AuthUser) {
  const movement = txt(input.movementType);
  if (!isMovement(movement)) throw new UserError('Choose the movement (RM inward, galvanising out / in, job work, dispatch, scrap, GMD).');
  const weightMt = optNum(input.weightMt);
  const longestM = optNum(input.longestM);
  if (!weightMt || weightMt <= 0) throw new UserError('Give the weight (MT).');
  if (!longestM || longestM <= 0) throw new UserError('Give the longest piece length (m).');
  const orderId = optNum(input.orderId);
  const dispatchId = optNum(input.dispatchId);
  if (movement === 'DISPATCH' && !orderId) throw new UserError('A dispatch vehicle indent needs the order.');
  const s = await execSettings();
  const types = await vehicleTypes();
  const allowOwn = input.allowOwn !== false;
  let choice = chooseVehicle(weightMt, longestM, types, { allowOwn });
  if (!choice) throw new UserError(`No vehicle takes a ${longestM} m piece (trailers are not used). Check the vehicle master.`);
  const tripDate = optDate(input.tripDate) ?? optDate(input.requiredDate);
  if (choice.ownVehicle && tripDate) {
    const p = ownTripProblem(await ownTripsOn(tripDate), numSetting(s, 'OWN_VEHICLE_MAX_TRIPS'));
    if (p) {
      choice = chooseVehicle(weightMt, longestM, types, { allowOwn: false });
      if (!choice) throw new UserError(p);
    }
  }
  const year = istToday().slice(0, 4);
  const n = (await prisma.vehicleIndent.count({ where: { indentNo: { startsWith: `VI/${year}/` } } })) + 1;
  const r = await prisma.vehicleIndent.create({
    data: {
      indentNo: `VI/${year}/${String(n).padStart(4, '0')}`,
      movementType: movement,
      orderId: orderId ?? null,
      dispatchId: dispatchId ?? null,
      fromPlace: optText(input.fromPlace),
      toPlace: optText(input.toPlace),
      toState: optText(input.toState)?.toUpperCase() ?? null,
      weightMt,
      longestM,
      packages: optNum(input.packages),
      vehicleType: choice.code,
      ownVehicle: choice.ownVehicle,
      requiredDate: optDate(input.requiredDate),
      tripDate,
      status: choice.ownVehicle ? 'APPROVED' : 'REQUESTED',
      remarks: [optText(input.remarks), choice.count > 1 ? `${choice.count} trips: ${choice.why}` : choice.why].filter(Boolean).join(' · '),
      createdByName: user.name,
    },
  });
  await logEdit(user, 'vehicle_indents', r.id, 'created', null, `${r.indentNo} ${movement} ${weightMt} MT → ${choice.code}`);
  // Dispatch: client credit check (dues over DISPATCH_DUES_HOLD_DAYS -> hold for approval; invoice still prepared).
  const credit = movement === 'DISPATCH' && orderId ? await runCreditCheck({ stage: 'DISPATCH', orderId, dispatchId: dispatchId ?? null }, user) : null;
  return { id: r.id, indentNo: r.indentNo, vehicle: choice, credit };
}

/** Transporter quote; the freight master amount for the lane is stored with it. */
export async function addQuote(indentId: number, input: Record<string, unknown>, user: AuthUser) {
  const vi = await prisma.vehicleIndent.findUnique({ where: { id: indentId } });
  if (!vi || vi.deletedAt) throw new UserError('Vehicle indent not found.');
  if (vi.ownVehicle) throw new UserError('Own vehicle – no transporter quote needed.');
  const transporter = txt(input.transporter);
  const amount = optNum(input.amount);
  if (!transporter || !amount || amount <= 0) throw new UserError('Give the transporter and the quoted amount (Rs).');
  const master = await laneMaster(vi.toState, vi.vehicleType);
  const q = await prisma.transporterQuote.create({ data: { vehicleIndentId: indentId, transporter, amount, masterAmount: master.amount, masterSource: master.source, remarks: optText(input.remarks), createdByName: user.name } });
  if (vi.status === 'REQUESTED') await prisma.vehicleIndent.update({ where: { id: indentId }, data: { status: 'QUOTED', updatedAt: new Date() } });
  await logEdit(user, 'transporter_quotes', q.id, 'created', null, `${transporter} Rs ${amount} (master ${master.amount ?? '–'})`);
}

/** Puja (Admin) approves one quote; the others are rejected. */
export async function approveQuote(quoteId: number, user: AuthUser) {
  const q = await prisma.transporterQuote.findUnique({ where: { id: quoteId } });
  if (!q) throw new UserError('Quote not found.');
  await prisma.$transaction([
    prisma.transporterQuote.updateMany({ where: { vehicleIndentId: q.vehicleIndentId, id: { not: q.id } }, data: { status: 'REJECTED' } }),
    prisma.transporterQuote.update({ where: { id: q.id }, data: { status: 'SELECTED' } }),
    prisma.vehicleIndent.update({ where: { id: q.vehicleIndentId }, data: { status: 'APPROVED', transporter: q.transporter, approvedQuoteId: q.id, approvedAmount: q.amount, approvedByName: user.name, approvedAt: new Date(), updatedAt: new Date() } }),
  ]);
  await logEdit(user, 'vehicle_indents', q.vehicleIndentId, 'approved_quote_id', null, `${q.id} ${q.transporter} Rs ${q.amount}`);
}

const ASSIGN_FIELDS = ['vehicleNo', 'driverName', 'driverPhone', 'lrNo', 'transporter', 'tripDate', 'status', 'remarks', 'packages'] as const;

/** Vehicle details / status (ASSIGNED, DONE, CANCELLED). Own vehicle: max trips per day re-checked. */
export async function updateVehicleIndent(id: number, input: Record<string, unknown>, user: AuthUser) {
  const vi = await prisma.vehicleIndent.findUnique({ where: { id } });
  if (!vi || vi.deletedAt) throw new UserError('Vehicle indent not found.');
  const data: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of ASSIGN_FIELDS) {
    if (!(k in input)) continue;
    if (k === 'tripDate') data[k] = optDate(input[k]);
    else if (k === 'packages') data[k] = optNum(input[k]);
    else if (k === 'status') {
      const st = txt(input[k]).toUpperCase();
      if (!['ASSIGNED', 'DONE', 'CANCELLED', 'REQUESTED', 'QUOTED', 'APPROVED'].includes(st)) throw new UserError('Unknown status.');
      if ((st === 'ASSIGNED' || st === 'DONE') && !vi.ownVehicle && !vi.approvedQuoteId) throw new UserError('The transporter quote must be approved by Puja first.');
      data[k] = st;
    } else data[k] = optText(input[k]);
  }
  if (vi.ownVehicle && data.tripDate) {
    const s = await execSettings();
    const p = ownTripProblem(await ownTripsOn(data.tripDate as Date, id), numSetting(s, 'OWN_VEHICLE_MAX_TRIPS'));
    if (p) throw new UserError(p);
  }
  if (vi.movementType === 'DISPATCH' && (data.status === 'ASSIGNED' || data.status === 'DONE') && vi.orderId) {
    const hold = await openDispatchHold(vi.orderId);
    if (hold) throw new UserError(`Dispatch on credit hold (${hold.reasons ?? 'old dues'}) – waiting for Puja's approval on Billing → Credit control.`);
  }
  if (vi.movementType === 'DISPATCH' && (data.status === 'ASSIGNED' || data.status === 'DONE') && vi.orderId) {
    // ACC-02: LC order – vehicle not assigned while the LC is expired, past the last shipment date or short of balance.
    const lc = await lcGateProblems(prisma, vi.orderId);
    if (lc.length) throw new UserError(gateMessage(lc));
  }
  if (vi.movementType === 'DISPATCH' && (data.status === 'ASSIGNED' || data.status === 'DONE') && vi.dispatchId) {
    const d = await prisma.dispatch.findUnique({ where: { id: vi.dispatchId }, include: { _count: { select: { invoices: true } } } });
    const p = d ? dispatchInvoiceProblem({ invoiceNo: d.invoiceNo, linkedInvoices: d._count.invoices }) : null;
    if (p) throw new UserError(p);
  }
  const before = vi as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(data)) if (k !== 'updatedAt') await logEdit(user, 'vehicle_indents', id, k, before[k] instanceof Date ? ymd(before[k] as Date) : (before[k] as string | null), v instanceof Date ? ymd(v) : v);
  await prisma.vehicleIndent.update({ where: { id }, data: data as Prisma.VehicleIndentUpdateInput });
}

export async function deleteVehicleIndent(id: number, user: AuthUser) {
  await prisma.vehicleIndent.update({ where: { id }, data: { deletedAt: new Date(), status: 'CANCELLED' } });
  await logEdit(user, 'vehicle_indents', id, 'deleted_at', null, new Date().toISOString());
}

/** Own vehicle trips per day (next 7 days). */
export async function ownVehicleDays() {
  const today = istToday();
  const rows = await prisma.vehicleIndent.groupBy({ by: ['tripDate'], where: { ownVehicle: true, deletedAt: null, status: { not: 'CANCELLED' }, tripDate: { gte: new Date(`${today}T00:00:00Z`) } }, _count: { _all: true } });
  const s = await execSettings();
  return { max: numSetting(s, 'OWN_VEHICLE_MAX_TRIPS'), days: rows.map((r) => ({ date: ymd(r.tripDate)!, trips: r._count._all })).sort((a, b) => a.date.localeCompare(b.date)) };
}

// ------------------------------------------------------------------ dispatch checks + tracking
export interface DispatchCheckRow {
  dispatchId: number;
  orderId: number;
  poNumber: string;
  dispatchDate: string;
  invoiceNo: string | null;
  vehicleNo: string | null;
  lrNo: string | null;
  ewayBillNo: string | null;
  invoiceProblem: string | null;
  packages: ReturnType<typeof packagesCheck>;
  tracking: {
    id: number;
    status: string;
    consigneeName: string | null;
    consigneeEmail: string | null;
    driverName: string | null;
    driverPhone: string | null;
    transporter: string | null;
    eta: string | null;
    deliveredOn: string | null;
    packagesInvoice: number | null;
    packagesChallan: number | null;
    packagesLr: number | null;
    packagesEway: number | null;
    updates: { id: number; date: string; location: string | null; note: string | null; mailStatus: string; mailSubject: string | null; mailBody: string | null }[];
  } | null;
}

export async function dispatchChecks(filter: { orderId?: number; inTransitOnly?: boolean } = {}): Promise<DispatchCheckRow[]> {
  const ds = await prisma.dispatch.findMany({
    where: filter.orderId ? { orderId: filter.orderId } : { dispatchDate: { gte: new Date(Date.now() - 60 * 86_400_000) } },
    include: { order: { select: { poNumber: true } }, _count: { select: { invoices: true } } },
    orderBy: { dispatchDate: 'desc' },
    take: 300,
  });
  const tr = await prisma.dispatchTracking.findMany({ where: { dispatchId: { in: ds.map((d) => d.id) } } });
  const ups = await prisma.dispatchTrackingUpdate.findMany({ where: { trackingId: { in: tr.map((t) => t.id) } }, orderBy: { updateDate: 'desc' } });
  const tBy = new Map(tr.map((t) => [t.dispatchId, t]));
  const out = ds.map((d) => {
    const t = tBy.get(d.id) ?? null;
    return {
      dispatchId: d.id,
      orderId: d.orderId,
      poNumber: d.order.poNumber,
      dispatchDate: ymd(d.dispatchDate)!,
      invoiceNo: d.invoiceNo,
      vehicleNo: t?.vehicleNo ?? d.vehicleNo,
      lrNo: t?.lrNo ?? d.lrNo,
      ewayBillNo: t?.ewayNo ?? d.ewayBillNo,
      invoiceProblem: dispatchInvoiceProblem({ invoiceNo: d.invoiceNo, linkedInvoices: d._count.invoices }),
      packages: packagesCheck({ invoice: t?.packagesInvoice ?? null, challan: t?.packagesChallan ?? null, lr: t?.packagesLr ?? null, eway: t?.packagesEway ?? null }),
      tracking: t
        ? {
            id: t.id,
            status: t.status,
            consigneeName: t.consigneeName,
            consigneeEmail: t.consigneeEmail,
            driverName: t.driverName,
            driverPhone: t.driverPhone,
            transporter: t.transporter,
            eta: ymd(t.eta),
            deliveredOn: ymd(t.deliveredOn),
            packagesInvoice: t.packagesInvoice,
            packagesChallan: t.packagesChallan,
            packagesLr: t.packagesLr,
            packagesEway: t.packagesEway,
            updates: ups.filter((u) => u.trackingId === t.id).map((u) => ({ id: u.id, date: ymd(u.updateDate)!, location: u.location, note: u.note, mailStatus: u.mailStatus, mailSubject: u.mailSubject, mailBody: u.mailBody })),
          }
        : null,
    };
  });
  return filter.inTransitOnly ? out.filter((r) => r.tracking?.status === 'IN_TRANSIT') : out;
}

const TRACK_FIELDS = ['consigneeName', 'consigneeEmail', 'transporter', 'vehicleNo', 'driverName', 'driverPhone', 'lrNo', 'invoiceNo', 'ewayNo', 'packagesInvoice', 'packagesChallan', 'packagesLr', 'packagesEway', 'eta', 'status', 'deliveredOn'] as const;

/** Tracking record of a dispatch (vehicle, driver, LR, packages per document, ETA, delivered). */
export async function saveTracking(dispatchId: number, input: Record<string, unknown>, user: AuthUser) {
  const d = await prisma.dispatch.findUnique({ where: { id: dispatchId }, include: { order: { select: { contactPerson: true, contactEmail: true } } } });
  if (!d) throw new UserError('Dispatch not found.');
  const cur = await prisma.dispatchTracking.findUnique({ where: { dispatchId } });
  const data: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of TRACK_FIELDS) {
    if (!(k in input)) continue;
    if (k.startsWith('packages')) data[k] = optNum(input[k]);
    else if (k === 'eta' || k === 'deliveredOn') data[k] = optDate(input[k]);
    else if (k === 'status') {
      const st = txt(input[k]).toUpperCase();
      if (!['IN_TRANSIT', 'DELIVERED'].includes(st)) throw new UserError('Status must be IN_TRANSIT or DELIVERED.');
      data[k] = st;
    } else data[k] = optText(input[k]);
  }
  if (data.consigneeEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(data.consigneeEmail))) throw new UserError('Consignee email is not valid.');
  if (!cur) {
    const t = await prisma.dispatchTracking.create({
      data: {
        dispatchId,
        orderId: d.orderId,
        consigneeName: d.order.contactPerson,
        consigneeEmail: d.order.contactEmail,
        vehicleNo: d.vehicleNo,
        lrNo: d.lrNo,
        invoiceNo: d.invoiceNo,
        ewayNo: d.ewayBillNo,
        createdByName: user.name,
        ...(data as object),
      },
    });
    await logEdit(user, 'dispatch_tracking', t.id, 'created', null, JSON.stringify(data));
    return t.id;
  }
  const before = cur as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(data)) if (k !== 'updatedAt') await logEdit(user, 'dispatch_tracking', cur.id, k, before[k] instanceof Date ? ymd(before[k] as Date) : (before[k] as string | null), v instanceof Date ? ymd(v) : v);
  await prisma.dispatchTracking.update({ where: { id: cur.id }, data: data as Prisma.DispatchTrackingUpdateInput });
  return cur.id;
}

/**
 * Tracking mail draft (first = dispatch details, later = daily update). Never sent from here:
 * TRACKING_MAIL_AUTO_SEND off (default) = DRAFT; on = QUEUED for the n8n mail workflow.
 */
export async function addTrackingUpdate(trackingId: number, input: Record<string, unknown>, user: AuthUser | typeof N8N_USER) {
  const t = await prisma.dispatchTracking.findUnique({ where: { id: trackingId } });
  if (!t) throw new UserError('Tracking not found.');
  const d = await prisma.dispatch.findUniqueOrThrow({ where: { id: t.dispatchId }, include: { order: { select: { poNumber: true } } } });
  const prior = await prisma.dispatchTrackingUpdate.count({ where: { trackingId } });
  const date = txt(input.date) || istToday();
  const pk = packagesCheck({ invoice: t.packagesInvoice, challan: t.packagesChallan, lr: t.packagesLr, eway: t.packagesEway });
  const mail = trackingMail({
    poNumber: d.order.poNumber,
    consignee: t.consigneeName,
    vehicleNo: t.vehicleNo,
    driverName: t.driverName,
    driverPhone: t.driverPhone,
    transporter: t.transporter,
    lrNo: t.lrNo,
    packages: t.packagesInvoice ?? t.packagesLr,
    invoiceNo: t.invoiceNo,
    ewayNo: t.ewayNo,
    dispatchDate: ymd(d.dispatchDate)!,
    eta: ymd(optDate(input.eta) ?? t.eta),
    update: prior ? { date, location: optText(input.location), note: optText(input.note) } : null,
  });
  const s = await execSettings();
  const auto = boolSetting(s, 'TRACKING_MAIL_AUTO_SEND');
  const status = !t.consigneeEmail ? 'NO_EMAIL' : !pk.ok && !prior ? 'HELD_PACKAGES' : auto ? 'QUEUED' : 'DRAFT';
  const u = await prisma.dispatchTrackingUpdate.create({
    data: { trackingId, updateDate: new Date(`${date}T00:00:00Z`), location: optText(input.location), note: optText(input.note), eta: optDate(input.eta), mailStatus: status, mailSubject: mail.subject, mailBody: mail.body, createdByName: user.name },
  });
  if (optDate(input.eta)) await prisma.dispatchTracking.update({ where: { id: trackingId }, data: { eta: optDate(input.eta), updatedAt: new Date() } });
  await logEdit(user as AuthUser, 'dispatch_tracking_updates', u.id, 'created', null, `${status}: ${mail.subject}`);
  return { id: u.id, status };
}

/** n8n daily run: one update draft per in-transit dispatch without an update today; returns queued mails. */
export async function trackingDaily() {
  const today = istToday();
  const open = await prisma.dispatchTracking.findMany({ where: { status: 'IN_TRANSIT' } });
  let drafted = 0;
  for (const t of open) {
    const has = await prisma.dispatchTrackingUpdate.findFirst({ where: { trackingId: t.id, updateDate: new Date(`${today}T00:00:00Z`) } });
    if (has) continue;
    await addTrackingUpdate(t.id, { date: today, note: 'Daily update – location to be confirmed with the driver' }, N8N_USER);
    drafted++;
  }
  const queued = await prisma.dispatchTrackingUpdate.findMany({ where: { mailStatus: 'QUEUED' }, take: 100 });
  const tr = await prisma.dispatchTracking.findMany({ where: { id: { in: queued.map((q) => q.trackingId) } } });
  return {
    drafted,
    queued: queued.map((q) => ({ id: q.id, to: tr.find((x) => x.id === q.trackingId)?.consigneeEmail ?? null, subject: q.mailSubject, body: q.mailBody })),
  };
}

/** n8n confirms sent mails. */
export async function markTrackingSent(ids: number[]) {
  const r = await prisma.dispatchTrackingUpdate.updateMany({ where: { id: { in: ids }, mailStatus: 'QUEUED' }, data: { mailStatus: 'SENT' } });
  for (const id of ids) await logEdit(N8N_USER, 'dispatch_tracking_updates', id, 'mail_status', 'QUEUED', 'SENT');
  return { updated: r.count };
}

// ------------------------------------------------------------------ packing list bundle ticks
export async function packingTicks(orderId: number) {
  const lists = await prisma.packingList.findMany({ where: { orderId }, include: { lines: { orderBy: { slNo: 'asc' } } }, orderBy: { id: 'desc' } });
  const ticks = await prisma.packingBundleTick.findMany({ where: { packingListLineId: { in: lists.flatMap((l) => l.lines.map((x) => x.id)) }, ticked: true } });
  const set = new Set(ticks.map((t) => t.packingListLineId));
  const tBy = new Map(ticks.map((t) => [t.packingListLineId, t]));
  return lists.map((l) => ({
    id: l.id,
    listNo: l.listNo,
    sourceType: l.sourceType,
    summary: bundleTickSummary(l.lines.map((x) => ({ id: x.id, bundleNo: x.bundleNo })), set),
    lines: l.lines.map((x) => ({ id: x.id, markNo: x.markNo, partNo: x.partNo, bundleNo: x.bundleNo, pieces: x.pieces, ticked: set.has(x.id), tickedBy: tBy.get(x.id)?.tickedByName ?? null })),
  }));
}

/** Supervisor ticks a packing-list line (bundle loaded) – no QR process. */
export async function tickBundle(lineId: number, ticked: boolean, user: AuthUser) {
  const line = await prisma.packingListLine.findUnique({ where: { id: lineId } });
  if (!line) throw new UserError('Packing list line not found.');
  await prisma.packingBundleTick.upsert({ where: { packingListLineId: lineId }, create: { packingListLineId: lineId, ticked, tickedByName: user.name }, update: { ticked, tickedByName: user.name, tickedAt: new Date() } });
  await logEdit(user, 'packing_bundle_ticks', lineId, 'ticked', !ticked, ticked);
}
