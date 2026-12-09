// OZ26826-003 M1 / M2 short supply (Puja 09-12-2026, Maintenance job ORDER9_M1M2_0912): pure helpers – pieces per bar
// with the saw kerf, the open short-supply quantity after the pieces already cut, the split of a card's pieces over the
// marks, and the small text input of the job (cutting date / pcs per mark / short qty override). Tests in
// tests/m1m2Short.test.ts.

/** n pieces of `pieceMm` from one `barMm` bar: every piece takes one cut (kerf per cut, conservative). */
export function barFit(barMm: number, pieceMm: number, n: number, kerfMm: number): { fits: boolean; usedMm: number; leftMm: number } {
  const usedMm = n * pieceMm + n * Math.max(0, kerfMm);
  return { fits: n > 0 && pieceMm > 0 && usedMm <= barMm, usedMm, leftMm: barMm - usedMm };
}

/** Most pieces of `pieceMm` one bar gives (kerf per cut). */
export function piecesPerBar(barMm: number, pieceMm: number, kerfMm: number): number {
  if (!(barMm > 0) || !(pieceMm > 0)) return 0;
  return Math.floor(barMm / (pieceMm + Math.max(0, kerfMm)));
}

/** Still to make of a short supply: short qty less the pieces already cut (never below 0). */
export const openShort = (shortQty: number, cutQty: number) => Math.max(0, Math.floor(shortQty) - Math.max(0, Math.floor(cutQty)));

/**
 * Pieces a card can give (`capacity`) over the marks in proportion to their open quantity (largest remainder, ties in
 * the given order), never more than a mark's open quantity. Returns pieces per mark (same order).
 */
export function splitByOpen(capacity: number, marks: { mark: string; open: number }[]): { mark: string; pcs: number }[] {
  const cap = Math.max(0, Math.floor(capacity));
  const open = marks.map((m) => Math.max(0, Math.floor(m.open)));
  const total = open.reduce((a, b) => a + b, 0);
  if (!total || !cap) return marks.map((m) => ({ mark: m.mark, pcs: 0 }));
  if (cap >= total) return marks.map((m, i) => ({ mark: m.mark, pcs: open[i] }));
  const exact = open.map((o) => (o * cap) / total);
  const pcs = exact.map(Math.floor);
  let left = cap - pcs.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (pcs[i] < open[i]) {
      pcs[i] += 1;
      left -= 1;
    }
  }
  return marks.map((m, i) => ({ mark: m.mark, pcs: pcs[i] }));
}

export interface M1M2Input {
  /** Cutting date (yyyy-mm-dd) of the pieces cut on the card – required for a cutting entry. */
  date: string | null;
  shift: string | null;
  operator: string | null;
  labourBy: 'INHOUSE' | 'CONTRACTOR' | null;
  /** Pieces cut per mark on the card (cutting entries). */
  pcs: Record<string, number>;
  /** Short-supply quantity per mark, when Puja corrects the recorded figure. */
  short: Record<string, number>;
  errors: string[];
}

/**
 * The job's input box: "date=2026-12-09; M1=20; M2=8; shift=A; operator=Raju; labour=inhouse; M1short=225; M2short=90"
 * (any order, ";" or "," or new lines between; keys case-insensitive). Empty = no inputs. Nothing is guessed: a value
 * that cannot be read is an error and the job refuses to apply.
 */
export function parseM1M2Input(text: string | null | undefined, marks: readonly string[] = ['M1', 'M2'], today?: string): M1M2Input {
  const out: M1M2Input = { date: null, shift: null, operator: null, labourBy: null, pcs: {}, short: {}, errors: [] };
  const known = new Set(marks.map((m) => m.toUpperCase()));
  for (const part of String(text ?? '').split(/[;,\n]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^([^=:]+)\s*[=:]\s*(.*)$/.exec(p);
    if (!m) {
      out.errors.push(`"${p}" – write key=value`);
      continue;
    }
    const key = m[1].trim().toUpperCase().replace(/\s+/g, '');
    const val = m[2].trim();
    const int = () => {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0) {
        out.errors.push(`${m[1].trim()}: "${val}" is not a whole number`);
        return null;
      }
      return n;
    };
    if (key === 'DATE' || key === 'CUTDATE' || key === 'CUTTINGDATE') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(Date.parse(val))) out.errors.push(`date: "${val}" – use yyyy-mm-dd`);
      else if (today && val > today) out.errors.push(`date ${val} is in the future`);
      else out.date = val;
    } else if (key === 'SHIFT') {
      const s = val.toUpperCase();
      if (!['A', 'B', 'C'].includes(s)) out.errors.push(`shift: "${val}" – A, B or C`);
      else out.shift = s;
    } else if (key === 'OPERATOR') out.operator = val.slice(0, 100) || null;
    else if (key === 'LABOUR' || key === 'LABOURBY') {
      const v = val.toUpperCase().replace(/[\s-]+/g, '');
      if (v !== 'INHOUSE' && v !== 'CONTRACTOR') out.errors.push(`labour: "${val}" – inhouse or contractor`);
      else out.labourBy = v;
    } else if (key.endsWith('SHORT') && known.has(key.slice(0, -5))) {
      const n = int();
      if (n !== null) out.short[key.slice(0, -5)] = n;
    } else if (known.has(key)) {
      const n = int();
      if (n !== null) out.pcs[key] = n;
    } else out.errors.push(`unknown input "${m[1].trim()}"`);
  }
  if (Object.values(out.pcs).some((n) => n > 0) && !out.date) out.errors.push('cutting pieces given without the cutting date (date=yyyy-mm-dd)');
  return out;
}
