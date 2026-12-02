// "TO BE ARRANGED" flags (Puja 01-12-2026, mail 4 msgs 3-4). Pure.
//
// - A steel lot without a traceable mill TC is NOT blocked: it can be issued to production and shows
//   "NABL TEST TO BE ARRANGED" (on the lot, on every card using it, on the order) until the NABL
//   report (QAP 1.2) is uploaded against the lot. There is no QUARANTINE status.
// - Other missing tests / records (incoming inspection, bought-out, stage / DPT, Preece / stripping
//   per galv lot, final inspection, calibration F-09) work the same way: flagged, never blocking.
// - Only hold points 4.1 (galvanising OUT) and 7.1 (dispatch) block (src/modules/qap/server/guard.ts).
// - An inspection call / offer cannot be raised while a flag is open on a lot that holds any of the
//   call's marks, or on the order itself (blockingFlagsForCall).
import type { QaFormKey, QaLotType } from './forms';
import { calibrationStatus } from './forms';

export interface QaFlag {
  lotType: QaLotType;
  lotId: number | null;
  lotLabel: string;
  code: string;
  label: string;
  qapSl: string;
  /** Record that closes the flag. */
  closesWith: QaFormKey | 'INSTRUMENT' | 'NCR' | 'QAP_LINE';
  /** Marks made from / contained in the lot (upper case). Empty for order-level flags. */
  marks: string[];
  detail?: string;
}

export interface FlagLot {
  id: number;
  label: string;
  marks: string[];
}

export interface FlagRecord {
  form: string;
  lotType: string;
  lotId: number | null;
  stage: string | null;
  markNo: string | null;
  hasFile: boolean;
  result: string | null;
}

export interface FlagInput {
  /** Record flags (incoming, stage, galv, final, F-09) apply to orders with a QAP. TC / NABL always. */
  hasQap: boolean;
  rmLots: (FlagLot & { hasTc: boolean })[];
  stockLots: FlagLot[];
  fabLots: FlagLot[];
  galvLots: FlagLot[];
  consignments: FlagLot[];
  hasBoughtOuts: boolean;
  records: FlagRecord[];
  instruments: { instrumentNo: string; active: boolean; dueDate: string | null; hasCert: boolean }[];
  today: string;
}

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/** A record closes a flag when it is not FAIL and has its file where the format needs one. */
function closes(r: FlagRecord, forms: string[], needFile: boolean) {
  return forms.includes(r.form) && r.result !== 'FAIL' && (!needFile || r.hasFile);
}

function onLot(records: FlagRecord[], lotType: QaLotType, lotId: number) {
  return records.filter((r) => r.lotType === lotType && r.lotId === lotId);
}

/** Records against the whole order that cover one of the lot's marks (no mark = whole order). */
function onOrderFor(records: FlagRecord[], marks: string[]) {
  const set = new Set(marks.map(up));
  return records.filter((r) => r.lotType === 'ORDER' && (!r.markNo || set.has(up(r.markNo))));
}

export const NABL_FLAG = 'NABL TEST TO BE ARRANGED';

/** The NABL flag of one steel lot (also used on stock / receipt screens and job cards). */
export function nablOpen(hasTc: boolean, lotRecords: FlagRecord[]): boolean {
  if (hasTc) return false;
  return !lotRecords.some((r) => closes(r, ['MILL_TC', 'NABL_REPORT'], true));
}

