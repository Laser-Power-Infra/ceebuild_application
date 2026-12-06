// Finance reconciliation (Puja Agarwal, mail of 01-12-2026 "Key checks": Tally purchase vs indent, and
// Tally job-work charges vs app job-work movement in both directions, including against the rate
// contracts; legacy rules D15 / D16). Pure functions – the loader is src/modules/finance/server/reconcile.ts.
//
//   Purchase (T05 vs app indent / PO lines, "Ordered to" a supplier / local purchase)
//     PURCHASE_NO_PO   RM purchase line whose order ref is not an app PO ref (and no un-referenced PO line of
//                      the same supplier + section)
//     PO_NO_PURCHASE   PO line with no purchase more than `poWaitDays` after the order date
//     QTY_DIFF         purchased kg vs ordered kg beyond `qtyTolPct` (short only after `poWaitDays` – a part
//                      delivery inside the waiting period is not flagged)
//     RATE_DIFF        purchase Rs/kg (amount / kg) vs PO Rs/kg beyond `rateTolPct`
//   Job work (T06 vs galvanising challans and outside job-work challans, and vs rate contracts)
//     JW_NO_MOVEMENT     T06 charge whose challan no. is not an app challan (OUT / IN / party's ref), nor
//                        PO + party of an app movement
//     MOVEMENT_NO_CHARGE app IN challan (work returned) with no T06 charge more than `jwWaitDays` later
//     JW_QTY_DIFF        charged kg vs app kg (IN challans, else OUT) beyond `qtyTolPct`
//     JW_RATE_DIFF       charged amount vs contract rate × qty beyond `rateTolPct`
//     JW_NO_CONTRACT     the party has no rate contract in force on the voucher date

import { normRef, refMatches } from './profit';
import { findDocKey } from './docMatch';

export interface ReconSettingsInput {
  qtyTolPct: number;
  rateTolPct: number;
  poWaitDays: number;
  jwWaitDays: number;
}
export const DEFAULT_RECON: ReconSettingsInput = { qtyTolPct: 1, rateTolPct: 1, poWaitDays: 15, jwWaitDays: 15 };

export type ReconCheck = 'PURCHASE' | 'JOBWORK';
export type ReconKind = 'PURCHASE_NO_PO' | 'PO_NO_PURCHASE' | 'QTY_DIFF' | 'RATE_DIFF' | 'JW_NO_MOVEMENT' | 'MOVEMENT_NO_CHARGE' | 'JW_QTY_DIFF' | 'JW_RATE_DIFF' | 'JW_NO_CONTRACT';
export const RECON_KIND_LABEL: Record<ReconKind, string> = {
  PURCHASE_NO_PO: 'Purchase without indent / PO',
  PO_NO_PURCHASE: 'PO line without purchase',
  QTY_DIFF: 'Qty differs (purchase vs PO)',
  RATE_DIFF: 'Rate differs (purchase vs PO)',
  JW_NO_MOVEMENT: 'Job-work charge without app movement',
  MOVEMENT_NO_CHARGE: 'Job work returned, not charged',
  JW_QTY_DIFF: 'Qty differs (charge vs movement)',
  JW_RATE_DIFF: 'Charge differs from rate contract',
  JW_NO_CONTRACT: 'No rate contract for the party',
};
export const RECON_KINDS: Record<ReconCheck, ReconKind[]> = {
  PURCHASE: ['PURCHASE_NO_PO', 'PO_NO_PURCHASE', 'QTY_DIFF', 'RATE_DIFF'],
  JOBWORK: ['JW_NO_MOVEMENT', 'MOVEMENT_NO_CHARGE', 'JW_QTY_DIFF', 'JW_RATE_DIFF', 'JW_NO_CONTRACT'],
};

/**
 * A matched pair of an app record and a Tally voucher (user 05-12-2026: Tally link table). Saved in
 * tally_links so each order cost line shows its voucher; Tally stays read-only and the app cost never
 * depends on it.
 */
