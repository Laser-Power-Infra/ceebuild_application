// Mark-wise dispatch lines (Puja 18-12-2026, UPCL): pure rules, no DB.
// A truck may carry some marks of an item and leave the rest; each line = item -> mark -> pieces on this truck.

export interface MarkBalance {
  /** Pick key: the mark, or "mark · section" when one mark has two sections on the BOM (GI-FLAT 35x6 / 25x6). */
  key: string;
  item: string;
  markNo: string;
  partNo: string | null;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  bomQty: number;
  /** Accepted in inspection (null = no inspection result in the app for the mark). */
  accepted: number | null;
  dispatched: number;
  /** BOM qty − dispatched: the hard limit of a line. */
  balance: number;
  /** Accepted − dispatched (null when not inspected in the app). */
  ready: number | null;
  hold: boolean;
  /** BOM confirmed (validated). A draft BOM's qty may be wrong (units, blanks): over balance is then a warning only. */
  bomConfirmed: boolean;
}

export interface DispatchLineIn {
  markNo?: unknown;
  pieces?: unknown;
}

export interface DispatchLinePlan {
  item: string;
  markNo: string;
  partNo: string | null;
  section: string | null;
  lengthMm: number | null;
  pieces: number;
  unitWtKg: number | null;
  wtKg: number | null;
}

const up = (s: string) => s.trim().toUpperCase();
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Item of a mark: drawing part of "DRG/911" > assembly prefix (4P, LA …) > first words of the description > "Other". */
export function markItem(a: { mark: string; prefix: string | null; description: string | null; itemOfMark: (m: string) => string }): string {
  if (a.mark.includes('/')) return a.itemOfMark(a.mark);
  if (a.prefix) return a.prefix;
  const d = (a.description ?? '').trim();
  return d ? d.split(/\s+/).slice(0, 4).join(' ').slice(0, 60) : 'Other';
}

/** Indian financial year of a date: 2026-27. */
export function fyOf(d: Date): string {
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Checks the typed lines: mark must be on the BOM, whole pieces > 0, one line per mark, not on supply hold,
 * not more than BOM qty − already dispatched (hard). More than accepted − dispatched is a warning only
 * (the inspection may be on paper and not yet in the app).
 */
export function planDispatchLines(input: DispatchLineIn[], marks: MarkBalance[]): { lines: DispatchLinePlan[]; pieces: number; kg: number; warnings: string[]; error: string | null } {
  const by = new Map(marks.map((m) => [up(m.key), m]));
  const seen = new Set<string>();
  const lines: DispatchLinePlan[] = [];
  const warnings: string[] = [];
  const fail = (error: string) => ({ lines: [], pieces: 0, kg: 0, warnings: [], error });
  for (const [i, l] of input.entries()) {
    const markNo = String(l.markNo ?? '').trim();
    const rawPcs = String(l.pieces ?? '').trim();
    if (!markNo && !rawPcs) continue; // empty row
    if (!markNo) return fail(`Line ${i + 1}: choose the mark.`);
    const m = by.get(up(markNo));
    if (!m) return fail(`Mark ${markNo} is not on this order's BOM.`);
    if (seen.has(up(m.key))) return fail(`Mark ${m.key} is entered twice – put all its pieces on one line.`);
    seen.add(up(m.key));
    const pcs = Number(rawPcs);
    if (!Number.isInteger(pcs) || pcs <= 0) return fail(`Mark ${m.markNo}: pieces must be a whole number above 0.`);
    if (m.hold) return fail(`Mark ${m.markNo} is on supply hold (client confirmation pending) – do not load it.`);
    if (pcs > m.balance) {
      const t = `Mark ${m.key}: ${pcs} pcs is more than the balance to dispatch (${m.balance} of BOM ${m.bomQty}; ${m.dispatched} already dispatched)`;
      if (m.bomConfirmed) return fail(`${t}.`);
      warnings.push(`${t} – BOM is still a draft, check its qty`);
    }
    if (m.ready === null) warnings.push(`${m.markNo}: no inspection result in the app`);
    else if (pcs > m.ready) warnings.push(`${m.markNo}: ${pcs} pcs loaded, only ${m.ready} accepted and not yet dispatched`);
    const wtKg = m.unitWtKg !== null ? r3(m.unitWtKg * pcs) : null;
    lines.push({ item: m.item, markNo: m.markNo, partNo: m.partNo, section: m.section, lengthMm: m.lengthMm, pieces: pcs, unitWtKg: m.unitWtKg, wtKg });
  }
  return {
    lines,
    pieces: lines.reduce((t, l) => t + l.pieces, 0),
    kg: r3(lines.reduce((t, l) => t + (l.wtKg ?? 0), 0)),
    warnings,
    error: null,
  };
}
