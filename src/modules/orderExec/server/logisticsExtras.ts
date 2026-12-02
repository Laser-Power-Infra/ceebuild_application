import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { N8N_USER } from '@/lib/n8n';
import { numSetting } from '@/lib/orderExec/settings';
import {
  billStatus,
  delayAlertText,
  delayDays,
  detention,
  isLongHaul,
  matchBillLine,
  podShortfall,
  trackingActions,
  type BillLineIn,
  type TripRef,
} from '@/lib/orderExec/logisticsExtras';
import { execSettings, istToday, logEdit, num, optDate, optNum, optText, txt, ymd } from './common';
import { addTrackingUpdate } from './logistics';

// WP11 logistics extras (Puja 01-12-2026 mail D): gate arrival / detention, truck photo at loading,
// daily ETA update on long hauls + delay alert + POD request, POD package shortfall -> complaint,
// transporter bills matched trip-wise. Thresholds from exec_settings (group Logistics).


/** "2026-12-02T10:30" (datetime-local, IST) or ISO -> Date; empty -> null. */
export function optDateTime(v: unknown): Date | null {
  const s = txt(v);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/.exec(s);
  const d = m ? new Date(`${m[1]}T${m[2]}${m[3] ?? ':00'}+05:30`) : new Date(s);
  if (Number.isNaN(d.getTime())) throw new UserError(`Not a date / time: ${s}`);
  return d;
}
const keyOk = (k: string) => /^logistics\/[A-Za-z0-9._-]+$/.test(k);

// ------------------------------------------------------------------ gate arrival / detention / photo

