// ORDER9_SPLIT_1112 (Puja 11-12-2026: "remove the duplicate open qty between OZ26826-003 and OZ26D08-001") – pure rules
// of the Maintenance job (src/modules/maintenance/server/jobOrder9Split1112.ts). Tests: tests/order9Split.test.ts.
//  - OZ26826-003 (order 9) = 100 sets only: BOM multiplier 100 (sets / total qty of the current BOM lines), every mark
//    except the short-supply marks (M1, M2) recorded supplied – 100 sets × pcs per set, "Supplied – legacy dispatch
//    (billed, invoices mapped)" against the Tally invoices mapped to the order (a record, never a dispatch / challan /
//    e-way bill). M1 / M2: open = 100 × pcs per set − pcs already recorded supplied, "Short supply – to be supplied
//    against OZ26826-003". The order is not closed / short-closed.
//  - OZ26D08-001 (order 29) = the 33 balance sets only: BOM multiplier exactly 33; its open qty per mark nets the pieces
//    already cut / assigned to it, allocations (approved / pending) and open cutting lines – never order 9's figures.
//  - Step 3 apply (box step3=release|withdraw, Puja 11-12-2026): step3Action picks the rows (release / withdraw only),
//    lotBarsToFree / moveShares the lot bars that leave order 9, shortFromRecords the short marks as recorded.
//  - Records live in order_mark_supply (migration 20261219120000_order_mark_supply): kind SUPPLIED (pcs supplied) or
//    SHORT_SUPPLY (pcs still owed on the order, label only). Read with markSupplyByOrder
//    (src/modules/orders/server/markSupply.ts).

export const ORDER9_PO_KEY = 'OZ26826003';
export const ORDER29_PO_KEY = 'OZ26D08001';
export const ORDER9_SETS = 100;
export const ORDER29_SETS = 33;
/** Set counts the BOM multiplier was wrongly set to (amended PO 133, Satya's Rev 1 sheet 165) – named in the report. */
export const WRONG_SETS = [133, 165];
export const DEFAULT_SHORT_MARKS = ['M1', 'M2'];
export const SUPPLY_KIND = { SUPPLIED: 'SUPPLIED', SHORT: 'SHORT_SUPPLY' } as const;
export const SUPPLY_SOURCE = 'LEGACY_DISPATCH_BILLED';
export const SUPPLY_SOURCE_PUJA = 'PUJA_CONFIRMED';
export const SUPPLIED_LABEL = 'Supplied – legacy dispatch (billed, invoices mapped)';
export const SHORT_LABEL = 'Short supply – to be supplied against OZ26826-003';
export const STAGE_NOTE = 'Part dispatched – M1/M2 short supply pending';
/** Text the split job (09-12-2026) put on M1 / M2 and the hinge-part lines; replaced by the labels above. */
export const OLD_SHORT_TEXT = 'Added later – short supply (not yet supplied)';
/** Puja 11-12-2026: ready pieces already assigned to OZ26D08-001 (checked against the data, mismatches reported). */
export const PUJA_READY_29: Record<string, number> = { A1: 20, A2: 20, A3: 41, B2: 40, B3: 39, 'L1 KIT-2': 49 };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pos = (n: number | null | undefined) => Math.max(0, Number(n) || 0);

/** Mark as booked everywhere (production entries, BOM, allocations): upper(btrim(mark)). */
export const markKey = (m: string | null | undefined) => String(m ?? '').trim().toUpperCase();
/** Loose key for typed figures ("L1 KIT-2" = "L1-KIT 2"): letters / digits only. */
export const looseMark = (m: string | null | undefined) => markKey(m).replace(/[^A-Z0-9]/g, '');

export interface BomLine {
  id: number;
  mark: string | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  /** Removed from PO scope / client supply (rule 228) – never recorded supplied by us. */
  outOfScope?: boolean;
}

export interface MultiplierRow {
  id: number;
  mark: string;
  old: { sets: number | null; totalQty: number | null; totalWtKg: number | null };
  next: { sets: number; totalQty: number; totalWtKg: number | null };
  changed: boolean;
  note: string | null;
}

/**
 * BOM multiplier of the current BOM lines → `sets`: total qty = qty per set × sets, kg = unit kg × qty (else the old kg
 * scaled by the qty). A line without qty per set is never changed (listed).
 */
