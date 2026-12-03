// QAP checks at the point of work (Puja 01-12-2026: "test parameters are recorded at the receipt and
// production stages against every QAP line"). Pure: which QAP lines a work screen shows (RM inward,
// production / fab lot, galvanising receive) and each line's status on the lot in hand.
import type { QaLotType } from './forms';
import type { LineCounter, QapLineDef } from './qapParams';

export type QapWorkStage = 'RECEIPT' | 'FABRICATION' | 'GALVANIZING';

export const QAP_WORK_STAGE_LABEL: Record<QapWorkStage, string> = {
  RECEIPT: 'Receipt (RM inward)',
  FABRICATION: 'Fabrication (cutting / drilling, fit-up, weld, dimensional)',
  GALVANIZING: 'Galvanizing inspection',
};

type StageLine = Pick<QapLineDef, 'appStage' | 'lotType'>;
const has = (l: StageLine, s: string) => String(l.appStage ?? '').toUpperCase().includes(s);

/**
 * Lines of one work stage:
 * - RECEIPT: lines recorded per RM lot, and receipt-stage lines recorded on the whole order (consumable batches).
 * - FABRICATION: production-stage lines (QAP stages 2–4) recorded per fab lot or on the order (piece / joint / mark).
 * - GALVANIZING: galvanizing-stage lines and every line recorded per galv lot (zinc coating thickness etc.).
 */
export function inWorkStage(line: StageLine, stage: QapWorkStage): boolean {
  const lot = String(line.lotType);
  if (stage === 'RECEIPT') return lot === 'RM_LOT' || (lot === 'ORDER' && has(line, 'RECEIPT'));
  if (stage === 'FABRICATION') return has(line, 'PRODUCTION') && (lot === 'FAB_LOT' || lot === 'ORDER');
  return lot === 'GALV_LOT' || has(line, 'GALVANIZING');
}

export function linesForStage<T extends StageLine>(lines: T[], stage: QapWorkStage): T[] {
  return lines.filter((l) => inWorkStage(l, stage));
}

/** Lot type a work screen's lot is recorded as. */
export const STAGE_LOT_TYPE: Record<QapWorkStage, QaLotType> = { RECEIPT: 'RM_LOT', FABRICATION: 'FAB_LOT', GALVANIZING: 'GALV_LOT' };

export type QapCheckState = 'PENDING' | 'OK' | 'OUT_OF_LIMIT';

export interface StatusEvent {
  sl: string;
  lotType: string;
  lotId: number | null;
  markNo: string | null;
  sampleCount: number;
  status: string;
  voided: boolean;
}

export interface LineStatus {
  state: QapCheckState;
  /** Records counted (pieces) and the required count; required null = no sampling counter. */
  done: number;
  required: number | null;
  failed: number;
  records: number;
}

/**
 * Status of a line on the lot in hand (or the whole order when no lot): out of limit when a live record
 * failed, pending while the sampling counter is short (or nothing is recorded on a line without a
 * counter), else OK. Whole-order records count on a lot when their mark is in the lot.
 */
export function lineStatus(
  line: Pick<QapLineDef, 'sl' | 'lotType'>,
  counters: Pick<LineCounter, 'sl' | 'lotType' | 'lotId' | 'done' | 'required' | 'failed'>[],
  events: StatusEvent[],
  lot: { lotType: QaLotType; id: number; marks?: string[] } | null,
): LineStatus {
  const marks = new Set((lot?.marks ?? []).map((m) => m.toUpperCase()));
  const live = events.filter((e) => e.sl === line.sl && !e.voided);
  const scoped =
    lot && line.lotType === lot.lotType
      ? live.filter((e) => (e.lotType === lot.lotType && e.lotId === lot.id) || (e.lotType === 'ORDER' && !!e.markNo && marks.has(e.markNo.toUpperCase())))
      : live;
  const failed = scoped.filter((e) => e.status === 'FAIL').length;
  const cs = counters.filter((c) => c.sl === line.sl && (!lot || line.lotType !== lot.lotType || (c.lotType === lot.lotType && c.lotId === lot.id)));
  const required = cs.length ? cs.reduce((a, c) => a + c.required, 0) : null;
  const done = cs.length ? cs.reduce((a, c) => a + Math.min(c.done, c.required), 0) : scoped.filter((e) => e.status !== 'FAIL').reduce((a, e) => a + Math.max(1, e.sampleCount), 0);
  const state: QapCheckState = failed ? 'OUT_OF_LIMIT' : required !== null ? (done < required ? 'PENDING' : 'OK') : scoped.length ? 'OK' : 'PENDING';
  return { state, done, required, failed, records: scoped.length };
}

export function stageSummary(statuses: LineStatus[]): Record<QapCheckState, number> {
  const out: Record<QapCheckState, number> = { PENDING: 0, OK: 0, OUT_OF_LIMIT: 0 };
  for (const s of statuses) out[s.state]++;
  return out;
}
