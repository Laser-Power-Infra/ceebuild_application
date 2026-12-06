// Vendor master clean-up (Puja 06-12-2026, fix list item 20): what is missing per vendor (mobile / WhatsApp / GSTIN)
// and which vendors look like the same firm (merge candidates, e.g. "ARIHANT ENGG. & GALVANIZING WORKS" and
// "ARIHANTH"). Candidates are suggestions only – a merge always needs the Admin's click after a preview.
// Pure; tests in tests/vendorMerge.test.ts.

export interface GapVendor {
  mobile: string | null;
  whatsapp: string | null;
  gstNo: string | null;
}
export type VendorGap = 'mobile' | 'WhatsApp' | 'GSTIN';

/** Missing contact / tax fields of a vendor, in the order the team fills them. */
export function vendorGaps(v: GapVendor): VendorGap[] {
  const blank = (s: string | null | undefined) => !String(s ?? '').replace(/[\s\-–.]/g, '');
  const out: VendorGap[] = [];
  if (blank(v.mobile)) out.push('mobile');
  if (blank(v.whatsapp)) out.push('WhatsApp');
  if (blank(v.gstNo)) out.push('GSTIN');
  return out;
}

/** Words that do not tell two firms apart (legal form, trade words). */
const NOISE = new Set([
  'MS', 'M', 'S', 'THE', 'AND', 'PVT', 'PRIVATE', 'LTD', 'LIMITED', 'LLP', 'CO', 'COMPANY', 'CORP', 'CORPORATION', 'INC',
  'ENGG', 'ENGINEERING', 'ENGINEERS', 'ENGINEER', 'WORKS', 'WORK', 'WORKSHOP', 'INDUSTRIES', 'INDUSTRY', 'IND', 'ENTERPRISE', 'ENTERPRISES',
  'GALVANIZING', 'GALVANISING', 'GALVANIZERS', 'GALVANISERS', 'GALVANIZER', 'GALVANISER', 'GALVA', 'GALV', 'GI', 'STEEL', 'STEELS',
  'TRADERS', 'TRADING', 'SUPPLIERS', 'SUPPLIER', 'SUPPLY', 'UNIT', 'AGENCY', 'AGENCIES', 'SONS', 'BROTHERS', 'BROS', 'INDIA', 'FABRICATORS', 'FABRICATION',
]);

const COMMON_FIRST = new Set(['SHREE', 'SHRI', 'SREE', 'SRI', 'NEW', 'JAI', 'JAY', 'MAA', 'OM', 'BHARAT', 'NATIONAL', 'EASTERN', 'BENGAL', 'KOLKATA']);

/** Significant name words: upper case, punctuation dropped, legal form / trade words removed. */
export function nameCore(name: string): string[] {
  return String(name ?? '')
    .toUpperCase()
    .replace(/M\/S\.?/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !NOISE.has(w));
}

/** Levenshtein distance (small strings only). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export interface MergeVendor extends GapVendor {
  id: number;
  name: string;
  vendorCode: string | null;
}
export interface MergeCandidate {
  a: number;
  b: number;
  why: string;
  /** Suggested record to keep: the one with more of mobile / WhatsApp / GSTIN, else the older code. */
  keepId: number;
}

const gstKey = (g: string | null) => String(g ?? '').toUpperCase().replace(/\s/g, '');

/**
 * Pairs that look like one firm: same GSTIN, or the same first significant word allowing one letter
 * (ARIHANT / ARIHANTH, min 5 letters) with no other significant word that contradicts. Suggestions only.
 */
export function mergeCandidates(vendors: MergeVendor[], skipPairs: Set<string> = new Set()): MergeCandidate[] {
  const out: MergeCandidate[] = [];
  const pairKey = (x: number, y: number) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const score = (v: MergeVendor) => 3 - vendorGaps(v).length;
  for (let i = 0; i < vendors.length; i++) {
    for (let j = i + 1; j < vendors.length; j++) {
      const a = vendors[i];
      const b = vendors[j];
      if (skipPairs.has(pairKey(a.id, b.id))) continue;
      let why: string | null = null;
      const ga = gstKey(a.gstNo);
      if (ga.length === 15 && ga === gstKey(b.gstNo)) why = `same GSTIN ${ga}`;
      if (!why) {
        const ca = nameCore(a.name);
        const cb = nameCore(b.name);
        if (ca.length && cb.length) {
          const [fa, fb] = [ca[0], cb[0]];
          // A common first word ("SHREE", "NEW") alone never makes two firms one.
          if (COMMON_FIRST.has(fa) && (ca.length === 1 || cb.length === 1) && ca.length !== cb.length) continue;
          const firstClose = fa === fb ? fa.length >= 4 :Math.min(fa.length, fb.length) >= 5 && editDistance(fa, fb) <= 1;
          // Other significant words must not contradict (one name may simply have fewer words).
          const ra = ca.slice(1);
          const rb = cb.slice(1);
          const short = ra.length <= rb.length ? ra : rb;
          const long = ra.length <= rb.length ? rb : ra;
          const restOk = short.every((w) => long.some((x) => x === w || (w.length >= 5 && editDistance(w, x) <= 1)));
          if (firstClose && restOk) why = fa === fb ? `same name "${fa}"${ca.join(' ') === cb.join(' ') ? '' : ' (other words differ in length)'}` : `name differs by one letter ("${fa}" / "${fb}")`;
        }
      }
      if (!why) continue;
      const keep = score(a) !== score(b) ? (score(a) > score(b) ? a : b) : String(a.vendorCode ?? 'ZZ') <= String(b.vendorCode ?? 'ZZ') ? a : b;
      out.push({ a: a.id, b: b.id, why, keepId: keep.id });
    }
  }
  return out;
}

/** Quote a catalogue identifier for SQL (table / column names read from pg_catalog, never user input). */
export function quoteIdent(name: string): string {
  // Already-qualified regclass text ("public.x" or "\"X\"") is passed through when it is made of safe parts.
  if (/^("?[A-Za-z_][A-Za-z0-9_$]*"?)(\.("?[A-Za-z_][A-Za-z0-9_$]*"?))?$/.test(name)) return name.split('.').map((p) => (p.startsWith('"') ? p : `"${p}"`)).join('.');
  throw new Error(`Unsafe identifier: ${name}`);
}
