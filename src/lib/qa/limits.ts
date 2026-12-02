// QA phase 2 (Puja 01-12-2026 msg 2, Satya's QC formats): per-reading acceptance limits with
// automatic NCR (F-10), sampling counters per lot, the first-piece rule and the per-fab-lot 4.1
// release. Pure: used by the server, the forms and the tests.
//
// - Check lines (editable master `qa_check_lines`): one numeric reading (or the coating mean) of a
//   record format / stage, with absolute limits and / or a tolerance on a "required" value (another
//   column of the same row, a header field "header.<key>", or the "req / act" text of the column).
// - A reading outside its limits raises an NCR (one per record and mark). Open NCRs are TO BE
//   ARRANGED items: they block the lot's inspection call and show on the compliance view.
// - Sampling rule per check line: 100% / n per lot / n per m pieces / n per heat. Required vs done per
//   lot; a shortfall is a TO BE ARRANGED item.
import type { QaFlag } from './flags';
import { coatingMean, type QaFormKey, type QaLotType, type QaStage } from './forms';

export type SamplingRule = 'NONE' | 'ALL' | 'PER_LOT' | 'N_PER_M' | 'PER_HEAT';

export const SAMPLING_LABEL: Record<SamplingRule, string> = {
  NONE: 'No counter',
  ALL: '100%',
  PER_LOT: 'n per lot',
  N_PER_M: 'n per m pieces',
  PER_HEAT: 'n per heat',
};

export interface CheckLine {
  id?: number;
  code: string;
  label: string;
  qapSl: string | null;
  form: string;
  stage: string | null;
  /** Columns holding the reading ("MEAN" = mean of the coating readings r1..r5). */
  readingKeys: string[];
  /** Required value: a column of the row, "header.<key>", or null ("req / act" text in the column). */
  refKey: string | null;
  minValue: number | null;
  maxValue: number | null;
  tolMinus: number | null;
  tolPlus: number | null;
  /** Tolerances are % of the required value. */
  tolPct: boolean;
  unit: string | null;
  sampling: SamplingRule;
  sampleN: number | null;
  sampleM: number | null;
  active: boolean;
}

export interface Violation {
  code: string;
  label: string;
  qapSl: string | null;
  rowIndex: number;
  markNo: string | null;
  key: string;
  value: number;
  ref: number | null;
  lo: number | null;
  hi: number | null;
  unit: string | null;
}

type Row = Record<string, string | undefined>;

