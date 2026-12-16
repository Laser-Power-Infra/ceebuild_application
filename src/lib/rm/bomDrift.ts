/**
 * Issued indent vs the order's BOM of today (16-12-2026, KESCo N926Y-00023: IND-26-2 was issued on 12-12 and the BOM
 * was corrected on 15-12 – the indent still asked for 26 strips / 5 posts per set against 18 / 8 and no screen said so).
 * A DRAFT made from an older BOM is refused on Issue; an ISSUED one is never changed, so the difference is shown.
 * Pure: pieces of the BOM the indent was planned on against pieces of the latest BOM, by mark + section + cut length.
 */
export interface DriftPiece {
  markNo: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qty: number | null;
  kgPerM: number | null;
}

export interface DriftLine {
  markNo: string;
  kind: 'SHORT' | 'EXCESS' | 'CHANGED';
  /** "ISA40X40X5 × 2800" on each BOM; null = the mark is not on that BOM. */
  was: string | null;
  now: string | null;
  wasPcs: number;
  nowPcs: number;
  /** kg of the latest BOM less kg of the indent's BOM; null = a kg/m or length is missing (never shown as 0). */
  diffKg: number | null;
}

const markId = (s: string | null) => (s ?? '').toUpperCase().replace(/\s+/g, '');
const secId = (s: string | null) => (s ?? '').toUpperCase().replace(/\s+/g, '');

interface Agg { mark: string; sizes: Map<string, number>; pcs: number; kg: number | null }

function byMark(rows: DriftPiece[]): Map<string, Agg> {
  const out = new Map<string, Agg>();
  for (const r of rows) {
    const id = markId(r.markNo);
    if (!id) continue;
    const a: Agg = out.get(id) ?? { mark: r.markNo!.trim(), sizes: new Map(), pcs: 0, kg: 0 };
    const qty = r.qty ?? 0;
    const size = `${secId(r.sectionKey) || '?'} × ${r.lengthMm ?? '?'}`;
    a.sizes.set(size, (a.sizes.get(size) ?? 0) + qty);
    a.pcs += qty;
    const kg = r.lengthMm !== null && r.kgPerM !== null && r.qty !== null ? (r.lengthMm / 1000) * r.kgPerM * r.qty : null;
    a.kg = a.kg === null || kg === null ? null : a.kg + kg;
    out.set(id, a);
  }
  return out;
}

const sizeText = (a: Agg) => [...a.sizes.keys()].sort().join(' + ');
const sizeKey = (a: Agg) => [...a.sizes.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, q]) => `${k}=${q}`).join('|');

export function bomDrift(indentBom: DriftPiece[], latestBom: DriftPiece[]): DriftLine[] {
  const was = byMark(indentBom);
  const now = byMark(latestBom);
  const out: DriftLine[] = [];
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const w = was.get(id);
    const n = now.get(id);
    if (w && n && sizeKey(w) === sizeKey(n)) continue;
    const wasPcs = w?.pcs ?? 0;
    const nowPcs = n?.pcs ?? 0;
    const wKg = w ? w.kg : 0;
    const nKg = n ? n.kg : 0;
    out.push({
      markNo: (n ?? w)!.mark,
      kind: nowPcs > wasPcs ? 'SHORT' : nowPcs < wasPcs ? 'EXCESS' : 'CHANGED',
      was: w ? sizeText(w) : null,
      now: n ? sizeText(n) : null,
      wasPcs,
      nowPcs,
      diffKg: wKg === null || nKg === null ? null : Math.round((nKg - wKg) * 10) / 10,
    });
  }
  return out.sort((a, b) => Math.abs(b.diffKg ?? 0) - Math.abs(a.diffKg ?? 0) || a.markNo.localeCompare(b.markNo, 'en', { numeric: true }));
}
