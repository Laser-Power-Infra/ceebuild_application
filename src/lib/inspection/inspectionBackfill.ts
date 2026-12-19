// Inspection call backfill (Puja 11-12-2026, PO NC26Y-00008 / CEE-000414, UPCL RDSS Rishikesh: "inspection call 01 was
// done on 19-09-2026 – mark it, backfill the trail, reserve the RM, leave only dispatch pending, DI awaited").
// Pure rules for the maintenance job INSPECTION_BACKFILL_1112 (src/modules/maintenance/server/jobInspectionBackfill.ts):
//  - the job box (JSON, or key=value with l<N>=item|uom|qty[|PO line]) -> checked input;
//  - each sheet line -> exactly one PO line (item text normalised: size figures must all be on the PO line, at least
//    one key word of the item in common – never on size / voltage figures alone – then the most key words; unit as on
//    the PO or the same quantity in another unit: KM = 1000 MTR, SET = NOS, the qty converted into the PO unit; KG
//    never converts) – none / several = "To confirm", nothing written for the line;
//  - the PO line -> its BOM mark(s) by the section the item names (channel / flat / pipe / round), else by the words;
//    a SET line takes every mark of that set (assembly prefix, else mark prefix STAY-33-*); the inspected qty ->
//    whole pieces per mark (sets x qty per set, metres / cut length, kg / standard unit kg) – not whole / several
//    marks for a kg or metre line = "To confirm" listing the candidate marks (cut length, unit kg);
//  - no BOM mark: a bought-out / sale item by the BOM or the sale-item master = inward only against the PO line
//    (qty in the PO unit), else "To confirm";
//  - fabricated or bought-out (inward only) from the BOM line (isNotFabricated), else the box (make=FAB / BOUGHT);
//  - the balance still to backfill per step (already recorded is never added twice);
//  - the per-line outcome text for the sheet's "Terminal result" column.
// No DB, no file I/O – tests/inspectionBackfill.test.ts.

import { driveFileId } from '@/lib/legacyFiles';
import { sectionKey } from '@/lib/bom/parse';
import { matchSaleItem, type SaleItemRules } from '@/lib/bom/saleItems';

export const INSPECTION_BACKFILL_JOB = 'INSPECTION_BACKFILL_1112';
/** Status note where the app keeps one for the inspected qty (call result / Inspection register remark). */
export const DEFAULT_NOTE = 'DI awaited';
export const NO_IR_TEXT = 'IR / MDCC no. not on the letter';

// ------------------------------------------------------------------ markers (rule 227) – kept out of live checks
// Every row the job writes carries the tag (remarks / reason) and backfilled receipts / galvanising challans a number
// starting BF-IC. Live checks skip them with the predicates below (one place, so every reader uses the same rule):
// the pieces were made, galvanised and inspected before; their RM is used up, their galvanising has no Tally / zinc /
// QA document to chase.

/** Every tag starts with this (remarks of production entries, lot share reasons). */
export const BACKFILL_PREFIX = 'Backfill – inspection call';
/** Receipt / galvanising challan no. of a backfilled row (never a real document no.). */
export const BACKFILL_NO_PREFIX = 'BF-IC';
export const isBackfillNo = (no: string | null | undefined) => String(no ?? '').trim().toUpperCase().startsWith(BACKFILL_NO_PREFIX);
/** SQL: the column is a backfill receipt / challan no. */
export const backfillNoSql = (col: string) => `upper(coalesce(${col}, '')) LIKE '${BACKFILL_NO_PREFIX}%'`;
/** SQL: the remarks column carries the backfill tag (production entries). */
export const backfillRemarkSql = (col: string) => `coalesce(${col}, '') LIKE '${BACKFILL_PREFIX}%'`;
/** Backfill receipt / challan no.: BF-IC<call>-<run>-<kind>, unique per run. */
export const backfillNo = (call: string, run: number | string, kind: string) => `${BACKFILL_NO_PREFIX}${String(call).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-12)}-${run}-${kind}`.slice(0, 60);

/**
 * A lot share used up by a backfill: MANUAL, active, of an order, reason with the tag and "[order <its own id>]".
 * Its bars were cut for pieces inspected before – never stock, never planned or cut again. (A lot re-allocated by hand
 * gives every share the same reason; only the share of the named order is used up.)
 */
export const consumedReason = (tag: string, orderId: number, text: string) => `${tag} [order ${orderId}]: ${text}`.slice(0, 500);
export function isConsumedShare(s: { active?: boolean; basis: string; orderId: number | null; reason: string | null }): boolean {
  return s.active !== false && s.basis === 'MANUAL' && s.orderId !== null && String(s.reason ?? '').startsWith(BACKFILL_PREFIX) && String(s.reason).includes(`[order ${s.orderId}]`);
}
/** SQL twin of isConsumedShare for an rm_lot_allocations alias. */
export const consumedShareSql = (a: string) =>
  `(${a}.active AND ${a}.basis = 'MANUAL' AND ${a}.order_id IS NOT NULL AND coalesce(${a}.reason, '') LIKE '${BACKFILL_PREFIX}%' AND strpos(${a}.reason, '[order ' || ${a}.order_id || ']') > 0)`;

/**
 * Stage queue (cutWaiting): a backfilled piece has passed every stage (it was inspected), so for each later stage group
 * the mark's backfilled pieces count as done there too. done[g] = pieces at group g (backfilled included), bfAt[g] = the
 * backfilled part of done[g], bf = backfilled pieces of the mark (largest per operation). Group 0 (cutting) unchanged.
 */
export function liftBackfilled(done: number[], bfAt: number[], bf: number): number[] {
  if (!(bf > 0)) return done;
  return done.map((d, g) => (g === 0 ? d : d + Math.max(0, bf - (bfAt[g] ?? 0))));
}

export type Make = 'FAB' | 'BOUGHT';