const num = (v: unknown): number | null => {
  const t = String(v ?? '').trim().replace(/,/g, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** "req / act" text -> both numbers (e.g. "18 / 18.4"). */
export function parsePair(v: unknown): { req: number; act: number } | null {
  const m = String(v ?? '').match(/^\s*(-?\d+(?:\.\d+)?)\s*[/|]\s*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? { req: Number(m[1]), act: Number(m[2]) } : null;
}

const r1 = (n: number) => Math.round(n * 1000) / 1000;

/** Bounds of one reading: absolute limits and the tolerance band on the required value (both apply). */
export function boundsOf(line: CheckLine, ref: number | null): { lo: number | null; hi: number | null } {
  let lo = line.minValue;
  let hi = line.maxValue;
  if (ref !== null) {
    const t = (x: number) => (line.tolPct ? (Math.abs(ref) * x) / 100 : x);
    if (line.tolMinus !== null) lo = lo === null ? r1(ref - t(line.tolMinus)) : Math.max(lo, r1(ref - t(line.tolMinus)));
    if (line.tolPlus !== null) hi = hi === null ? r1(ref + t(line.tolPlus)) : Math.min(hi, r1(ref + t(line.tolPlus)));
  }
  return { lo, hi };
}

/** The value (and required value) of one reading key of one row, or null when not entered. */
export function readingOf(line: CheckLine, key: string, row: Row, header: Row): { value: number; ref: number | null } | null {
  if (key === 'MEAN') {
    const m = coatingMean(row);
    if (m === null) return null;
    return { value: m, ref: refOf(line, row, header) };
  }
  const pair = parsePair(row[key]);
  if (pair) return { value: pair.act, ref: line.refKey ? refOf(line, row, header) ?? pair.req : pair.req };
  const value = num(row[key]);
  if (value === null) return null;
  return { value, ref: refOf(line, row, header) };
}

function refOf(line: CheckLine, row: Row, header: Row): number | null {
  if (!line.refKey) return null;
  if (line.refKey.startsWith('header.')) return num(header[line.refKey.slice(7)]);
  const pair = parsePair(row[line.refKey]);
  return pair ? pair.req : num(row[line.refKey]);
}

export function linesFor(lines: CheckLine[], form: string, stage: string | null | undefined): CheckLine[] {
  return lines.filter((l) => l.active && l.form === form && (!l.stage || l.stage === (stage ?? null)));
}

/** Every reading of a record outside its check line's limits. */
export function evaluateRecord(lines: CheckLine[], form: string, stage: string | null | undefined, header: Row, rows: Row[], recordMark?: string | null): Violation[] {
  const out: Violation[] = [];
  for (const line of linesFor(lines, form, stage)) {
    rows.forEach((row, rowIndex) => {
      for (const key of line.readingKeys) {
        const r = readingOf(line, key, row, header);
        if (!r) continue;
        const { lo, hi } = boundsOf(line, r.ref);
        if ((lo !== null && r.value < lo) || (hi !== null && r.value > hi)) {
          out.push({ code: line.code, label: line.label, qapSl: line.qapSl, rowIndex, markNo: (row.markNo ?? recordMark ?? null) || null, key, value: r.value, ref: r.ref, lo, hi, unit: line.unit });
        }
      }
    });
  }
  return out;
}

const fmt = (n: number | null) => (n === null ? '' : String(r1(n)));

export function violationText(v: Violation): string {
  const u = v.unit ? ` ${v.unit}` : '';
  const lim = v.lo !== null && v.hi !== null ? `${fmt(v.lo)}–${fmt(v.hi)}` : v.lo !== null ? `min ${fmt(v.lo)}` : `max ${fmt(v.hi)}`;
  return `${v.label} (${v.key}) ${fmt(v.value)}${u} outside ${lim}${u}${v.ref !== null ? ` (required ${fmt(v.ref)})` : ''}`;
}

/** One NCR per mark of a record (a record without marks = one NCR). */
export function groupForNcr(violations: Violation[]): { markNo: string | null; codes: string[]; defect: string; violations: Violation[] }[] {
  const m = new Map<string, Violation[]>();
  for (const v of violations) {
    const k = (v.markNo ?? '').toUpperCase();
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(v);
  }
  return [...m].map(([k, vs]) => ({
    markNo: k || null,
    codes: [...new Set(vs.map((v) => v.code))],
    defect: vs.map(violationText).join('; ').slice(0, 2000),
    violations: vs,
  }));
}

// ------------------------------------------------------------------ NCR (F-10)

export const NCR_DISPOSITIONS = ['REWORK', 'USE_AS_IS', 'REJECT'] as const;
export type NcrDisposition = (typeof NCR_DISPOSITIONS)[number];
export const NCR_DISPOSITION_LABEL: Record<NcrDisposition, string> = {
  REWORK: 'Rework (re-inspect)',
  USE_AS_IS: 'Use as is (with approval)',
  REJECT: 'Reject / scrap',
};

export function ncrNumber(shortCode: string, serial: number): string {
  return `NCR/${shortCode}/${String(serial).padStart(3, '0')}`;
}

/** Why an NCR cannot be closed yet (null = it can). */
export function ncrCloseError(i: { disposition: string | null; approvedBy: string | null; rootCause: string | null; correctiveAction: string | null; closedDate: string | null }): string | null {
  if (!i.disposition || !(NCR_DISPOSITIONS as readonly string[]).includes(i.disposition)) return 'Pick the disposition (rework / use as is / reject).';
  if (i.disposition === 'USE_AS_IS' && !i.approvedBy?.trim()) return 'Use as is needs the approval (who approved / client letter ref.).';
  if (!i.rootCause?.trim()) return 'Give the root cause.';
  if (!i.correctiveAction?.trim()) return 'Give the corrective action.';
  if (!i.closedDate || !/^\d{4}-\d{2}-\d{2}$/.test(i.closedDate)) return 'Closed date is required.';
  return null;
}

export interface NcrFact {
  id: number;
  ncrNo: string;
  status: string;
  lotType: string;
  lotId: number | null;
  lotLabel: string | null;
  markNo: string | null;
  defect: string;
}

/** Open NCRs as TO BE ARRANGED items (mark-bound when the NCR has a mark). */
export function ncrFlags(ncrs: NcrFact[], lotMarks: (lotType: string, lotId: number | null) => string[]): QaFlag[] {
  return ncrs
    .filter((n) => n.status === 'OPEN')
    .map((n) => ({
      lotType: n.lotType as QaLotType,
      lotId: n.lotId,
      lotLabel: n.lotLabel ?? 'Whole order',
      code: 'NCR',
      label: `${n.ncrNo} OPEN – DISPOSITION / CLOSURE TO BE ARRANGED`,
      qapSl: 'F-10',
      closesWith: 'NCR' as const,
      marks: n.markNo ? [n.markNo.toUpperCase()] : n.lotType === 'ORDER' ? [] : lotMarks(n.lotType, n.lotId),
      detail: n.defect.slice(0, 300),
    }));
}

// ------------------------------------------------------------------ sampling counters

/** Lot each format is counted on. */
export const SAMPLING_LOT: Partial<Record<QaFormKey, QaLotType>> = {
  RM_INCOMING: 'RM_LOT',
  STAGE: 'FAB_LOT',
  GALVANIZING: 'GALV_LOT',
  FINAL: 'CONSIGNMENT',
};

export interface SamplingLot {
  lotType: QaLotType;
  id: number;
  label: string;
  marks: string[];
  pieces: number;
  /** Pieces of the lot that go through a stage (marks whose routing needs it). Missing = all. */
  piecesByStage?: Partial<Record<QaStage, number>>;
  heats: number;
}

export interface SamplingRecord {
  form: string;
  stage: string | null;
  lotType: string;
  lotId: number | null;
  markNo: string | null;
  rows: Row[];
}

export function lotPieces(line: CheckLine, lot: SamplingLot): number {
  if (line.stage && lot.piecesByStage && line.stage in lot.piecesByStage) return lot.piecesByStage[line.stage as QaStage] ?? 0;
  return lot.pieces;
}

export function requiredSamples(line: CheckLine, lot: SamplingLot): number {
  const pieces = lotPieces(line, lot);
  if (pieces <= 0) return 0;
  const n = Math.max(1, line.sampleN ?? 1);
  switch (line.sampling) {
    case 'ALL':
      return pieces;
    case 'PER_LOT':
      return Math.min(n, pieces);
    case 'N_PER_M':
      return Math.min(pieces, Math.ceil(pieces / Math.max(1, line.sampleM ?? 1)) * n);
    case 'PER_HEAT':
      return Math.min(pieces, Math.max(1, lot.heats) * n);
    default:
      return 0;
  }
}

/** Pieces checked for a line on a lot: rows with a reading (a "Pcs checked" column counts as that many). */
export function doneSamples(line: CheckLine, lot: SamplingLot, records: SamplingRecord[]): number {
  const marks = new Set(lot.marks.map((m) => m.toUpperCase()));
  let done = 0;
  for (const r of records) {
    if (r.form !== line.form || (line.stage && r.stage !== line.stage)) continue;
    const onLot = r.lotType === lot.lotType && r.lotId === lot.id;
    const onOrder = r.lotType === 'ORDER';
    if (!onLot && !onOrder) continue;
    for (const row of r.rows) {
      if (onOrder) {
        const m = String(row.markNo ?? r.markNo ?? '').trim().toUpperCase();
        if (!m || !marks.has(m)) continue;
      }
      const has = line.readingKeys.some((k) => (k === 'MEAN' ? coatingMean(row) !== null : num(row[k]) !== null || parsePair(row[k]) !== null));
      if (!has) continue;
      const pcs = num(row.pcs);
      done += pcs && pcs > 0 ? Math.floor(pcs) : 1;
    }
  }
  return done;
}

export interface SamplingStatus {
  code: string;
  label: string;
  lotType: QaLotType;
  lotId: number;
  lotLabel: string;
  required: number;
  done: number;
}

export function samplingStatus(lines: CheckLine[], lots: SamplingLot[], records: SamplingRecord[]): SamplingStatus[] {
  const out: SamplingStatus[] = [];
  for (const line of lines) {
    if (!line.active || line.sampling === 'NONE') continue;
    const lt = SAMPLING_LOT[line.form as QaFormKey];
    if (!lt) continue;
    for (const lot of lots.filter((l) => l.lotType === lt)) {
      const required = requiredSamples(line, lot);
      if (!required) continue;
      out.push({ code: line.code, label: line.label, lotType: lt, lotId: lot.id, lotLabel: lot.label, required, done: doneSamples(line, lot, records) });
    }
  }
  return out;
}

/** Shortfalls as TO BE ARRANGED items. */
export function samplingFlags(status: SamplingStatus[], lines: CheckLine[], lots: SamplingLot[]): QaFlag[] {
  return status
    .filter((s) => s.done < s.required)
    .map((s) => {
      const line = lines.find((l) => l.code === s.code)!;
      const lot = lots.find((l) => l.lotType === s.lotType && l.id === s.lotId);
      return {
        lotType: s.lotType,
        lotId: s.lotId,
        lotLabel: s.lotLabel,
        code: `SAMPLE_${s.code}`,
        label: `SAMPLING ${s.label.toUpperCase()}: ${s.done} OF ${s.required} – TO BE ARRANGED`,
        qapSl: line.qapSl ?? '',
        closesWith: line.form as QaFormKey,
        marks: lot?.marks ?? [],
        detail: `${SAMPLING_LABEL[line.sampling]}${line.sampling === 'N_PER_M' ? ` (${line.sampleN ?? 1} per ${line.sampleM ?? 1})` : line.sampleN && line.sampling !== 'ALL' ? ` (n = ${line.sampleN})` : ''}`,
      };
    });
}

// ------------------------------------------------------------------ first-piece rule

/** Production operation -> QA stage whose first piece must pass before the rest of the batch. */
export const OPERATION_STAGE: Record<string, QaStage | undefined> = {
  CROPPING: 'CUTTING',
  SHEARING: 'CUTTING',
  PUNCHING: 'DRILLING',
  NOTCHING: 'DRILLING',
  BENDING: 'DRILLING',
  DRILLING: 'DRILLING',
  WELDING: 'WELDING',
};

/**
 * First piece of each mark per setup (= mark on one machine) must pass the stage inspection before
 * more than one piece is entered done. `passed`: a passing STAGE record for the mark / stage (machine
 * blank or this machine) without an open / reject NCR, or - for cutting of forming items - the
 * first-off sample verified in the drawing map (verified blank length).
 */
export function firstPieceGate(i: { operation: string; alreadyDone: number; pieces: number; passed: boolean }): { ok: boolean; stage: QaStage | null } {
  const stage = OPERATION_STAGE[i.operation] ?? null;
  if (!stage || i.passed) return { ok: true, stage };
  return { ok: i.alreadyDone + i.pieces <= 1, stage };
}

export interface FirstPieceRecord {
  stage: string | null;
  result: string | null;
  markNo: string | null;
  machine: string | null;
  rowMarks: string[];
  /** The record has an NCR that is open or rejected. */
  badNcr: boolean;
}

export function firstPiecePassed(records: FirstPieceRecord[], stage: string, markNo: string, machineCode: string): boolean {
  const m = markNo.toUpperCase();
  const mc = machineCode.trim().toUpperCase();
  return records.some(
    (r) =>
      r.stage === stage &&
      r.result === 'PASS' &&
      !r.badNcr &&
      (!r.machine?.trim() || r.machine.trim().toUpperCase() === mc) &&
      (r.markNo?.toUpperCase() === m || r.rowMarks.some((x) => x.toUpperCase() === m)),
  );
}

// ------------------------------------------------------------------ 4.1 release per fab lot

export type MarkQty = Map<string, number>;

/**
 * Galvanising OUT challan vs the 4.1 releases per fab lot: for every mark, pieces released (all
 * releases) must cover pieces already sent OUT + this challan. The order-level 4.1 release (existing
 * data) still releases everything.
 */
export function galvReleaseShort(released: MarkQty, sent: MarkQty, challan: MarkQty): { markNo: string; released: number; sent: number; wanted: number }[] {
  const out: { markNo: string; released: number; sent: number; wanted: number }[] = [];
  for (const [mark, wanted] of challan) {
    const r = released.get(mark) ?? 0;
    const s = sent.get(mark) ?? 0;
    if (s + wanted > r) out.push({ markNo: mark, released: r, sent: s, wanted });
  }
  return out;
}

export function sumByMark(lines: { markNo: string; pieces: number }[]): MarkQty {
  const m: MarkQty = new Map();
  for (const l of lines) {
    const k = String(l.markNo ?? '').trim().toUpperCase();
    if (!k || !(l.pieces > 0)) continue;
    m.set(k, (m.get(k) ?? 0) + l.pieces);
  }
  return m;
}
