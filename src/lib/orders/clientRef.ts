// Client name, project reference and State of an order (Puja 28-11-2026, M14 status check msgs 5-6).
// Pure functions (tests/clientRef.test.ts), used by the PO intake normaliser, the orders list, the
// order header and the print / export views.
//
// - One master name for Laser: "Laser Power & Infra Limited" (LTD. / PVT. LTD. / LIMITED all map to it).
// - A Laser PO shows "LASER POWER & INFRA LIMITED (State – project ref / end client / scheme)".
// - Project ref. missing / State missing are flagged, never left blank.

/** Master client name for every spelling of Laser Power & Infra. */
export const LASER_CLIENT = 'Laser Power & Infra Limited';

const LASER_RE = /\bLASER\s*POWER\s*(?:&|AND|N)?\s*INFRA(?:STRUCTURE)?\b/i;

/** True for any spelling of Laser Power & Infra (Ltd., Pvt. Ltd., Limited ...). */
export const isLaserClient = (name: string | null | undefined) => LASER_RE.test(String(name ?? ''));

/** Laser spellings -> the master name; other names are returned trimmed (null when blank). */
export function normaliseClientName(name: string | null | undefined): string | null {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return isLaserClient(s) ? LASER_CLIENT : s;
}

/** Indian states / UTs, as stored on orders. */
export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Chandigarh', 'Puducherry', 'Andaman and Nicobar Islands', 'Lakshadweep',
  'Dadra and Nagar Haveli and Daman and Diu',
] as const;

/**
 * Other ways a state is written, and districts / towns / utilities of the projects we supply
 * (used only when the text names no state). Longest match wins; order is irrelevant.
 */
const STATE_ALIASES: [RegExp, string][] = [
  [/\bORISSA\b/, 'Odisha'],
  [/\bUTTARANCHAL\b/, 'Uttarakhand'],
  [/\bNEW DELHI\b/, 'Delhi'],
  [/\bJ\s?&\s?K\b/, 'Jammu and Kashmir'],
  // Utilities
  [/\bAPDCL\b|\bAEGCL\b/, 'Assam'],
  [/\bSBPDCL\b|\bNBPDCL\b|\bBSPHCL\b/, 'Bihar'],
  [/\bUPCL\b/, 'Uttarakhand'],
  [/\bKESCO\b|\bPVVNL\b|\bMVVNL\b|\bDVVNL\b|\bPUVVNL\b/, 'Uttar Pradesh'],
  [/\bWBSEDCL\b/, 'West Bengal'],
  [/\bTPCODL\b|\bTPSODL\b|\bTPNODL\b|\bTPWODL\b|\bOPTCL\b/, 'Odisha'],
  [/\bJBVNL\b/, 'Jharkhand'],
  // Districts / towns
  [/\b(BADARPUR|BARPETA|RANGIA|NAGAON|NALBARI|BONGAIGAON|GUWAHATI|KAMRUP|DIBRUGARH|SILCHAR|TEZPUR|JORHAT)\b/, 'Assam'],
  [/\b(SASARAM|ROHTAS|KAIMUR|JAMUI|MUNGER|LAKHISARAI|LAKHISAARAI|BHAGALPUR|BANKA|PATNA|GAYA)\b/, 'Bihar'],
  [/\b(RISHIKESH|DEHRADUN|HARIDWAR|HALDWANI)\b/, 'Uttarakhand'],
  [/\b(KANPUR|LUCKNOW|NOIDA|VARANASI|PRAYAGRAJ)\b/, 'Uttar Pradesh'],
  [/\b(HOWRAH|KOLKATA|MIDNAPUR|MEDINIPUR|JHARGRAM|BELDA|DHULAGARH|HOOGHLY|BANKURA|PURULIA)\b/, 'West Bengal'],
  [/\b(GANJAM|BHUBANESWAR|CUTTACK|BERHAMPUR|DIGAPAHANDI)\b/, 'Odisha'],
  [/\b(RANCHI|JAMSHEDPUR|DHANBAD)\b/, 'Jharkhand'],
  [/\b(HYDERABAD|SECUNDERABAD)\b/, 'Telangana'],
];

/** The state as stored ("west bengal" -> "West Bengal"); null when not an Indian state. */
export function canonicalState(v: string | null | undefined): string | null {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!s) return null;
  for (const st of INDIAN_STATES) if (st.toUpperCase() === s) return st;
  if (s === 'ORISSA') return 'Odisha';
  if (s === 'UTTARANCHAL') return 'Uttarakhand';
  if (s === 'UP') return 'Uttar Pradesh';
  if (s === 'WB') return 'West Bengal';
  return null;
}

