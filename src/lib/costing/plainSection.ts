// Plain section supply (Puja 02-12-2026, CEE-000541): an enquiry line that is just a rolled section sold by
// length or weight ("GI Flat 65X12 mm", "MS Angle 50x50x6", "ISMC 100") needs no drawing – its BOM is
// 1 m of that section, made automatically when the BOM page opens. Pure (tested).
import { sectionKey } from '@/lib/bom/parse';
import { normUnit } from './unitAlias';

// Words that mean a fabricated item, not a plain section.
const FABRICATED =
  /\b(STRUCTURES?|BRACKETS?|CLAMPS?|ASSEMBL|FABRICAT|FRAMES?|TOWERS?|POLES?|CROSS\s*ARMS?|V[\s-]*CROSS|BASE\s*PLATE|STAY|EYE\s*BOLT|BOLTS?|NUTS?|WASHERS?|GANTRY|FENCING|ENCLOSURE|DRAWING|PANEL|SUPPORT|PLATFORM|LADDER|BOX|SET\b|SETS\b|KIT)/;

const PATTERNS: { re: RegExp; build: (m: RegExpMatchArray) => string }[] = [
  // Flats / strips: Flat 65x12, FL 50 X 6, Strip 25x3.
  { re: /\b(?:FLAT|FLT|FL|STRIP)\s*(?:OF\s+)?(?:SIZE\s*:?\s*)?(\d+(?:\.\d+)?)\s*(?:MM)?\s*[X×*]\s*(\d+(?:\.\d+)?)/, build: (m) => `FLAT ${m[1]}x${m[2]}` },
  // Size written first: "38 x 3 mm GI earthing strip", "50x6 MS Flat" (CEE-000549, Puja 23-12-2026). Two figures
  // only (an angle's third figure is never taken as a flat), up to three words before FLAT / STRIP.
  {
    re: /(?<![\d.]\s*[X×*]\s*)\b(\d+(?:\.\d+)?)\s*(?:MM)?\s*[X×*]\s*(\d+(?:\.\d+)?)\s*(?:MM)?(?!\s*[X×*\d])\s+(?:[A-Z.\-]+\s+){0,3}(?:FLATS?|STRIPS?)\b/,
    build: (m) => `FLAT ${m[1]}x${m[2]}`,
  },
  // Angles: Angle / ISA / L 50x50x6.
  { re: /\b(?:ANGLE|ISA|L)\s*(?:OF\s+)?(?:SIZE\s*:?\s*)?(\d+)\s*(?:MM)?\s*[X×*]\s*(\d+)\s*(?:MM)?\s*[X×*]\s*(\d+(?:\.\d+)?)/, build: (m) => `ISA ${m[1]}x${m[2]}x${m[3]}` },
  // Channels: ISMC 100, Channel 100x50.
  { re: /\b(?:ISMC|CHANNEL|MC)\s*(\d+)(?:\s*[X×*]\s*(\d+))?/, build: (m) => `ISMC ${m[1]}${m[2] ? `x${m[2]}` : ''}` },
  // Round bars: RB 16, Round bar 16 mm.
  { re: /\b(?:RB|ROUND\s*BAR|ROD)\s*(\d+(?:\.\d+)?)/, build: (m) => `RB ${m[1]}` },
];

export interface PlainSection {
  /** Section as written on the BOM line, e.g. "FLAT 65x12". */
  section: string;
  /** Normalised key, e.g. FLAT65X12. */
  key: string;
}

/**
 * The plain section an enquiry line asks for, or null when the line is a fabricated item, the unit is not a
 * length / weight (m, kg, MT), or no section can be read.
 */
export function plainSectionOf(name: string | null | undefined, uom: string | null | undefined): PlainSection | null {
  const unit = normUnit(uom);
  if (unit !== 'M' && unit !== 'KG' && unit !== 'MT') return null;
  const text = String(name ?? '').toUpperCase();
  if (!text.trim() || FABRICATED.test(text)) return null;
  for (const p of PATTERNS) {
    const m = text.match(p.re);
    if (!m) continue;
    const section = p.build(m);
    const key = sectionKey(section);
    if (key) return { section, key };
  }
  return null;
}