export interface BackfillLineIn {
  /** Sheet line no. */
  line: number;
  /** Item as written in the call letter. */
  item: string;
  /** Sheet description (used only to break a tie between PO lines). */
  desc: string | null;
  uom: string;
  /** Inspected qty in the PO unit (KM / KG / MTR / SET …). */
  qty: number;
  /** Box override: the PO line no. */
  poLine: number | null;
  /** Box override: BOM mark -> pieces. */
  marks: { mark: string; pcs: number }[] | null;
  /** Box override: fabricated / bought-out. */
  make: Make | null;
}

export interface BackfillInput {
  po: string;
  call: string;
  /** Inspection date (YYYY-MM-DD). */
  date: string;
  /** Date of the call letter when known (YYYY-MM-DD), else null. */
  callDate: string | null;
  note: string;
  letter: { id: string | null; url: string } | null;
  /** Remark on every backfilled row. */
  tag: string;
  lines: BackfillLineIn[];
  /** "ready": true – the inspection is still to come: trail up to galvanising IN only, no call / Inspection register row; `date` = ready by. */
  readyOnly: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');

/** "CCPL NC26Y-00008 / 01 / 2026-27" -> "01" (the running no. between slashes); else the call no. as written. */
export function callSeq(call: string): string {
  const parts = call.split('/').map((p) => p.trim());
  const n = parts.find((p, i) => i > 0 && /^\d{1,4}$/.test(p));
  return n ?? call.trim();
}

/** Remark on every backfilled row: "Backfill – inspection call 01 (Puja 11-12-2026)". */
export const backfillTag = (call: string, asked: string, by = 'Puja') => `Backfill – inspection call ${callSeq(call)} (${by} ${dmy(asked)})`;

/** Drive link or bare file id -> { id, url }; anything else is kept as a link only (id null). */
export function parseLetter(v: unknown): { id: string | null; url: string } | null {
  const s = str(v);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    const id = driveFileId(s);
    return { id, url: s };
  }
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return { id: s, url: `https://drive.google.com/file/d/${s}/view` };
  return null;
}

function parseMarks(v: unknown, errors: string[], where: string): { mark: string; pcs: number }[] | null {
  if (v === null || v === undefined || v === '') return null;
  const out: { mark: string; pcs: number }[] = [];
  const add = (m: unknown, p: unknown) => {
    const mark = str(m).toUpperCase();
    const pcs = Number(p);
    if (!mark || !Number.isInteger(pcs) || pcs <= 0) errors.push(`${where}: marks need a mark and whole pieces (> 0), got ${JSON.stringify([m, p])}`);
    else out.push({ mark, pcs });
  };
  if (Array.isArray(v)) for (const x of v) add((x as Record<string, unknown>)?.mark, (x as Record<string, unknown>)?.pcs);
  else if (typeof v === 'object') for (const [m, p] of Object.entries(v as Record<string, unknown>)) add(m, p);
  else if (typeof v === 'string') for (const part of v.split(/[+&]/)) {
    const m = /^\s*([^:=]+?)\s*[:=]\s*(\d+)\s*$/.exec(part);
    if (m) add(m[1], m[2]);
    else errors.push(`${where}: marks "${part.trim()}" – write MARK:pcs (several joined with +)`);
  }
  return out.length ? out : null;
}

function parseMake(v: unknown, errors: string[], where: string): Make | null {
  const s = str(v).toUpperCase();
  if (!s) return null;
  if (/^(FAB|FABRICATED|MADE|MAKE)$/.test(s)) return 'FAB';
  if (/^(BOUGHT|BOUGHT-?OUT|BO|INWARD)$/.test(s)) return 'BOUGHT';
  errors.push(`${where}: make must be FAB or BOUGHT`);
  return null;
}

/**
 * The job box -> checked input. JSON: {"po","call","date","note","letter","lines":[{"line","item","uom","qty"}, …]}.
 * key=value: po=…; call=…; date=…; note=…; letter=…; l1=item|uom|qty[|PO line no.]; l2=… (commas end a value there,
 * so descriptions go in JSON only). `today` = YYYY-MM-DD (inspection date never after it).
 */