export function multiplierFix(lines: BomLine[], sets: number): MultiplierRow[] {
  return lines.map((l) => {
    const old = { sets: l.sets, totalQty: l.totalQty, totalWtKg: l.totalWtKg };
    if (l.qtyPerSet === null || !(l.qtyPerSet >= 0)) return { id: l.id, mark: markKey(l.mark), old, next: { sets: l.sets ?? sets, totalQty: l.totalQty ?? 0, totalWtKg: l.totalWtKg }, changed: false, note: 'qty per set missing – not changed' };
    const qty = r3(l.qtyPerSet * sets);
    const changed = l.sets !== sets || l.totalQty === null || Math.abs(l.totalQty - qty) > 0.0005;
    const kg = !changed
      ? l.totalWtKg
      : l.unitWtKg !== null
        ? r3(l.unitWtKg * qty)
        : l.totalWtKg !== null && l.totalQty
          ? r3((l.totalWtKg * qty) / l.totalQty)
          : l.totalWtKg;
    const wrong = l.sets !== null && WRONG_SETS.includes(l.sets) ? ` (was the ${l.sets}-set multiplier)` : '';
    return { id: l.id, mark: markKey(l.mark), old, next: { sets, totalQty: qty, totalWtKg: kg }, changed, note: changed ? `${l.sets ?? '–'} → ${sets} sets${wrong}` : null };
  });
}

export interface MarkTotal {
  mark: string;
  lineIds: number[];
  /** pcs per set over the mark's lines (in scope). */
  qtyPerSet: number;
  /** sets × pcs per set (what the order owes). */
  bomQty: number;
  /** Total qty stored on the lines now (before any fix). */
  storedQty: number;
  /** kg per piece averaged over the mark's lines (pcs per set weighted); null when a line has no weight. */
  unitWtKg: number | null;
  outOfScopeLines: number;
}

/** One row per mark of the BOM lines (BOM order), owed qty = sets × pcs per set over the in-scope lines. */
export function markTotals(lines: BomLine[], sets: number): MarkTotal[] {
  const out = new Map<string, MarkTotal & { kgSet: number | null }>();
  for (const l of lines) {
    const k = markKey(l.mark);
    if (!k) continue;
    const m = out.get(k) ?? { mark: k, lineIds: [], qtyPerSet: 0, bomQty: 0, storedQty: 0, unitWtKg: null, outOfScopeLines: 0, kgSet: 0 };
    m.lineIds.push(l.id);
    if (l.outOfScope) m.outOfScopeLines++;
    else {
      m.qtyPerSet = r3(m.qtyPerSet + pos(l.qtyPerSet));
      m.storedQty = r3(m.storedQty + pos(l.totalQty));
      const unit = l.unitWtKg ?? (l.totalWtKg !== null && l.totalQty ? l.totalWtKg / l.totalQty : null);
      m.kgSet = m.kgSet === null || unit === null ? null : m.kgSet + unit * pos(l.qtyPerSet);
    }
    out.set(k, m);
  }
  return [...out.values()].map(({ kgSet, ...m }) => ({ ...m, bomQty: r3(m.qtyPerSet * sets), unitWtKg: kgSet !== null && m.qtyPerSet > 0 ? r3(kgSet / m.qtyPerSet) : null }));
}

export interface SupplyPlanRow {
  mark: string;
  kind: 'SUPPLIED' | 'SHORT_SUPPLY';
  bomQty: number;
  /** pcs already recorded supplied (active SUPPLIED rows). */
  recorded: number;
  /** pcs the run records supplied now (SUPPLIED row). */
  toRecord: number;
  /** pcs still owed on the order after the run (short supply). */
  openAfter: number;
  source: string | null;
  error: string | null;
}

/**
 * What the run records per mark. Not a short mark: supplied = the owed qty (sets × pcs per set) less what is recorded.
 * Short mark: nothing supplied unless Puja typed the pcs supplied (box); open = owed − recorded − typed. A mark fully out
 * of scope (all lines removed / client supply) gets nothing.
 */
