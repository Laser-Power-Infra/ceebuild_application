// GALV ready stock + the 11-12-2026 reuse plan for orders 26 (KESCo N926Y-00023) and 29 (Assam OZ26D08-001) – pure
// rules (tests/galvReuse1112.test.ts); the Maintenance job GALV_REUSE_1112 (src/modules/maintenance/server/
// jobGalvReuse1112.ts) reads / writes the data.
//  - Import: Puja's CSV "Ceebuild_GALV_Ready_Unassigned_Stock_11-12-2026.csv" (Sr No, Mark No, Section, Length, Qty,
//    Location, WEIGHT + "(Claude)" note columns). One cut-piece stock row per sheet row, READY – UNASSIGNED, tagged
//    [GALVANISED] (never re-cut / matched to another mark by the open-stock match), key "GALV-SrNo-<n>" in the note
//    (a re-run never loads a row twice). Mark trimmed, leading comma dropped (",01-01" → "01-01"); location without
//    quotes; weight = the sheet WEIGHT, else standard kg/m × length × qty, else unknown (never invented). No length =
//    MEASURE & WEIGH (on hold until measured – the column needs a length), section not in the master = SECTION TO VERIFY.
//    "CAN BE MAPPED AGAINST" naming NC26Y-00008 / NC26Y-00016 (UPCL) = [KEEP FOR …]: never matched to another order.
//  - Reuse: a source piece gives floor((L + kerf) / (cut + kerf)) pieces of one cut (the last piece may end at the
//    source end – no kerf after it; a piece equal to the source is used as is). Offcut per source piece = L − cuts −
//    kerfs; above OFFCUT_MAX_PCT (2 %) of L = blocked unless the job box names the line in override=… with a reason.
//  - Cutting order Rev 1: pieces on bars in the order given (several marks of one line share bars), kerf per cut + end
//    allowance (plan settings), per-bar limit when Puja gave one ("2 per bar").
import { poNoKey } from '@/lib/orders/poNumber';
import { markKey } from './readyParts';

export const GALV_JOB_TAG = 'GALV_REUSE_1112';
export const GALV_FILE = 'Ceebuild_GALV_Ready_Unassigned_Stock_11-12-2026.csv';
export const GALV_SOURCE = 'GALV sheet – Absolute Parts Details';
export const GALV_STOCK_TEXT = 'READY – UNASSIGNED';
export const GALV_GRADE_TEXT = 'Grade C – physical verification pending (no TC link)';
export const UPCL_POS = ['NC26Y-00008', 'NC26Y-00016'];
export const UPCL_FLAG = 'UPCL – DO NOT USE FOR OTHER ORDERS';
export const MEASURE_FLAG = 'MEASURE & WEIGH';
export const SECTION_FLAG = 'SECTION TO VERIFY';
export const NO_MARK_FLAG = 'NO MARK – identify at count';
export const PAINT_NOTE = 'Paint over galvanising (Puja 11-12-2026)';
export const OLD_CLAMP_CHECK = 'Check existing holes – skip the piece if a hole falls inside the new part';
export const OFFCUT_MAX_PCT = 2;
export const REV1_DATE = '2026-12-11';
export const REV1_TEXT = 'Cutting order Rev 1 dated 11-12-2026';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ CSV

/** RFC 4180 CSV: quoted fields ("" = one quote), commas / new lines inside quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"' && !quoted && f.trim() === '') {
      q = true;
      quoted = true;
      f = '';
    } else if (ch === ',') {
      row.push(f);
      f = '';
      quoted = false;
    } else if (ch === '\n') {
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
      quoted = false;
    } else if (ch !== '\r') f += ch;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows;
}

export interface GalvColumns {
  srNo: number;
  mark: number;
  section: number;
  length: number;
  qty: number;
  location: number;
  weight: number;
  /** "(Claude)" note columns: index + label without "(Claude)". */
  notes: { idx: number; label: string }[];
  /** The "CAN BE MAPPED AGAINST" note column (-1 = none). */
  mapped: number;
}

const isClaude = (h: string) => /\(\s*claude\s*\)/i.test(h);
const plain = (h: string) => h.toUpperCase().replace(/\(\s*CLAUDE\s*\)/g, '').replace(/[^A-Z0-9]/g, '');

/** Columns of the header row; null when the row is not the header (Sr No + Mark + Section + Qty needed). */
export function galvColumns(header: string[]): GalvColumns | null {
  const find = (re: RegExp) => header.findIndex((h) => !isClaude(h) && re.test(plain(h)));
  const c: GalvColumns = {
    srNo: find(/^(SR|SL|S)(NO|NUMBER)$/),
    mark: find(/MARK/),
    section: find(/^(SECTION|SIZE|SECTIONSIZE)/),
    length: find(/^(LENGTH|LEN)/),
    qty: find(/^(QTY|QUANTITY|NOS|PCS)/),
    location: find(/^(LOCATION|LOC)/),
    weight: find(/^(WEIGHT|WT)/),
    notes: header.map((h, idx) => ({ idx, h })).filter((x) => isClaude(x.h)).map((x) => ({ idx: x.idx, label: x.h.replace(/\(\s*claude\s*\)/i, '').trim() || `note ${x.idx + 1}` })),
    mapped: header.findIndex((h) => isClaude(h) && /MAPPEDAGAINST/.test(plain(h))),
  };
  return c.srNo >= 0 && c.mark >= 0 && c.section >= 0 && c.qty >= 0 ? c : null;
}