export function parseBackfillInput(v: Record<string, unknown> | null | undefined, today: string): { input: BackfillInput | null; errors: string[] } {
  const errors: string[] = [];
  if (!v) return { input: null, errors: ['Fill the box: {"po":"…","call":"…","date":"yyyy-mm-dd","lines":[{"line":1,"item":"…","uom":"KM","qty":1.302}, …]}'] };
  const po = str(v.po);
  const readyOnly = /^(true|yes|1)$/i.test(str(v.ready));
  // Ready only: no call yet – the placeholder only numbers the backfill rows (BF-IC…), it is never a call no.
  const call = readyOnly ? (po ? `READY ${po}` : '') : str(v.call);
  if (readyOnly && str(v.call)) errors.push('ready=true means the call is not raised yet – leave "call" out (raise it from the app afterwards)');
  const date = str(v.date);
  const callDate = str(v.callDate) || null;
  if (!po) errors.push('po (PO no.) is missing');
  if (!call && !readyOnly) errors.push('call (inspection call no. as on the letter) is missing');
  if (!isDate(date)) errors.push('date must be the inspection date yyyy-mm-dd');
  else if (date > today) errors.push('date (inspection) cannot be after today');
  if (callDate && (!isDate(callDate) || (isDate(date) && callDate > date))) errors.push('callDate must be yyyy-mm-dd, on or before the inspection date');
  const rawLetter = v.letter;
  const letter = parseLetter(rawLetter);
  if (str(rawLetter) && !letter) errors.push('letter must be a Google Drive link or file id');
  const lines: BackfillLineIn[] = [];
  const rawLines: unknown[] = Array.isArray(v.lines)
    ? v.lines
    : Object.entries(v)
        .filter(([k]) => /^l(ine)?\d+$/i.test(k))
        .sort(([a], [b]) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')))
        .map(([k, val]) => {
          const p = str(val).split('|').map((x) => x.trim());
          return { line: Number(k.replace(/\D/g, '')), item: p[0], uom: p[1], qty: p[2], poLine: p[3] || null };
        });
  for (const [i, x] of rawLines.entries()) {
    const r = (x ?? {}) as Record<string, unknown>;
    const where = `line ${str(r.line) || i + 1}`;
    const line = Number(r.line ?? i + 1);
    const item = str(r.item);
    const uom = str(r.uom);
    const qty = Number(r.qty);
    if (!Number.isInteger(line) || line <= 0) errors.push(`${where}: line must be the sheet line no.`);
    if (!item) errors.push(`${where}: item is missing`);
    if (!uom) errors.push(`${where}: uom is missing`);
    if (!Number.isFinite(qty) || qty <= 0) errors.push(`${where}: qty must be a number above 0`);
    const poLine = r.poLine === null || r.poLine === undefined || r.poLine === '' ? null : Number(r.poLine);
    if (poLine !== null && (!Number.isInteger(poLine) || poLine <= 0)) errors.push(`${where}: poLine must be the PO line no.`);
    lines.push({ line, item, desc: str(r.desc ?? r.description) || null, uom, qty, poLine, marks: parseMarks(r.marks, errors, where), make: parseMake(r.make, errors, where) });
  }
  if (!lines.length) errors.push('lines: give at least one sheet line');
  const dup = lines.map((l) => l.line).filter((n, i, a) => a.indexOf(n) !== i);
  if (dup.length) errors.push(`line no. given twice: ${[...new Set(dup)].join(', ')}`);
  if (str(v.tag) && !str(v.tag).startsWith(BACKFILL_PREFIX)) errors.push(`tag must start with "${BACKFILL_PREFIX}" (live checks recognise backfilled rows by it)`);
  if (errors.length) return { input: null, errors };
  const tag = str(v.tag) || (readyOnly ? `${BACKFILL_PREFIX} not raised yet – ready for inspection (${str(v.by) || 'Puja'} ${dmy(today)})` : backfillTag(call, today, str(v.by) || 'Puja'));
  return { input: { po, call, date, callDate, note: str(v.note) || DEFAULT_NOTE, letter, tag, lines, readyOnly }, errors: [] };
}

// ------------------------------------------------------------------ units and words

/** Unit as compared: KM / MTR / KG / MT / SET / NOS, else the text upper-cased. */
export function unitKey(u: string | null | undefined): string | null {
  const s = str(u).toUpperCase().replace(/[.\s]/g, '');
  if (!s) return null;
  if (/^(KM|KMS|KMTR|KILOMET(RE|ER)S?)$/.test(s)) return 'KM';
  if (/^(M|MTR|MTRS|METRES?|METERS?|RMT|RM|RUNNINGMETRES?|RMTR)$/.test(s)) return 'MTR';
  if (/^(KG|KGS|KILOGRAMS?)$/.test(s)) return 'KG';
  if (/^(MT|MTS|TON|TONS|TONNES?)$/.test(s)) return 'MT';
  if (/^(SET|SETS)$/.test(s)) return 'SET';
  if (/^(NO|NOS|NUMBERS?|PC|PCS|PIECES?|EA|EACH)$/.test(s)) return 'NOS';
  return s;
}

/**
 * Same quantity in another unit (Puja 11-12-2026): sheet qty × factor = qty in the PO unit. KM ↔ MTR (×1000 / ÷1000),
 * SET ↔ NOS (1 no. = 1 set, rule 223); the same unit = 1; anything else (KG ↔ MTR / NOS …) = null ("To confirm").
 */
export function unitFactor(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = unitKey(from);
  const b = unitKey(to);
  if (!a || !b) return null;
  if (a === b) return 1;
  if (a === 'KM' && b === 'MTR') return 1000;
  if (a === 'MTR' && b === 'KM') return 0.001;
  if ((a === 'SET' && b === 'NOS') || (a === 'NOS' && b === 'SET')) return 1;
  return null;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Sheet qty in the PO line's unit, with the text "1.302 KM = 1302 MTR" (null when the unit is the same); null = no conversion. */
export function qtyInUnit(qty: number, from: string, to: string | null | undefined): { qty: number; uom: string; text: string | null } | null {
  const f = unitFactor(from, to);
  if (f === null) return null;
  const q = round6(qty * f);
  if (unitKey(from) === unitKey(to)) return { qty: q, uom: from, text: null };
  const u = str(to);
  return { qty: q, uom: u, text: `${qty} ${from} = ${q} ${u}` };
}

/** A call line holds whole numbers: the qty in its unit, else metres for a KM qty (1.8 KM = 1800 MTR); null = not whole. */
export function callQty(qty: number, uom: string): { qty: number; uom: string } | null {
  const w = Math.round(qty);
  if (w > 0 && Math.abs(qty - w) < 1e-6) return { qty: w, uom };
  if (unitKey(uom) === 'KM') {
    const m = Math.round(qty * 1000);
    if (m > 0 && Math.abs(qty * 1000 - m) < 1e-6) return { qty: m, uom: 'MTR' };
  }
  return null;
}

// REMARK / APPROVED / DRAWING / GTP: PO line remarks ("Remark: As per UPCL Approved GTP, Drawing"), never the item.
const STOP = new Set(
  'WITH AND THE FOR INCL INCLUDING ALL DIA CLASS HEAVY DUTY LIGHT MEDIUM GALVANISED GALVANIZED GALVANISING HOT DIP DIPPED TYPE SIZE NOS SET SETS KGS MTR MTRS NUMBERS ITEM SUPPLY MAKE FROM CROSSING CROSSINGS ROAD NALA COMPLETE SUPPORT REMARK REMARKS APPROVED DRAWING DRAWINGS GTP'.split(' '),
);
const stem = (w: string) => (w.length > 5 && w.endsWith('ING') ? w.slice(0, -3) : w.length > 3 && w.endsWith('S') && !w.endsWith('SS') ? w.slice(0, -1) : w);
const canon = (n: string) => String(Number(n));

export interface Tokens {
  /** Size figures in mm (metres converted), as canonical strings. */
  nums: Set<string>;
  /** Key words (stemmed, stop words out), incl. voltage "33KV" and standards "IS1239". */
  words: Set<string>;
}

/** Size figures and key words of an item text ("STAY SET (1.8 M X20 MM)" -> 1800, 20 · STAY). */
export function tokens(text: string | null | undefined): Tokens {
  let s = str(text).toUpperCase().replace(/[×*]/g, 'X').replace(/(?<=[A-Z])\.(?=[A-Z])/g, '').replace(/\.(?!\d)/g, ' ');
  const words = new Set<string>();
  s = s.replace(/(\d+(?:\.\d+)?)\s*KV\b/g, (_m, n: string) => (words.add(`${canon(n)}KV`), ' '));
  s = s.replace(/\bIS\s*[:-]?\s*(\d{3,5})\b/g, (_m, n: string) => (words.add(`IS${n}`), ' '));
  // Metres to mm ("1.8 M", "6 MTR"); "MM" stays mm; "KM" is a unit, not a size.
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:MTRS?|METRES?|METERS?|M)(?![A-Z])/g, (_m, n: string) => ` ${Math.round(Number(n) * 1000)} `);
  s = s.replace(/(\d+(?:\.\d+)?)\s*MM(?![A-Z])/g, ' $1 ');
  const nums = new Set<string>();
  for (const m of s.matchAll(/\d+(?:\.\d+)?/g)) nums.add(canon(m[0]));
  for (const w of s.replace(/[^A-Z]+/g, ' ').split(' ')) if (w.length >= 3 && !STOP.has(w)) words.add(stem(w));
  return { nums, words };
}

