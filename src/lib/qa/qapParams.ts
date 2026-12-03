// QAP parameter engine (Puja 01-12-2026: "test parameters are recorded at the receipt and production
// stages against every QAP line"; Ceebuild_QAP_Inspection_Database_Spec + CB/QAP/MSDSS/001 Rev 3).
// Pure: used by the server, the entry form, the F-01..F-10 prints and the tests.
//
// - Every QAP line carries parameters (type / unit / min / max / target / expected / rule / per /
//   evidence). One inspection event = one record of a line at its scope (RM lot, fab lot, galv lot,
//   consignment or the whole order, with the mark / joint / sample reference).
// - Limits are checked on entry; out-of-limit readings open an NCR (F-10) like the check lines.
// - Sampling: the line's basis gives the required count n for the lot; done = events (sample count).
import type { QaLotType } from './forms';

export type ParamType = 'number' | 'number_list' | 'text' | 'enum' | 'pass_fail' | 'date' | 'file' | 'ref' | 'approval';

export interface QapParamDef {
  id?: number;
  code: string;
  name: string;
  ptype: ParamType | string;
  unit: string | null;
  minValue: number | null;
  maxValue: number | null;
  target: string | null;
  expected: string | null;
  ruleText: string | null;
  ruleFn: string | null;
  tolMinus: number | null;
  tolPlus: number | null;
  perScope: string;
  evidence: boolean;
}

export interface QapLineDef {
  id?: number;
  sl: string;
  stageNo: number;
  stageTitle: string;
  appStage: string;
  component: string;
  characteristic: string | null;
  cls: string | null;
  quantumText: string | null;
  samplingBasis: SamplingBasis | string;
  samplingMin: number | null;
  norms: string | null;
  recordText: string | null;
  formatCode: string | null;
  cRole: string | null;
  stageGateText: string | null;
  lotType: QaLotType | string;
  params: QapParamDef[];
}

// ------------------------------------------------------------------ sampling

export type SamplingBasis =
  | 'NONE'
  | 'ALL'
  | 'PCT'
  | 'EACH_LOT'
  | 'EACH_BATCH'
  | 'EACH_CONSIGNMENT'
  | 'FIRST_PIECE'
  | 'IS2500_TABLE'
  | 'IS1367'
  | 'IS4759'
  | 'ONE_PER_SECTION_PER_LOT'
  | 'FIXED';

export const SAMPLING_BASIS_LABEL: Record<SamplingBasis, string> = {
  NONE: 'No counter',
  ALL: '100%',
  PCT: '% of the lot (setting SAMPLE_PCT)',
  EACH_LOT: 'n per lot',
  EACH_BATCH: 'n per batch',
  EACH_CONSIGNMENT: 'n per consignment',
  FIRST_PIECE: 'First piece of each mark',
  IS2500_TABLE: 'IS 2500 Pt 1 (level II)',
  IS1367: 'IS 1367 (IS 2500 table)',
  IS4759: 'IS 4759 (IS 2500 table)',
  ONE_PER_SECTION_PER_LOT: '1 per section size per lot',
  FIXED: 'Fixed count',
};

/** IS 2500 Pt 1, general inspection level II: lot size upper bound -> sample size (standard table). */
const IS2500_II: [number, number][] = [
  [8, 2],
  [15, 3],
  [25, 5],
  [50, 8],
  [90, 13],
  [150, 20],
  [280, 32],
  [500, 50],
  [1200, 80],
  [3200, 125],
  [10000, 200],
  [35000, 315],
  [150000, 500],
  [500000, 800],
];

export function is2500Sample(lotSize: number): number {
  if (lotSize <= 0) return 0;
  if (lotSize === 1) return 1;
  const hit = IS2500_II.find(([max]) => lotSize <= max);
  return Math.min(lotSize, hit ? hit[1] : 1250);
}

export interface SampleLot {
  /** Pieces (or nos) in the lot. */
  pieces: number;
  /** Distinct marks in the lot (first piece of each mark). */
  marks: number;
  /** Distinct section sizes (1 for an RM lot). */
  sections?: number;
}

