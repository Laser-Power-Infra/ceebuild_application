/**
 * Logistics extras (Puja 01-12-2026 mail D, WP11 r3). Pure module.
 * - Gate arrival time -> detention (free hours and Rs / day from exec_settings, never constants).
 * - Truck photo at loading (keys only here).
 * - Daily location / ETA update on long hauls, delay alert when the ETA slips or passes, POD request
 *   on the ETA day.
 * - POD package shortfall -> complaint.
 * - Transporter bills matched trip-wise against the approved vehicle indent (+ approved detention).
 */

const H = 3_600_000;

/** Hours between gate arrival and gate out (or loading done); null when not both known. */
export function waitHours(gateInAt: Date | null, outAt: Date | null): number | null {
  if (!gateInAt || !outAt) return null;
  const h = (outAt.getTime() - gateInAt.getTime()) / H;
  return h >= 0 ? Math.round(h * 10) / 10 : null;
}

/**
 * Detention: hours beyond the free time, charged per started day at the detention rate.
 * Free hours 0 or rate 0 = no detention charge (shown as hours only).
 */
export function detention(gateInAt: Date | null, outAt: Date | null, freeHours: number, ratePerDay: number): { hours: number | null; extraHours: number; days: number; rs: number; text: string } {
  const hours = waitHours(gateInAt, outAt);
  if (hours === null) return { hours: null, extraHours: 0, days: 0, rs: 0, text: gateInAt ? 'Truck at the gate – not yet out' : 'Gate arrival not entered' };
  const extraHours = Math.max(0, Math.round((hours - freeHours) * 10) / 10);
  const days = extraHours > 0 ? Math.ceil(extraHours / 24) : 0;
  const rs = ratePerDay > 0 ? days * ratePerDay : 0;
  const text = extraHours > 0 ? `Detention ${extraHours} h over ${freeHours} h free = ${days} day(s)${rs ? ` × Rs ${ratePerDay} = Rs ${rs}` : ' (rate not set)'}` : `Within free time (${hours} h of ${freeHours} h)`;
  return { hours, extraHours, days, rs, text };
}

const dayMs = 86_400_000;
const d0 = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
export const daysBetween = (a: string, b: string) => Math.round((d0(b) - d0(a)) / dayMs);

/** A long haul = planned transit (dispatch -> first ETA) of at least `minDays`. No ETA = treated as long (ask the driver). */
export function isLongHaul(dispatchDate: string, eta: string | null, minDays: number): boolean {
  if (!eta) return true;
  return daysBetween(dispatchDate, eta) >= minDays;
}

export interface TrackingState {
  status: string; // IN_TRANSIT | DELIVERED
  dispatchDate: string;
  originalEta: string | null;
  eta: string | null;
  today: string;
  hasUpdateToday: boolean;
  podRequested: boolean;
  lastAlertEta: string | null; // the ETA at which the last delay alert went (one alert per slipped ETA)
}

/** Delay of an in-transit dispatch: days the current ETA is beyond the original, or days past the ETA. */
export function delayDays(t: Pick<TrackingState, 'originalEta' | 'eta' | 'today' | 'status'>): number {
  if (t.status === 'DELIVERED') return 0;
  const slip = t.originalEta && t.eta ? daysBetween(t.originalEta, t.eta) : 0;
  const past = t.eta ? daysBetween(t.eta, t.today) : 0;
  return Math.max(0, slip, past);
}

export type TrackingAction = 'DAILY_UPDATE' | 'POD_REQUEST' | 'DELAY_ALERT';

/**
 * What the daily run does for one tracking record (several may apply):
 * - DELAY_ALERT once per slipped ETA when delay >= alertDays;
 * - POD_REQUEST once, on / after the ETA day;
 * - DAILY_UPDATE on long hauls only, once a day.
 */
export function trackingActions(t: TrackingState, opts: { longHaulMinDays: number; delayAlertDays: number }): TrackingAction[] {
  if (t.status !== 'IN_TRANSIT') return [];
  const out: TrackingAction[] = [];
  const delay = delayDays(t);
  const alertKey = t.eta ?? 'NO_ETA';
  if (delay >= Math.max(1, opts.delayAlertDays) && t.lastAlertEta !== alertKey) out.push('DELAY_ALERT');
  if (t.eta && daysBetween(t.eta, t.today) >= 0 && !t.podRequested) out.push('POD_REQUEST');
  if (!t.hasUpdateToday && isLongHaul(t.dispatchDate, t.originalEta ?? t.eta, opts.longHaulMinDays)) out.push('DAILY_UPDATE');
  return out;
}

export function delayAlertText(po: string, vehicleNo: string | null, originalEta: string | null, eta: string | null, delay: number): string {
  const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
  return `DELAY ALERT – PO ${po}, vehicle ${vehicleNo ?? '–'}: ${delay} day(s) late (ETA ${dmy(originalEta)} → ${dmy(eta)}).`;
}

