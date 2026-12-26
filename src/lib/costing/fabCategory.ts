// Fabrication item category (Puja 25-12-2026): fabricated items are of two kinds – DISTRIBUTION (11 / 33 kV and LT
// line material: poles' cross arms, clamps, DTR / DP structures, earthing, fencing …) and SUBSTATION_TX (substation
// structures and transmission line structures: gantries, towers, equipment / bus supports, 66 kV and above). The
// SUBSTATION_TX costing carries Costing Master FAB_EXTRA (Rs/kg, material bringing / handling). Read from the item
// wording + docket project / utility; an Admin can set it by hand (fab_category_source MANUAL), never overwritten.

export type FabCategory = 'DISTRIBUTION' | 'SUBSTATION_TX';

const SUB_TX: RegExp[] = [
  /\bsub[\s-]?stations?\b/i,
  /\bswitch\s*yard\b/i,
  /\bgantr(y|ies)\b/i,
  /\btransmission\b/i,
  /\blattice\b/i,
  /\btowers?\b/i,
  /\b(equipment|bus|isolator|breaker|CT|PT|CVT|LA|wave\s*trap|post\s*insulator)\s*(support|supporting|mounting)?\s*structures?\b/i,
  /\bbeams?\s*(&|and)\s*columns?\b/i,
  /\b(66|110|132|220|400|765)\s*k\.?\s*v\b/i,
  /\bGSS\b/,
  /\bLILO\b/i,
];

/** Category from the wording; null when the text says nothing (treated as DISTRIBUTION by the costing). */
export function classifyFabCategory(...texts: (string | null | undefined)[]): FabCategory {
  const t = texts.filter(Boolean).join(' ');
  return SUB_TX.some((re) => re.test(t)) ? 'SUBSTATION_TX' : 'DISTRIBUTION';
}