const isVoltage = (w: string) => /^\d+(\.\d+)?KV$/.test(w);

// ------------------------------------------------------------------ sheet line -> PO line

export interface PoLineIn {
  lineNo: number;
  description: string;
  unit: string | null;
  qty: number | null;
}

export interface PoMatch {
  lineNo: number | null;
  /** How it was decided / why not. */
  note: string;
  /** Candidate PO line nos. (for To confirm). */
  candidates: number[];
  /** Sheet qty × factor = qty in the PO line's unit (unitFactor); null when no line is decided. */
  factor: number | null;
}

/**
 * Sheet line -> exactly one PO line. Unit as on the PO, or the same quantity in another unit (unitFactor: KM = 1000
 * MTR, SET = NOS); every size figure of the item on the PO line; at least one KEY WORD of the item on the PO line –
 * never on size / voltage figures alone ("DANGER BOARD-11KV" is not the "11 kV STAY SET" line); a voltage on the item
 * excludes a PO line naming another voltage only; then the most key words in common, the sheet description breaking a
 * tie. A box override (poLine) is checked for the unit only.
 */
export function matchPoLine(l: Pick<BackfillLineIn, 'item' | 'desc' | 'uom' | 'poLine'>, po: PoLineIn[]): PoMatch {
  if (l.poLine !== null && l.poLine !== undefined) {
    const p = po.find((x) => x.lineNo === l.poLine);
    if (!p) return { lineNo: null, note: `PO line ${l.poLine} (named in the box) is not on the order`, candidates: [], factor: null };
    const f = unitFactor(l.uom, p.unit);
    if (f === null) return { lineNo: null, note: `PO line ${l.poLine} (named in the box) is in ${p.unit ?? 'no unit'}, the sheet says ${l.uom} – not the same quantity`, candidates: [p.lineNo], factor: null };
    return { lineNo: p.lineNo, note: `PO line ${p.lineNo} named in the box`, candidates: [p.lineNo], factor: f };
  }
  const t = tokens(l.item);
  const itemVolts = [...t.words].filter(isVoltage);
  const keyWords = [...t.words].filter((w) => !isVoltage(w));
  const scored: { p: PoLineIn; score: number; f: number }[] = [];
  const otherUnit: number[] = [];
  for (const p of po) {
    const pt = tokens(p.description);
    if (![...t.nums].every((n) => pt.nums.has(n))) continue;
    const poVolts = [...pt.words].filter(isVoltage);
    if (itemVolts.length && poVolts.length && !itemVolts.some((v) => pt.words.has(v))) continue;
    const kw = keyWords.filter((w) => pt.words.has(w)).length;
    // A key word of the item must be on the PO line – a size / voltage figure alone never decides.
    if (kw < 1) continue;
    const score = kw + itemVolts.filter((v) => pt.words.has(v)).length;
    const f = unitFactor(l.uom, p.unit);
    if (f === null) {
      otherUnit.push(p.lineNo);
      continue;
    }
    scored.push({ p, score, f });
  }
  if (!scored.length) {
    if (otherUnit.length) return { lineNo: null, note: `item matches PO line ${otherUnit.join(' / ')} but its unit (${otherUnit.map((n) => po.find((x) => x.lineNo === n)?.unit ?? 'none').join(' / ')}) is not ${l.uom} or the same quantity – confirm the PO line and unit`, candidates: otherUnit, factor: null };
    return { lineNo: null, note: `no PO line names ${[...t.nums].length ? `size ${[...t.nums].join(' x ')} with ` : ''}"${keyWords.join(' ') || l.item}" in ${l.uom}`, candidates: [], factor: null };
  }
  scored.sort((a, b) => b.score - a.score || a.p.lineNo - b.p.lineNo);
  let top = scored.filter((s) => s.score === scored[0].score);
  if (top.length === 1) return { lineNo: top[0].p.lineNo, note: scored.length > 1 ? `best of ${scored.length} PO lines (${top[0].score} key words)` : 'item text and unit', candidates: scored.map((s) => s.p.lineNo), factor: top[0].f };
  // Tie: the sheet description decides (most size figures + words in common), else To confirm.
  if (l.desc) {
    const d = tokens(l.desc);
    const byDesc = top.map((s) => {
      const pt = tokens(s.p.description);
      return { s, n: [...d.nums].filter((x) => pt.nums.has(x)).length + [...d.words].filter((x) => pt.words.has(x)).length };
    });
    byDesc.sort((a, b) => b.n - a.n);
    if (byDesc[0].n > (byDesc[1]?.n ?? -1)) return { lineNo: byDesc[0].s.p.lineNo, note: `PO lines ${top.map((s) => s.p.lineNo).join(' / ')} tie on the item – the sheet description decided`, candidates: top.map((s) => s.p.lineNo), factor: byDesc[0].s.f };
    top = byDesc.filter((x) => x.n === byDesc[0].n).map((x) => x.s);
  }
  return { lineNo: null, note: `more than one PO line fits (${top.map((s) => s.p.lineNo).join(', ')}) – name it with poLine`, candidates: top.map((s) => s.p.lineNo), factor: null };
}

