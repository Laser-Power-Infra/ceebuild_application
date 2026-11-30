// Freight destination state of a docket (Puja 30-11, item 25). Pure functions.
// Freight goes to the DELIVERY destination, never the party's (billing) state: e.g. CEE-000540 is a
// West Bengal party delivering to Badarpur (Assam) -> Assam freight. Order: the docket's delivery
// state; else a state named in the delivery location ("Badarpur(Assam)", "Chhata, U.P."); else a PIN
// in it; else the place looked up in the freight history (to_loc -> PIN -> state, e.g. "Nagaon" ->
// Assam); else none -> "Destination state missing – freight not included".

import { stateOfPin } from './lanes';

const STATES = [
  'Andaman & Nicobar',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu & Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

/** Spellings and short forms seen in dockets / freight history -> state. */
const ALIASES: [RegExp, string][] = [
  [/\bU\.?\s?P\.?(?=$|[\s,.)\]-])/i, 'Uttar Pradesh'],
  [/\bM\.?\s?P\.?(?=$|[\s,.)\]-])/i, 'Madhya Pradesh'],
  [/\bW\.?\s?B\.?(?=$|[\s,.)\]-])/i, 'West Bengal'],
  [/\bA\.?\s?P\.?(?=$|[\s,.)\]-])/i, 'Andhra Pradesh'],
  [/\bJ\s?&\s?K\b|\bKASHMIR\b/i, 'Jammu & Kashmir'],
  [/\bHIMACHAL\b/i, 'Himachal Pradesh'],
  [/\bTELENGANA\b/i, 'Telangana'],
  [/\bORISSA\b/i, 'Odisha'],
  [/\bCHATTISGARH\b|\bCHHATISGARH\b/i, 'Chhattisgarh'],
  [/\bUTTARANCHAL\b/i, 'Uttarakhand'],
  [/\bPONDICHERRY\b/i, 'Puducherry'],
  [/\bNEW DELHI\b/i, 'Delhi'],
  [/\bJAMMU\b/i, 'Jammu & Kashmir'],
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\&]/g, (c) => (c === '&' ? '\\s?&\\s?' : `\\${c}`));

/** Canonical state name, or null ("west bengal" -> "West Bengal", "U.P." -> "Uttar Pradesh"). */
export function canonicalState(s: string | null | undefined): string | null {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const hit = STATES.find((x) => x.toUpperCase() === t.toUpperCase().replace(/\s+/g, ' '));
  if (hit) return hit;
  return stateInText(t);
}

/** A state named in free text (longest name first, then the short forms), or null. */
export function stateInText(text: string | null | undefined): string | null {
  const t = String(text ?? '');
  if (!t.trim()) return null;
  for (const s of [...STATES].sort((a, b) => b.length - a.length)) if (new RegExp(`\\b${esc(s)}\\b`, 'i').test(t)) return s;
  for (const [re, s] of ALIASES) if (re.test(t)) return s;
  return null;
}

/** Normalised place key: "BADARPUR, ASSAM" -> "BADARPUR"; "Nagaon (Assam)" -> "NAGAON". */
export const placeKey = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .split(/[,(/\-]/)[0]
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Place -> state from the freight history (to_loc with its PIN): a place is kept when it has at least
 * 2 trips and 90% of them map to one state.
 */
export function buildPlaceIndex(rows: { toLoc: string | null; toPin: string | null }[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const k = placeKey(r.toLoc);
    const st = stateOfPin(r.toPin);
    if (k.length < 3 || !st) continue;
    const m = counts.get(k) ?? new Map<string, number>();
    m.set(st, (m.get(st) ?? 0) + 1);
    counts.set(k, m);
  }
  const out = new Map<string, string>();
  for (const [k, m] of counts) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [st, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (total >= 2 && n / total >= 0.9) out.set(k, st);
  }
  return out;
}

export interface Destination {
  state: string | null;
  source: 'DELIVERY_STATE' | 'LOCATION_STATE' | 'LOCATION_PIN' | 'FREIGHT_HISTORY_PLACE' | null;
  note: string;
}

export const DEST_MISSING = 'Destination state missing – freight not included';

/** Price basis says ex-works (docket "Price Condition", e.g. "Firm and Ex- Works Basis"). */
export const isExWorksBasis = (price: string | null | undefined) => /\bex[\s.\-]*works?\b/i.test(String(price ?? ''));

/** Freight destination of a docket (never the party's billing state). */
export function destinationOf(d: { deliveryState?: string | null; deliveryLocation?: string | null }, places?: Map<string, string>): Destination {
  const ds = canonicalState(d.deliveryState) ?? (String(d.deliveryState ?? '').trim() || null);
  if (ds) return { state: ds, source: 'DELIVERY_STATE', note: `delivery state ${ds}` };
  const loc = String(d.deliveryLocation ?? '').trim();
  const named = stateInText(loc);
  if (named) return { state: named, source: 'LOCATION_STATE', note: `${named}, from the delivery location "${loc}"` };
  const pin = loc.match(/\b(\d{3})\s?(\d{3})\b/);
  const ps = pin ? stateOfPin(`${pin[1]}${pin[2]}`) : null;
  if (ps) return { state: ps, source: 'LOCATION_PIN', note: `${ps}, from the PIN in the delivery location "${loc}"` };
  if (places && loc) {
    for (const part of loc.split(/[,/&]| and /i)) {
      const st = places.get(placeKey(part));
      if (st) return { state: st, source: 'FREIGHT_HISTORY_PLACE', note: `${st}, place "${part.trim()}" in the freight history` };
    }
  }
  return { state: null, source: null, note: loc ? `${DEST_MISSING} (delivery location "${loc}" not recognised)` : DEST_MISSING };
}