export interface ReconLink {
  appTable: 'rm_indent_lines' | 'galv_challans' | 'outside_challans' | 'invoices';
  appId: string;
  tallyTable: 'tl_purchase' | 'tl_jobwork' | 'tl_sales';
  tallyId: string;
  voucherNo: string | null;
  voucherDate: string | null;
  /** How it was matched: PO ref, supplier + section, challan no., PO + party, invoice no. */
  basis: string;
}

export interface ReconException {
  /** Stable key (for remarks): kind + the rows it is about. */
  key: string;
  check: ReconCheck;
  kind: ReconKind;
  date: string | null;
  party: string | null;
  ref: string | null;
  section: string | null;
  orderIds: number[];
  appQty: number | null;
  tallyQty: number | null;
  appRate: number | null;
  tallyRate: number | null;
  expected: number | null;
  charged: number | null;
  /** (Tally − app) / app × 100. */
  diffPct: number | null;
  ageDays: number | null;
  message: string;
  /** Drill-down: Tally row ids and app row ids (indent line ids / "G:<galv challan id>" / "O:<outside challan id>"). */
  tallyIds: string[];
  appIds: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const diffPct = (tally: number, app: number) => (app !== 0 ? r2(((tally - app) / app) * 100) : null);
const uniq = <T>(xs: T[]) => [...new Set(xs)];

// ---------------------------------------------------------------- matching helpers

/** Letters only, upper-case, without company suffixes – for party names. */
export function normParty(s: string | null | undefined): string {
  return String(s ?? '')
    .toUpperCase()
    .replace(/\b(M\/S|PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|AND|THE|ENTERPRISES?|INDUSTRIES|TRADERS?|STEELS?)\b\.?/g, ' ')
    .replace(/[^A-Z]/g, '');
}
/** Same party: equal after normalising, or one contains the other (min. 4 letters). */
export function partyMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normParty(a);
  const y = normParty(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 4 && l.includes(s);
}

const FAMILY: [RegExp, string][] = [
  [/\bISA\b|ANGLE|\bL\s*\d/, 'ISA'],
  [/ISMC|CHANNEL|\bMC\b/, 'ISMC'],
  [/ISMB|BEAM|JOIST|\bNPB\b/, 'ISMB'],
  [/FLAT/, 'FLAT'],
  [/PLATE|\bPL\b|SHEET/, 'PLATE'],
  [/ROUND|\bRB\b|ROD/, 'ROUND'],
  [/PIPE|TUBE|\bNB\b/, 'PIPE'],
  [/SQ(UARE)?/, 'SQUARE'],
];
/** Section family + dimensions from a section key / Tally item name ("ISA50X50X6", "MS Angle 50 x 50 x 6 mm"). */
export function sectionSig(s: string | null | undefined): { family: string | null; dims: number[] } {
  const t = String(s ?? '').toUpperCase().replace(/(\d)\s*[X*×]\s*(?=\d)/g, '$1 ');
  const family = FAMILY.find(([re]) => re.test(t.replace(/(\d)(?=[A-Z])/g, '$1 ').replace(/([A-Z])(?=\d)/g, '$1 ')))?.[1] ?? null;
  const dims = (t.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0);
  return { family, dims };
}
/** Tally item ↔ app section: same dimensions (≥ 2), or same known family and one dimension list a prefix of the other. */
export function sectionMatches(tallyItem: string | null | undefined, sectionKey: string | null | undefined): boolean {
  const a = sectionSig(tallyItem);
  const b = sectionSig(sectionKey);
  if (!a.dims.length || !b.dims.length) return false;
  if (a.family && b.family && a.family !== b.family) return false;
  const same = a.dims.length === b.dims.length && a.dims.every((d, i) => d === b.dims[i]);
  if (same) return a.dims.length >= 2 || (!!a.family && a.family === b.family);
  if (!a.family || a.family !== b.family) return false;
  const [s, l] = a.dims.length <= b.dims.length ? [a.dims, b.dims] : [b.dims, a.dims];
  return s.every((d, i) => d === l[i]);
}

/** Tally quantity in kg from its unit (MT / tonne × 1000, quintal × 100, else kg). */
export function qtyToKg(qty: number | null, uom: string | null | undefined): number | null {
  if (qty === null) return null;
  const u = String(uom ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (/^(MT|TON|TONS|TONNE|TONNES|MTS)$/.test(u)) return qty * 1000;
  if (/^(QTL|QUINTAL|QUINTALS)$/.test(u)) return qty * 100;
  return qty;
}

// ---------------------------------------------------------------- purchase vs indent / PO

export interface AppPoLine {
  id: number;
  orderId: number;
  poNumber: string;
  indentNo: string;
  /** Our PO no. to the supplier ("Ordered to" ref). */
  ref: string | null;
  refDate: string | null;
  vendor: string | null;
  sectionKey: string;
  sectionLabel: string | null;
  kg: number;
  /** Rs/kg excl. GST. */
  rate: number | null;
}
export interface TallyPurchaseRow {
  id: string;
  date: string;
  voucherNo: string | null;
  party: string | null;
  ref: string | null;
  item: string | null;
  qtyKg: number | null;
  amount: number | null;
  /** RM line (purchase head RM): only these are flagged when no PO matches. */
  isRm: boolean;
}

interface Compare {
  appKg: number;
  appRate: number | null;
  tallyKg: number | null;
  tallyAmount: number;
}
function weightedRate(lines: AppPoLine[]): number | null {
  const w = lines.filter((l) => l.rate !== null && l.kg > 0);
  const kg = sum(w, (l) => l.kg);
  return kg > 0 ? sum(w, (l) => l.kg * l.rate!) / kg : null;
}

export interface PurchaseRecon {
  exceptions: ReconException[];
  links: ReconLink[];
  counts: { appLines: number; tallyRm: number; tallyOther: number; matchedGroups: number; waiting: number };
}

export function reconcilePurchase(app: AppPoLine[], tally: TallyPurchaseRow[], s: ReconSettingsInput, asOf: string): PurchaseRecon {
  const ex: ReconException[] = [];
  // Groups: one per our PO ref; PO lines without a ref grouped per supplier + section.
  interface Group { key: string; ref: string | null; vendor: string | null; lines: AppPoLine[]; rows: TallyPurchaseRow[] }
  const groups = new Map<string, Group>();
  for (const l of app) {
    const r = normRef(l.ref);
    const key = r ? `REF:${r}` : `V:${normParty(l.vendor) || '?'}|${l.sectionKey}`;
    const g = groups.get(key) ?? { key, ref: r ? l.ref : null, vendor: l.vendor, lines: [], rows: [] };
    g.lines.push(l);
    groups.set(key, g);
  }
  const refGroups = [...groups.values()].filter((g) => g.ref);
  const noRefGroups = [...groups.values()].filter((g) => !g.ref);
  let tallyOther = 0;
  for (const t of tally) {
    const n = normRef(t.ref);
    let g: Group | undefined = n ? groups.get(`REF:${n}`) : undefined;
    if (!g && n) {
      const c = refGroups.filter((x) => refMatches(t.ref, x.ref));
      if (c.length === 1) g = c[0];
    }
    if (!g && t.isRm) {
      const c = noRefGroups.filter((x) => partyMatches(t.party, x.vendor) && sectionMatches(t.item, x.lines[0].sectionKey) && x.lines.some((l) => !l.refDate || l.refDate <= t.date));
      if (c.length) g = c[0];
    }
    if (g) {
      g.rows.push(t);
      continue;
    }
    if (!t.isRm) {
      tallyOther += 1;
      continue;
    }
    ex.push({
      key: `PURCHASE_NO_PO:${t.id}`, check: 'PURCHASE', kind: 'PURCHASE_NO_PO', date: t.date, party: t.party, ref: t.ref, section: t.item, orderIds: [],
      appQty: null, tallyQty: t.qtyKg, appRate: null, tallyRate: t.qtyKg ? r2((t.amount ?? 0) / t.qtyKg) : null, expected: null, charged: t.amount, diffPct: null, ageDays: daysBetween(t.date, asOf),
      message: t.ref ? `Order ref "${t.ref}" is not a PO in the app (indent "Ordered to")` : 'No order ref in Tally and no open PO line of this supplier / section',
      tallyIds: [t.id], appIds: [],
    });
  }

  let waiting = 0;
  let matched = 0;
  const links: ReconLink[] = [];
  const compare = (g: Group, lines: AppPoLine[], rows: TallyPurchaseRow[], section: string | null, keySuffix: string) => {
    const c: Compare = { appKg: sum(lines, (l) => l.kg), appRate: weightedRate(lines), tallyKg: rows.some((r) => r.qtyKg === null) ? null : sum(rows, (r) => r.qtyKg ?? 0), tallyAmount: sum(rows, (r) => r.amount ?? 0) };
    const refDate = lines.map((l) => l.refDate).filter((d): d is string => !!d).sort()[0] ?? null;
    const age = refDate ? daysBetween(refDate, asOf) : null;
    const base = { check: 'PURCHASE' as const, party: rows[0]?.party ?? g.vendor, ref: g.ref, section, orderIds: uniq(lines.map((l) => l.orderId)), appIds: lines.map((l) => String(l.id)), tallyIds: rows.map((r) => r.id), ageDays: age };
    if (!rows.length) {
      if (age !== null && age <= s.poWaitDays) {
        waiting += 1;
        return;
      }
      ex.push({ ...base, key: `PO_NO_PURCHASE:${g.key}${keySuffix}`, kind: 'PO_NO_PURCHASE', date: refDate, appQty: r2(c.appKg), tallyQty: 0, appRate: c.appRate === null ? null : r2(c.appRate), tallyRate: null, expected: c.appRate === null ? null : r2(c.appKg * c.appRate), charged: null, diffPct: -100, message: age === null ? 'PO line has no order date and no purchase in Tally' : `No purchase in Tally ${age} days after the PO (wait ${s.poWaitDays} days)` });
      return;
    }
    matched += 1;
    for (const l of lines) for (const t of rows) links.push({ appTable: 'rm_indent_lines', appId: String(l.id), tallyTable: 'tl_purchase', tallyId: t.id, voucherNo: t.voucherNo, voucherDate: t.date, basis: g.ref ? 'PO ref' : 'supplier + section' });
    const tallyRate = c.tallyKg ? c.tallyAmount / c.tallyKg : null;
    if (c.tallyKg !== null && c.appKg > 0) {
      const d = diffPct(c.tallyKg, c.appKg)!;
      const short = c.tallyKg < c.appKg;
      if (Math.abs(d) > s.qtyTolPct && !(short && age !== null && age <= s.poWaitDays)) {
        ex.push({ ...base, key: `QTY_DIFF:${g.key}${keySuffix}`, kind: 'QTY_DIFF', date: rows[rows.length - 1].date, appQty: r2(c.appKg), tallyQty: r2(c.tallyKg), appRate: c.appRate === null ? null : r2(c.appRate), tallyRate: tallyRate === null ? null : r2(tallyRate), expected: null, charged: r2(c.tallyAmount), diffPct: d, message: `${short ? 'Short' : 'Excess'}: purchased ${r2(c.tallyKg)} kg vs ordered ${r2(c.appKg)} kg (${d > 0 ? '+' : ''}${d} %, tolerance ${s.qtyTolPct} %)` });
      }
    }
    if (tallyRate !== null && c.appRate !== null && c.appRate > 0) {
      const d = diffPct(tallyRate, c.appRate)!;
      if (Math.abs(d) > s.rateTolPct)
        ex.push({ ...base, key: `RATE_DIFF:${g.key}${keySuffix}`, kind: 'RATE_DIFF', date: rows[rows.length - 1].date, appQty: r2(c.appKg), tallyQty: c.tallyKg === null ? null : r2(c.tallyKg), appRate: r2(c.appRate), tallyRate: r2(tallyRate), expected: c.tallyKg === null ? null : r2(c.tallyKg * c.appRate), charged: r2(c.tallyAmount), diffPct: d, message: `Purchase Rs ${r2(tallyRate)}/kg vs PO Rs ${r2(c.appRate)}/kg (${d > 0 ? '+' : ''}${d} %, tolerance ${s.rateTolPct} %)` });
    }
  };
  for (const g of groups.values()) {
    const sections = uniq(g.lines.map((l) => l.sectionKey));
    // Section-wise when every Tally line of the PO names one of its sections; else PO totals.
    const assign = g.rows.map((r) => sections.filter((sec) => sectionMatches(r.item, sec)));
    if (sections.length > 1 && g.rows.length && assign.every((a) => a.length === 1)) {
      for (const sec of sections) {
        const lines = g.lines.filter((l) => l.sectionKey === sec);
        compare(g, lines, g.rows.filter((_, i) => assign[i][0] === sec), lines[0].sectionLabel ?? sec, `|${sec}`);
      }
    } else compare(g, g.lines, g.rows, sections.length === 1 ? (g.lines[0].sectionLabel ?? sections[0]) : `${sections.length} sections`, '');
  }
  return { exceptions: ex, links, counts: { appLines: app.length, tallyRm: tally.filter((t) => t.isRm).length, tallyOther, matchedGroups: matched, waiting } };
}

// ---------------------------------------------------------------- job work vs movements and rate contracts

export interface AppJobMove {
  /** "G:<galv challan id>" | "O:<outside challan id>" */
  id: string;
  kind: 'GALV' | 'OUTSIDE';
  direction: 'OUT' | 'IN';
  challanNo: string;
  /** Party's own challan no. (outside job work returns). */
  partyRef: string | null;
  date: string;
  party: string | null;
  partyId: number | null;
  orderIds: number[];
  poNumbers: string[];
  kg: number | null;
  pieces: number | null;
  process: string;
}
export interface TallyJobRow {
  id: string;
  date: string;
  voucherNo: string | null;
  party: string | null;
  partyId: number | null;
  challanNo: string | null;
  ref: string | null;
  process: string | null;
  qtyKg: number | null;
  amount: number | null;
}
export interface JobContract {
  partyId: number;
  process: string | null;
  /** KG | PIECE (others are not job-work bases). */
  rateBasis: string | null;
  rate: number;
  effectiveFrom: string;
  validTo: string | null;
}

/** Process family for matching contract / Tally / app wording. */
export function processKey(s: string | null | undefined): string | null {
  const t = String(s ?? '').toUpperCase();
  if (!t.trim()) return null;
  if (/GALV|HDG|ZINC|HOT\s*DIP/.test(t)) return 'GALV';
  if (/THREAD/.test(t)) return 'THREADING';
  if (/ANNEAL|ANIL/.test(t)) return 'ANNEALING'; // "ANIL" = annealing in the old sheets / Tally narrations
  if (/KEYWAY/.test(t)) return 'KEYWAY';
  if (/CUT|CROP|SHEAR/.test(t)) return 'CUTTING';
  if (/PUNCH|HOL|DRILL/.test(t)) return 'HOLING';
  if (/BEND/.test(t)) return 'BENDING';
  if (/WELD/.test(t)) return 'WELDING';
  return t.trim();
}

/** Contract line in force for the party on `date` for the process (a line without a process covers all); latest first. */
export function contractFor(lines: JobContract[], partyId: number | null, date: string, process: string | null): JobContract | null {
  if (partyId === null) return null;
  const pk = processKey(process);
  const live = lines.filter((l) => l.partyId === partyId && l.effectiveFrom <= date && (!l.validTo || l.validTo >= date) && ['KG', 'PIECE', ''].includes(String(l.rateBasis ?? 'KG').toUpperCase()));
  const fit = live.filter((l) => !l.process || !pk || processKey(l.process) === pk);
  const sorted = fit.sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? (a.process ? -1 : 1) : a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  return sorted[0] ?? null;
}

export interface JobRecon {
  exceptions: ReconException[];
  links: ReconLink[];
  counts: { moves: number; movesIn: number; tallyRows: number; matchedRows: number; waiting: number };
}

export function reconcileJobwork(moves: AppJobMove[], tally: TallyJobRow[], contracts: JobContract[], s: ReconSettingsInput, asOf: string): JobRecon {
  const ex: ReconException[] = [];
  const byChallan = new Map<string, AppJobMove[]>();
  const put = (k: string, m: AppJobMove) => {
    if (!k) return;
    const xs = byChallan.get(k) ?? [];
    if (!xs.includes(m)) xs.push(m);
    byChallan.set(k, xs);
  };
  for (const m of moves) {
    put(normRef(m.challanNo), m);
    put(normRef(m.partyRef), m);
  }
  const charged = new Set<string>();
  // Tally rows grouped by the app movements they match (so a bill split over lines is compared once).
  const groups = new Map<string, { moves: AppJobMove[]; rows: TallyJobRow[]; how: string }>();
  let matchedRows = 0;
  for (const t of tally) {
    const n = normRef(t.challanNo);
    let ms = n ? (byChallan.get(n) ?? []) : [];
    let how = 'challan no.';
    if (!ms.length && n.length >= 5) ms = moves.filter((m) => refMatches(t.challanNo, m.challanNo) || (m.partyRef && refMatches(t.challanNo, m.partyRef)));
    if (!ms.length && t.ref) {
      ms = moves.filter((m) => m.direction === 'IN' && m.poNumbers.some((p) => refMatches(t.ref, p)) && (t.partyId !== null && m.partyId !== null ? t.partyId === m.partyId : partyMatches(t.party, m.party)) && m.date <= t.date && !charged.has(m.id));
      how = 'PO + party';
    }
    if (!ms.length) {
      ex.push({
        key: `JW_NO_MOVEMENT:${t.id}`, check: 'JOBWORK', kind: 'JW_NO_MOVEMENT', date: t.date, party: t.party, ref: t.challanNo ?? t.ref, section: t.process, orderIds: [],
        appQty: null, tallyQty: t.qtyKg, appRate: null, tallyRate: t.qtyKg ? r2((t.amount ?? 0) / t.qtyKg) : null, expected: null, charged: t.amount, diffPct: null, ageDays: daysBetween(t.date, asOf),
        message: t.challanNo ? `Challan "${t.challanNo}" is not a galvanising / outside job-work challan in the app` : 'No challan no. in Tally and no app movement of this PO + party',
        tallyIds: [t.id], appIds: [],
      });
      continue;
    }
    matchedRows += 1;
    ms.forEach((m) => charged.add(m.id));
    const key = ms.map((m) => m.id).sort().join(',');
    const g = groups.get(key) ?? { moves: ms, rows: [], how };
    g.rows.push(t);
    groups.set(key, g);
  }

  // Work returned (IN) with no charge.
  let waiting = 0;
  const ins = moves.filter((m) => m.direction === 'IN');
  for (const m of ins) {
    if (charged.has(m.id)) continue;
    const age = daysBetween(m.date, asOf);
    if (age <= s.jwWaitDays) {
      waiting += 1;
      continue;
    }
    ex.push({
      key: `MOVEMENT_NO_CHARGE:${m.id}`, check: 'JOBWORK', kind: 'MOVEMENT_NO_CHARGE', date: m.date, party: m.party, ref: m.challanNo, section: m.process, orderIds: m.orderIds,
      appQty: m.kg, tallyQty: 0, appRate: null, tallyRate: null, expected: null, charged: null, diffPct: -100, ageDays: age,
      message: `${m.kind === 'GALV' ? 'Galvanising' : 'Outside job work'} returned on ${m.date} (challan ${m.challanNo}) – no Tally job-work charge after ${age} days (wait ${s.jwWaitDays} days)`,
      tallyIds: [], appIds: [m.id],
    });
  }

  const links: ReconLink[] = [];
  for (const [key, g] of groups) {
    for (const m of g.moves) for (const t of g.rows) links.push({ appTable: m.kind === 'GALV' ? 'galv_challans' : 'outside_challans', appId: m.id.replace(/^[GO]:/, ''), tallyTable: 'tl_jobwork', tallyId: t.id, voucherNo: t.voucherNo, voucherDate: t.date, basis: g.how });
    const back = g.moves.filter((m) => m.direction === 'IN');
    const basis = back.length ? back : g.moves;
    const appKg = basis.some((m) => m.kg === null) ? null : sum(basis, (m) => m.kg ?? 0);
    const appPcs = basis.some((m) => m.pieces === null) ? null : sum(basis, (m) => m.pieces ?? 0);
    const tallyKg = g.rows.some((r) => r.qtyKg === null) ? null : sum(g.rows, (r) => r.qtyKg ?? 0);
    const amount = sum(g.rows, (r) => r.amount ?? 0);
    const last = g.rows[g.rows.length - 1];
    const base = { check: 'JOBWORK' as const, party: last.party ?? basis[0].party, ref: uniq(g.moves.map((m) => m.challanNo)).join(', '), section: last.process ?? basis[0].process, orderIds: uniq(g.moves.flatMap((m) => m.orderIds)), tallyIds: g.rows.map((r) => r.id), appIds: g.moves.map((m) => m.id), ageDays: daysBetween(last.date, asOf), date: last.date };
    if (tallyKg !== null && appKg !== null && appKg > 0) {
      const d = diffPct(tallyKg, appKg)!;
      if (Math.abs(d) > s.qtyTolPct)
        ex.push({ ...base, key: `JW_QTY_DIFF:${key}`, kind: 'JW_QTY_DIFF', appQty: r2(appKg), tallyQty: r2(tallyKg), appRate: null, tallyRate: tallyKg ? r2(amount / tallyKg) : null, expected: null, charged: r2(amount), diffPct: d, message: `Charged ${r2(tallyKg)} kg vs ${r2(appKg)} kg on the ${back.length ? 'IN' : 'OUT'} challan(s) (${d > 0 ? '+' : ''}${d} %, tolerance ${s.qtyTolPct} %; matched by ${g.how})` });
    }
    // Rate contract: each Tally line against the contract in force on its date.
    let expected = 0;
    let known = true;
    const noContract: string[] = [];
    let rateTxt = '';
    for (const r of g.rows) {
      const partyId = r.partyId ?? basis[0].partyId;
      const c = contractFor(contracts, partyId, r.date, r.process ?? basis[0].process);
      if (!c) {
        noContract.push(r.id);
        known = false;
        continue;
      }
      const perPiece = String(c.rateBasis ?? 'KG').toUpperCase() === 'PIECE';
      const qty = perPiece ? (g.rows.length === 1 ? appPcs : null) : (r.qtyKg ?? (g.rows.length === 1 ? appKg : null));
      if (qty === null) {
        known = false;
        continue;
      }
      expected += qty * c.rate;
      rateTxt = `Rs ${c.rate}/${perPiece ? 'pc' : 'kg'} × ${r2(qty)} ${perPiece ? 'pcs' : 'kg'}`;
    }
    if (noContract.length)
      ex.push({ ...base, key: `JW_NO_CONTRACT:${noContract.join(',')}`, kind: 'JW_NO_CONTRACT', appQty: appKg === null ? null : r2(appKg), tallyQty: tallyKg === null ? null : r2(tallyKg), appRate: null, tallyRate: tallyKg ? r2(amount / tallyKg) : null, expected: null, charged: r2(amount), diffPct: null, tallyIds: noContract, message: `No rate contract in force for ${base.party ?? 'the party'} (${base.section ?? 'job work'}) on ${last.date} – add it in Vendor Master` });
    else if (known && expected > 0) {
      const d = diffPct(amount, expected)!;
      if (Math.abs(d) > s.rateTolPct)
        ex.push({ ...base, key: `JW_RATE_DIFF:${key}`, kind: 'JW_RATE_DIFF', appQty: appKg === null ? null : r2(appKg), tallyQty: tallyKg === null ? null : r2(tallyKg), appRate: null, tallyRate: tallyKg ? r2(amount / tallyKg) : null, expected: r2(expected), charged: r2(amount), diffPct: d, message: `Charged Rs ${r2(amount)} vs contract Rs ${r2(expected)}${g.rows.length === 1 ? ` (${rateTxt})` : ''} (${d > 0 ? '+' : ''}${d} %, tolerance ${s.rateTolPct} %)` });
    }
  }
  return { exceptions: ex, links, counts: { moves: moves.length, movesIn: ins.length, tallyRows: tally.length, matchedRows, waiting } };
}

// ------------------------------------------------------------- Tally sales ↔ app invoices / dispatches (05-12-2026)
// Read only: Tally stays the book of record. Matched by invoice no. (normalised); amount (taxable) and qty (kg) beyond
// the tolerances of the reconciliation settings are mismatches; an app invoice missing in Tally after `poWaitDays`
// and a Tally sale with no app invoice are listed both ways.

export interface AppInvoiceRow { id: number; orderId: number; poNumber: string; invoiceNo: string; date: string; amount: number | null; kg: number | null }
export interface TallySaleRow { id: string; voucherNo: string | null; date: string; party: string | null; amount: number | null; kg: number | null }
export interface SalesMismatch { key: string; kind: 'AMOUNT_DIFF' | 'QTY_DIFF' | 'NOT_IN_TALLY' | 'NOT_IN_APP'; invoiceNo: string | null; order: string | null; appAmount: number | null; tallyAmount: number | null; appKg: number | null; tallyKg: number | null; diffPct: number | null; date: string | null }

const invKey = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function reconcileSales(app: AppInvoiceRow[], tally: TallySaleRow[], s: ReconSettingsInput, asOf: string): { matched: number; mismatches: SalesMismatch[]; links: ReconLink[] } {
  const T = new Map<string, TallySaleRow[]>();
  for (const t of tally) {
    const k = invKey(t.voucherNo);
    if (k) T.set(k, [...(T.get(k) ?? []), t]);
  }
  const used = new Set<string>();
  const out: SalesMismatch[] = [];
  const links: ReconLink[] = [];
  let matched = 0;
  const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 10000) / 100 : null);
  // Same no. as written, else the same number part within 7 days (Puja 06-12-2026: "CB/26-27/045" ↔ "45").
  const cands = [...T].map(([key, ts]) => ({ key, no: ts[0].voucherNo, date: ts[0].date }));
  for (const a of app) {
    const k = findDocKey(a.invoiceNo, a.date, cands, used)?.key ?? invKey(a.invoiceNo);
    const ts = T.get(k);
    if (!ts?.length) {
      const age = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${a.date}T00:00:00Z`)) / 86_400_000);
      if (age > s.poWaitDays) out.push({ key: `S:APP:${a.id}`, kind: 'NOT_IN_TALLY', invoiceNo: a.invoiceNo, order: a.poNumber, appAmount: a.amount, tallyAmount: null, appKg: a.kg, tallyKg: null, diffPct: null, date: a.date });
      continue;
    }
    used.add(k);
    matched++;
    for (const t of ts) links.push({ appTable: 'invoices', appId: String(a.id), tallyTable: 'tl_sales', tallyId: t.id, voucherNo: t.voucherNo, voucherDate: t.date, basis: 'invoice no.' });
    const tAmt = ts.reduce((t, x) => t + (x.amount ?? 0), 0);
    const tKg = ts.some((x) => x.kg !== null) ? ts.reduce((t, x) => t + (x.kg ?? 0), 0) : null;
    const dA = a.amount !== null ? pct(tAmt, a.amount) : null;
    if (dA !== null && Math.abs(dA) > s.rateTolPct) out.push({ key: `S:AMT:${a.id}`, kind: 'AMOUNT_DIFF', invoiceNo: a.invoiceNo, order: a.poNumber, appAmount: a.amount, tallyAmount: tAmt, appKg: a.kg, tallyKg: tKg, diffPct: dA, date: a.date });
    const dQ = a.kg !== null && tKg !== null ? pct(tKg, a.kg) : null;
    if (dQ !== null && Math.abs(dQ) > s.qtyTolPct) out.push({ key: `S:QTY:${a.id}`, kind: 'QTY_DIFF', invoiceNo: a.invoiceNo, order: a.poNumber, appAmount: a.amount, tallyAmount: tAmt, appKg: a.kg, tallyKg: tKg, diffPct: dQ, date: a.date });
  }
  for (const [k, ts] of T) {
    if (used.has(k)) continue;
    const t = ts[0];
    out.push({ key: `S:TL:${t.id}`, kind: 'NOT_IN_APP', invoiceNo: t.voucherNo, order: null, appAmount: null, tallyAmount: ts.reduce((x, y) => x + (y.amount ?? 0), 0), appKg: null, tallyKg: ts.some((x) => x.kg !== null) ? ts.reduce((x, y) => x + (y.kg ?? 0), 0) : null, diffPct: null, date: t.date });
  }
  return { matched, links, mismatches: out.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')) };
}