// ------------------------------------------------------------------ PO line -> BOM marks + pieces

export interface BomRowIn {
  markNo: string | null;
  description: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  /** Bought-out / sale item (isNotFabricated of the row, or the sale-item master on its text). */
  notFabricated: boolean;
  /** Assembly prefix of the row (4P / LA / SS …; BO / JB are not a set). */
  assemblyPrefix?: string | null;
}

/** Section the item names: channel AxB(xt) -> ISMC, strip / flat WxT -> FLAT, pipe <n> -> PIPE<n>NB, rod / round <d> -> RB<d>. */
export function itemSection(text: string | null | undefined): { key: string; lengthMm: number | null } | null {
  const s = str(text).toUpperCase().replace(/[×*]/g, 'X').replace(/(?<=[A-Z])\.(?=[A-Z])/g, '');
  const dims = s.match(/(\d+(?:\.\d+)?)\s*(?:MM)?\s*X\s*(\d+(?:\.\d+)?)(?:\s*(?:MM)?\s*X\s*(\d+(?:\.\d+)?))?/);
  if (/\bCHANNEL\b|\bISMC\b/.test(s) && dims) return { key: sectionKey(`ISMC ${dims[1]}X${dims[2]}`) ?? `ISMC${dims[1]}X${dims[2]}`, lengthMm: null };
  if (/\b(STRIP|FLAT)S?\b/.test(s) && dims) return { key: `FLAT${canon(dims[1])}X${canon(dims[2])}`, lengthMm: null };
  if (/\bPIPES?\b/.test(s)) {
    const nb = s.match(/(\d+)\s*(?:MM)?\s*(?:N\.?B|DIA|NOMINAL)/) ?? s.match(/PIPE\s*(\d+)/);
    if (nb) return { key: `PIPE${Number(nb[1])}NB`, lengthMm: null };
  }
  if (/\b(ROD|ROUND|RB|RD)\b/.test(s) && !/\bSTAY\b/.test(s)) {
    if (dims) return { key: `RB${canon(dims[1])}`, lengthMm: Number(dims[2]) >= 100 ? Math.round(Number(dims[2])) : null };
    const d = s.match(/(\d+(?:\.\d+)?)\s*(?:MM)?\s*(?:DIA|Ø)/);
    if (d) return { key: `RB${canon(d[1])}`, lengthMm: null };
  }
  return null;
}

export interface MarkPick {
  mark: string;
  pcs: number;
  lengthMm: number | null;
  sectionKey: string | null;
  notFabricated: boolean;
}

export interface MarksResult {
  marks: MarkPick[];
  /** How the marks / pieces were found, or why not (then marks = []). */
  note: string;
  ok: boolean;
  /** No BOM mark found for the item at all (no BOM, or no row with a mark no.) – the bought-out PO-line rule may apply. */
  noMark: boolean;
  /** Candidate marks for To confirm: "MARK (section, cut length, unit kg)". */
  candidates: string[];
}

const up = (s: string | null | undefined) => str(s).toUpperCase();
const keyOf = (r: BomRowIn) => (r.sectionKey ? r.sectionKey.toUpperCase() : (sectionKey(r.section) ?? '').toUpperCase());
const perSetOf = (r: { qtyPerSet: number | null; sets: number | null; totalQty: number | null }) =>
  r.qtyPerSet && r.qtyPerSet > 0 ? r.qtyPerSet : r.totalQty && r.sets && r.sets > 0 ? r.totalQty / r.sets : null;
const whole = (n: number, tolPct = 0) => {
  const r = Math.round(n);
  return r > 0 && Math.abs(n - r) <= Math.max(1e-6, (r * tolPct) / 100) ? r : null;
};

/**
 * BOM rows of the item: by the section the item / PO line names (+ its length, e.g. rod 20 x 2500), else rows whose text
 * carries every key word of the item (and its voltage / sizes). withMark = rows with a mark no., else rows without one.
 */
function itemRows<T extends BomRowIn>(item: string, poDescription: string, bom: T[], withMark: boolean): { rows: T[]; how: string; bySection: boolean } {
  const has = (r: BomRowIn) => !!r.markNo?.trim() === withMark;
  const sec = itemSection(item) ?? itemSection(poDescription);
  if (sec)
    return {
      rows: bom.filter((r) => has(r) && keyOf(r) === sec.key && (sec.lengthMm === null || r.lengthMm === sec.lengthMm)),
      how: `BOM section ${sec.key}${sec.lengthMm ? ` × ${sec.lengthMm} mm` : ''}`,
      bySection: true,
    };
  const t = tokens(item);
  const kw = [...t.words];
  const rows = kw.length
    ? bom.filter((r) => {
        if (!has(r)) return false;
        const rt = tokens(`${r.description ?? ''} ${r.section ?? ''} ${r.markNo ?? ''}`);
        return kw.every((w) => rt.words.has(w)) && [...t.nums].every((n) => rt.nums.has(n));
      })
    : [];
  return { rows, how: `BOM description with "${kw.join(' ')}"`, bySection: false };
}