export function supplyPlan(marks: MarkTotal[], shortMarks: string[], recorded: Map<string, number>, typedSupplied: Record<string, number> = {}): SupplyPlanRow[] {
  const short = new Set(shortMarks.map(looseMark));
  const typed = new Map(Object.entries(typedSupplied).map(([k, v]) => [looseMark(k), v]));
  const out: SupplyPlanRow[] = [];
  for (const m of marks) {
    if (m.qtyPerSet <= 0 && m.outOfScopeLines > 0) continue;
    const rec = pos(recorded.get(m.mark));
    if (!short.has(looseMark(m.mark))) {
      const toRecord = Math.max(0, Math.floor(m.bomQty) - Math.floor(rec));
      out.push({ mark: m.mark, kind: 'SUPPLIED', bomQty: m.bomQty, recorded: rec, toRecord, openAfter: Math.max(0, m.bomQty - rec - toRecord), source: toRecord > 0 ? SUPPLY_SOURCE : null, error: null });
      continue;
    }
    const t = typed.get(looseMark(m.mark));
    let toRecord = 0;
    let error: string | null = null;
    if (t !== undefined) {
      if (!Number.isInteger(t) || t < 0) error = `supplied pcs "${t}" is not a whole number`;
      else if (t > m.bomQty) error = `${t} pcs supplied is more than the ${m.bomQty} owed`;
      else toRecord = Math.max(0, t - Math.floor(rec));
    }
    out.push({ mark: m.mark, kind: 'SHORT_SUPPLY', bomQty: m.bomQty, recorded: rec, toRecord, openAfter: Math.max(0, m.bomQty - rec - toRecord), source: toRecord > 0 ? SUPPLY_SOURCE_PUJA : null, error });
  }
  return out;
}

export interface BalanceIn {
  bomQty: number;
  supplied: number;
  /** Pieces cut for the order + mark (cutting entries, incl. "From stock" entries of approved cut pieces). */
  cut: number;
  /** Pieces done at the last stage of the mark's route. */
  ready: number;
  /** Approved stock allocations (pcs) – an approved cut piece is also a cutting entry: counted once. */
  approvedAlloc: number;
  /** Pending stock allocations / stock-assign lines (pcs, waiting for Puja). */
  pendingAlloc: number;
  /** Planned on open cutting jobs / card lines and not cut yet. */
  plannedNotCut: number;
}

export interface BalanceOut {
  covered: number;
  inProcess: number;
  /** Owed − supplied − covered (pieces still to make / assign). */
  open: number;
  openAfterPending: number;
  /** Open after pending allocations and what is planned but not cut. */
  toPlan: number;
  /** Supplied + covered above the owed qty (surplus pieces). */
  over: number;
}

/** Open qty of one mark (never below 0); cut and approved allocations counted once (rule 233). */
export function markBalance(i: BalanceIn): BalanceOut {
  const covered = Math.max(pos(i.cut), pos(i.approvedAlloc));
  const open = Math.max(0, pos(i.bomQty) - pos(i.supplied) - covered);
  const openAfterPending = Math.max(0, open - pos(i.pendingAlloc));
  return {
    covered,
    inProcess: Math.max(0, pos(i.cut) - pos(i.ready)),
    open,
    openAfterPending,
    toPlan: Math.max(0, openAfterPending - pos(i.plannedNotCut)),
    over: Math.max(0, pos(i.supplied) + covered - pos(i.bomQty)),
  };
}

export interface FigureRow {
  mark: string;
  puja: number;
  data: number | null;
  match: boolean;
  note: string;
}

/** Puja's typed figures vs the data per mark (loose mark names); a mark not on the BOM / data is reported, never guessed. */
export function compareFigures(puja: Record<string, number>, data: Map<string, number>, bomMarks: string[]): FigureRow[] {
  const loose = new Map<string, number>();
  for (const [k, v] of data) loose.set(looseMark(k), (loose.get(looseMark(k)) ?? 0) + v);
  const onBom = new Set(bomMarks.map(looseMark));
  return Object.entries(puja).map(([mark, n]) => {
    const k = looseMark(mark);
    const d = loose.has(k) ? (loose.get(k) ?? 0) : null;
    const match = d === n;
    const note = !onBom.has(k) ? 'mark not on the BOM – check the name' : d === null ? 'no ready piece assigned in the data' : match ? 'matches' : `MISMATCH – data ${d}, Puja ${n}`;
    return { mark, puja: n, data: d, match, note };
  });
}