/** A number as written ("1,445", "1445 mm", "12.5 kg"); blank / not a number = null. */
export function sheetNumber(v: string | null | undefined): number | null {
  const t = String(v ?? '').replace(/["']/g, '').replace(/,/g, '').replace(/\s*(MM|KG|NOS|PCS|M)\.?\s*$/i, '').trim();
  if (!t) return null;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** Mark as written: trimmed, quotes and leading commas dropped (",01-01" → "01-01"); blank = null. */
export function cleanMark(v: string | null | undefined): string | null {
  const t = String(v ?? '').trim().replace(/^["']+|["']+$/g, '').replace(/^[\s,]+/, '').replace(/[\s,]+$/, '').trim();
  return t || null;
}

/** Location without quotes ('"S"' → "S"); blank = null. */
export function cleanLocation(v: string | null | undefined): string | null {
  const t = String(v ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  return t || null;
}

export interface GalvRow {
  /** Line of the file (1-based). */
  line: number;
  srNo: string | null;
  mark: string | null;
  section: string;
  lengthMm: number | null;
  /** Length cell as written (kept when it is not a number). */
  lengthText: string;
  qty: number | null;
  location: string | null;
  weightKg: number | null;
  notes: { label: string; value: string }[];
  mappedAgainst: string;
  blank: boolean;
}

/** Data rows under the header (the first row that reads as the header, within the first 15 rows). */
export function parseGalvCsv(text: string): { rows: GalvRow[]; columns: GalvColumns | null; headerLine: number | null } {
  const all = parseCsv(text);
  let hi = -1;
  let cols: GalvColumns | null = null;
  for (let i = 0; i < Math.min(15, all.length); i++) {
    cols = galvColumns(all[i]);
    if (cols) {
      hi = i;
      break;
    }
  }
  if (!cols) return { rows: [], columns: null, headerLine: null };
  const c = cols;
  const cell = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? '') : '');
  const rows: GalvRow[] = [];
  for (let i = hi + 1; i < all.length; i++) {
    const r = all[i];
    const blank = r.every((x) => !String(x ?? '').trim());
    const sr = cell(r, c.srNo).replace(/["'\s]/g, '').replace(/\.0+$/, '');
    rows.push({
      line: i + 1,
      srNo: sr || null,
      mark: cleanMark(cell(r, c.mark)),
      section: cell(r, c.section).replace(/^["']+|["']+$/g, '').trim(),
      lengthMm: sheetNumber(cell(r, c.length)),
      lengthText: cell(r, c.length).trim(),
      qty: sheetNumber(cell(r, c.qty)),
      location: cleanLocation(cell(r, c.location)),
      weightKg: sheetNumber(cell(r, c.weight)),
      notes: c.notes.map((n) => ({ label: n.label, value: cell(r, n.idx).trim() })).filter((n) => n.value),
      mappedAgainst: cell(r, c.mapped).trim(),
      blank,
    });
  }
  return { rows, columns: c, headerLine: hi + 1 };
}

/** Why a sheet row is not loaded; null = load it. */
export function skipReason(r: GalvRow): string | null {
  if (r.blank) return 'blank row';
  if (!r.srNo) return 'no Sr No (needed as the stock key GALV-SrNo-<n>)';
  if (!r.section) return 'no section';
  if (r.qty === null || r.qty <= 0) return 'no quantity';
  if (!Number.isInteger(r.qty)) return `quantity ${r.qty} is not a whole number`;
  return null;
}

/** The stock key of a sheet row. */
export const galvRef = (srNo: string | number) => `GALV-SrNo-${String(srNo).trim()}`;
/** How the key is written in the note (delimited, so GALV-SrNo-37 never finds GALV-SrNo-375). */
export const galvRefToken = (srNo: string | number) => `| ${galvRef(srNo)} |`;

/** UPCL POs named in "CAN BE MAPPED AGAINST" (NC26Y-00008 / NC26Y-00016, any spelling of separators). */
export function upclPosOf(text: string | null | undefined): string[] {
  const k = String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return UPCL_POS.filter((p) => k.includes(poNoKey(p)));
}

/** "[KEEP FOR NC26Y-00008 / NC26Y-00016]" – the only orders a cut-piece row may go to. */
export const keepForTag = (pos: string[]) => `[KEEP FOR ${pos.join(' / ')}]`;

/** PO keys of a row's [KEEP FOR …] tag; empty = any order. */
export function keepForOf(note: string | null | undefined): string[] {
  const m = /\[KEEP FOR ([^\]]+)\]/i.exec(String(note ?? ''));
  if (!m) return [];
  return m[1]
    .split(/[\/,;]+/)
    .map((x) => poNoKey(x))
    .filter(Boolean);
}

/** True when a row kept for some orders may go to this PO. */
export const keepForOk = (keep: string[] | null | undefined, poNumber: string) => !keep?.length || keep.includes(poNoKey(poNumber));

/** Flags of a loaded row. */
export function rowFlags(r: GalvRow, o: { sectionKnown: boolean }): string[] {
  const f: string[] = [];
  if (r.lengthMm === null || r.lengthMm <= 0) f.push(MEASURE_FLAG);
  if (!o.sectionKnown) f.push(SECTION_FLAG);
  if (upclPosOf(r.mappedAgainst).length) f.push(UPCL_FLAG);
  if (!r.mark) f.push(NO_MARK_FLAG);
  return f;
}

/** Weight: the sheet WEIGHT, else standard kg/m × length × qty, else unknown (never invented). */
export function rowWeight(r: Pick<GalvRow, 'weightKg' | 'lengthMm' | 'qty'>, kgPerM: number | null): { kg: number | null; basis: string } {
  if (r.weightKg !== null && r.weightKg > 0) return { kg: r3(r.weightKg), basis: 'sheet WEIGHT' };
  if (r.lengthMm && r.lengthMm > 0 && kgPerM && kgPerM > 0 && r.qty) return { kg: r3((kgPerM * r.lengthMm * r.qty) / 1000), basis: 'standard kg/m × length × qty' };
  return { kg: null, basis: r.lengthMm ? 'not known – section kg/m not in the master (weigh)' : 'not known – measure & weigh' };
}

/** Remarks = the non-empty "(Claude)" columns, "label: value" joined. */
export const rowRemarks = (r: GalvRow) => r.notes.map((n) => `${n.label}: ${n.value}`).join(' · ');

/** Note of the stock row: tags first (hold reason last before the first "|"), then the key and the facts. */
export function stockNote(r: GalvRow, o: { flags: string[]; kg: number | null; kgBasis: string; upcl: string[] }): string {
  const tags = ['[GALVANISED]', ...(o.upcl.length ? [keepForTag(o.upcl)] : []), ...(r.lengthMm && r.lengthMm > 0 ? [] : [`[ON HOLD] ${MEASURE_FLAG} – length not on the GALV sheet${r.lengthText ? ` ("${r.lengthText}")` : ''}`])];
  const rem = rowRemarks(r);
  return [
    `${GALV_STOCK_TEXT} ${tags.join(' ')}`,
    `source ${GALV_SOURCE}`,
    galvRef(r.srNo ?? ''),
    'finish Galvanised',
    `weight ${o.kg === null ? '–' : `${o.kg} kg`} (${o.kgBasis})`,
    GALV_GRADE_TEXT,
    o.flags.length ? `flags: ${o.flags.join(', ')}` : null,
    rem ? `remarks: ${rem}` : null,
    GALV_JOB_TAG,
  ]
    .filter(Boolean)
    .join(' | ');
}

// ------------------------------------------------------------------ sections

/**
 * Same section? SAME = one key; SHORT = a sheet short form without the type ("75X6") against a full key with the same
 * figures (FLAT75X6 or ISA75X75X6) – taken as that section, flagged to verify; null = different.
 */
export function sectionMatch(a: string | null | undefined, b: string | null | undefined): 'SAME' | 'SHORT' | null {
  const x = String(a ?? '').toUpperCase();
  const y = String(b ?? '').toUpperCase();
  if (!x || !y) return null;
  if (x === y) return 'SAME';
  const short = (k: string) => /^(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(k);
  const full = (k: string): [string, string] | null => {
    const f = /^FLAT(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(k);
    if (f) return [f[1], f[2]];
    const a2 = /^ISA(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(k);
    return a2 && a2[1] === a2[2] ? [a2[1], a2[3]] : null;
  };
  const sx = short(x);
  const sy = short(y);
  const fx = full(x);
  const fy = full(y);
  if (sx && fy && sx[1] === fy[0] && sx[2] === fy[1]) return 'SHORT';
  if (sy && fx && sy[1] === fx[0] && sy[2] === fx[1]) return 'SHORT';
  return null;
}

// ------------------------------------------------------------------ reuse geometry

/** Pieces of one cut from a source piece: floor((L + kerf) / (cut + kerf)) – equal length = 1 (as is), shorter = 0. */
export function piecesPerSource(sourceMm: number, cutMm: number, kerfMm: number): number {
  if (!(sourceMm > 0) || !(cutMm > 0) || cutMm > sourceMm) return 0;
  return Math.floor((sourceMm + kerfMm) / (cutMm + kerfMm));
}

/** Brief's formula floor(L / (cut + kerf)) (reported next to ours when they differ). */
export const piecesBriefFormula = (sourceMm: number, cutMm: number, kerfMm: number) => (cutMm > 0 ? Math.floor(sourceMm / (cutMm + kerfMm)) : 0);

export interface SourceCut {
  fits: boolean;
  /** Pieces + kerfs (mm). */
  usedMm: number;
  /** Left over per source piece (mm); 0 when the last piece ends at the source end. */
  offcutMm: number;
  offcutPct: number;
  /** Saw cuts on the piece. */
  cuts: number;
  asIs: boolean;
}

/**
 * Cuts of one source piece: the pieces + a kerf between them; when length is left after the last piece one more cut
 * separates it (offcut = L − pieces − n × kerf, never below 0). One piece equal to the source = as is (no cut).
 */
export function sourceCut(sourceMm: number, cuts: number[], kerfMm: number): SourceCut {
  const n = cuts.length;
  const sum = cuts.reduce((a, c) => a + c, 0);
  if (!n) return { fits: true, usedMm: 0, offcutMm: sourceMm, offcutPct: sourceMm > 0 ? 100 : 0, cuts: 0, asIs: false };
  const tight = sum + (n - 1) * kerfMm;
  if (tight > sourceMm) return { fits: false, usedMm: tight, offcutMm: 0, offcutPct: 0, cuts: n - 1, asIs: false };
  if (tight === sourceMm) return { fits: true, usedMm: tight, offcutMm: 0, offcutPct: 0, cuts: n - 1, asIs: n === 1 };
  const off = Math.max(0, sourceMm - sum - n * kerfMm);
  return { fits: true, usedMm: sourceMm - off, offcutMm: off, offcutPct: r2((off / sourceMm) * 100), cuts: n, asIs: false };
}

/** Offcut above the limit (2 % of the source length). */
export const offcutBlocked = (pct: number, maxPct = OFFCUT_MAX_PCT) => pct > maxPct;

/** override=GALV-SrNo-346 APP-FCH-2 (spaces, "|" or "+" between refs; JSON array too); reason needed with it. */
export function parseOverride(input: Record<string, unknown> | null | undefined): { refs: Set<string>; reason: string | null; error: string | null } {
  const raw = input?.override;
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/[\s|+]+/);
  const refs = new Set(list.map((x) => x.trim().toUpperCase()).filter(Boolean));
  const reason = String(input?.reason ?? '').trim() || null;
  if (refs.size && !reason) return { refs: new Set(), reason: null, error: 'override needs reason=<why> – nothing overridden' };
  return { refs, reason, error: null };
}

/** Line refs an override token can name: the source ref, the line key, the target mark(s). */
export const overrideHit = (refs: Set<string>, names: string[]) => names.some((n) => refs.has(String(n).trim().toUpperCase()));

/** Pieces Puja keeps out of every reuse (11-12-2026): FL 75x6 × 1350 (M2), 2800 / 2680 posts, long 50x6 angle 2200–3240. */
export function keptOut(sectionKey: string | null | undefined, lengthMm: number | null | undefined): string | null {
  const k = String(sectionKey ?? '').toUpperCase();
  const L = Number(lengthMm ?? 0);
  if (k === 'FLAT75X6' && L === 1350) return 'FL 75x6 × 1350 – kept for M2 (Puja 11-12-2026)';
  if (L === 2800 || L === 2680) return `${L} mm post piece – not for reuse (Puja 11-12-2026)`;
  if ((k === 'ISA50X50X6' || k === '50X6') && L >= 2200 && L <= 3240) return `long 50x6 angle piece ${L} mm – not for reuse (Puja 11-12-2026)`;
  return null;
}

// ------------------------------------------------------------------ Puja's brief 11-12-2026 (verified in the dry run)

export type BriefOrder = 'KESCO' | 'ASSAM';
export const BRIEF_ORDERS: Record<BriefOrder, { id: number; po: string; key: string; label: string; galvanisedNote: string | null }> = {
  KESCO: { id: 26, po: 'N926Y-00023', key: 'N926Y00023', label: 'KESCo', galvanisedNote: PAINT_NOTE },
  ASSAM: { id: 29, po: 'OZ26D08-001', key: 'OZ26D08001', label: 'Assam', galvanisedNote: null },
};

export interface ReuseCut {
  mark: string;
  /** Puja's cut length; null = the BOM length of the mark. */
  cutMm: number | null;
  /** Pieces of the mark per source piece. */
  per: number;
}

export interface ReuseBrief {
  /** Line ref (overrides, payload): the source ref for GALV rows, APP-<mark> for app stock, else a key. */
  ref: string;
  order: BriefOrder;
  /** GALV = sheet row (Sr No); APP = the app's own cut-piece stock (section + length + old marks); BARS = already assigned. */
  kind: 'GALV' | 'APP' | 'BARS';
  srNo?: number;
  section: string;
  sourceMm: number;
  /** Source pieces Puja named; 'ALL' = every free piece of the row. */
  sourcePcs: number | 'ALL';
  oldMarks: string[];
  cuts: ReuseCut[];
  modification?: string;
  oldClamp?: boolean;
  /** Not allocated: HOLD with this reason. */
  hold?: string;
}

export const REUSE_BRIEF: ReuseBrief[] = [
  { ref: 'GALV-SrNo-375', order: 'KESCO', kind: 'GALV', srNo: 375, section: 'FL 50x6', sourceMm: 1445, sourcePcs: 92, oldMarks: [], cuts: [{ mark: 'FH-1', cutMm: 130, per: 10 }, { mark: 'FLP-2', cutMm: 100, per: 1 }] },
  { ref: 'GALV-SrNo-365', order: 'KESCO', kind: 'GALV', srNo: 365, section: 'FL 50x6', sourceMm: 1630, sourcePcs: 1, oldMarks: [], cuts: [{ mark: 'FH-1', cutMm: 130, per: 12 }, { mark: 'FLP-1', cutMm: 20, per: 1 }] },
  { ref: 'APP-FCH-1', order: 'KESCO', kind: 'APP', section: 'FLAT 50X6', sourceMm: 3000, sourcePcs: 2, oldMarks: ['1-FCH-1', '3-FCH-1'], cuts: [{ mark: 'FCH-1', cutMm: null, per: 1 }] },
  { ref: 'APP-FCH-2', order: 'KESCO', kind: 'APP', section: 'FLAT 50X6', sourceMm: 2000, sourcePcs: 2, oldMarks: ['1-FCH-2', '3-FCH-2'], cuts: [{ mark: 'FCH-2', cutMm: 1940, per: 1 }], modification: 'trim to 1940' },
  { ref: 'APP-FLP-1', order: 'KESCO', kind: 'APP', section: 'FLAT 50X6', sourceMm: 20, sourcePcs: 2, oldMarks: ['FLP-1'], cuts: [{ mark: 'FLP-1', cutMm: 20, per: 1 }] },
  { ref: 'BARS-FCV-1', order: 'KESCO', kind: 'BARS', section: 'Flat 40x5', sourceMm: 6000, sourcePcs: 10, oldMarks: [], cuts: [{ mark: 'FCV-1', cutMm: 2350, per: 2 }] },
  { ref: 'GALV-SrNo-99', order: 'ASSAM', kind: 'GALV', srNo: 99, section: 'FL 50x6', sourceMm: 150, sourcePcs: 7, oldMarks: ['82-PTCT-7'], cuts: [{ mark: 'L1 KIT-1', cutMm: 150, per: 1 }], oldClamp: true },
  { ref: 'GALV-SrNo-346', order: 'ASSAM', kind: 'GALV', srNo: 346, section: 'FL 50x6', sourceMm: 305, sourcePcs: 13, oldMarks: ['STP-SC-1'], cuts: [{ mark: 'L1 KIT-1', cutMm: 150, per: 2 }], oldClamp: true },
  { ref: 'GALV-SrNo-330', order: 'ASSAM', kind: 'GALV', srNo: 330, section: 'FL 50x6', sourceMm: 421, sourcePcs: 7, oldMarks: ['SC-9B'], cuts: [{ mark: 'L1 KIT-2', cutMm: 50, per: 8 }], oldClamp: true },
  { ref: 'GALV-SrNo-16', order: 'ASSAM', kind: 'GALV', srNo: 16, section: '75X6', sourceMm: 2340, sourcePcs: 1, oldMarks: ['108 A3'], cuts: [{ mark: 'A3', cutMm: null, per: 1 }] },
  { ref: 'GALV-SrNo-349', order: 'ASSAM', kind: 'GALV', srNo: 349, section: '75X6', sourceMm: 2370, sourcePcs: 'ALL', oldMarks: ['T2-10'], cuts: [{ mark: 'A3', cutMm: 2340, per: 1 }], modification: 're-cut to 2340' },
  { ref: 'GALV-SrNo-351', order: 'ASSAM', kind: 'GALV', srNo: 351, section: '75X6', sourceMm: 2370, sourcePcs: 'ALL', oldMarks: ['T2-11'], cuts: [{ mark: 'A3', cutMm: 2340, per: 1 }], modification: 're-cut to 2340' },
  { ref: 'GALV-SrNo-358', order: 'ASSAM', kind: 'GALV', srNo: 358, section: '75X6', sourceMm: 2370, sourcePcs: 'ALL', oldMarks: ['TP2-106'], cuts: [{ mark: 'A3', cutMm: 2340, per: 1 }], modification: 're-cut to 2340' },
  { ref: 'GALV-SrNo-18', order: 'ASSAM', kind: 'GALV', srNo: 18, section: '75X6', sourceMm: 2324, sourcePcs: 'ALL', oldMarks: ['108A3'], cuts: [{ mark: 'A3', cutMm: null, per: 1 }], hold: 'drawing check – 16 mm short' },
  { ref: 'GALV-SrNo-60', order: 'ASSAM', kind: 'GALV', srNo: 60, section: '75X6', sourceMm: 2324, sourcePcs: 'ALL', oldMarks: ['65A1'], cuts: [{ mark: 'A1', cutMm: null, per: 1 }], hold: 'drawing check – 16 mm short' },
  { ref: 'GALV-SrNo-17', order: 'ASSAM', kind: 'GALV', srNo: 17, section: 'FL 75x6', sourceMm: 1870, sourcePcs: 10, oldMarks: ['108-B2'], cuts: [{ mark: 'B2', cutMm: null, per: 1 }] },
];

export interface CutBrief {
  ref: string;
  order: BriefOrder;
  /** Lines with the same group share one bar source (KESCo FH-1 / FLP-2 / FLP-1 on the 154-bar lot). */
  group: string;
  marks: { mark: string; pcs: number }[];
  /** Section as Puja wrote it; null = the BOM section of the mark. */
  section: string | null;
  /** Bar length; null = the length of the bars allocated to the order (lot). */
  barMm: number | null;
  bars: number;
  /** Pieces per bar Puja gave ("2 per bar"); null = as many as fit. */
  perBar: number | null;
  source: string;
  /** Receipt no. of the lot Puja named. */
  receiptNo?: string;
  /** Held unless the old OZ26826-003 G-1 jobs on these bars are complete. */
  condition?: 'OZ_G1_DONE';
}

export const CUT_BRIEF: CutBrief[] = [
  { ref: 'K-FH-1', order: 'KESCO', group: 'K-FL50X6', marks: [{ mark: 'FH-1', pcs: 276 }], section: 'FL 50x6', barMm: null, bars: 7, perBar: null, source: '154-bar FL 50x6 lot' },
  { ref: 'K-FLP-2', order: 'KESCO', group: 'K-FL50X6', marks: [{ mark: 'FLP-2', pcs: 210 }], section: 'FL 50x6', barMm: null, bars: 4, perBar: null, source: '154-bar FL 50x6 lot' },
  { ref: 'K-FLP-1', order: 'KESCO', group: 'K-FL50X6', marks: [{ mark: 'FLP-1', pcs: 299 }], section: 'FL 50x6', barMm: null, bars: 2, perBar: null, source: '154-bar FL 50x6 lot' },
  { ref: 'K-FCV-1', order: 'KESCO', group: 'K-FL40X5', marks: [{ mark: 'FCV-1', pcs: 20 }], section: 'Flat 40x5', barMm: 6000, bars: 10, perBar: 2, source: '10 FL 40x5 × 6000 bars already assigned to the order' },
  { ref: 'A-A123', order: 'ASSAM', group: 'A-ISA75-5000', marks: [{ mark: 'A1', pcs: 13 }, { mark: 'A2', pcs: 13 }, { mark: 'A3', pcs: 54 }], section: 'Angle 75x75x6', barMm: 5000, bars: 40, perBar: 2, source: 'ISA 75 × 5000 lot RCV-261205-191833', receiptNo: 'RCV-261205-191833' },
  { ref: 'A-B2', order: 'ASSAM', group: 'A-B2-5700', marks: [{ mark: 'B2', pcs: 57 }], section: 'FL 75x6', barMm: 5700, bars: 19, perBar: null, source: 'FL 75x6 × 5700' },
  { ref: 'A-B3', order: 'ASSAM', group: 'A-B3-5900', marks: [{ mark: 'B3', pcs: 27 }], section: null, barMm: 5900, bars: 9, perBar: null, source: '5900 bars' },
  { ref: 'A-G1KIT2', order: 'ASSAM', group: 'A-G1KIT2-5500', marks: [{ mark: 'G-1 KIT-2', pcs: 27 }], section: null, barMm: 5500, bars: 9, perBar: null, source: '5500 bars' },
  { ref: 'A-G1', order: 'ASSAM', group: 'A-G1-6000', marks: [{ mark: 'G-1', pcs: 99 }], section: null, barMm: 6000, bars: 17, perBar: null, source: '6000 bars', condition: 'OZ_G1_DONE' },
];

/** Marks of a brief line with their key (for matching BOM marks written with / without spaces / hyphens). */
export const briefMarkKeys = (marks: string[]) => marks.map((m) => markKey(m));

// ------------------------------------------------------------------ bars of a cutting line

export interface BarPiece {
  key: string;
  mark: string;
  lengthMm: number;
  pcs: number;
}

export interface BarPattern {
  cuts: { key: string; mark: string; lengthMm: number }[];
  bars: number;
  scrapMm: number;
  scrapPct: number;
}

/**
 * Pieces on bars in the order given (marks share bars), each bar until the next piece no longer fits (pieces + a kerf
 * between them + end allowance ≤ bar) or the per-bar limit is reached; at most `maxBars` bars (null = as many as
 * needed). Scrap per bar = bar − pieces − a kerf per piece − end allowance (the app's card convention). Same bars are
 * grouped into one pattern.
 */
export function barPatterns(barMm: number, pieces: BarPiece[], o: { kerfMm: number; endAllowanceMm: number; perBar?: number | null; maxBars?: number | null }): { patterns: BarPattern[]; barsUsed: number; placed: Map<string, number>; unplaced: number } {
  const seq: { key: string; mark: string; lengthMm: number }[] = [];
  for (const p of pieces) for (let i = 0; i < p.pcs; i++) seq.push({ key: p.key, mark: p.mark, lengthMm: p.lengthMm });
  const bars: { key: string; mark: string; lengthMm: number }[][] = [];
  let cur: { key: string; mark: string; lengthMm: number }[] = [];
  let sum = 0;
  let unplaced = 0;
  const limit = o.maxBars === null || o.maxBars === undefined ? Infinity : o.maxBars;
  for (let i = 0; i < seq.length; i++) {
    const s = seq[i];
    // A piece longer than the bar never fits.
    if (s.lengthMm + o.endAllowanceMm > barMm) {
      unplaced++;
      continue;
    }
    // n pieces on the bar + this one: n kerfs between them + end allowance (the last piece may end at the bar end).
    const fits = (!o.perBar || cur.length < o.perBar) && sum + s.lengthMm + cur.length * o.kerfMm + o.endAllowanceMm <= barMm;
    if (!fits && cur.length) {
      bars.push(cur);
      cur = [];
      sum = 0;
    }
    if (!cur.length && bars.length >= limit) {
      unplaced += seq.length - i;
      break;
    }
    cur.push(s);
    sum += s.lengthMm;
  }
  if (cur.length) bars.push(cur);
  const placed = new Map<string, number>();
  const pats = new Map<string, BarPattern>();
  for (const b of bars) {
    for (const c of b) placed.set(c.key, (placed.get(c.key) ?? 0) + 1);
    const sum = b.reduce((a, c) => a + c.lengthMm, 0);
    const scrapMm = Math.max(0, barMm - sum - b.length * o.kerfMm - o.endAllowanceMm);
    const sig = b.map((c) => `${c.key}:${c.lengthMm}`).join(',');
    const p = pats.get(sig);
    if (p) p.bars++;
    else pats.set(sig, { cuts: b, bars: 1, scrapMm, scrapPct: barMm > 0 ? r2((scrapMm / barMm) * 100) : 0 });
  }
  return { patterns: [...pats.values()], barsUsed: bars.length, placed, unplaced };
}

// ------------------------------------------------------------------ one reuse line checked against the data

export interface ReuseLineIn {
  brief: ReuseBrief;
  /** Length of the source row found (null = not found). */
  sourceMm: number | null;
  /** Free source pieces (row pcs − pieces held by pending requests); null = source not found. */
  available: number | null;
  /** Why the source is not usable (not found, skipped on import, held …); null = found. */
  sourceProblem?: string | null;
  /** BOM lengths of each mark (mark key → lengths; empty / missing = mark not on the BOM). */
  bomMm: Map<string, number[]>;
  /** Open qty per mark key (BOM − cut − on cards − allocated); null = BOM qty not set. */
  open: Map<string, number | null>;
  kerfMm: number;
  /** The job box names this line in override=… : the reason; null = no override. */
  override: string | null;
  /** Source kept out of reuse by Puja (keptOut) or for UPCL only. */
  keptOut?: string | null;
  /** Section note (sheet short form taken as the BOM section …). */
  sectionNote?: string | null;
  galvanised: boolean;
  /** Order note on every galvanised piece (order 26: paint over galvanising). */
  orderNote?: string | null;
}

export interface ReuseLineOut {
  status: 'PROPOSED' | 'BLOCKED' | 'HOLD' | 'ASSIGNED';
  /** Source pieces taken. */
  sourcePcs: number;
  marks: { mark: string; cutMm: number; per: number; pcs: number }[];
  offcutMm: number;
  offcutPct: number;
  asIs: boolean;
  /** Notes carried on the allocation / rework item (checks, modification, paint note). */
  checks: string[];
  /** Puja's figure vs the data. */
  mismatches: string[];
  why: string | null;
}

/** Checks one brief line against the data (source row, BOM, open qty, 2 % offcut rule). Never forces a figure. */
export function planReuseLine(i: ReuseLineIn): ReuseLineOut {
  const b = i.brief;
  const mismatches: string[] = [];
  const checks: string[] = [];
  if (b.oldClamp) checks.push(OLD_CLAMP_CHECK);
  if (b.modification) checks.push(`Modification: ${b.modification}`);
  if (i.galvanised && i.orderNote) checks.push(i.orderNote);
  if (i.sectionNote) checks.push(i.sectionNote);
  const out = (status: ReuseLineOut['status'], why: string | null, extra: Partial<ReuseLineOut> = {}): ReuseLineOut => ({ status, sourcePcs: 0, marks: [], offcutMm: 0, offcutPct: 0, asIs: false, checks, mismatches, why, ...extra });
  const L = i.sourceMm ?? b.sourceMm;
  if (i.sourceMm !== null && i.sourceMm !== b.sourceMm) mismatches.push(`source length ${i.sourceMm} mm in the data, ${b.sourceMm} mm in the brief`);
  // Cut length per mark: the BOM length (the BOM wins; Puja's figure is checked against it).
  const marks: { mark: string; cutMm: number; per: number }[] = [];
  for (const c of b.cuts) {
    const lens = i.bomMm.get(markKey(c.mark)) ?? [];
    if (!lens.length) return out(b.hold ? 'HOLD' : 'BLOCKED', b.hold ?? `mark ${c.mark} not on the order's BOM`);
    const bom = c.cutMm !== null && lens.includes(c.cutMm) ? c.cutMm : lens[0];
    if (c.cutMm !== null && c.cutMm !== bom) mismatches.push(`${c.mark}: brief ${c.cutMm} mm, BOM ${bom} mm – BOM length used`);
    marks.push({ mark: c.mark, cutMm: bom, per: c.per });
  }
  const cutList = marks.flatMap((m) => Array.from({ length: m.per }, () => m.cutMm));
  const geo = sourceCut(L, cutList, i.kerfMm);
  const base = { offcutMm: geo.offcutMm, offcutPct: geo.offcutPct, asIs: geo.asIs };
  if (b.hold) {
    const short = marks.filter((m) => m.cutMm > L).map((m) => `${m.mark} BOM ${m.cutMm} mm, piece ${L} mm (${m.cutMm - L} mm short)`);
    return out('HOLD', `${b.hold}${short.length ? ` – ${short.join('; ')}` : ''}`, base);
  }
  if (b.kind === 'BARS') {
    const n = typeof b.sourcePcs === 'number' ? b.sourcePcs : 0;
    checks.push(`offcut ${geo.offcutMm} mm per bar (${geo.offcutPct} %) back to the offcut store – bars already the order's, not a reuse allocation`);
    return out('ASSIGNED', null, { ...base, sourcePcs: n, marks: marks.map((m) => ({ ...m, pcs: m.per * n })) });
  }
  if (i.sourceProblem || i.available === null || i.sourceMm === null) return out('BLOCKED', i.sourceProblem || 'source row not found', base);
  if (i.keptOut) return out('BLOCKED', i.keptOut, base);
  if (!geo.fits) {
    const need = cutList.reduce((a, c) => a + c, 0) + (cutList.length - 1) * i.kerfMm;
    return out('BLOCKED', `does not fit: ${marks.map((m) => `${m.per} × ${m.cutMm}`).join(' + ')} + kerf = ${need} mm > piece ${L} mm`, base);
  }
  if (b.cuts.length === 1) {
    const m = marks[0];
    const fit = piecesPerSource(L, m.cutMm, i.kerfMm);
    const brief = piecesBriefFormula(L, m.cutMm, i.kerfMm);
    if (fit > m.per) checks.push(`${fit - m.per} more ${m.mark} would fit per piece (${fit})`);
    if (brief < m.per) mismatches.push(`brief formula floor(${L} / (${m.cutMm} + ${i.kerfMm})) = ${brief} per piece; ${m.per} fit because the last piece ends at the piece end (no kerf after it)`);
  }
  if (offcutBlocked(geo.offcutPct) && !i.override) return out('BLOCKED', `offcut ${geo.offcutMm} mm per piece = ${geo.offcutPct} % > ${OFFCUT_MAX_PCT} % of ${L} mm – blocked (override=${b.ref} with a reason to allow)`, base);
  if (offcutBlocked(geo.offcutPct) && i.override) checks.push(`offcut ${geo.offcutPct} % > ${OFFCUT_MAX_PCT} % – allowed by override: ${i.override}`);
  const wanted = b.sourcePcs === 'ALL' ? i.available : b.sourcePcs;
  let src = Math.min(wanted, i.available);
  if (i.available < wanted) mismatches.push(`only ${i.available} free source pc(s), brief ${wanted}`);
  for (const m of marks) {
    const open = i.open.get(markKey(m.mark));
    if (open === null || open === undefined) return out('BLOCKED', `BOM quantity of ${m.mark} not set – nothing allocated`, base);
    const cap = Math.floor(Math.max(0, open) / m.per);
    if (cap < src) {
      mismatches.push(`${m.mark}: open qty ${Math.max(0, open)} – ${cap} source pc(s) of ${src} usable`);
      src = cap;
    }
  }
  if (src <= 0) return out('BLOCKED', mismatches.length ? `nothing to allocate – ${mismatches[mismatches.length - 1]}` : 'nothing to allocate', base);
  return out('PROPOSED', null, { ...base, sourcePcs: src, marks: marks.map((m) => ({ ...m, pcs: m.per * src })) });
}