export interface TripLogView {
  vehicleIndentId: number;
  gateInAt: string | null;
  loadingStartAt: string | null;
  loadingDoneAt: string | null;
  gateOutAt: string | null;
  photoKeys: string[];
  detentionHours: number | null;
  detentionRs: number | null;
  detentionText: string;
  detentionApproved: boolean;
  detentionApprovedByName: string | null;
  remarks: string | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function tripLogs(indentIds: number[]): Promise<TripLogView[]> {
  if (!indentIds.length) return [];
  const [rows, s] = await Promise.all([prisma.vehicleTripLog.findMany({ where: { vehicleIndentId: { in: indentIds }, deletedAt: null } }), execSettings()]);
  return rows.map((r) => {
    const det = detention(r.gateInAt, r.gateOutAt ?? r.loadingDoneAt, numSetting(s, 'DETENTION_FREE_HOURS'), numSetting(s, 'DETENTION_RATE_PER_DAY'));
    return {
      vehicleIndentId: r.vehicleIndentId,
      gateInAt: iso(r.gateInAt),
      loadingStartAt: iso(r.loadingStartAt),
      loadingDoneAt: iso(r.loadingDoneAt),
      gateOutAt: iso(r.gateOutAt),
      photoKeys: Array.isArray(r.photoKeys) ? (r.photoKeys as string[]) : [],
      detentionHours: num(r.detentionHours),
      detentionRs: num(r.detentionRs),
      detentionText: det.text,
      detentionApproved: r.detentionApproved,
      detentionApprovedByName: r.detentionApprovedByName,
      remarks: r.remarks,
    };
  });
}

const TRIP_TIMES = ['gateInAt', 'loadingStartAt', 'loadingDoneAt', 'gateOutAt'] as const;

/** Gate arrival / loading / gate out times; detention recomputed from the settings on every save. */
export async function saveTripLog(indentId: number, input: Record<string, unknown>, user: AuthUser) {
  const vi = await prisma.vehicleIndent.findUnique({ where: { id: indentId } });
  if (!vi || vi.deletedAt) throw new UserError('Vehicle indent not found.');
  const cur = await prisma.vehicleTripLog.findUnique({ where: { vehicleIndentId: indentId } });
  const data: Record<string, unknown> = {};
  for (const k of TRIP_TIMES) if (k in input) data[k] = optDateTime(input[k]);
  if ('remarks' in input) data.remarks = optText(input.remarks);
  const merged = { ...(cur ?? {}), ...data } as { gateInAt?: Date | null; loadingStartAt?: Date | null; loadingDoneAt?: Date | null; gateOutAt?: Date | null };
  const order: [string, Date | null | undefined][] = [
    ['gate arrival', merged.gateInAt],
    ['loading start', merged.loadingStartAt],
    ['loading done', merged.loadingDoneAt],
    ['gate out', merged.gateOutAt],
  ];
  const known = order.filter(([, d]) => d) as [string, Date][];
  for (let i = 1; i < known.length; i++) if (known[i][1] < known[i - 1][1]) throw new UserError(`${known[i][0]} is before ${known[i - 1][0]}.`);
  if (known.some(([, d]) => d.getTime() > Date.now() + 10 * 60_000)) throw new UserError('A time is in the future.');
  const s = await execSettings();
  const det = detention(merged.gateInAt ?? null, merged.gateOutAt ?? merged.loadingDoneAt ?? null, numSetting(s, 'DETENTION_FREE_HOURS'), numSetting(s, 'DETENTION_RATE_PER_DAY'));
  data.detentionHours = det.hours;
  data.detentionRs = det.rs || null;
  // A changed detention needs a fresh approval.
  if (cur && num(cur.detentionRs) !== (det.rs || null)) {
    data.detentionApproved = false;
    data.detentionApprovedByName = null;
  }
  const row = cur
    ? await prisma.vehicleTripLog.update({ where: { id: cur.id }, data: { ...(data as Prisma.VehicleTripLogUpdateInput), updatedAt: new Date() } })
    : await prisma.vehicleTripLog.create({ data: { vehicleIndentId: indentId, createdByName: user.name, ...(data as object) } });
  const before = (cur ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(data)) await logEdit(user, 'vehicle_trip_logs', row.id, k, before[k] instanceof Date ? (before[k] as Date).toISOString() : before[k] ?? null, v instanceof Date ? v.toISOString() : v);
  return { id: row.id, detention: det };
}

/** Truck photo at loading (uploaded first through /api/logistics/upload). */
export async function addTripPhoto(indentId: number, key: string, user: AuthUser) {
  if (!keyOk(key)) throw new UserError('Upload the photo first.');
  const vi = await prisma.vehicleIndent.findUnique({ where: { id: indentId } });
  if (!vi || vi.deletedAt) throw new UserError('Vehicle indent not found.');
  const cur = await prisma.vehicleTripLog.findUnique({ where: { vehicleIndentId: indentId } });
  const keys = [...(Array.isArray(cur?.photoKeys) ? (cur!.photoKeys as string[]) : []), key].slice(-10);
  const row = cur
    ? await prisma.vehicleTripLog.update({ where: { id: cur.id }, data: { photoKeys: keys, updatedAt: new Date() } })
    : await prisma.vehicleTripLog.create({ data: { vehicleIndentId: indentId, photoKeys: keys, createdByName: user.name } });
  await logEdit(user, 'vehicle_trip_logs', row.id, 'photo_keys', null, key);
  return { photos: keys.length };
}

/** Puja (logistics.approve) approves the detention charge of a trip – only approved detention is payable on the bill. */
export async function approveDetention(indentId: number, approve: boolean, user: AuthUser) {
  const cur = await prisma.vehicleTripLog.findUnique({ where: { vehicleIndentId: indentId } });
  if (!cur || !num(cur.detentionRs)) throw new UserError('No detention charge on this trip.');
  await prisma.vehicleTripLog.update({ where: { id: cur.id }, data: { detentionApproved: approve, detentionApprovedByName: approve ? user.name : null, updatedAt: new Date() } });
  await logEdit(user, 'vehicle_trip_logs', cur.id, 'detention_approved', cur.detentionApproved, approve);
}

// ------------------------------------------------------------------ tracking: delay, POD

export interface TrackingExtView {
  trackingId: number;
  originalEta: string | null;
  longHaul: boolean;
  delayDays: number;
  lastAlertAt: string | null;
  podRequestedAt: string | null;
  podReceivedOn: string | null;
  podPackages: number | null;
  podKey: string | null;
  podShortfall: number;
  podText: string | null;
  complaintId: number | null;
  complaintNo: string | null;
}

export async function trackingExt(trackingIds: number[]): Promise<TrackingExtView[]> {
  if (!trackingIds.length) return [];
  const [tr, ext, s] = await Promise.all([
    prisma.dispatchTracking.findMany({ where: { id: { in: trackingIds } } }),
    prisma.dispatchTrackingExt.findMany({ where: { trackingId: { in: trackingIds } } }),
    execSettings(),
  ]);
  const ds = await prisma.dispatch.findMany({ where: { id: { in: tr.map((t) => t.dispatchId) } }, select: { id: true, dispatchDate: true } });
  const cIds = ext.map((e) => e.complaintId).filter((x): x is number => !!x);
  const cs = cIds.length ? await prisma.complaint.findMany({ where: { id: { in: cIds } }, select: { id: true, complaintNo: true } }) : [];
  const today = istToday();
  return tr.map((t) => {
    const e = ext.find((x) => x.trackingId === t.id);
    const dispatchDate = ymd(ds.find((d) => d.id === t.dispatchId)?.dispatchDate) ?? today;
    const originalEta = ymd(e?.originalEta ?? null) ?? ymd(t.eta);
    const dispatched = t.packagesInvoice ?? t.packagesLr;
    return {
      trackingId: t.id,
      originalEta,
      longHaul: e?.longHaul ?? isLongHaul(dispatchDate, originalEta, numSetting(s, 'LONG_HAUL_MIN_DAYS')),
      delayDays: delayDays({ originalEta, eta: ymd(t.eta), today, status: t.status }),
      lastAlertAt: iso(e?.lastAlertAt ?? null),
      podRequestedAt: iso(e?.podRequestedAt ?? null),
      podReceivedOn: ymd(e?.podReceivedOn ?? null),
      podPackages: e?.podPackages ?? null,
      podKey: e?.podKey ?? null,
      podShortfall: e?.podShortfall ?? 0,
      podText: e?.podReceivedOn ? podShortfall(dispatched, e.podPackages).text : null,
      complaintId: e?.complaintId ?? null,
      complaintNo: cs.find((c) => c.id === e?.complaintId)?.complaintNo ?? null,
    };
  });
}

/** The ext row of a tracking record; the first ETA seen is kept as the original ETA. */
async function ensureExt(trackingId: number) {
  const cur = await prisma.dispatchTrackingExt.findUnique({ where: { trackingId } });
  if (cur) {
    if (!cur.originalEta) {
      const t = await prisma.dispatchTracking.findUnique({ where: { id: trackingId }, select: { eta: true } });
      if (t?.eta) return prisma.dispatchTrackingExt.update({ where: { id: cur.id }, data: { originalEta: t.eta, updatedAt: new Date() } });
    }
    return cur;
  }
  const t = await prisma.dispatchTracking.findUnique({ where: { id: trackingId }, select: { eta: true } });
  return prisma.dispatchTrackingExt.create({ data: { trackingId, originalEta: t?.eta ?? null } });
}

async function nextComplaintNo(): Promise<string> {
  const n = await prisma.complaint.count();
  return `CMP-${String(n + 1).padStart(4, '0')}`;
}

/**
 * POD received: date, packages received (and the POD copy). Fewer packages than dispatched opens a
 * complaint (source TRANSPORTER, linked to the dispatch) once; the tracking is marked DELIVERED.
 */
export async function savePod(trackingId: number, input: Record<string, unknown>, user: AuthUser) {
  const t = await prisma.dispatchTracking.findUnique({ where: { id: trackingId } });
  if (!t) throw new UserError('Tracking not found.');
  const receivedOn = optDate(input.receivedOn);
  if (!receivedOn) throw new UserError('Give the POD date.');
  const packages = optNum(input.packages);
  if (packages === null || packages < 0 || !Number.isInteger(packages)) throw new UserError('Give the packages received as per the POD.');
  const key = optText(input.podKey);
  if (key && !keyOk(key)) throw new UserError('Upload the POD copy first.');
  const ext = await ensureExt(trackingId);
  const dispatched = t.packagesInvoice ?? t.packagesLr;
  const sf = podShortfall(dispatched, packages);
  let complaintId = ext.complaintId;
  if (sf.complaint && !complaintId) {
    const d = await prisma.dispatch.findUnique({ where: { id: t.dispatchId }, include: { order: { select: { poNumber: true, client: true } } } });
    for (let attempt = 0; attempt < 3 && !complaintId; attempt++) {
      try {
        const c = await prisma.complaint.create({
          data: {
            complaintNo: await nextComplaintNo(),
            raisedDate: receivedOn,
            source: 'TRANSPORTER',
            partyName: t.transporter,
            orderId: t.orderId,
            subject: `POD package shortfall – PO ${d?.order.poNumber ?? ''}, LR ${t.lrNo ?? '–'}`.slice(0, 200),
            details: `${sf.text}. Vehicle ${t.vehicleNo ?? '–'}, transporter ${t.transporter ?? '–'}, invoice ${t.invoiceNo ?? '–'}, client ${d?.order.client ?? '–'}.${optText(input.remarks) ? ` ${optText(input.remarks)}` : ''}`.slice(0, 2000),
            ownerName: 'Logistics',
            refTable: 'dispatch_tracking',
            refId: trackingId,
            createdByName: user.name,
          },
        });
        complaintId = c.id;
        await logEdit(user, 'complaints', c.id, 'created', null, `${c.complaintNo} POD shortfall ${sf.shortfall}`);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') || attempt === 2) throw e;
      }
    }
  }
  const data = { podReceivedOn: receivedOn, podPackages: packages, podKey: key ?? ext.podKey, podShortfall: sf.shortfall, podRemarks: optText(input.remarks), complaintId, updatedByName: user.name, updatedAt: new Date() };
  await prisma.dispatchTrackingExt.update({ where: { id: ext.id }, data });
  await logEdit(user, 'dispatch_tracking_ext', ext.id, 'pod', ext.podPackages, `${ymd(receivedOn)} ${packages} pkgs – ${sf.text}`);
  if (t.status !== 'DELIVERED') {
    await prisma.dispatchTracking.update({ where: { id: trackingId }, data: { status: 'DELIVERED', deliveredOn: t.deliveredOn ?? receivedOn, updatedAt: new Date() } });
    await logEdit(user, 'dispatch_tracking', trackingId, 'status', t.status, 'DELIVERED');
  }
  return { shortfall: sf.shortfall, text: sf.text, complaintId };
}

/**
 * Daily tracking run (scheduler 'dispatch-tracking' / n8n daily): per in-transit dispatch –
 * delay alert (once per slipped ETA), POD request on the ETA day (once), daily update on long hauls.
 * Mails follow TRACKING_MAIL_AUTO_SEND (default off = drafts) through addTrackingUpdate.
 */
export async function runTrackingDaily() {
  const today = istToday();
  const s = await execSettings();
  const opts = { longHaulMinDays: numSetting(s, 'LONG_HAUL_MIN_DAYS'), delayAlertDays: numSetting(s, 'DELAY_ALERT_DAYS') };
  const open = await prisma.dispatchTracking.findMany({ where: { status: 'IN_TRANSIT' } });
  const ds = await prisma.dispatch.findMany({ where: { id: { in: open.map((t) => t.dispatchId) } }, include: { order: { select: { poNumber: true } } } });
  let drafted = 0;
  let podRequests = 0;
  const alerts: { trackingId: number; poNumber: string; text: string }[] = [];
  for (const t of open) {
    const ext = await ensureExt(t.id);
    const d = ds.find((x) => x.id === t.dispatchId);
    const dispatchDate = ymd(d?.dispatchDate) ?? today;
    const has = await prisma.dispatchTrackingUpdate.findFirst({ where: { trackingId: t.id, updateDate: new Date(`${today}T00:00:00Z`) } });
    const state = {
      status: t.status,
      dispatchDate,
      originalEta: ymd(ext.originalEta),
      eta: ymd(t.eta),
      today,
      hasUpdateToday: !!has,
      podRequested: !!ext.podRequestedAt,
      lastAlertEta: ext.lastAlertEta,
    };
    const acts = trackingActions(state, opts);
    const delay = delayDays(state);
    const upd: Prisma.DispatchTrackingExtUpdateInput = { delayDays: delay, longHaul: isLongHaul(dispatchDate, state.originalEta ?? state.eta, opts.longHaulMinDays) };
    if (acts.includes('DELAY_ALERT')) {
      const text = delayAlertText(d?.order.poNumber ?? '–', t.vehicleNo, state.originalEta, state.eta, delay);
      alerts.push({ trackingId: t.id, poNumber: d?.order.poNumber ?? '–', text });
      upd.lastAlertEta = state.eta ?? 'NO_ETA';
      upd.lastAlertAt = new Date();
      await logEdit(N8N_USER, 'dispatch_tracking_ext', ext.id, 'delay_alert', ext.lastAlertEta, text);
    }
    if (acts.includes('POD_REQUEST')) {
      await addTrackingUpdate(t.id, { date: today, note: 'Expected arrival today – please confirm receipt and share the signed POD / LR with the number of packages received' }, N8N_USER);
      upd.podRequestedAt = new Date();
      podRequests++;
    } else if (acts.includes('DAILY_UPDATE')) {
      await addTrackingUpdate(t.id, { date: today, note: 'Daily update – location to be confirmed with the driver' }, N8N_USER);
      drafted++;
    }
    await prisma.dispatchTrackingExt.update({ where: { id: ext.id }, data: { ...upd, updatedAt: new Date() } });
  }
  return { drafted, podRequests, alerts };
}

/** Delayed in-transit dispatches (for the logistics board tile). */
export async function delayedDispatches() {
  const today = istToday();
  const open = await prisma.dispatchTracking.findMany({ where: { status: 'IN_TRANSIT' }, select: { id: true, eta: true, status: true } });
  const ext = await prisma.dispatchTrackingExt.findMany({ where: { trackingId: { in: open.map((t) => t.id) } } });
  return open.filter((t) => delayDays({ originalEta: ymd(ext.find((e) => e.trackingId === t.id)?.originalEta ?? null) ?? ymd(t.eta), eta: ymd(t.eta), today, status: t.status }) > 0).length;
}

// ------------------------------------------------------------------ transporter bills, trip-wise

async function tripsFor(): Promise<TripRef[]> {
  const since = new Date(Date.now() - 400 * 86_400_000);
  const vis = await prisma.vehicleIndent.findMany({ where: { deletedAt: null, ownVehicle: false, status: { in: ['APPROVED', 'ASSIGNED', 'DONE'] }, createdAt: { gte: since } } });
  const logs = await prisma.vehicleTripLog.findMany({ where: { vehicleIndentId: { in: vis.map((v) => v.id) }, deletedAt: null } });
  return vis.map((v) => {
    const l = logs.find((x) => x.vehicleIndentId === v.id);
    return {
      id: v.id,
      indentNo: v.indentNo,
      transporter: v.transporter,
      vehicleNo: v.vehicleNo,
      lrNo: v.lrNo,
      tripDate: ymd(v.tripDate),
      approvedAmount: num(v.approvedAmount),
      detentionRs: l?.detentionApproved ? (num(l.detentionRs) ?? 0) : 0,
      status: v.status,
    };
  });
}

async function billedElsewhere(billId: number | null): Promise<Set<number>> {
  const lines = await prisma.transporterBillLine.findMany({ where: { deletedAt: null, vehicleIndentId: { not: null }, ...(billId ? { billId: { not: billId } } : {}) }, select: { vehicleIndentId: true, billId: true } });
  const live = await prisma.transporterBill.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.billId))] }, deletedAt: null }, select: { id: true } });
  const ok = new Set(live.map((b) => b.id));
  return new Set(lines.filter((l) => ok.has(l.billId)).map((l) => l.vehicleIndentId!));
}

