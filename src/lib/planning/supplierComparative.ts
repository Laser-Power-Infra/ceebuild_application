// Supplier comparative against an RM indent, line by line (Puja status check 28-11-2026, point 13).
// Pure: the quotes are the Costing Master's RM_RATE rows of rate type QUOTE with a supplier
// (Aanchal 25-11, Sanjay Steel 27-11 ...). Each supplier's rate for a line is its latest quote for
// that exact size, else its quote for the section family (channel / angle / flat / rod).
import { familyOf, pickRate, type RateRow } from '@/lib/costing/calc';

export interface SupplierQuote extends RateRow {
  supplier: string;
}

export interface ComparativeLineIn {
  id: number;
  sectionKey: string;
  sectionLabel: string | null;
  barLengthMm: number;
  /** CUSTOM | STANDARD | OVERLENGTH */
  lineType: string;
  bars: number;
  bufferBars: number;
  wtKg: number;
}

export interface ComparativeCell {
  ratePerKg: number | null;
  value: number | null;
  /** SIZE = quote for this exact section, FAMILY = channel / angle / flat quote. */
  basis: 'SIZE' | 'FAMILY' | null;
  quoteDate: string | null;
  /** Why this supplier cannot supply the line (e.g. "6 m bars only"); not compared. */
  excluded: string | null;
  lowest: boolean;
}

export interface ComparativeSupplier {
  key: string;
  name: string;
  /** Latest quote date of this supplier. */
  quoteDate: string;
  standardOnly: boolean;
}

export interface SupplierComparative {
  suppliers: ComparativeSupplier[];
  lines: { line: ComparativeLineIn; cells: ComparativeCell[]; lowestKey: string | null }[];
  totals: { key: string; wtKg: number; value: number; linesQuoted: number }[];
  /** Every line at its lowest quote. */
  best: { value: number; wtKg: number; linesUnquoted: number };
}

/** "AANCHAL ISPAT LIMITED" / "Anchal Ispat" -> "AANCHAL ISPAT"; "SANJAY STEEL CORPORATION" -> "SANJAY STEEL". */
export function supplierKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/[.,()]/g, ' ')
    .replace(/\b(LIMITED|LTD|PVT|PRIVATE|CORPORATION|CORP|CO|COMPANY)\b/g, ' ')
    .replace(/\bANCHAL\b/g, 'AANCHAL')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Suppliers that quote standard 6 m bars only (Ceebuild supplier breakup 27-11-2026: Sanjay Steel
 * supplies standard lengths; all cut lengths go to Aanchal). Their quote is not compared on
 * cut-length (CUSTOM / OVERLENGTH) lines.
 */
export const STANDARD_ONLY_SUPPLIERS = ['SANJAY STEEL'];

const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildSupplierComparative(
  lines: ComparativeLineIn[],
  quotes: SupplierQuote[],
  opts: { date: string; standardOnly?: string[] },
): SupplierComparative {
  const standardOnly = new Set((opts.standardOnly ?? STANDARD_ONLY_SUPPLIERS).map(supplierKey));
  const usable = quotes.filter((q) => q.kind === 'RM_RATE' && q.supplier.trim() && q.effectiveFrom <= opts.date);
  const bySupplier = new Map<string, SupplierQuote[]>();
  for (const q of usable) {
    const k = supplierKey(q.supplier);
    bySupplier.set(k, [...(bySupplier.get(k) ?? []), q]);
  }
  const suppliers: ComparativeSupplier[] = [...bySupplier.entries()]
    .map(([key, qs]) => {
      const latest = [...qs].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : b.id - a.id))[0];
      return { key, name: latest.supplier.trim(), quoteDate: latest.effectiveFrom, standardOnly: standardOnly.has(key) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const outLines = lines.map((line) => {
    const fam = familyOf(line.sectionKey);
    const cells: ComparativeCell[] = suppliers.map((s) => {
      const qs = bySupplier.get(s.key) ?? [];
      if (s.standardOnly && line.lineType !== 'STANDARD') {
        return { ratePerKg: null, value: null, basis: null, quoteDate: null, excluded: '6 m bars only', lowest: false };
      }
      const size = pickRate(qs, 'RM_RATE', line.sectionKey, opts.date, false);
      const hit = size ?? (fam ? pickRate(qs, 'RM_RATE', fam, opts.date, false) : null);
      if (!hit) return { ratePerKg: null, value: null, basis: null, quoteDate: null, excluded: null, lowest: false };
      return { ratePerKg: hit.value, value: r2(hit.value * line.wtKg), basis: size ? 'SIZE' : 'FAMILY', quoteDate: hit.effectiveFrom, excluded: null, lowest: false };
    });
    const rates = cells.filter((c) => c.ratePerKg !== null).map((c) => c.ratePerKg as number);
    const min = rates.length ? Math.min(...rates) : null;
    let lowestKey: string | null = null;
    cells.forEach((c, i) => {
      if (min !== null && c.ratePerKg === min) {
        c.lowest = true;
        lowestKey ??= suppliers[i].key;
      }
    });
    return { line, cells, lowestKey };
  });

  const totals = suppliers.map((s, i) => {
    let wtKg = 0, value = 0, linesQuoted = 0;
    for (const l of outLines) {
      const c = l.cells[i];
      if (c.value === null) continue;
      wtKg += l.line.wtKg;
      value += c.value;
      linesQuoted++;
    }
    return { key: s.key, wtKg: r2(wtKg), value: r2(value), linesQuoted };
  });
  let bestValue = 0, bestWt = 0, unquoted = 0;
  for (const l of outLines) {
    const c = l.cells.find((x) => x.lowest);
    if (!c || c.value === null) {
      unquoted++;
      continue;
    }
    bestValue += c.value;
    bestWt += l.line.wtKg;
  }
  return { suppliers, lines: outLines, totals, best: { value: r2(bestValue), wtKg: r2(bestWt), linesUnquoted: unquoted } };
}
