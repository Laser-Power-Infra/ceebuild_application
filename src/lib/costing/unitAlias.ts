// Units as typed on enquiries ("Mtr", "RMT", "Kg.", "Nos") and the kg-per-metre of plain flats / strips,
// so a draft price quoted before per kg can be shown per metre (CEE-000540, 30-11-2026). Pure (tested).

const ALIASES: [RegExp, string][] = [
  [/^(KG|KGS|KILO(GRAM)?S?)$/, 'KG'],
  [/^(MT|MTS|TON|TONS|TONNE|TONNES)$/, 'MT'],
  [/^(M|MTR|MTRS|RM|RMT|R\.?M\.?T?|METRE|METRES|METER|METERS|RUNNING\s*METRE)$/, 'M'],
  [/^(NO|NOS|NUMBERS?|PCS?|PIECES?|EA|EACH)$/, 'NOS'],
  [/^(SET|SETS)$/, 'SET'],
];

/** "Mtr" -> "M", "Kg." -> "KG", "RMT" -> "M". Null for blanks and for numbers typed into a unit field. */
export function normUnit(u: string | null | undefined): string | null {
  const s = String(u ?? '').trim().toUpperCase().replace(/\.$/, '').trim();
  if (!s || /^[\d.,\s]+$/.test(s)) return null;
  for (const [re, v] of ALIASES) if (re.test(s)) return v;
  return s;
}

/** Steel density 7.85 kg/dm3: a flat / strip W x T mm weighs W * T * 0.00785 kg per metre (black). */
export function flatKgPerMetre(key: string | null | undefined): number | null {
  const m = String(key ?? '').match(/\|(FLAT|STRIP)\|(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)(?:$|\|)/);
  if (!m) return null;
  const w = Number(m[2]);
  const t = Number(m[3]);
  if (!(w > 0 && t > 0)) return null;
  return Math.round(w * t * 0.00785 * 10000) / 10000;
}

/**
 * Convert a rate between units for the same item: per KG <-> per MT always; per KG <-> per M when the
 * kg per metre is known. Null when no conversion exists.
 */
export function convertRate(rate: number, from: string, to: string, kgPerM: number | null): number | null {
  if (from === to) return rate;
  const perKg = from === 'KG' ? rate : from === 'MT' ? rate / 1000 : from === 'M' && kgPerM ? rate / kgPerM : null;
  if (perKg === null) return null;
  const out = to === 'KG' ? perKg : to === 'MT' ? perKg * 1000 : to === 'M' && kgPerM ? perKg * kgPerM : null;
  return out === null ? null : Math.round(out * 100) / 100;
}
