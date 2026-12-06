// GI master as the galvaniser rate contract (Puja 06-12-2026): per galvaniser + item type + coating spec (IS 86 micron /
// CS 40 micron) the contractual zinc % and labour Rs/kg. Stored as vendor_rate_contracts lines (process GALVANISING,
// item = the GI master item, basis "IS coating · zinc 12 %"), loaded by the Maintenance job GALV_MASTERS. Every
// job-work bill of a galvaniser is checked against it with the GI_CONTRACT_TOL_PCT tolerance (acc_settings, 0 %).
// Pure; tests in tests/giContract.test.ts.

export type GiSpec = 'IS' | 'CS';
export type GiClass = 'PIPE' | 'THIN' | 'STRUCTURAL';

export const GI_PROCESS = 'GALVANISING';
export const GI_ABOVE_LABEL = 'above contract – debit note candidate';

export interface GiLine {
  item: string;
  spec: GiSpec | null;
  zincPct: number | null;
  rate: number;
  effectiveFrom: string;
  validTo: string | null;
}

/** "IS coating · zinc 12 %" – basis text of a GI master contract line. */
export const giBasis = (spec: GiSpec, zincPct: number | null) => `${spec} coating${zincPct !== null ? ` · zinc ${zincPct} %` : ''}`;

export function parseGiBasis(basis: string | null | undefined): { spec: GiSpec | null; zincPct: number | null } {
  const b = String(basis ?? '').toUpperCase();
  const spec: GiSpec | null = /^\s*IS\b|\bIS\s*(?:2629|4759|86)|86\s*MICRON/.test(b) ? 'IS' : /^\s*CS\b|40\s*MICRON/.test(b) ? 'CS' : null;
  const z = b.match(/ZINC\s*([\d.]+)\s*%/);
  return { spec, zincPct: z ? Number(z[1]) : null };
}

/** Item type of a GI master item or of a bill line text: pipe / tube, thin (≤ 3 mm, clamp), else structural. */
export function giClass(text: string | null | undefined): GiClass | null {
  const t = String(text ?? '').toUpperCase();
  if (!t.trim()) return null;
  if (/PIPE|TUBE|\bNB\b/.test(t)) return 'PIPE';
  if (/CLAMP|\b[1-3](?:\.\d+)?\s*MM\b|X\s*[1-3](?:\.\d+)?\b(?!\s*\.?\d)|\bTHIN\b|\bSHEET\b/.test(t)) return 'THIN';
  if (/FLAT|ANGLE|CHANNEL|BEAM|PLATE|ISA|ISMC|ISMB|STRUCT|ROUND|ROD|BOLT/.test(t)) return 'STRUCTURAL';
  return null;
}

/** Coating spec named on a bill line ("CS", "40 micron" / "IS", "86 micron"), else null. */
export function billSpec(text: string | null | undefined): GiSpec | null {
  const t = String(text ?? '').toUpperCase();
  if (/\bCS\b|40\s*MICRON/.test(t)) return 'CS';
  if (/\bIS\b(?!\s*\d{3,})|86\s*MICRON/.test(t)) return 'IS';
  return null;
}

export interface GiPick {
  /** Contract labour Rs/kg the bill is checked against (the highest of the lines that can apply). */
  rate: number;
  lines: GiLine[];
  why: string;
}

/**
 * Contract line(s) of a bill: lines in force on the bill date, of the bill's item type and coating spec when the bill
 * names them. When the bill does not say the item / spec, every line that can apply counts and the bill is checked
 * against the highest of them (a bill above the highest rate is above contract whatever the item).
 */
export function pickGiContract(lines: GiLine[], date: string, text: string | null | undefined): GiPick | null {
  const live = lines.filter((l) => l.effectiveFrom <= date && (!l.validTo || l.validTo >= date) && l.rate > 0);
  if (!live.length) return null;
  // Latest line per item + spec.
  const latest = new Map<string, GiLine>();
  for (const l of [...live].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))) {
    const k = `${l.item.toUpperCase()}|${l.spec ?? ''}`;
    if (!latest.has(k)) latest.set(k, l);
  }
  let cand = [...latest.values()];
  const spec = billSpec(text);
  const cls = giClass(text);
  const why: string[] = [];
  if (spec) {
    const s = cand.filter((l) => l.spec === spec || l.spec === null);
    if (s.length) {
      cand = s;
      why.push(`${spec} coating`);
    }
  }
  if (cls) {
    const c = cand.filter((l) => giClass(l.item) === cls);
    if (c.length) {
      cand = c;
      why.push(`item type ${cls.toLowerCase()}`);
    }
  }
  const rates = [...new Set(cand.map((l) => l.rate))].sort((a, b) => a - b);
  const rate = rates[rates.length - 1];
  const items = cand.map((l) => `${l.item}${l.spec ? ` ${l.spec}` : ''} Rs ${l.rate}`).join(', ');
  return {
    rate,
    lines: cand,
    why: `GI master: ${items}${rates.length > 1 ? ` – item / coating not on the bill, checked against the highest Rs ${rate}` : ''}${why.length ? ` (${why.join(', ')})` : ''}`,
  };
}