export type Step3Proposal = 'close as complete' | 'release bars to free stock' | 'keep for the short supply' | 'withdraw (pending – Puja decides)';

/**
 * Step 3 (list only): a cutting job / allocation still on order 9 for a mark that is now fully supplied. Pieces already
 * cut → close as complete (pieces stay as surplus / reassign); nothing cut → release the bars; pending → withdraw.
 * A row of a short-supply mark (M1 / M2) stays.
 */
export function step3Proposal(i: { markSupplied: boolean; pcsRecorded: number; barsPulled?: number; pending?: boolean }): Step3Proposal {
  if (!i.markSupplied) return 'keep for the short supply';
  if (i.pending) return 'withdraw (pending – Puja decides)';
  return pos(i.pcsRecorded) > 0 || pos(i.barsPulled) > 0 ? 'close as complete' : 'release bars to free stock';
}

export const STEP3_CLOSE: Step3Proposal = 'close as complete';
export const STEP3_RELEASE: Step3Proposal = 'release bars to free stock';
export const STEP3_KEEP: Step3Proposal = 'keep for the short supply';
export const STEP3_WITHDRAW: Step3Proposal = 'withdraw (pending – Puja decides)';
/** Text the Step 3 apply puts on what it releases (job / line hold, card note) – also how a re-run knows it is done. */
export const STEP3_RELEASED = 'Released – OZ26826-003 supplied (rule 236 Step 3)';
export const STEP3_DEFAULT_REASON = 'Puja 11-12-2026: release the bars to free stock, withdraw the pending allocations (OZ26826-003 supplied)';

/** What Puja asked to apply of Step 3 (box step3=release|withdraw). */
export interface Step3Want {
  release: boolean;
  withdraw: boolean;
}

export type Step3Kind = 'JOB' | 'CARD_LINE' | 'ALLOCATION' | 'STOCK_ASSIGN' | 'LOT_SHARE' | 'STORE_ROW';

/** One Step 3 row as read now (the report's row + the live state the apply needs). */
export interface Step3In {
  kind: Step3Kind;
  proposal: string;
  pcsRecorded?: number;
  barsPulled?: number;
  /** Allocation / request status (PENDING / APPROVED / APPLYING …). */
  status?: string | null;
  /** Card line: plan status (DRAFT / RELEASED / CLOSED), card status (OPEN / IN_PROGRESS / CLOSED), entries on the card. */
  planStatus?: string | null;
  cardStatus?: string | null;
  cardEntries?: number;
  /** Cutting job: job cards started (not closed) / already released by an earlier Step 3 run. */
  openJobCards?: number;
  released?: boolean;
  /** Store row: an APPROVED stock allocation holds the row (reserved_stock_id). */
  approvedAlloc?: number | null;
}

export interface Step3Decision {
  action: 'RELEASE' | 'WITHDRAW' | 'SKIP';
  why: string;
}

/**
 * Step 3 apply (Puja 11-12-2026 "release the bars to free stock, withdraw the 4"): only rows proposed "release bars to
 * free stock" / "withdraw (pending – Puja decides)" and asked in step3=; "close as complete" and "keep for the short
 * supply" are never touched. A row whose pcs recorded / bars pulled became > 0 since is skipped with the reason; a released
 * / entered card, a started job card, an approved allocation is never changed.
 */