export function computeFlags(i: FlagInput): QaFlag[] {
  const out: QaFlag[] = [];
  const recs = i.records;

  for (const l of i.rmLots) {
    const mine = onLot(recs, 'RM_LOT', l.id);
    if (nablOpen(l.hasTc, mine)) {
      out.push({ lotType: 'RM_LOT', lotId: l.id, lotLabel: l.label, code: 'NABL', label: NABL_FLAG, qapSl: '1.2', closesWith: 'NABL_REPORT', marks: l.marks, detail: 'No traceable mill TC on the receipt' });
    }
    if (i.hasQap && !mine.some((r) => closes(r, ['RM_INCOMING'], false))) {
      out.push({ lotType: 'RM_LOT', lotId: l.id, lotLabel: l.label, code: 'RM_INCOMING', label: 'INCOMING INSPECTION RECORD TO BE ARRANGED', qapSl: '1.3', closesWith: 'RM_INCOMING', marks: l.marks });
    }
  }
  for (const l of i.stockLots) {
    const mine = onLot(recs, 'STOCK', l.id);
    if (nablOpen(false, mine)) {
      out.push({ lotType: 'STOCK', lotId: l.id, lotLabel: l.label, code: 'NABL', label: NABL_FLAG, qapSl: '1.2', closesWith: 'NABL_REPORT', marks: l.marks, detail: 'Store stock / offcut: no mill TC on record' });
    }
  }
  if (!i.hasQap) return out;

  if (i.hasBoughtOuts && !recs.some((r) => r.lotType === 'ORDER' && closes(r, ['BOUGHT_OUT'], false))) {
    out.push({ lotType: 'ORDER', lotId: null, lotLabel: 'Bought-out items', code: 'BOUGHT_OUT', label: 'BOUGHT-OUT INSPECTION RECORD TO BE ARRANGED', qapSl: '1.6', closesWith: 'BOUGHT_OUT', marks: [] });
  }
  for (const l of i.fabLots) {
    const pool = [...onLot(recs, 'FAB_LOT', l.id), ...onOrderFor(recs, l.marks)].filter((r) => r.form === 'STAGE');
    if (!pool.some((r) => r.stage !== 'DPT' && closes(r, ['STAGE'], false))) {
      out.push({ lotType: 'FAB_LOT', lotId: l.id, lotLabel: l.label, code: 'STAGE', label: 'PROCESS INSPECTION RECORD TO BE ARRANGED', qapSl: '2.3', closesWith: 'STAGE', marks: l.marks });
    }
    if (!pool.some((r) => r.stage === 'DPT' && closes(r, ['STAGE'], false))) {
      out.push({ lotType: 'FAB_LOT', lotId: l.id, lotLabel: l.label, code: 'DPT', label: 'DPT RECORD TO BE ARRANGED', qapSl: '3.3', closesWith: 'STAGE', marks: l.marks });
    }
  }
  for (const l of i.galvLots) {
    if (!onLot(recs, 'GALV_LOT', l.id).some((r) => closes(r, ['GALVANIZING'], true))) {
      out.push({ lotType: 'GALV_LOT', lotId: l.id, lotLabel: l.label, code: 'GALV', label: 'PREECE / STRIPPING TEST TO BE ARRANGED', qapSl: '5.4–5.6', closesWith: 'GALVANIZING', marks: l.marks, detail: 'Coating thickness + NABL Preece and stripping report for the GI lot' });
    }
  }
  for (const l of i.consignments) {
    const pool = [...onLot(recs, 'CONSIGNMENT', l.id), ...recs.filter((r) => r.lotType === 'ORDER')];
    if (!pool.some((r) => closes(r, ['FINAL'], false))) {
      out.push({ lotType: 'CONSIGNMENT', lotId: l.id, lotLabel: l.label, code: 'FINAL', label: 'FINAL INSPECTION RECORD TO BE ARRANGED', qapSl: '7.1', closesWith: 'FINAL', marks: l.marks });
    }
  }
  const active = i.instruments.filter((x) => x.active);
  const bad = active.filter((x) => ['OVERDUE', 'NO_CERT'].includes(calibrationStatus(x, i.today)));
  if (!active.length || bad.length) {
    out.push({
      lotType: 'ORDER',
      lotId: null,
      lotLabel: 'Instruments (F-09)',
      code: 'CALIBRATION',
      label: 'CALIBRATION F-09 TO BE ARRANGED',
      qapSl: '8',
      closesWith: 'INSTRUMENT',
      marks: [],
      detail: active.length ? `Overdue / no certificate: ${bad.map((x) => x.instrumentNo).join(', ')}` : 'No instrument in the calibration register',
    });
  }
  return out;
}

/** Flags that stop an inspection call for these marks: order-level ones and lots holding a called mark. */
export function blockingFlagsForCall(flags: QaFlag[], callMarks: string[]): QaFlag[] {
  const set = new Set(callMarks.map(up));
  // An order-level flag without marks blocks every call; one bound to marks (e.g. an NCR on a mark) only those.
  return flags.filter((f) => f.lotType !== 'CONSIGNMENT' && ((f.lotType === 'ORDER' && !f.marks.length) || f.marks.some((m) => set.has(up(m)))));
}

/** Lot-wise grouping for the compliance view / inspection call screen. */
export function groupByLot(flags: QaFlag[]): { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }[] {
  const m = new Map<string, { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }>();
  for (const f of flags) {
    const key = `${f.lotType}:${f.lotId ?? f.lotLabel}`;
    if (!m.has(key)) m.set(key, { key, lotType: f.lotType, lotId: f.lotId, lotLabel: f.lotLabel, flags: [] });
    m.get(key)!.flags.push(f);
  }
  return [...m.values()];
}
