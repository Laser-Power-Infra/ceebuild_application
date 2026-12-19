// Holes typed on a part drawing whose holes were never captured (Puja 19-12-2026, Lanarsy PO 112: "yha holes dalne ka
// provision bhi doge"). Text as on the hole schedule, comma / semicolon separated:
//   "18@50"            Ø18 hole at 50 mm from end A
//   "18@50 g28"        … gauge 28 mm
//   "18x36@50"         Ø18 × 36 slot at 50 mm (also "18*36", "18×36")
//   "18@50/385/1352"   the same hole at several positions
// Face for all rows from the form ("leg A", "web" …). Pure (tests/holeEntry.test.ts).

export interface EnteredHole {
  kind: 'HOLE' | 'SLOT';
  diaMm: number;
  /** Slot length (SLOT only). */
  slotMm: number | null;
  positionsMm: number[];
  gaugeMm: number | null;
}

export interface HoleEntryResult {
  rows: EnteredHole[];
  errors: string[];
}

const N = '(\\d+(?:\\.\\d+)?)';
const RX = new RegExp(`^${N}\\s*(?:[x×*]\\s*${N})?\\s*@\\s*(${N.slice(1, -1)}(?:\\s*/\\s*${N.slice(1, -1)})*)\\s*(?:g\\s*${N})?$`, 'i');

/** Parse the typed text; every bad part is reported, nothing is guessed. lengthMm = the part's cut length (bounds). */
export function parseHoleEntry(text: string, lengthMm: number | null): HoleEntryResult {
  const out: HoleEntryResult = { rows: [], errors: [] };
  const parts = String(text ?? '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) {
    out.errors.push('No holes entered – e.g. "18x36@50, 18@385 g28, 10@758.5/978.5"');
    return out;
  }
  for (const p of parts) {
    const m = RX.exec(p);
    if (!m) {
      out.errors.push(`"${p}" not understood – write dia@position (18@50), slot as 18x36@50, gauge as g28`);
      continue;
    }
    const dia = Number(m[1]);
    const slot = m[2] ? Number(m[2]) : null;
    const positions = m[3].split('/').map((x) => Number(x.trim()));
    const gauge = m[4] ? Number(m[4]) : null;
    if (!(dia > 0 && dia <= 100)) {
      out.errors.push(`"${p}": dia ${dia} mm out of range`);
      continue;
    }
    if (slot !== null && !(slot > dia)) {
      out.errors.push(`"${p}": slot length must be more than its width`);
      continue;
    }
    const bad = positions.filter((x) => !(x >= 0) || (lengthMm !== null && x > lengthMm));
    if (bad.length) {
      out.errors.push(`"${p}": position ${bad.join(', ')} mm is outside the part (0–${lengthMm ?? '?'} mm)`);
      continue;
    }
    out.rows.push({ kind: slot !== null ? 'SLOT' : 'HOLE', diaMm: dia, slotMm: slot, positionsMm: positions, gaugeMm: gauge });
  }
  return out;
}

/** One line for logs / messages: "Ø18×36 slot @ 50; Ø18 @ 385, 1352 g28". */
export function holeEntryText(rows: EnteredHole[]): string {
  return rows.map((r) => `Ø${r.diaMm}${r.slotMm ? `×${r.slotMm} slot` : ''} @ ${r.positionsMm.join(', ')}${r.gaugeMm !== null ? ` g${r.gaugeMm}` : ''}`).join('; ');
}