export function step3Action(r: Step3In, want: Step3Want): Step3Decision {
  const skip = (why: string): Step3Decision => ({ action: 'SKIP', why });
  if (r.proposal === STEP3_KEEP) return skip('kept for the short supply – untouched');
  if (r.proposal === STEP3_CLOSE) return skip('close as complete – not applied (Puja decides)');
  if (r.proposal === STEP3_RELEASE) {
    if (!want.release) return skip('release not asked (step3=)');
    const pcs = pos(r.pcsRecorded);
    const pulled = pos(r.barsPulled);
    if (pcs > 0 || pulled > 0) return skip(`${pcs} pcs recorded / ${pulled} bar(s) pulled since the report – not released`);
    if (r.kind === 'JOB') {
      if (r.released) return skip('already released (earlier Step 3 run)');
      if (pos(r.openJobCards) > 0) return skip(`${r.openJobCards} job card(s) started – close them on the shop floor first`);
      return { action: 'RELEASE', why: '' };
    }
    if (r.kind === 'CARD_LINE') {
      if (r.planStatus !== 'DRAFT') return skip(`plan ${String(r.planStatus ?? '?').toLowerCase()} – a released card is never touched`);
      if (r.cardStatus && r.cardStatus !== 'OPEN') return skip(`card ${r.cardStatus.toLowerCase()} – never touched`);
      if (pos(r.cardEntries) > 0) return skip('production entered on the card – never touched');
      return { action: 'RELEASE', why: '' };
    }
    if (r.kind === 'ALLOCATION') return skip(`allocation ${String(r.status ?? '').toLowerCase()} – pieces / bars already booked to the order; reverse it on its request, not here`);
    if (r.kind === 'STOCK_ASSIGN') return skip(`stock assign ${String(r.status ?? '').toLowerCase()} – its store row is released by its own row`);
    if (r.kind === 'STORE_ROW' && r.approvedAlloc) return skip(`reserved by approved stock allocation #${r.approvedAlloc} – undo that allocation instead`);
    return { action: 'RELEASE', why: '' };
  }
  if (r.proposal === STEP3_WITHDRAW) {
    if (!want.withdraw) return skip('withdraw not asked (step3=)');
    if (r.kind !== 'ALLOCATION' && r.kind !== 'STOCK_ASSIGN') return skip('nothing to withdraw');
    if (r.status !== 'PENDING') return skip(`now ${String(r.status ?? '?').toLowerCase()} – only a pending one is withdrawn`);
    return { action: 'WITHDRAW', why: '' };
  }
  return skip(`${r.proposal} – not applied`);
}

/**
 * Bars of one received lot that leave OZ26826-003 in Step 3: the order's share less the bars pulled (cut) on its jobs and
 * the bars its other (not released) jobs still lock. A "Received lot bars" release row frees all of that; otherwise only
 * the bars the released jobs locked. A lot of a section with an open short-supply need (or kept by its own row) frees
 * nothing – only the job reservation goes.
 */
export function lotBarsToFree(i: { share: number; pulled: number; lockedKept: number; lockedReleased: number; rowRelease: boolean; rowKeep: boolean; sectionNeed: number }): { free: number; why: string } {
  if (i.rowKeep) return { free: 0, why: 'lot share kept for the short supply (its own Step 3 row)' };
  if (pos(i.sectionNeed) > 0) return { free: 0, why: `short supply open ${i.sectionNeed} pcs of this section – bars stay with OZ26826-003` };
  const avail = Math.max(0, Math.floor(pos(i.share) - pos(i.pulled) - pos(i.lockedKept)));
  const free = i.rowRelease ? avail : Math.min(avail, Math.floor(pos(i.lockedReleased)));
  if (!free) return { free: 0, why: avail ? 'no bars locked by the released jobs' : 'nothing left on OZ26826-003\'s share (cut / kept by other jobs)' };
  return { free, why: i.rowRelease ? 'lot share released' : 'bars the released jobs locked' };
}

/**
 * New shares of a lot after `free` bars leave `fromOrder` and go where the allocation rule placed them (one row per order
 * + one Free, total unchanged). null = the order does not hold that many bars.
 */
export function moveShares(current: { orderId: number | null; bars: number }[], fromOrder: number, free: number, placed: { orderId: number | null; bars: number }[]): { orderId: number | null; bars: number }[] | null {
  const m = new Map<number | null, number>();
  for (const s of current) m.set(s.orderId, (m.get(s.orderId) ?? 0) + pos(s.bars));
  if ((m.get(fromOrder) ?? 0) < free) return null;
  if (placed.reduce((a, s) => a + pos(s.bars), 0) !== free) return null;
  m.set(fromOrder, (m.get(fromOrder) ?? 0) - free);
  for (const s of placed) m.set(s.orderId, (m.get(s.orderId) ?? 0) + pos(s.bars));
  const out = [...m.entries()].filter(([, b]) => b > 0).map(([orderId, bars]) => ({ orderId, bars }));
  return out.length ? out : [{ orderId: null, bars: 0 }];
}

/**
 * Short marks as recorded (Step 3 runs after steps 1–2): an active SHORT_SUPPLY row, or a mark in scope whose recorded
 * supplied pcs are below the owed qty. Never the box's short= (that was the apply's input).
 */