/** Required records for one line on one lot. */
export function requiredCount(basis: string, min: number | null, lot: SampleLot, pct: number): number {
  const N = Math.max(0, Math.floor(lot.pieces));
  const n = Math.max(1, min ?? 1);
  switch (basis as SamplingBasis) {
    case 'ALL':
      return N;
    case 'PCT':
      return N ? Math.min(N, Math.max(1, Math.ceil((N * Math.max(0, pct)) / 100))) : 0;
    case 'EACH_LOT':
    case 'EACH_BATCH':
    case 'EACH_CONSIGNMENT':
      return n;
    case 'FIRST_PIECE':
      return Math.max(lot.marks, N ? 1 : 0);
    case 'ONE_PER_SECTION_PER_LOT':
      return Math.max(1, lot.sections ?? 1) * n;
    case 'IS2500_TABLE':
    case 'IS1367':
    case 'IS4759':
      return is2500Sample(N);
    case 'FIXED':
      return n;
    default:
      return 0;
  }
}

// ------------------------------------------------------------------ limits

/** ISO 1461 Table 2 (articles not centrifuged): steel thickness -> local / mean minimum (µm). Standard. */
export function iso1461Minimum(steelMm: number): { local: number; mean: number } {
  if (steelMm > 6) return { local: 70, mean: 85 };
  if (steelMm > 3) return { local: 55, mean: 70 };
  if (steelMm >= 1.5) return { local: 45, mean: 55 };
  return { local: 35, mean: 45 };
}

export type ParamInput = Record<string, string | undefined>;

export interface ParamViolation {
  code: string;
  name: string;
  value: string;
  limit: string;
  unit: string | null;
}

export interface ParamValue {
  code: string;
  text: string | null;
  num: number | null;
  list: number[] | null;
  ok: boolean | null;
}