/**
 * Marks whose text names every key word of the item, sizes ignored, a different voltage excluded ("STAY" for a STAY SET
 * whose rows do not carry 20 / 1800): the BOM has marks for the item, so it is not a "no BOM mark" line.
 */
function marksNaming(item: string, byMark: Map<string, BomRowIn[]>): string[] {
  const t = tokens(item);
  const kw = [...t.words].filter((w) => !isVoltage(w));
  const volts = [...t.words].filter(isVoltage);
  if (!kw.length) return [];
  return [...byMark.entries()]
    .filter(([, rows]) =>
      rows.some((r) => {
        const rt = tokens(`${r.description ?? ''} ${r.section ?? ''} ${r.markNo ?? ''}`);
        const rv = [...rt.words].filter(isVoltage);
        return kw.every((w) => rt.words.has(w)) && !(volts.length && rv.length && !volts.some((v) => rt.words.has(v)));
      }),
    )
    .map(([m]) => m);
}

/** "GI-FLAT (FLAT35X6, cut 3000 mm, 4.946 kg/pc std)" – what is needed to name the pieces of a To confirm line. */
function candidateText(m: string, rows: BomRowIn[], stdUnitKg: (r: BomRowIn) => number | null): string {
  const r = rows[0];
  if (!r) return m;
  const std = stdUnitKg(r);
  const w = std ?? r.unitWtKg;
  return `${m} (${keyOf(r) || r.section || 'no section'}, ${r.lengthMm ? `cut ${r.lengthMm} mm` : 'no cut length'}, ${w ? `${round3(w)} kg/pc ${std ? 'std' : 'BOM'}` : 'unit kg –'})`;
}

const segsOf = (m: string) => up(m).split(/[^A-Z0-9]+/).filter(Boolean);

export type SetMarks = { ok: true; marks: string[]; how: string } | { ok: false; why: string; candidates: string[] };

/**
 * Every BOM mark of the set a SET line names (Puja 11-12-2026: a STAY SET = anchor rod + turn buckles + …), from the
 * marks the item words hit. Per hit: its assembly prefix group (BO / JB are not a set); else the mark prefix – a
 * parallel mark of another set (same name, one inner part different: STAY-11-ANCHOR-ROD for STAY-33-ANCHOR-ROD) makes
 * that part the set's name (STAY-33-*); without one, the first part when it is a key word of the item (STAY-*); a mark
 * sharing its first part with no other is its set alone. Hits in different sets / no rule = not decided (candidates).
 */
export function setMarks(hits: string[], all: string[], itemWords: Set<string>, asm: (mark: string) => string | null | undefined): SetMarks {
  const A = [...new Set(all.map(up))];
  const groupOf = (hit: string): SetMarks => {
    const ap = up(asm(hit));
    if (ap && !/^(BO|JB)$/.test(ap)) return { ok: true, marks: A.filter((m) => up(asm(m)) === ap), how: `assembly prefix ${ap}` };
    const s = segsOf(hit);
    const sib = A.filter((m) => m !== hit && segsOf(m)[0] === s[0]);
    const vs = new Set<number>();
    for (const m of A) {
      const t = segsOf(m);
      if (m === hit || t.length !== s.length) continue;
      const d = t.flatMap((x, i) => (x !== s[i] ? [i] : []));
      if (d.length === 1 && d[0] < s.length - 1) vs.add(d[0]);
    }
    if (vs.size > 1) return { ok: false, why: `other marks differ from ${hit} at more than one place – the set's name is not clear`, candidates: [hit, ...sib] };
    if (vs.size === 1) {
      const pre = s.slice(0, [...vs][0] + 1);
      return { ok: true, marks: A.filter((m) => pre.every((x, i) => segsOf(m)[i] === x)), how: `mark prefix ${pre.join('-')}` };
    }
    if (!sib.length) return { ok: true, marks: [hit], how: `${hit} alone (no other mark shares its prefix)` };
    if (itemWords.has(stem(s[0]))) return { ok: true, marks: A.filter((m) => m === hit || sib.includes(m)), how: `mark prefix ${s[0]}` };
    return { ok: false, why: `${sib.join(', ')} share the prefix ${s[0]} with ${hit} – which of them are in the set is not decided by rule`, candidates: [hit, ...sib] };
  };
  const gs = [...new Set(hits.map(up))].map(groupOf);
  const bad = gs.flatMap((g) => (g.ok ? [] : [g]));
  if (bad.length) return { ok: false, why: bad.map((b) => b.why).join('; '), candidates: [...new Set(bad.flatMap((b) => b.candidates))] };
  const good = gs.flatMap((g) => (g.ok ? [g] : []));
  if (new Set(good.map((g) => [...g.marks].sort().join('|'))).size > 1)
    return { ok: false, why: `the marks found belong to different sets (${good.map((g) => g.how).join(' / ')})`, candidates: A.filter((m) => good.some((g) => g.marks.includes(m))) };
  return good[0];
}