export function shortFromRecords(marks: MarkTotal[], supplied: Map<string, number>, shortRows: Set<string>): string[] {
  return marks.filter((m) => shortRows.has(m.mark) || (m.qtyPerSet > 0 && pos(supplied.get(m.mark)) < m.bomQty)).map((m) => m.mark);
}

export interface SplitInput {
  short: string[];
  supplied: Record<string, number>;
  reason: string | null;
  /** step3=release|withdraw – the job does only Step 3 (steps 1–2 applied earlier). */
  step3: Step3Want | null;
  errors: string[];
}

/**
 * The job's box: "short=M1|M2; supplied.M1=275; M1supplied=275; reason=…" (keys case-insensitive, ";" or new lines
 * between). Empty = M1 / M2 short, nothing typed. A typed supplied figure needs reason=. "step3=release|withdraw" (one or
 * both, "|" between) = Step 3 only: short / supplied come from the supply records then, never from the box.
 */
export function parseSplitInput(text: string | null | undefined): SplitInput {
  const out: SplitInput = { short: [...DEFAULT_SHORT_MARKS], supplied: {}, reason: null, step3: null, errors: [] };
  let shortTyped = false;
  for (const part of String(text ?? '').split(/[;\n]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^([^=]+?)\s*=\s*(.*)$/.exec(p);
    if (!m) {
      out.errors.push(`"${p}" – write key=value`);
      continue;
    }
    const key = m[1].trim();
    const val = m[2].trim();
    const k = key.toUpperCase().replace(/\s+/g, '');
    if (k === 'SHORT') {
      shortTyped = true;
      const marks = val.split('|').map((x) => markKey(x)).filter(Boolean);
      if (!marks.length) out.errors.push('short= names no mark');
      else out.short = marks;
    } else if (k === 'STEP3') {
      const parts = val.split('|').map((x) => x.trim().toLowerCase()).filter(Boolean);
      const bad = parts.filter((x) => x !== 'release' && x !== 'withdraw');
      if (!parts.length) out.errors.push('step3= names nothing – write step3=release|withdraw');
      else if (bad.length) out.errors.push(`step3=: "${bad.join('", "')}" – only release and / or withdraw ("|" between)`);
      else out.step3 = { release: parts.includes('release'), withdraw: parts.includes('withdraw') };
    } else if (k === 'REASON') out.reason = val.slice(0, 500) || null;
    else if (k.startsWith('SUPPLIED.') || k.endsWith('SUPPLIED')) {
      const mark = k.startsWith('SUPPLIED.') ? key.trim().slice('supplied.'.length).trim() : key.trim().slice(0, -'supplied'.length).trim();
      const n = Number(val);
      if (!mark) out.errors.push(`${key}: no mark`);
      else if (!Number.isInteger(n) || n < 0) out.errors.push(`${key}: "${val}" is not a whole number`);
      else out.supplied[markKey(mark)] = n;
    } else out.errors.push(`unknown input "${key}"`);
  }
  if (out.step3 && (shortTyped || Object.keys(out.supplied).length)) out.errors.push('step3= runs Step 3 only – the short / supplied marks come from the supply records of the earlier apply; leave short= / supplied.… out');
  if (Object.keys(out.supplied).length && !out.reason) out.errors.push('supplied pcs typed without reason=');
  const short = new Set(out.short.map(looseMark));
  for (const k of Object.keys(out.supplied)) if (!short.has(looseMark(k))) out.errors.push(`supplied.${k}: only for a short-supply mark (${out.short.join(', ')}) – the other marks are recorded supplied in full`);
  return out;
}

/** Description of a BOM line with the supply label (the 09-12 "added later" text replaced, never added twice). */
export function labelDescription(desc: string | null | undefined, label: string): string {
  const base = String(desc ?? '')
    .replace(` – ${OLD_SHORT_TEXT}`, '')
    .replace(OLD_SHORT_TEXT, '')
    .replace(` – ${SHORT_LABEL}`, '')
    .replace(` – ${SUPPLIED_LABEL}`, '')
    .trim();
  return base ? `${base} – ${label}` : label;
}

/** Unit counted in sets ("SETS", "Set", "sets."). */
export const isSetUnit = (u: string | null | undefined) => /^SETS?$/.test(String(u ?? '').toUpperCase().replace(/[^A-Z]/g, ''));