/** (Re)match every line of a bill against the trips; returns the bill status. */
export async function matchBill(billId: number) {
  const bill = await prisma.transporterBill.findUnique({ where: { id: billId } });
  if (!bill || bill.deletedAt) throw new UserError('Bill not found.');
  const [lines, trips, others, s] = await Promise.all([
    prisma.transporterBillLine.findMany({ where: { billId, deletedAt: null }, orderBy: { slNo: 'asc' } }),
    tripsFor(),
    billedElsewhere(billId),
    execSettings(),
  ]);
  const tol = { pct: numSetting(s, 'TRANSPORTER_BILL_TOL_PCT'), rs: numSetting(s, 'TRANSPORTER_BILL_TOL_RS') };
  const inThisBill = new Set<number>();
  const results: { status: string; accepted: boolean }[] = [];
  for (const l of lines) {
    const inLine: BillLineIn = { lrNo: l.lrNo, vehicleNo: l.vehicleNo, tripDate: ymd(l.tripDate), amountRs: l.amountRs.toNumber(), detentionRs: l.detentionRs.toNumber() };
    const m = matchBillLine(inLine, bill.transporter, trips, new Set([...others, ...inThisBill]), tol);
    if (m.tripId && m.status !== 'DUPLICATE') inThisBill.add(m.tripId);
    await prisma.transporterBillLine.update({ where: { id: l.id }, data: { vehicleIndentId: m.tripId, expectedRs: m.expectedRs, varianceRs: m.varianceRs, matchStatus: m.status, matchNote: m.note } });
    results.push({ status: m.status, accepted: l.accepted });
  }
  const st = billStatus(results);
  const status = bill.status === 'PASSED' ? 'PASSED' : st === 'EMPTY' ? 'OPEN' : st;
  if (status !== bill.status) await prisma.transporterBill.update({ where: { id: billId }, data: { status, updatedAt: new Date() } });
  return { status };
}

