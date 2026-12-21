// GMD physical stock match for Ceebuild bought-out items (Puja 21-12-2026: "ye gmd k stock m check kr skte ho" /
// "enquiry to quotation wala"). Pure: which words of a bought-out line must all appear in a GMD PhysicalStock row.

const KIND_WORDS = ['BOLT', 'NUT', 'WASHER', 'SCREW', 'STUD', 'MESH', 'CHAIN', 'HINGE', 'PADLOCK', 'LOCK', 'GASKET', 'PIPE', 'FLANGE'];

/** Search words for one bought-out item: its kind (BOLT, MESH …) + its sizes (M10, 35, 50X50 …). Empty = no search. */
export function stockSearchWords(item: string): string[] {
  const up = item.toUpperCase().replace(/[×*]/g, 'X');
  const kinds = KIND_WORDS.filter((w) => new RegExp(`\\b${w}S?\\b`).test(up));
  if (!kinds.length) return [];
  const sizes = new Set<string>();
  for (const m of up.matchAll(/\bM(\d{1,2})\s*X\s*(\d{1,3})\b/g)) {
    sizes.add(`M${m[1]}`);
    sizes.add(m[2]);
  }
  for (const m of up.matchAll(/\bM(\d{1,2})\b/g)) sizes.add(`M${m[1]}`);
  for (const m of up.matchAll(/\b(\d{2,3})\s*X\s*(\d{2,3})\b/g)) if (!/^M/.test(m[0])) sizes.add(`${m[1]}X${m[2]}`);
  const stainless = /\bSS\b|STAINLESS/.test(up) ? ['SS'] : [];
  return [kinds[0], ...sizes, ...stainless];
}

/** Does a GMD stock row's text carry every search word? (spaces / × ignored for size words). */
export function stockRowMatches(rowText: string, words: string[]): boolean {
  if (!words.length) return false;
  const t = ` ${rowText.toUpperCase().replace(/[×*]/g, 'X').replace(/\s*X\s*/g, 'X')} `;
  return words.every((w) => (/^\d+$/.test(w) ? new RegExp(`(^|[^0-9])${w}([^0-9]|$)`).test(t) : t.includes(w)));
}
