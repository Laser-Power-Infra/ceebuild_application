// Freight Master lanes from the FREIGHT HISTORY RECORD (Rev 2 §5; rate basis Puja 30-11 item 25).
// Pure functions. Rules: trucks only for Ceebuild (no trailer / container / courier); per destination
// state and truck class, the HIGHER of (a) the latest actual trip rate on the lane and (b) the highest
// rate paid on the lane in the last 6 months (same truck class); a lane with no trip in the last 6
// months keeps its latest rate (no mark-up) and is flagged "Freight rate stale – confirm with
// logistics"; outliers (outside 0.5x-2x the lane median) dropped; full-load Rs/MT = trip rate / capacity.
// (Before 30-11: lowest of the last 6 months, else the latest older rate + 5 % – withdrawn.)

export interface FoRow {
  fromLoc: string | null;
  toLoc: string | null;
  toPin: string | null;
  vehicleType: string | null;
  /** yyyy-mm-dd (our document date, else the FO date). */
  date: string | null;
  /** Rs per trip (FO_RATE). */
  tripRate: number | null;
  /** FO number: rows of one FO and one truck are ONE trip (multi-drop / one row per invoice). */
  foNo?: string | null;
  truckNo?: string | null;
  /** TRNPT_BILL FREIGHT AMT of the row (the bill is split over the trip's invoices). */
  billAmount?: number | null;
  /** Net weight of the row, kg (0 on the extra rows of a multi-drop trip). */
  netWeight?: number | null;
}

export interface Lane {
  state: string;
  capacityMt: number;
  tripRate: number;
  ratePerMt: number;
  /** MAX_LATEST_6M = max(latest trip, highest of 6 months); STALE = no trip in 6 months (latest rate, flagged). */
  basis: 'MAX_LATEST_6M' | 'STALE';
  trips: number;
  lastDate: string;
  /** Date of the trip the rate was taken from (the reference shown in the master). */
  rateDate: string;
  outliers: number;
}

const BY3: Record<string, string> = {
  '737': 'Sikkim',
  ...Object.fromEntries(['814', '815', '816', '822', '825', '826', '827', '828', '829', '831', '832', '833', '834', '835'].map((p) => [p, 'Jharkhand'])),
  '403': 'Goa',
  '605': 'Puducherry',
  '682': 'Kerala',
  '744': 'Andaman & Nicobar',
  '790': 'Arunachal Pradesh',
  '791': 'Arunachal Pradesh',
  '792': 'Arunachal Pradesh',
  '793': 'Meghalaya',
  '794': 'Meghalaya',
  '795': 'Manipur',
  '796': 'Mizoram',
  '797': 'Nagaland',
  '798': 'Nagaland',
  '799': 'Tripura',
  '160': 'Chandigarh',
};
const BY2: Record<string, string> = {
  '11': 'Delhi',
  '12': 'Haryana',
  '13': 'Haryana',
  '14': 'Punjab',
  '15': 'Punjab',
  '16': 'Punjab',
  '17': 'Himachal Pradesh',
  '18': 'Jammu & Kashmir',
  '19': 'Jammu & Kashmir',
  '20': 'Uttar Pradesh',
  '21': 'Uttar Pradesh',
  '22': 'Uttar Pradesh',
  '23': 'Uttar Pradesh',
  '24': 'Uttar Pradesh',
  '25': 'Uttar Pradesh',
  '26': 'Uttarakhand',
  '27': 'Uttar Pradesh',
  '28': 'Uttar Pradesh',
  '30': 'Rajasthan',
  '31': 'Rajasthan',
  '32': 'Rajasthan',
  '33': 'Rajasthan',
  '34': 'Rajasthan',
  '36': 'Gujarat',
  '37': 'Gujarat',
  '38': 'Gujarat',
  '39': 'Gujarat',
  '40': 'Maharashtra',
  '41': 'Maharashtra',
  '42': 'Maharashtra',
  '43': 'Maharashtra',
  '44': 'Maharashtra',
  '45': 'Madhya Pradesh',
  '46': 'Madhya Pradesh',
  '47': 'Madhya Pradesh',
  '48': 'Madhya Pradesh',
  '49': 'Chhattisgarh',
  '50': 'Telangana',
  '51': 'Andhra Pradesh',
  '52': 'Andhra Pradesh',
  '53': 'Andhra Pradesh',
  '56': 'Karnataka',
  '57': 'Karnataka',
  '58': 'Karnataka',
  '59': 'Karnataka',
  '60': 'Tamil Nadu',
  '61': 'Tamil Nadu',
  '62': 'Tamil Nadu',
  '63': 'Tamil Nadu',
  '64': 'Tamil Nadu',
  '67': 'Kerala',
  '68': 'Kerala',
  '69': 'Kerala',
  '70': 'West Bengal',
  '71': 'West Bengal',
  '72': 'West Bengal',
  '73': 'West Bengal',
  '74': 'West Bengal',
  '75': 'Odisha',
  '76': 'Odisha',
  '77': 'Odisha',
  '78': 'Assam',
  '80': 'Bihar',
  '81': 'Bihar',
  '82': 'Bihar',
  '83': 'Bihar',
  '84': 'Bihar',
  '85': 'Bihar',
};

