// RM supply conditions (Satya Nayak, 01-12-2026 "Important instructions regarding raw material
// procurement and dispatch"): printed on every supplier copy of an indent / PO and checked at the
// RM receipt. Approved sources / makes per section or material come from the vendor master.
// Pure: no I/O.

export const SUPPLY_CONDITIONS: string[] = [
  'Approved sources: material only from the approved sources / makes listed against each section (else standard makes as per IS 2062).',
  'Raw material test certificate (TC): a valid mill TC must come with every lot of material, without exception.',
  'Loading and bundling: when 2–3 different sections are loaded in one vehicle, each section must be segregated and bundled so it can be identified, inspected and counted at unloading.',
  'Flat sections: bundled and loaded on wooden supports / spacers with enough clearance for the Hydra crane lifting belt to pass underneath.',
];

export interface ApprovedSource {
  material: string;
  makes: string;
  active?: boolean;
}

/** Upper-case letters / digits only ("ISA 50x50x5" -> "ISA50X50X5"). */
const norm = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const FAMILY: [RegExp, string[]][] = [
  [/^(ISA|ANGLE|L)\d/, ['ISA', 'ANGLE']],
  [/^(ISMC|MC|CHANNEL)/, ['ISMC', 'CHANNEL']],
  [/^(ISMB|MB|BEAM|ISJB|ISLB)/, ['ISMB', 'BEAM']],
  [/^(FLAT|FL)\d/, ['FLAT']],
  [/^(PLATE|PL|CHEQ)/, ['PLATE']],
  [/^(PIPE|NB|\d+NB)/, ['PIPE']],
  [/^(RD|ROUND|RB)\d/, ['ROUND']],
  [/^(SQ|SQUARE)\d/, ['SQUARE']],
];

/** Section families a section belongs to (used to match an approved-source entry like "FLAT"). */
export function familiesOf(section: string): string[] {
  const n = norm(section);
  const out = new Set<string>();
  for (const [re, fams] of FAMILY) if (re.test(n)) fams.forEach((f) => out.add(f));
  if (/^\d+X\d+$/.test(n)) out.add('FLAT');
  if (/NB/.test(n)) out.add('PIPE');
  return [...out];
}

/**
 * Approved makes for a section: entries whose material is the section itself, its family
 * (ISA / ISMC / FLAT / PLATE / PIPE …) or ALL. Inactive entries are ignored. Empty = none listed.
 */
export function makesFor(section: string, entries: ApprovedSource[]): string[] {
  const n = norm(section);
  const fams = new Set(familiesOf(section));
  const out: string[] = [];
  for (const e of entries) {
    if (e.active === false) continue;
    const m = norm(e.material);
    if (!m) continue;
    if (m === 'ALL' || m === n || fams.has(m) || (m.length >= 3 && n.startsWith(m))) {
      for (const mk of String(e.makes).split(/[,;/]+/).map((x) => x.trim()).filter(Boolean)) if (!out.includes(mk)) out.push(mk);
    }
  }
  return out;
}

/** Text printed in the "Approved make" column of a supplier copy. */
export function makeText(section: string, entries: ApprovedSource[]): string {
  const m = makesFor(section, entries);
  return m.length ? m.join(', ') : 'Standard makes as per IS 2062 (mill TC)';
}