/** New / edited transporter bill with its trip lines; matched at once. */
export async function saveTransporterBill(id: number | null, input: Record<string, unknown>, user: AuthUser) {
  const transporter = txt(input.transporter);
  const billNo = txt(input.billNo);
  if (!transporter || !billNo) throw new UserError('Give the transporter and the bill no.');
  const raw = Array.isArray(input.lines) ? (input.lines as Record<string, unknown>[]) : [];
  const lines = raw
    .map((l, i) => ({ slNo: i + 1, lrNo: optText(l.lrNo), vehicleNo: optText(l.vehicleNo)?.toUpperCase() ?? null, tripDate: optDate(l.tripDate), amountRs: optNum(l.amountRs) ?? 0, detentionRs: optNum(l.detentionRs) ?? 0 }))
    .filter((l) => l.lrNo || l.vehicleNo || l.amountRs);
  if (!lines.length) throw new UserError('Add at least one trip line (LR no. or vehicle no. + date, amount).');
  for (const l of lines) {
    if (l.amountRs < 0 || l.detentionRs < 0) throw new UserError('Amounts cannot be negative.');
    if (!l.lrNo && !(l.vehicleNo && l.tripDate)) throw new UserError(`Line ${l.slNo}: give the LR no., or the vehicle no. and trip date.`);
  }
  const key = optText(input.fileKey);
  if (key && !keyOk(key)) throw new UserError('Upload the bill copy first.');
  const data = { transporter, billNo, billDate: optDate(input.billDate), totalRs: optNum(input.totalRs) ?? lines.reduce((a, l) => a + l.amountRs + l.detentionRs, 0), fileKey: key, remarks: optText(input.remarks) };
  let billId: number;
  try {
    if (id) {
      const cur = await prisma.transporterBill.findUnique({ where: { id } });
      if (!cur || cur.deletedAt) throw new UserError('Bill not found.');
      if (cur.status === 'PASSED') throw new UserError('A passed bill cannot be changed.');
      await prisma.$transaction([
        prisma.transporterBill.update({ where: { id }, data: { ...data, updatedAt: new Date() } }),
        prisma.transporterBillLine.updateMany({ where: { billId: id, deletedAt: null }, data: { deletedAt: new Date() } }),
        prisma.transporterBillLine.createMany({ data: lines.map((l) => ({ ...l, billId: id })) }),
      ]);
      await logEdit(user, 'transporter_bills', id, 'row', JSON.stringify({ billNo: cur.billNo, totalRs: num(cur.totalRs) }), JSON.stringify({ ...data, lines: lines.length }));
      billId = id;
    } else {
      const b = await prisma.transporterBill.create({ data: { ...data, createdByName: user.name } });
      await prisma.transporterBillLine.createMany({ data: lines.map((l) => ({ ...l, billId: b.id })) });
      await logEdit(user, 'transporter_bills', b.id, 'created', null, JSON.stringify({ ...data, lines: lines.length }));
      billId = b.id;
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new UserError(`Bill ${billNo} of ${transporter} is already entered.`);
    throw e;
  }
  return { id: billId, ...(await matchBill(billId)) };
}

/** Accept a non-matching line with a reason (logistics.approve); the bill can then be passed. */
export async function acceptBillLine(lineId: number, note: string, user: AuthUser) {
  const l = await prisma.transporterBillLine.findUnique({ where: { id: lineId } });
  if (!l || l.deletedAt) throw new UserError('Line not found.');
  if (l.matchStatus === 'DUPLICATE') throw new UserError('A trip billed twice cannot be accepted – remove the line.');
  if (note.trim().length < 5) throw new UserError('Give the reason for accepting the difference.');
  await prisma.transporterBillLine.update({ where: { id: lineId }, data: { accepted: true, acceptedByName: user.name, acceptNote: note.trim().slice(0, 500) } });
  await logEdit(user, 'transporter_bill_lines', lineId, 'accepted', false, `true – ${note.trim()}`);
  return matchBill(l.billId);
}

/** Pass the bill for payment: every line matched or accepted. */
export async function passTransporterBill(billId: number, user: AuthUser) {
  const r = await matchBill(billId);
  if (r.status !== 'MATCHED') throw new UserError('Every trip line must match (or be accepted with a reason) before the bill is passed.');
  await prisma.transporterBill.update({ where: { id: billId }, data: { status: 'PASSED', passedByName: user.name, passedAt: new Date(), updatedAt: new Date() } });
  await logEdit(user, 'transporter_bills', billId, 'status', 'MATCHED', 'PASSED');
}

export async function deleteTransporterBill(billId: number, user: AuthUser) {
  const b = await prisma.transporterBill.findUnique({ where: { id: billId } });
  if (!b || b.deletedAt) throw new UserError('Bill not found.');
  if (b.status === 'PASSED') throw new UserError('A passed bill cannot be deleted.');
  await prisma.transporterBill.update({ where: { id: billId }, data: { deletedAt: new Date() } });
  await logEdit(user, 'transporter_bills', billId, 'deleted_at', null, new Date().toISOString());
}

export async function listTransporterBills() {
  const bills = await prisma.transporterBill.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 200 });
  const lines = await prisma.transporterBillLine.findMany({ where: { billId: { in: bills.map((b) => b.id) }, deletedAt: null }, orderBy: { slNo: 'asc' } });
  const vis = await prisma.vehicleIndent.findMany({ where: { id: { in: lines.map((l) => l.vehicleIndentId).filter((x): x is number => !!x) } }, select: { id: true, indentNo: true } });
  return bills.map((b) => ({
    id: b.id,
    transporter: b.transporter,
    billNo: b.billNo,
    billDate: ymd(b.billDate),
    totalRs: num(b.totalRs),
    status: b.status,
    fileKey: b.fileKey,
    remarks: b.remarks,
    passedByName: b.passedByName,
    lines: lines
      .filter((l) => l.billId === b.id)
      .map((l) => ({
        id: l.id,
        slNo: l.slNo,
        lrNo: l.lrNo,
        vehicleNo: l.vehicleNo,
        tripDate: ymd(l.tripDate),
        amountRs: l.amountRs.toNumber(),
        detentionRs: l.detentionRs.toNumber(),
        indentNo: vis.find((v) => v.id === l.vehicleIndentId)?.indentNo ?? null,
        expectedRs: num(l.expectedRs),
        varianceRs: num(l.varianceRs),
        matchStatus: l.matchStatus,
        matchNote: l.matchNote,
        accepted: l.accepted,
        acceptNote: l.acceptNote,
      })),
  }));
}

/** Approved trips (hired) with no bill yet – for the board. */
export async function unbilledTrips() {
  const [trips, billed] = await Promise.all([tripsFor(), billedElsewhere(null)]);
  return trips.filter((t) => t.status === 'DONE' && !billed.has(t.id)).length;
}