/**
 * State named in free text (delivery address, project, remarks). A state name wins over a town /
 * utility; among state names the one written last wins (addresses end with the state). Null when
 * nothing is recognised.
 */
export function deriveState(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const s = ` ${String(t ?? '').toUpperCase().replace(/[^A-Z0-9&]+/g, ' ')} `;
    if (!s.trim()) continue;
    let best: { state: string; at: number } | null = null;
    for (const st of INDIAN_STATES) {
      const at = s.lastIndexOf(` ${st.toUpperCase()} `);
      if (at >= 0 && (!best || at > best.at)) best = { state: st, at };
    }
    if (best) return best.state;
    const raw = String(t ?? '').toUpperCase();
    for (const [re, st] of STATE_ALIASES) if (re.test(raw) || re.test(s)) return st;
  }
  return null;
}

/** Short scheme name: the long RDSS wording -> "RDSS". */
export function shortScheme(s: string | null | undefined): string | null {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  if (/revamped.*distribution sector scheme|\bRDSS\b/i.test(v)) return /\bHT\b/.test(v) ? 'RDSS HT' : 'RDSS';
  return v;
}

export interface OrderRefInput {
  client?: string | null;
  state?: string | null;
  project?: string | null;
  endClient?: string | null;
  scheme?: string | null;
  /** PO date (YYYY-MM-DD or Date): shown in the Laser bracket as "PO dt dd-mm-yyyy". */
  poDate?: string | Date | null;
}

/** dd-mm-yyyy from a YYYY-MM-DD string or a Date (date part only); null when blank / invalid. */
export function poDateDmy(d: string | Date | null | undefined): string | null {
  if (!d) return null;
  const ymd = d instanceof Date ? (Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)) : String(d).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : null;
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '');

/** Project ref. = project / end client / scheme, each once (a part contained in an earlier one is dropped). */
export function projectRef(o: OrderRefInput): string | null {
  const parts: string[] = [];
  for (const raw of [o.project, o.endClient, shortScheme(o.scheme)]) {
    const v = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!v) continue;
    const n = norm(v);
    if (!n || parts.some((p) => norm(p).includes(n))) continue;
    parts.push(v.length > 90 ? `${v.slice(0, 87)}…` : v);
  }
  return parts.length ? parts.join(' / ') : null;
}

export interface OrderRefFlags {
  stateMissing: boolean;
  /** Only Laser POs need the project ref. */
  projectMissing: boolean;
}

export function orderRefFlags(o: OrderRefInput): OrderRefFlags {
  return { stateMissing: !canonicalState(o.state) && !String(o.state ?? '').trim(), projectMissing: isLaserClient(o.client) && !String(o.project ?? '').trim() };
}

/**
 * Client as shown in lists and headers. Laser:
 *   LASER POWER & INFRA LIMITED (Assam – AIIB BONGAIGAON / APDCL / RDSS · PO dt 12-11-2026)
 * with "State missing" / "Project ref. missing" in place of a blank (the date only when the PO date
 * is passed). Others: the client name + " (PO dt dd-mm-yyyy)" when the PO date is passed. Used on every screen, print and export that names the client.
 */
export function clientLabel(o: OrderRefInput): string {
  const name = normaliseClientName(o.client) ?? '';
  if (!isLaserClient(name)) {
    // PO date on every order, not only Laser (Puja 05-12-2026).
    const d = poDateDmy(o.poDate);
    return name && d ? `${name} (PO dt ${d})` : name;
  }
  const state = String(o.state ?? '').trim() || 'State missing';
  const ref = String(o.project ?? '').trim()
    ? projectRef(o)
    : ['Project ref. missing', projectRef({ endClient: o.endClient, scheme: o.scheme })].filter(Boolean).join(' / ');
  const dt = poDateDmy(o.poDate);
  return `${LASER_CLIENT.toUpperCase()} (${state} – ${ref}${dt ? ` · PO dt ${dt}` : ''})`;
}

/**
 * clientLabel() for an order row as loaded by Prisma: client, else the docket's party name.
 * Select client, state, project, endClient, scheme, poDate and docket.partyName for the full label.
 */
export function orderClientLabel(o: OrderRefInput & { docket?: { partyName?: string | null } | null }): string | null {
  return clientLabel({ ...o, client: o.client || o.docket?.partyName || null }) || null;
}
