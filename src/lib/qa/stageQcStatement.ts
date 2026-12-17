// Pure helpers for the one-time stage QC statement fix (Puja 16/17-12-2026): see
// src/modules/maintenance/server/stageQcStatement.ts.

export const STAGE_QC_NOTE =
  'Puja Agarwal 16-12-2026: checked at production – made exactly as per drawing / IS, no ± deviation. Recorded by the system on her statement (not measured in the app).';

export const SAMPLE_STATEMENT = 'Sample check: as per drawing, 0 deviation – OK (Puja Agarwal statement 16-12-2026, recorded by the system, not measured)';

const PENDING = 'Sample check not entered – to be arranged';

/** The entry remark with the statement in place of the "to be arranged" text, else added at the end. */
export function withSampleStatement(remarks: string | null | undefined): string {
  const r = String(remarks ?? '').trim();
  const out = r.includes(PENDING) ? r.replace(PENDING, SAMPLE_STATEMENT) : r ? `${r} · ${SAMPLE_STATEMENT}` : SAMPLE_STATEMENT;
  return out.slice(0, 1000);
}

export interface MadeRow {
  orderId: number;
  markNo: string;
  operation: string;
  pieces: number;
  lastDate: Date;
}

export interface QcGap {
  orderId: number;
  markNo: string;
  stage: string;
  pieces: number;
  lastDate: Date;
}

/**
 * Pieces made per order · mark · stage (stage = the operation's label) less the pieces already accepted at a stage
 * inspection of that stage name; only positive gaps.
 */
export function qcGaps(made: MadeRow[], accepted: { orderId: number; markNo: string; stage: string; accepted: number }[], label: (op: string) => string): QcGap[] {
  const acc = new Map<string, number>();
  for (const a of accepted) {
    const k = `${a.orderId}|${a.markNo.toUpperCase()}|${a.stage.toUpperCase()}`;
    acc.set(k, (acc.get(k) ?? 0) + (a.accepted || 0));
  }
  const sum = new Map<string, QcGap>();
  for (const m of made) {
    const stage = label(m.operation);
    const k = `${m.orderId}|${m.markNo.toUpperCase()}|${stage.toUpperCase()}`;
    const g = sum.get(k) ?? { orderId: m.orderId, markNo: m.markNo.toUpperCase(), stage, pieces: 0, lastDate: m.lastDate };
    g.pieces += m.pieces || 0;
    if (m.lastDate > g.lastDate) g.lastDate = m.lastDate;
    sum.set(k, g);
  }
  const out: QcGap[] = [];
  for (const [k, g] of sum) {
    const gap = g.pieces - (acc.get(k) ?? 0);
    if (gap > 0) out.push({ ...g, pieces: gap });
  }
  return out.sort((a, b) => a.orderId - b.orderId || a.markNo.localeCompare(b.markNo) || a.stage.localeCompare(b.stage));
}