/**
 * BOM marks of one PO line and the pieces inspected per mark. `l.uom` / `l.qty` = the PO line's unit / the qty in it.
 *  - box override `marks`: those marks (must be on the BOM), pieces as given;
 *  - else the section the item names (+ its length, e.g. rod 20 x 2500) picks the BOM rows; no section = rows whose
 *    description carries every key word of the item (and its voltage / sizes);
 *  - a SET line takes every mark of that set (setMarks), each × its qty per set × sets – not only the marks the words hit;
 *  - pieces: SET / NOS = qty x qty per set (BOM qty per set, else total / sets; one mark of a NOS line = 1); KM / MTR
 *    = metres / cut length; KG / MT = kg / standard unit kg (whole within ±0.5 %). Several marks on a KM / MTR / KG line,
 *    a missing figure or pieces not whole = To confirm, listing the candidate marks (section, cut length, unit kg);
 *  - noMark = the BOM has no mark for the item (boughtOutPoLine may apply).
 * `stdUnitKg(mark)` = standard kg of one piece (section master / formula / IS 1239), null = not known.
 */
export function marksForLine(
  l: Pick<BackfillLineIn, 'item' | 'desc' | 'uom' | 'qty' | 'marks'>,
  poDescription: string,
  bom: BomRowIn[],
  stdUnitKg: (r: BomRowIn) => number | null,
): MarksResult {
  const byMark = new Map<string, BomRowIn[]>();
  for (const r of bom) if (r.markNo?.trim()) byMark.set(up(r.markNo), [...(byMark.get(up(r.markNo)) ?? []), r]);
  const pick = (m: string, rows: BomRowIn[], pcs: number): MarkPick => ({ mark: m, pcs, lengthMm: rows[0].lengthMm, sectionKey: keyOf(rows[0]) || null, notFabricated: rows.every((x) => x.notFabricated) });
  const rowsOf = (m: string) => byMark.get(m) ?? [];
  const cands = (ms: string[]) => ms.map((m) => candidateText(m, rowsOf(m), stdUnitKg));
  const listed = (ms: string[]) => `candidates ${cands(ms).join('; ')}`;
  const fail = (note: string, ms: string[] = [], noMark = false): MarksResult => ({ marks: [], ok: false, note, noMark, candidates: cands(ms) });
  if (l.marks?.length) {
    const missing = l.marks.filter((m) => !byMark.has(m.mark));
    if (missing.length) return fail(`mark(s) named in the box not on the latest BOM: ${missing.map((m) => m.mark).join(', ')}`);
    return { marks: l.marks.map((m) => pick(m.mark, byMark.get(m.mark)!, m.pcs)), ok: true, noMark: false, candidates: [], note: `marks named in the box: ${l.marks.map((m) => `${m.mark} × ${m.pcs}`).join(', ')}` };
  }
  if (!bom.length) return fail('the order has no BOM – name the marks with "marks" after the BOM is loaded', [], true);
  const found = itemRows(l.item, poDescription, bom, true);
  let how = found.how;
  let marks = [...new Set(found.rows.map((r) => up(r.markNo)))];
  if (!marks.length) {
    const loose = found.bySection ? [] : marksNaming(l.item, byMark);
    if (loose.length) return fail(`no BOM mark found by ${how} with the item's sizes, but ${loose.length} mark(s) name the item – ${listed(loose)}; name the marks with "marks"`, loose);
    return fail(`no BOM mark found by ${how} – name the marks with "marks"`, [], true);
  }
  const unit = unitKey(l.uom);
  if (unit === 'SET') {
    const words = new Set([...tokens(l.item).words, ...tokens(poDescription).words].filter((w) => !isVoltage(w)));
    const g = setMarks(marks, [...byMark.keys()], words, (m) => rowsOf(up(m))[0]?.assemblyPrefix ?? null);
    if (!g.ok) return fail(`${how} hit ${marks.join(', ')}, but the set's marks are not decided – ${g.why}; ${listed(g.candidates)} – name the marks with "marks"`, g.candidates);
    how = `${how} → set = ${g.how}`;
    marks = g.marks;
  }
  if (unit === 'SET' || unit === 'NOS') {
    const out: MarkPick[] = [];
    for (const m of marks) {
      const r = rowsOf(m);
      const per = r.length === 1 ? perSetOf(r[0]) : null;
      const perSet = per ?? (unit === 'NOS' && marks.length === 1 ? 1 : null);
      if (perSet === null) return fail(`${how}: mark ${m} has no qty per set on the BOM${r.length > 1 ? ` (${r.length} rows)` : ''}; ${listed(marks)} – name the pieces with "marks"`, marks);
      const pcs = whole(l.qty * perSet);
      if (pcs === null) return fail(`${how}: ${l.qty} ${l.uom} × ${perSet} per set of ${m} is not whole pieces; ${listed(marks)} – name the pieces with "marks"`, marks);
      out.push(pick(m, r, pcs));
    }
    return { marks: out, ok: true, noMark: false, candidates: [], note: `${how}: ${out.map((x) => `${x.mark} × ${x.pcs}`).join(', ')}` };
  }
  if (marks.length > 1) return fail(`${how}: ${marks.length} marks – a ${l.uom} qty cannot be split by rule; ${listed(marks)} – name the pieces with "marks"`, marks);
  const m = marks[0];
  const r = rowsOf(m);
  const len = r[0].lengthMm;
  if (unit === 'KM' || unit === 'MTR') {
    if (!len) return fail(`${how}: mark ${m} has no cut length; ${listed([m])} – name the pieces with "marks"`, [m]);
    const metres = unit === 'KM' ? l.qty * 1000 : l.qty;
    const pcs = whole((metres * 1000) / len);
    if (pcs === null) return fail(`${how}: ${round3(metres)} m / ${len} mm (mark ${m}) = ${round3((metres * 1000) / len)} pieces – not whole; ${listed([m])} – name the pieces with "marks"`, [m]);
    return { marks: [pick(m, r, pcs)], ok: true, noMark: false, candidates: [], note: `${how}: ${round3(metres)} m = ${pcs} pcs × ${len} mm (mark ${m})` };
  }
  if (unit === 'KG' || unit === 'MT') {
    const kg = unit === 'MT' ? l.qty * 1000 : l.qty;
    const w = stdUnitKg(r[0]);
    if (!w) return fail(`${how}: no standard weight for mark ${m}; ${listed([m])} – name the pieces with "marks"`, [m]);
    const pcs = whole(kg / w, 0.5);
    if (pcs === null) return fail(`${how}: ${round3(kg)} kg / ${round3(w)} kg per piece (mark ${m}) = ${round3(kg / w)} pieces – not whole; ${listed([m])} – name the pieces with "marks"`, [m]);
    return { marks: [pick(m, r, pcs)], ok: true, noMark: false, candidates: [], note: `${how}: ${round3(kg)} kg = ${pcs} pcs × ${round3(w)} kg (mark ${m}, standard)` };
  }
  return fail(`unit ${l.uom} not handled – name the pieces with "marks"`, marks);
}