const num = (v: unknown): number | null => {
  const t = String(v ?? '').trim().replace(/,/g, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

export function parseList(v: unknown): number[] {
  return String(v ?? '')
    .split(/[\s,;/]+/)
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x) && String(x) !== '');
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const isPass = (v: string) => /^(pass|ok|yes|accepted?|satisfactory)$/i.test(v.trim());
const isFail = (v: string) => /^(fail(ed)?|not ?ok|nok|no|rejected?)$/i.test(v.trim());

/** Input key of the PASS / FAIL verdict of a rule-only parameter. */
export const RULE_SUFFIX = '__RULE';

/**
 * Rule-only parameter: a number reading whose limit is only a text rule ("per drawing", "IS 7215",
 * "≤ L/1000") – no min / max / target / computed rule. The entry form asks PASS / FAIL against the rule.
 */
export function isRuleOnly(p: Pick<QapParamDef, 'ptype' | 'minValue' | 'maxValue' | 'target' | 'ruleText' | 'ruleFn'>): boolean {
  return (p.ptype === 'number' || p.ptype === 'number_list') && !!p.ruleText?.trim() && p.minValue === null && p.maxValue === null && !String(p.target ?? '').trim() && !String(p.ruleFn ?? '').trim();
}

/** Enum / approval options from "A / B / C". */
export function optionsOf(p: Pick<QapParamDef, 'ptype' | 'expected'>): string[] {
  if (p.ptype === 'pass_fail') return ['PASS', 'FAIL'];
  if (p.ptype === 'approval') return ['RELEASED', 'NOT RELEASED'];
  if (p.ptype !== 'enum' || !p.expected) return [];
  return p.expected.split('/').map((s) => s.trim()).filter(Boolean);
}

/** Bounds of a number parameter: min / max, then target ± tolerance, then a computed rule. */
export function paramBounds(p: QapParamDef, values: Record<string, number | null>): { lo: number | null; hi: number | null } {
  let lo = p.minValue;
  let hi = p.maxValue;
  const t = num(p.target);
  if (t !== null) {
    if (p.tolMinus !== null) lo = lo === null ? r3(t - p.tolMinus) : Math.max(lo, r3(t - p.tolMinus));
    if (p.tolPlus !== null) hi = hi === null ? r3(t + p.tolPlus) : Math.min(hi, r3(t + p.tolPlus));
  }
  for (const fn of (p.ruleFn ?? '').split('|').map((s) => s.trim()).filter(Boolean)) {
    const [name, arg] = fn.split(':');
    if (name === 'ISO1461_LOCAL' && arg) {
      const tMm = values[arg];
      if (tMm !== null && tMm !== undefined) {
        const need = iso1461Minimum(tMm).local;
        lo = lo === null ? need : Math.max(lo, need);
      }
    }
  }
  return { lo, hi };
}

/**
 * Values of one event: parse, fill computed values (MIN_OF / AVG_OF a number list) and check every
 * limit. Blank parameters are skipped (not every parameter is recorded on every event).
 */
export function evaluateParams(params: QapParamDef[], input: ParamInput): { values: ParamValue[]; violations: ParamViolation[] } {
  const raw: Record<string, string> = {};
  // Rule-only parameters (a text rule, no min / max): the inspector's PASS / FAIL against the rule
  // comes in as "<code>__RULE" (FAIL = out of limit = NCR like a min / max violation).
  const verdicts: Record<string, boolean> = {};
  const verdictOnly: QapParamDef[] = [];
  for (const p of params) {
    const v = String(input[p.code] ?? '').trim();
    if (v) raw[p.code] = v.slice(0, 500);
    const r = String(input[`${p.code}${RULE_SUFFIX}`] ?? '').trim();
    if (r && isRuleOnly(p)) {
      if (!isPass(r) && !isFail(r)) throw new Error(`${p.name} (${p.code}): PASS or FAIL against the rule.`);
      verdicts[p.code] = isPass(r);
      if (!v) verdictOnly.push(p);
    }
  }
  // Computed values first (only when not typed in).
  const lists: Record<string, number[]> = {};
  for (const p of params) if (p.ptype === 'number_list' && raw[p.code]) lists[p.code] = parseList(raw[p.code]);
  for (const p of params) {
    for (const fn of (p.ruleFn ?? '').split('|')) {
      const [name, arg] = fn.trim().split(':');
      const l = arg ? lists[arg] : undefined;
      if (!l?.length || raw[p.code]) continue;
      if (name === 'MIN_OF') raw[p.code] = String(Math.min(...l));
      if (name === 'AVG_OF') raw[p.code] = String(r3(l.reduce((a, b) => a + b, 0) / l.length));
    }
  }
  const nums: Record<string, number | null> = {};
  for (const p of params) nums[p.code] = p.ptype === 'number' ? num(raw[p.code]) : null;

  const values: ParamValue[] = [];
  const violations: ParamViolation[] = [];
  const limitText = (lo: number | null, hi: number | null) => (lo !== null && hi !== null ? `${lo}–${hi}` : lo !== null ? `min ${lo}` : `max ${hi}`);
  for (const p of params) {
    const v = raw[p.code];
    if (v === undefined) continue;
    if (p.ptype === 'number') {
      const n = nums[p.code];
      if (n === null) throw new Error(`${p.name} (${p.code}) must be a number.`);
      const { lo, hi } = paramBounds(p, nums);
      if (lo === null && hi === null && verdicts[p.code] !== undefined) {
        const ok = verdicts[p.code];
        if (!ok) violations.push({ code: p.code, name: p.name, value: `${n} (FAIL)`, limit: p.ruleText ?? 'rule', unit: p.unit });
        values.push({ code: p.code, text: ok ? 'PASS' : 'FAIL', num: n, list: null, ok });
        continue;
      }
      const ok = lo === null && hi === null ? null : !((lo !== null && n < lo) || (hi !== null && n > hi));
      if (ok === false) violations.push({ code: p.code, name: p.name, value: String(n), limit: limitText(lo, hi), unit: p.unit });
      values.push({ code: p.code, text: null, num: n, list: null, ok });
    } else if (p.ptype === 'number_list') {
      const l = lists[p.code] ?? [];
      if (!l.length) throw new Error(`${p.name} (${p.code}): enter the readings as numbers separated by spaces or commas.`);
      const { lo, hi } = paramBounds(p, nums);
      if (lo === null && hi === null && verdicts[p.code] !== undefined) {
        const ok = verdicts[p.code];
        if (!ok) violations.push({ code: p.code, name: p.name, value: `${l.join(', ')} (FAIL)`, limit: p.ruleText ?? 'rule', unit: p.unit });
        values.push({ code: p.code, text: ok ? 'PASS' : 'FAIL', num: null, list: l, ok });
        continue;
      }
      const bad = l.filter((x) => (lo !== null && x < lo) || (hi !== null && x > hi));
      const ok = lo === null && hi === null ? null : bad.length === 0;
      if (ok === false) violations.push({ code: p.code, name: p.name, value: bad.join(', '), limit: limitText(lo, hi), unit: p.unit });
      values.push({ code: p.code, text: null, num: null, list: l, ok });
    } else if (p.ptype === 'pass_fail') {
      const ok = isPass(v) ? true : isFail(v) ? false : null;
      if (ok === null) throw new Error(`${p.name} (${p.code}): PASS or FAIL.`);
      if (!ok) violations.push({ code: p.code, name: p.name, value: 'FAIL', limit: 'PASS', unit: null });
      values.push({ code: p.code, text: ok ? 'PASS' : 'FAIL', num: null, list: null, ok });
    } else if (p.ptype === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${p.name} (${p.code}): date as yyyy-mm-dd.`);
      values.push({ code: p.code, text: v, num: null, list: null, ok: null });
    } else {
      values.push({ code: p.code, text: v, num: null, list: null, ok: null });
    }
  }
  for (const p of verdictOnly) {
    const ok = verdicts[p.code];
    if (!ok) violations.push({ code: p.code, name: p.name, value: 'FAIL', limit: p.ruleText ?? 'rule', unit: null });
    values.push({ code: p.code, text: ok ? 'PASS' : 'FAIL', num: null, list: null, ok });
  }
  return { values, violations };
}

export function violationsText(sl: string, vs: ParamViolation[]): string {
  return vs.map((v) => `QAP ${sl} ${v.name} (${v.code}) ${v.value}${v.unit ? ` ${v.unit}` : ''} outside ${v.limit}${v.unit ? ` ${v.unit}` : ''}`).join('; ').slice(0, 2000);
}

/** Limit / rule as printed (Annexure B, entry form, formats). */
export function limitLabel(p: Pick<QapParamDef, 'minValue' | 'maxValue' | 'target' | 'expected' | 'ruleText' | 'tolMinus' | 'tolPlus'>): string {
  const out: string[] = [];
  if (p.minValue !== null) out.push(`≥ ${p.minValue}`);
  if (p.maxValue !== null) out.push(`≤ ${p.maxValue}`);
  if (p.target !== null && p.target !== '') {
    const tol = p.tolMinus !== null || p.tolPlus !== null ? ` (−${p.tolMinus ?? 0} / +${p.tolPlus ?? 0})` : '';
    out.push(`target ${p.target}${tol}`);
  }
  if (p.expected) out.push(p.expected);
  return out.join(', ') || p.ruleText || '';
}

// ------------------------------------------------------------------ scope / lots

/** Lot types a line may be recorded against: its own lot type, plus the whole order (mark-wise). */
export function lotTypesFor(line: Pick<QapLineDef, 'lotType'>): QaLotType[] {
  const own = line.lotType as QaLotType;
  return own === 'ORDER' ? ['ORDER'] : [own, 'ORDER'];
}

export interface EventFact {
  lineSl: string;
  lotType: string;
  lotId: number | null;
  markNo: string | null;
  sampleCount: number;
  hasFile: boolean;
  status: string;
}

export interface CounterLot {
  lotType: QaLotType;
  id: number;
  label: string;
  marks: string[];
  pieces: number;
}

export interface LineCounter {
  sl: string;
  lotType: QaLotType;
  lotId: number;
  lotLabel: string;
  required: number;
  done: number;
  failed: number;
}

/** Done records for a line on a lot: events on the lot + whole-order events whose mark is in the lot. */
export function doneOn(sl: string, lot: CounterLot, events: EventFact[]): { done: number; failed: number } {
  const marks = new Set(lot.marks.map((m) => m.toUpperCase()));
  let done = 0;
  let failed = 0;
  for (const e of events) {
    if (e.lineSl !== sl) continue;
    const onLot = e.lotType === lot.lotType && e.lotId === lot.id;
    const viaMark = e.lotType === 'ORDER' && !!e.markNo && marks.has(e.markNo.toUpperCase());
    if (!onLot && !viaMark) continue;
    if (e.status === 'FAIL') failed++;
    else done += Math.max(1, e.sampleCount);
  }
  return { done, failed };
}

export function lineCounters(lines: Pick<QapLineDef, 'sl' | 'lotType' | 'samplingBasis' | 'samplingMin'>[], lots: CounterLot[], events: EventFact[], pct: number): LineCounter[] {
  const out: LineCounter[] = [];
  for (const line of lines) {
    if (line.samplingBasis === 'NONE' || line.lotType === 'ORDER') continue;
    for (const lot of lots.filter((l) => l.lotType === line.lotType)) {
      const required = requiredCount(String(line.samplingBasis), line.samplingMin, { pieces: lot.pieces, marks: lot.marks.length }, pct);
      if (!required) continue;
      const { done, failed } = doneOn(line.sl, lot, events);
      out.push({ sl: line.sl, lotType: lot.lotType, lotId: lot.id, lotLabel: lot.label, required, done, failed });
    }
  }
  return out;
}

// ------------------------------------------------------------------ formats F-01..F-10

export interface FormatDef {
  code: string;
  title: string;
  clauses: string;
}

/** Puja's numbering (Rev 3 spec "formats"). The order's set carries its own copy in spec_meta. */
export const DEFAULT_FORMATS: FormatDef[] = [
  { code: 'F-01', title: 'Incoming inspection report (steel, pipes, cut plates, fasteners, foundation bolts)', clauses: '1.3, 1.4, 1.7, 1.10, 6.2, 6.3' },
  { code: 'F-02', title: 'Layout, cutting and drilling report', clauses: '2.2–2.5, 2.7' },
  { code: 'F-03', title: 'Fit-up report', clauses: '2.6' },
  { code: 'F-04', title: 'Weld inspection report', clauses: '3.1' },
  { code: 'F-05', title: 'Welding consumable register', clauses: '1.5' },
  { code: 'F-06', title: 'Dimensional, trial assembly and piece-marking report', clauses: '4.1–4.3' },
  { code: 'F-07', title: 'Galvanizing inspection report', clauses: '5.3–5.8' },
  { code: 'F-08', title: 'Final inspection report', clauses: '7.1' },
  { code: 'F-09', title: 'Instrument calibration list', clauses: '8.3' },
  { code: 'F-10', title: 'Non-conformance report (NCR) and NCR log', clauses: '8.4' },
];

/** "2.2–2.5, 2.7" -> ["2.2", "2.3", "2.4", "2.5", "2.7"] (ranges inside one stage). */
export function expandClauses(clauses: string): string[] {
  const out: string[] = [];
  for (const part of clauses.split(/,\s*/)) {
    const m = part.match(/(\d+)\.(\d+)\s*[–-]\s*(\d+)\.(\d+)/);
    if (m && m[1] === m[3]) for (let i = Number(m[2]); i <= Number(m[4]); i++) out.push(`${m[1]}.${i}`);
    else if (part.trim()) out.push(part.trim());
  }
  return out;
}

export function formatsOf(specMeta: unknown): FormatDef[] {
  const f = (specMeta as { formats?: { code?: string; title?: string; clauses?: string }[] } | null)?.formats;
  if (!Array.isArray(f) || !f.length) return DEFAULT_FORMATS;
  return f.filter((x) => x?.code).map((x) => ({ code: String(x.code), title: String(x.title ?? ''), clauses: String(x.clauses ?? '') }));
}

/** QAP lines printed on a format (in QAP order). */
export function linesOfFormat<T extends Pick<QapLineDef, 'sl' | 'formatCode'>>(code: string, formats: FormatDef[], lines: T[]): T[] {
  const f = formats.find((x) => x.code === code);
  const want = new Set(f ? expandClauses(f.clauses) : []);
  return lines.filter((l) => want.has(l.sl) || l.formatCode === code);
}

/** Nearest master template for an order: most keywords found in the order's text, then newest. */
export function nearestTemplate<T extends { id: number; status: string; matchKeywords: string | null }>(sets: T[], orderText: string): T | null {
  const text = ` ${orderText.toLowerCase()} `;
  const live = sets.filter((s) => s.status !== 'SUPERSEDED');
  if (!live.length) return null;
  const score = (s: T) =>
    (s.matchKeywords ?? '')
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k && new RegExp(`[^a-z0-9]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`).test(text)).length;
  return [...live].sort((a, b) => score(b) - score(a) || Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || b.id - a.id)[0];
}