/** State of a 6-digit Indian PIN, or null. */
export function stateOfPin(pin: string | number | null | undefined): string | null {
  const p = String(pin ?? '').replace(/\D/g, '');
  if (p.length !== 6) return null;
  return BY3[p.slice(0, 3)] ?? BY2[p.slice(0, 2)] ?? null;
}

/** Truck capacity in MT from the vehicle type ("TRUCK-16MT" -> 16); null for anything but a sized truck. */
export function truckCapacityMt(vehicleType: string | null | undefined): number | null {
  const m = String(vehicleType ?? '').toUpperCase().match(/^TRUCK\s*-?\s*(\d+(?:\.\d+)?)\s*MT$/);
  return m ? Number(m[1]) : null;
}

const addMonths = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One row per truck trip (Rev 2 §5: "one FO = one trip", zero-weight multi-drop rows excluded).
 * The FO table has one row per invoice: an FO can carry many trucks (one row each) and one truck can
 * carry several invoices (multi-drop, extra rows often with weight 0). Rows of the same FO and truck
 * are one trip. Its rate is the transporter bill (TRNPT_BILL FREIGHT AMT, preferred) when the rows
 * carry one bill value (one row, or the bill repeated on every row), else the FO rate (the bill is
 * split over the invoices). The trip's state and vehicle come from its heaviest row; its date is the
 * earliest.
 * Before 30-11 every row was a trip at the FO rate: a multi-drop FO with a per-drop rate (Telangana
 * FO23D-00220: 8 rows, one 17.5 MT truck, Rs 8,290 per row) became 8 "trips" at Rs 8,290, and the
 * real Rs 65,000 trip on the lane was then dropped as an outlier (lane Rs 8,704 = Rs 544/MT).
 * Rows without an FO number stay one trip each.
 */
