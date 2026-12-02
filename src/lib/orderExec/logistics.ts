/**
 * Logistics (spec 7C, Puja 01-12-2026). Pure module.
 * Vehicle indent for every movement; vehicle type from weight and longest length (no trailers);
 * own 1.5 MT vehicle max 2 trips a day; transporter quotes vs freight master (Puja approves);
 * supervisor ticks bundles on the packing list; tracking mail to the consignee; packages count must
 * match on invoice, challan, LR and e-way bill; no dispatch without invoice.
 */

export const MOVEMENT_TYPES = ['RM_INWARD', 'GALV_OUT', 'GALV_IN', 'JOB_WORK', 'DISPATCH', 'SCRAP', 'GMD'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const MOVEMENT_LABEL: Record<MovementType, string> = {
  RM_INWARD: 'RM inward',
  GALV_OUT: 'Galvanising out',
  GALV_IN: 'Galvanising in',
  JOB_WORK: 'Job work',
  DISPATCH: 'Dispatch',
  SCRAP: 'Scrap',
  GMD: 'G.M. Dalui',
};
export const isMovement = (v: unknown): v is MovementType => typeof v === 'string' && (MOVEMENT_TYPES as readonly string[]).includes(v);

export const INDENT_STATUSES = ['REQUESTED', 'QUOTED', 'APPROVED', 'ASSIGNED', 'DONE', 'CANCELLED'] as const;
export type IndentStatus = (typeof INDENT_STATUSES)[number];

export interface VehicleTypeDef {
  code: string;
  label: string;
  maxMt: number;
  maxLengthM: number;
  ownVehicle: boolean;
  isTrailer: boolean;
  active: boolean;
}

export interface VehicleChoice {
  code: string;
  label: string;
  count: number;
  ownVehicle: boolean;
  why: string;
}

/**
 * Smallest vehicle (not a trailer) that carries the weight and the longest piece. Own vehicle only
 * when allowed (it is the smallest class). If no single vehicle carries the weight, the largest
 * vehicle that takes the length, as many trips as needed. Null when nothing takes the length.
 */
export function chooseVehicle(weightMt: number, longestM: number, types: VehicleTypeDef[], opts: { allowOwn?: boolean } = {}): VehicleChoice | null {
  const ok = types.filter((v) => v.active && !v.isTrailer && (opts.allowOwn !== false || !v.ownVehicle) && v.maxLengthM >= longestM);
  if (!ok.length || !(weightMt > 0)) return null;
  const bySize = [...ok].sort((a, b) => a.maxMt - b.maxMt || Number(b.ownVehicle) - Number(a.ownVehicle));
  const one = bySize.find((v) => v.maxMt >= weightMt);
  if (one) return { code: one.code, label: one.label, count: 1, ownVehicle: one.ownVehicle, why: `${weightMt} MT ≤ ${one.maxMt} MT, longest ${longestM} m ≤ ${one.maxLengthM} m` };
  const big = bySize[bySize.length - 1];
  const count = Math.ceil(weightMt / big.maxMt);
  return { code: big.code, label: big.label, count, ownVehicle: big.ownVehicle, why: `${weightMt} MT over ${count} × ${big.maxMt} MT (largest vehicle for ${longestM} m)` };
}

/** Own vehicle: refuse a further trip once `maxTrips` are booked on that day. */
export function ownTripProblem(tripsThatDay: number, maxTrips: number): string | null {
  return tripsThatDay >= maxTrips ? `Own vehicle already has ${tripsThatDay} trip(s) that day – maximum ${maxTrips} trips a day.` : null;
}

/** Transporter quote vs freight master: % above master and whether it needs a flag. */
export function quoteVsMaster(amount: number, master: number | null, tolerancePct: number): { variancePct: number | null; flag: 'ABOVE' | 'OK' | 'NO_MASTER' } {
  if (master === null || !(master > 0)) return { variancePct: null, flag: 'NO_MASTER' };
  const v = Math.round(((amount - master) / master) * 1000) / 10;
  return { variancePct: v, flag: v > tolerancePct ? 'ABOVE' : 'OK' };
}

/** Freight master amount for a trip: per-trip lane rate, else Rs/MT × weight. */
export function masterTripAmount(lane: { perTrip: number | null; perMt: number | null } | null, weightMt: number): number | null {
  if (!lane) return null;
  if (lane.perTrip && lane.perTrip > 0) return lane.perTrip;
  if (lane.perMt && lane.perMt > 0) return Math.round(lane.perMt * weightMt);
  return null;
}

export interface PackageCounts {
  invoice: number | null;
  challan: number | null;
  lr: number | null;
  eway: number | null;
}

/** All four documents must carry the same packages count. */
export function packagesCheck(p: PackageCounts): { ok: boolean; missing: string[]; text: string } {
  const named: [string, number | null][] = [
    ['invoice', p.invoice],
    ['challan', p.challan],
    ['LR', p.lr],
    ['e-way bill', p.eway],
  ];
  const missing = named.filter(([, v]) => v === null || v === undefined).map(([k]) => k);
  const vals = named.filter(([, v]) => v !== null && v !== undefined).map(([, v]) => v as number);
  const same = vals.every((v) => v === vals[0]);
  if (!same) return { ok: false, missing, text: `Packages differ: ${named.map(([k, v]) => `${k} ${v ?? '–'}`).join(', ')}` };
  if (missing.length) return { ok: false, missing, text: `Packages count missing on: ${missing.join(', ')}` };
  return { ok: true, missing, text: `Packages match (${vals[0]})` };
}

/** "No dispatch without invoice": a dispatch needs an invoice no. or a linked invoice. */
export function dispatchInvoiceProblem(d: { invoiceNo: string | null; linkedInvoices: number }): string | null {
  return d.linkedInvoices > 0 || (d.invoiceNo ?? '').trim() ? null : 'No dispatch without invoice – raise the invoice first.';
}

/** Packing list bundle ticks: how many lines the supervisor ticked. */
export function bundleTickSummary(lines: { id: number; bundleNo: string | null }[], ticked: Set<number>) {
  const bundles = new Map<string, { lines: number; ticked: number }>();
  for (const l of lines) {
    const k = (l.bundleNo ?? '').trim() || '(no bundle)';
    const b = bundles.get(k) ?? { lines: 0, ticked: 0 };
    b.lines++;
    if (ticked.has(l.id)) b.ticked++;
    bundles.set(k, b);
  }
  const all = [...bundles.values()];
  return { bundles: bundles.size, complete: all.filter((b) => b.ticked === b.lines).length, allTicked: all.every((b) => b.ticked === b.lines) && lines.length > 0 };
}

export interface TrackingFacts {
  poNumber: string;
  consignee: string | null;
  vehicleNo: string | null;
  driverName: string | null;
  driverPhone: string | null;
  transporter: string | null;
  lrNo: string | null;
  packages: number | null;
  invoiceNo: string | null;
  ewayNo: string | null;
  dispatchDate: string;
  eta: string | null;
  update?: { date: string; location: string | null; note: string | null } | null;
}

/** Tracking mail to the consignee (first mail = dispatch details; later = daily update). */
export function trackingMail(f: TrackingFacts): { subject: string; body: string } {
  const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');
  const subject = f.update ? `Material in transit – PO ${f.poNumber} – update ${dmy(f.update.date)}` : `Material dispatched – PO ${f.poNumber} – vehicle ${f.vehicleNo ?? '–'}`;
  const body = [
    `Dear ${f.consignee ?? 'Sir / Madam'},`,
    '',
    f.update
      ? `Update on the material dispatched on ${dmy(f.dispatchDate)} against PO ${f.poNumber}: ${f.update.location ? `vehicle at ${f.update.location}` : 'in transit'}${f.update.note ? ` – ${f.update.note}` : ''}.`
      : `The material against PO ${f.poNumber} has been dispatched on ${dmy(f.dispatchDate)}.`,
    '',
    `Vehicle: ${f.vehicleNo ?? '–'}${f.transporter ? ` (${f.transporter})` : ''}`,
    `Driver: ${f.driverName ?? '–'}${f.driverPhone ? `, ${f.driverPhone}` : ''}`,
    `LR no.: ${f.lrNo ?? '–'}  ·  Packages: ${f.packages ?? '–'}`,
    `Invoice: ${f.invoiceNo ?? '–'}  ·  E-way bill: ${f.ewayNo ?? '–'}`,
    `Expected arrival: ${dmy(f.eta)}`,
    '',
    'Regards,',
    'Logistics – Ceebuild Company',
  ];
  return { subject, body: body.join('\n') };
}