/** POD packages vs dispatched packages. Shortfall > 0 opens a complaint. */
export function podShortfall(dispatched: number | null, received: number | null): { shortfall: number; text: string; complaint: boolean } {
  if (dispatched === null || received === null) return { shortfall: 0, text: 'Packages count missing (dispatch or POD)', complaint: false };
  const s = dispatched - received;
  if (s > 0) return { shortfall: s, text: `POD shows ${received} of ${dispatched} packages – ${s} short`, complaint: true };
  if (s < 0) return { shortfall: 0, text: `POD shows ${received} packages, ${dispatched} dispatched – check the count`, complaint: false };
  return { shortfall: 0, text: `All ${dispatched} packages received`, complaint: false };
}

// ------------------------------------------------------------------ transporter bills, trip-wise

export interface TripRef {
  id: number;
  indentNo: string;
  transporter: string | null;
  vehicleNo: string | null;
  lrNo: string | null;
  tripDate: string | null;
  approvedAmount: number | null;
  detentionRs: number;
  status: string;
}

export interface BillLineIn {
  lrNo: string | null;
  vehicleNo: string | null;
  tripDate: string | null;
  amountRs: number;
  detentionRs: number;
}

export type BillLineStatus = 'MATCHED' | 'VARIANCE' | 'NO_TRIP' | 'DUPLICATE' | 'NOT_APPROVED';

export const normVehicle = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normLr = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normName = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Find the trip of a bill line: LR no. first, else vehicle no. + trip date (± 1 day) of the same
 * transporter. Returns null when nothing matches.
 */
export function findTrip(line: BillLineIn, transporter: string, trips: TripRef[]): { trip: TripRef; how: string } | null {
  const lr = normLr(line.lrNo);
  if (lr) {
    const t = trips.find((x) => normLr(x.lrNo) === lr);
    if (t) return { trip: t, how: `LR ${line.lrNo}` };
  }
  const v = normVehicle(line.vehicleNo);
  if (v && line.tripDate) {
    const same = trips.filter((x) => normVehicle(x.vehicleNo) === v && x.tripDate && Math.abs(daysBetween(x.tripDate, line.tripDate!)) <= 1);
    const t = same.find((x) => normName(x.transporter) === normName(transporter)) ?? same[0];
    if (t) return { trip: t, how: `vehicle ${line.vehicleNo} on ${line.tripDate}` };
  }
  return null;
}

/** Bill line vs trip: expected = approved freight + approved detention; within tolerance = MATCHED. */
export function matchBillLine(
  line: BillLineIn,
  transporter: string,
  trips: TripRef[],
  alreadyBilled: Set<number>,
  tol: { pct: number; rs: number },
): { status: BillLineStatus; tripId: number | null; expectedRs: number | null; varianceRs: number | null; note: string } {
  const f = findTrip(line, transporter, trips);
  if (!f) return { status: 'NO_TRIP', tripId: null, expectedRs: null, varianceRs: null, note: 'No trip found for this LR / vehicle + date' };
  const t = f.trip;
  if (alreadyBilled.has(t.id)) return { status: 'DUPLICATE', tripId: t.id, expectedRs: null, varianceRs: null, note: `${t.indentNo} already billed on another bill` };
  if (t.approvedAmount === null) return { status: 'NOT_APPROVED', tripId: t.id, expectedRs: null, varianceRs: null, note: `${t.indentNo} has no approved freight (own vehicle or quote not approved)` };
  const expected = Math.round((t.approvedAmount + (t.detentionRs || 0)) * 100) / 100;
  const billed = Math.round(((line.amountRs || 0) + (line.detentionRs || 0)) * 100) / 100;
  const variance = Math.round((billed - expected) * 100) / 100;
  const allowed = Math.max(tol.rs, (expected * tol.pct) / 100);
  const ok = Math.abs(variance) <= allowed;
  return {
    status: ok ? 'MATCHED' : 'VARIANCE',
    tripId: t.id,
    expectedRs: expected,
    varianceRs: variance,
    note: `${t.indentNo} by ${f.how}: billed Rs ${billed} vs approved Rs ${t.approvedAmount}${t.detentionRs ? ` + detention Rs ${t.detentionRs}` : ''}${ok ? '' : ` – difference Rs ${variance}`}`,
  };
}

/** Bill status from its lines: all matched (or accepted) = MATCHED, else VARIANCE. */
export function billStatus(lines: { status: string; accepted: boolean }[]): 'MATCHED' | 'VARIANCE' | 'EMPTY' {
  if (!lines.length) return 'EMPTY';
  return lines.every((l) => l.status === 'MATCHED' || l.accepted) ? 'MATCHED' : 'VARIANCE';
}
