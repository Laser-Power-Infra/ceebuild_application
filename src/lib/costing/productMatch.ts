// Same-product match of docket item names (Puja 03-12-2026, auto repeat BOM). Pure.

const STOP = new Set(['FOR', 'THE', 'OF', 'WITH', 'AND', 'TO', 'IN', 'ON', 'AS', 'PER', 'NO', 'NOS', 'SET', 'SETS', 'TYPE', 'ITEM', 'SUPPLY', 'AN']);

/** Significant words of an item name: brackets (codes, BOM / drawing refs) dropped, upper case. */
export function productWords(name: string | null | undefined): Set<string> {
  const s = String(name ?? '')
    .toUpperCase()
    .replace(/\([^)]*\)?/g, ' ')
    // Trailing reference after a spaced dash: "… for DTR (BOM …) – POs OZ26826-001/002/003".
    .replace(/\s[–—-]\s.*$/, ' ')
    .replace(/G\.\s*I\./g, 'GI')
    .replace(/[^A-Z0-9]+/g, ' ');
  // Code-like tokens (PO / item codes with 4+ digits) are references, not the product.
  return new Set(s.split(' ').filter((w) => w.length >= 2 && !STOP.has(w) && !/\d{4,}/.test(w) && !/^POS?$/.test(w)));
}

/** Same product: at least 3 significant words each and (nearly) the same word set (Jaccard >= 0.85). */
export function sameProduct(a: string | null | undefined, b: string | null | undefined): boolean {
  const A = productWords(a);
  const B = productWords(b);
  if (A.size < 3 || B.size < 3) return false;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both) >= 0.85;
}

export const unitFamily = (u: string | null | undefined) => {
  const t = String(u ?? '').trim().toUpperCase().replace(/\.$/, '');
  if (/^SETS?$/.test(t)) return 'SET';
  if (/^(NO|NOS|PCS?|EACH|EA)$/.test(t)) return 'NO';
  return t;
};

