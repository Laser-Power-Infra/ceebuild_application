/**
 * Black kg of pieces sent for galvanising by RM inward BACKWARD MAPPING (Puja 09-12-2026: "the weight auto-calculated
 * based on RM inward backward mapping"). Per mark: the RM receipt lot(s) its pieces were cut from (the cutting entry
 * naming the lot, else the lots of that section allocated to the order) × the ACTUAL kg per metre of that lot
 * (lot weight ÷ (bars × measured length)) × piece length × pieces. No trail = standard kg/m (section master / BOM),
 * the line marked "std (no RM trail)". Pure – tests/galvRmTrail.test.ts.
 */

export interface TrailLot {
  lotId: number;
  /** Receipt no. / invoice for the screen. */
  label: string;
  /** Lot weight kg as received (null = no weight on the lot). */
  wtKg: number | null;
  bars: number;
  measuredLengthMm: number;
  /** Weight of this lot in the mark's mix (bars allocated / pieces cut from it); default 1. */
  share: number;
}

export interface TrailMarkInput {
  orderId: number;
  poNumber: string;
  markNo: string;
  pieces: number;
  /** Piece (cut) length mm. */
  lengthMm: number | null;
  /** Standard kg/m of the section (section master / BOM). */
  stdKgPerM: number | null;
  /** Standard kg per piece (BOM unit weight) – used when there is no length. */
  stdUnitKg: number | null;
  lots: TrailLot[];
}

export type TrailBasis = 'RM_TRAIL' | 'STD' | 'NONE';
export interface TrailMark {
  orderId: number;
  poNumber: string;
  markNo: string;
  pieces: number;
  lengthMm: number | null;
  kgPerM: number | null;
  kg: number | null;
  stdKg: number | null;
  basis: TrailBasis;
  sources: string;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Actual kg/m of a received lot; null when it cannot be worked out. */
export function lotKgPerM(l: Pick<TrailLot, 'wtKg' | 'bars' | 'measuredLengthMm'>): number | null {
  if (l.wtKg === null || !(l.wtKg > 0) || !(l.bars > 0) || !(l.measuredLengthMm > 0)) return null;
  return r3(l.wtKg / (l.bars * (l.measuredLengthMm / 1000)));
}

export function trailMark(m: TrailMarkInput): TrailMark {
  const stdKg = m.lengthMm && m.stdKgPerM ? r3((m.lengthMm / 1000) * m.stdKgPerM * m.pieces) : m.stdUnitKg ? r3(m.stdUnitKg * m.pieces) : null;
  const usable = m.lots.map((l) => ({ l, kgm: lotKgPerM(l) })).filter((x): x is { l: TrailLot; kgm: number } => x.kgm !== null && x.l.share > 0);
  if (usable.length && m.lengthMm) {
    const w = usable.reduce((t, x) => t + x.l.share, 0);
    const kgm = r3(usable.reduce((t, x) => t + x.kgm * x.l.share, 0) / w);
    return {
      orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, pieces: m.pieces, lengthMm: m.lengthMm, kgPerM: kgm,
      kg: r3((m.lengthMm / 1000) * kgm * m.pieces), stdKg, basis: 'RM_TRAIL',
      sources: usable.map((x) => `${x.l.label} (lot #${x.l.lotId}, ${x.kgm} kg/m)`).join(' + '),
    };
  }
  const why = !m.lots.length ? 'no RM trail' : !m.lengthMm ? 'no piece length' : 'RM lot without weight';
  return { orderId: m.orderId, poNumber: m.poNumber, markNo: m.markNo, pieces: m.pieces, lengthMm: m.lengthMm, kgPerM: m.stdKgPerM, kg: stdKg, stdKg, basis: stdKg === null ? 'NONE' : 'STD', sources: stdKg === null ? `no weight (${why}, no standard kg/m)` : `std (${why})` };
}

export interface TrailTotal {
  marks: TrailMark[];
  kg: number | null;
  trailKg: number;
  stdOnlyKg: number;
  marksWithoutWeight: number;
}

export function trailTotal(marks: TrailMarkInput[]): TrailTotal {
  const ms = marks.map(trailMark);
  const missing = ms.filter((m) => m.kg === null).length;
  return {
    marks: ms,
    kg: missing ? null : r3(ms.reduce((t, m) => t + (m.kg ?? 0), 0)),
    trailKg: r3(ms.filter((m) => m.basis === 'RM_TRAIL').reduce((t, m) => t + (m.kg ?? 0), 0)),
    stdOnlyKg: r3(ms.filter((m) => m.basis === 'STD').reduce((t, m) => t + (m.kg ?? 0), 0)),
    marksWithoutWeight: missing,
  };
}

/** Receipt lot ids named in a cutting entry's remark / material source ("… lot #123", "lot 123"). */
export function lotIdsInText(text: string | null | undefined): number[] {
  const out = new Set<number>();
  for (const m of String(text ?? '').matchAll(/\blot\s*#\s*(\d{1,9})\b/gi)) out.add(Number(m[1]));
  return [...out];
}

/** Section keys compare without spaces / case / "X" vs "x". */
export const sameSectionKey = (a: string | null | undefined, b: string | null | undefined) => {
  const n = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, '');
  return !!n(a) && n(a) === n(b);
};