export function tripsFromRows(rows: FoRow[]): FoRow[] {
  const out: FoRow[] = [];
  const groups = new Map<string, FoRow[]>();
  for (const r of rows) {
    const fo = String(r.foNo ?? '').trim().toUpperCase();
    if (!fo) {
      out.push(r);
      continue;
    }
    const k = `${fo}|${String(r.truckNo ?? '').replace(/\s+/g, '').toUpperCase()}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  for (const g of groups.values()) {
    const heaviest = [...g].sort((a, b) => (b.netWeight ?? 0) - (a.netWeight ?? 0))[0];
    const bills = [...new Set(g.map((r) => r.billAmount ?? 0).filter((b) => b > 0))];
    const fo = Math.max(0, ...g.map((r) => r.tripRate ?? 0));
    const dates = g.map((r) => r.date).filter((d): d is string => !!d).sort();
    // One bill value (one row, or the same bill repeated on every row) = the trip's bill. Different
    // bills on the rows = the bill split over the invoices: the FO rate is the trip rate.
    const rate = bills.length === 1 ? bills[0] : fo || bills.reduce((a, b) => a + b, 0);
    out.push({ ...heaviest, date: dates[0] ?? null, tripRate: rate > 0 ? rate : null });
  }
  return out;
}

/**
 * Key of one trip for the abnormal-freight review (Puja 01-12-2026): FO no.|truck no., else
 * date|PIN|rate for rows without an FO number.
 */
export function tripKey(r: FoRow): string {
  const fo = String(r.foNo ?? '').trim().toUpperCase();
  if (fo) return `${fo}|${String(r.truckNo ?? '').replace(/\s+/g, '').toUpperCase()}`;
  return `${r.date ?? ''}|${String(r.toPin ?? '').trim()}|${r.tripRate ?? ''}`;
}

type TripGroup = { state: string; cap: number; rows: { date: string; rate: number; key: string; trip: FoRow }[] };

function laneGroups(rows: FoRow[], asOf: string, origin: RegExp): Map<string, TripGroup> {
  const groups = new Map<string, TripGroup>();
  for (const r of tripsFromRows(rows)) {
    if (!r.fromLoc || !origin.test(r.fromLoc)) continue;
    const cap = truckCapacityMt(r.vehicleType);
    const state = stateOfPin(r.toPin);
    if (!cap || !state || !r.date || r.date > asOf || !(r.tripRate && r.tripRate > 0)) continue;
    const k = `${state}|${cap}`;
    const g = groups.get(k) ?? { state, cap, rows: [] };
    g.rows.push({ date: r.date, rate: r.tripRate, key: tripKey(r), trip: r });
    groups.set(k, g);
  }
  return groups;
}

const isOutlier = (rate: number, med: number) => !(rate >= med * 0.5 && rate <= med * 2);

/** A trip dropped from its lane as an outlier (outside 0.5x-2x the lane median), for review. */
export interface AbnormalTrip {
  key: string;
  state: string;
  capacityMt: number;
  date: string;
  tripRate: number;
  laneMedian: number;
  /** % away from the lane median. */
  deviationPct: number;
  foNo: string | null;
  truckNo: string | null;
  toLoc: string | null;
  toPin: string | null;
  vehicleType: string | null;
}

/** Abnormal freight (Addendum 3 §4): every trip deriveLanes() drops as an outlier, newest first. */
export function abnormalTrips(rows: FoRow[], asOf: string, origin = /DHULAGARH/i): AbnormalTrip[] {
  const out: AbnormalTrip[] = [];
  for (const g of laneGroups(rows, asOf, origin).values()) {
    const med = median(g.rows.map((x) => x.rate));
    for (const x of g.rows)
      if (isOutlier(x.rate, med))
        out.push({
          key: x.key,
          state: g.state,
          capacityMt: g.cap,
          date: x.date,
          tripRate: r2(x.rate),
          laneMedian: r2(med),
          deviationPct: med > 0 ? r2(((x.rate - med) / med) * 100) : 0,
          foNo: x.trip.foNo ?? null,
          truckNo: x.trip.truckNo ?? null,
          toLoc: x.trip.toLoc,
          toPin: x.trip.toPin,
          vehicleType: x.trip.vehicleType,
        });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Lanes from `origin` (matched in FROM_LOC) as on `asOf` (yyyy-mm-dd). Rows are grouped into trips first.
 * `keep`: trip keys an Admin approved in the abnormal-freight review – used even when they are outliers.
 */
export function deriveLanes(rows: FoRow[], asOf: string, origin = /DHULAGARH/i, keep: Set<string> = new Set()): Lane[] {
  const cutoff = addMonths(asOf, -6);
  const groups = laneGroups(rows, asOf, origin);
  const out: Lane[] = [];
  for (const g of groups.values()) {
    const med = median(g.rows.map((x) => x.rate));
    const ok = g.rows.filter((x) => !isOutlier(x.rate, med) || keep.has(x.key));
    if (!ok.length) continue;
    // Latest trip (ties on a date: the higher rate); highest of the last 6 months; the higher of the two.
    const latest = [...ok].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.rate - a.rate))[0];
    const recent = ok.filter((x) => x.date >= cutoff);
    const top = recent.length ? recent.reduce((a, b) => (b.rate > a.rate || (b.rate === a.rate && b.date > a.date) ? b : a)) : null;
    const src = top && top.rate > latest.rate ? top : latest;
    out.push({
      state: g.state,
      capacityMt: g.cap,
      tripRate: r2(src.rate),
      ratePerMt: r2(src.rate / g.cap),
      basis: recent.length ? 'MAX_LATEST_6M' : 'STALE',
      trips: ok.length,
      lastDate: latest.date,
      rateDate: src.date,
      outliers: g.rows.length - ok.length,
    });
  }
  return out.sort((a, b) => a.state.localeCompare(b.state) || a.capacityMt - b.capacityMt);
}

/**
 * Per state, from one lane: the 16 MT class (24-28 ft open truck, the commonest Ceebuild load), else
 * the nearest class from 9 to 25 MT. FREIGHT_TRIP = its trip rate; FREIGHT_MT = trip rate / capacity
 * (full load). The lowest Rs/MT across classes is not used: short local trips on big trucks distort it.
 */
export function stateFreight(lanes: Lane[]): { state: string; perMt: Lane; trip: Lane }[] {
  const states = [...new Set(lanes.map((l) => l.state))];
  const out: { state: string; perMt: Lane; trip: Lane }[] = [];
  for (const s of states) {
    // At least 3 trips on the lane: one-off trips (often a wrong PIN) are not a rate.
    const ls = lanes.filter((l) => l.state === s && l.capacityMt >= 9 && l.capacityMt <= 25 && l.trips >= 3);
    if (!ls.length) continue;
    const trip = ls.reduce((a, b) => (Math.abs(b.capacityMt - 16) < Math.abs(a.capacityMt - 16) ? b : a));
    out.push({ state: s, perMt: trip, trip });
  }
  return out;
}

// ---- Truck-class lanes and the full-truck-tonnage choice (Puja 30-11) ----
// "Freight uses the Laser vehicle-type logic, on a full-truck-tonnage basis. No trailers."
// The Freight Master keeps one lane per destination state AND truck class (cost_rates kind
// FREIGHT_LANE, subject "STATE|<capacity MT>", value = trip rate, unit Rs/trip; the source text carries
// the basis, Rs/MT, trips and last trip date). A costing's despatch weight to a state is carried on
// the cheapest set of whole trucks (each truck paid in full); its Rs/MT = total trip cost / despatch MT.

/**
 * Trucks Ceebuild may book: sized trucks up to 25 MT. Trailers, containers, courier and the 30-40 MT
 * multi-axle / LPT classes (trailer-type bodies, Rev 2 §5 "Ceebuild excludes TRAILER / 40 ft / LPT")
 * are not used; the same upper bound as the state lane (stateFreight) since 25-11.
 */
export const CEEBUILD_MAX_TRUCK_MT = 25;
/** A truck-class lane needs at least this many trips (after outliers): one trip is often a wrong PIN or a split FO. */
export const MIN_CLASS_LANE_TRIPS = 2;

/**
 * Truck-class lanes for the Freight Master: trucks only, up to 25 MT, at least 2 trips, and more trips
 * kept than dropped as outliers (a lane where most trips are outliers has no stable rate, e.g. West
 * Bengal 25 MT: 7 kept at ~Rs 3,500, 23 dropped).
 */
export function truckClassLanes(lanes: Lane[], minTrips = MIN_CLASS_LANE_TRIPS, maxMt = CEEBUILD_MAX_TRUCK_MT): Lane[] {
  return lanes.filter((l) => l.capacityMt > 0 && l.capacityMt <= maxMt && l.trips >= minTrips && l.outliers <= l.trips);
}

export const STALE_LANE_TEXT = 'Freight rate stale – confirm with logistics';

/**
 * Reference text of a lane row in the master (cost_rates.source): basis, the source trip date
 * ("rate trip yyyy-mm-dd") and the last trip date ("last trip yyyy-mm-dd"); stale lanes carry the flag.
 */
export function laneSourceText(l: Lane): string {
  const basis = l.basis === 'STALE' ? `latest trip rate, no trip in 6 months – ${STALE_LANE_TEXT}` : 'higher of latest trip / highest of last 6 months';
  return `Freight history lane: Dhulagarh -> ${l.state}, ${l.capacityMt} MT truck, Rs ${l.ratePerMt}/MT full load, ${basis}; rate trip ${l.rateDate} (${l.trips} trips${l.outliers ? `, ${l.outliers} outlier(s) dropped` : ''}, last trip ${l.lastDate})`;
}

/** { rateDate, lastDate } read back from a lane's reference text (null when not there). */
export function laneRefOf(source: string | null | undefined): { rateDate: string | null; lastDate: string | null } {
  const s = String(source ?? '');
  return { rateDate: s.match(/rate trip (\d{4}-\d{2}-\d{2})/)?.[1] ?? null, lastDate: s.match(/last trip (\d{4}-\d{2}-\d{2})/)?.[1] ?? null };
}

/** cost_rates subject of a truck-class lane: "BIHAR|10". */
export const laneSubject = (state: string, capacityMt: number) => `${state.trim().toUpperCase()}|${capacityMt}`;
/** { state, capacityMt } of a lane subject, or null. */
export function parseLaneSubject(subject: string): { state: string; capacityMt: number } | null {
  const m = String(subject ?? '').match(/^(.+)\|(\d+(?:\.\d+)?)$/);
  return m ? { state: m[1].trim().toUpperCase(), capacityMt: Number(m[2]) } : null;
}

export interface TruckClass {
  capacityMt: number;
  /** Rs per trip. */
  tripRate: number;
}
export interface TruckPlan {
  weightMt: number;
  trucks: (TruckClass & { count: number; cost: number })[];
  trips: number;
  total: number;
  /** total / weight (Rs per despatched MT). */
  ratePerMt: number;
}

/**
 * Cheapest set of whole trucks that carries `weightMt`: trips per class with sum(count x capacity) >=
 * weight, each truck paid in full (a part load is a full trip), mixes allowed. Ties: fewer trucks.
 * Exact (unbounded covering knapsack in 10 kg steps). Null when there is no class or no weight.
 */
export function chooseTrucks(weightMt: number, classes: TruckClass[]): TruckPlan | null {
  const cls = classes.filter((c) => c.capacityMt > 0 && c.tripRate > 0);
  if (!cls.length || !(weightMt > 0)) return null;
  const STEP_KG = 10;
  const need = Math.ceil((weightMt * 1000) / STEP_KG - 1e-9);
  const caps = cls.map((c) => Math.max(1, Math.round((c.capacityMt * 1000) / STEP_KG)));
  const cost = new Float64Array(need + 1).fill(Infinity);
  const count = new Int32Array(need + 1);
  const pick = new Int32Array(need + 1).fill(-1);
  cost[0] = 0;
  for (let w = 1; w <= need; w++) {
    for (let i = 0; i < cls.length; i++) {
      const prev = Math.max(0, w - caps[i]);
      const c = cost[prev] + cls[i].tripRate;
      const n = count[prev] + 1;
      if (c < cost[w] - 1e-6 || (Math.abs(c - cost[w]) <= 1e-6 && n < count[w])) {
        cost[w] = c;
        count[w] = n;
        pick[w] = i;
      }
    }
  }
  const per = new Array<number>(cls.length).fill(0);
  for (let w = need; w > 0; ) {
    const i = pick[w];
    per[i]++;
    w = Math.max(0, w - caps[i]);
  }
  const trucks = cls
    .map((c, i) => ({ capacityMt: c.capacityMt, tripRate: c.tripRate, count: per[i], cost: r2(per[i] * c.tripRate) }))
    .filter((t) => t.count > 0)
    .sort((a, b) => b.capacityMt - a.capacityMt);
  const total = r2(trucks.reduce((a, t) => a + t.cost, 0));
  return { weightMt: Math.round(weightMt * 1000) / 1000, trucks, trips: trucks.reduce((a, t) => a + t.count, 0), total, ratePerMt: r2(total / weightMt) };
}

const inr = (n: number) => Math.round(n).toLocaleString('en-IN');
/** "9.2 MT to Bihar: 1 x 10 MT truck @ Rs 26,000 = Rs 26,000 -> Rs 2,826/MT". */
export function truckPlanText(plan: TruckPlan, state: string): string {
  const parts = plan.trucks.map((t) => `${t.count} x ${t.capacityMt} MT truck @ Rs ${inr(t.tripRate)}`).join(' + ');
  return `${Math.round(plan.weightMt * 100) / 100} MT to ${state}: ${parts} = Rs ${inr(plan.total)} -> Rs ${inr(plan.ratePerMt)}/MT`;
}