/** Mark of a PO-line item without a BOM mark on the call / packing list ("PO LINE 2"). */
export const poLineMark = (lineNo: number) => `PO LINE ${lineNo}`;

/**
 * A PO line the BOM has no mark for (marksForLine noMark): bought-out / sale item = inward only against the PO line,
 * qty in the PO unit, no BOM mark needed – only when clearly so: the box (make=BOUGHT), the BOM rows of the item
 * without a mark no. all bought-out / sale items (isNotFabricated), or the sale-item master (sale_item_categories /
 * library item types: GI pipe, danger board …) on the PO line or the sheet item; else not ("To confirm").
 * `rows` = those BOM rows without a mark (the inward goes on the first one's bought-out line).
 */
export function boughtOutPoLine<T extends BomRowIn>(l: Pick<BackfillLineIn, 'item' | 'make'>, poDescription: string, bom: T[], rules: SaleItemRules): { ok: boolean; why: string; rows: T[] } {
  const { rows } = itemRows(l.item, poDescription, bom, false);
  if (l.make === 'FAB') return { ok: false, why: 'make=FAB in the box but the BOM has no mark for the item – name the marks with "marks"', rows };
  if (l.make === 'BOUGHT') return { ok: true, why: 'named in the box (make=BOUGHT)', rows };
  if (rows.length && rows.every((r) => r.notFabricated)) return { ok: true, why: `BOM row(s) of the item without a mark no. are bought-out / sale items (${rows.length})`, rows };
  const hit = matchSaleItem({ description: poDescription, itemType: l.item }, rules);
  if (hit) return { ok: true, why: `sale-item master: ${hit.reason}`, rows };
  return { ok: false, why: 'the BOM has no mark for the item and it is not a bought-out / sale item by the BOM or the sale-item master – name the marks with "marks", or make=BOUGHT', rows };
}

export const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Fabricated or bought-out (inward only): box override, else the BOM rows of the marks (all not fabricated = bought-out). */
export function makeOf(l: Pick<BackfillLineIn, 'make'>, marks: MarkPick[]): { make: Make; why: string } {
  if (l.make) return { make: l.make, why: `named in the box (make=${l.make})` };
  if (marks.length && marks.every((m) => m.notFabricated)) return { make: 'BOUGHT', why: 'BOM line is bought-out / a sale item (not fabricated)' };
  if (marks.some((m) => m.notFabricated)) return { make: 'FAB', why: `fabricated marks + bought-out marks (${marks.filter((m) => m.notFabricated).map((m) => m.mark).join(', ')} inward only)` };
  return { make: 'FAB', why: 'BOM line is fabricated' };
}

// ------------------------------------------------------------------ balances and the outcome text

/** Still to add = wanted − already recorded (never negative). */
export const balance = (wanted: number, recorded: number) => Math.max(0, Math.round(wanted) - Math.max(0, Math.round(recorded)));

/** RM to cover for a section: received against the order first, then free lots, then a backfilled inward for the rest. */
export function rmCover(needKg: number, orderKg: number, freeKg: number): { fromOrder: number; fromFree: number; inward: number } {
  const need = Math.max(0, needKg);
  const fromOrder = Math.min(need, Math.max(0, orderKg));
  const fromFree = Math.min(need - fromOrder, Math.max(0, freeKg));
  return { fromOrder: round3(fromOrder), fromFree: round3(fromFree), inward: round3(Math.max(0, need - fromOrder - fromFree)) };
}

export interface OutcomeIn {
  status: 'DONE' | 'ALREADY' | 'TO_CONFIRM' | 'DRY';
  date: string;
  qty: number;
  uom: string;
  poLine: number | null;
  make: Make | null;
  steps: string[];
  note: string;
  reason?: string;
  /** Sheet qty converted into the PO unit ("1.302 KM = 1302 MTR"), when the units differ. */
  conv?: string | null;
  /** Trail only – the inspection is still to come. */
  readyOnly?: boolean;
}

/** Text for the sheet's "Terminal result" column. */
export function outcomeText(o: OutcomeIn): string {
  if (o.status === 'TO_CONFIRM') return `To confirm – nothing written: ${o.reason ?? 'see the report'}${o.conv ? ` (qty ${o.conv})` : ''}`;
  const head = o.status === 'ALREADY' ? 'Already recorded' : o.status === 'DRY' ? 'Dry run – would record' : 'Done';
  if (o.readyOnly) return `${head}: PO line ${o.poLine} · ${o.conv ?? `${o.qty} ${o.uom}`} ready for inspection by ${dmy(o.date)} (${o.make === 'BOUGHT' ? 'inward' : 'RM in → cut → stage check → galv'}${o.steps.length ? `; ${o.steps.join('; ')}` : ''}) · inspection call to be raised from the app`;
  const trail = o.make === 'BOUGHT' ? 'inward → inspected' : 'RM in → cut → galv → inspected';
  return `${head}: PO line ${o.poLine} · ${o.conv ?? `${o.qty} ${o.uom}`} inspected / passed ${dmy(o.date)} (${trail}${o.steps.length ? `; ${o.steps.join('; ')}` : ''}) · ready for dispatch – dispatch pending, ${o.note}`;
}
