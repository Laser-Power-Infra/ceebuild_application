/**
 * GSTIN checks for vendor approval (Puja, admin mail §4, GAPS WP8): format + checksum here, the GST
 * portal check is a manual "verified on portal" step (no portal API call from the app) whose result
 * is compared with the vendor master. Documents-pending grace for existing vendors. Pure module.
 */

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Check character of the first 14 characters (GSTN mod-36 algorithm). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]);
    if (v < 0) return '?';
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export interface GstinCheck {
  gstin: string;
  formatOk: boolean;
  checksumOk: boolean;
  stateCode: string | null;
  pan: string | null;
  problems: string[];
}

export function checkGstin(v: unknown): GstinCheck {
  const g = String(v ?? '').toUpperCase().replace(/\s/g, '');
  const problems: string[] = [];
  if (!g) return { gstin: '', formatOk: false, checksumOk: false, stateCode: null, pan: null, problems: ['GSTIN missing'] };
  const formatOk = FORMAT.test(g);
  if (!formatOk) problems.push('GSTIN format wrong (15 characters: state code, PAN, entity no., Z, check)');
  const checksumOk = formatOk && gstinCheckChar(g.slice(0, 14)) === g[14];
  if (formatOk && !checksumOk) problems.push('GSTIN check digit wrong – typing mistake?');
  const sc = formatOk ? g.slice(0, 2) : null;
  if (sc && (Number(sc) < 1 || Number(sc) > 38) && sc !== '97' && sc !== '99') problems.push(`GSTIN state code ${sc} not valid`);
  return { gstin: g, formatOk, checksumOk, stateCode: sc, pan: formatOk ? g.slice(2, 12) : null, problems };
}

export const gstinValid = (g: string) => {
  const c = checkGstin(g);
  return c.formatOk && c.checksumOk && !c.problems.length;
};

/** GST state codes (first two digits) for the mismatch check against the vendor master state. */
export const GST_STATE_CODES: Record<string, string> = {
  '01': 'JAMMU AND KASHMIR', '02': 'HIMACHAL PRADESH', '03': 'PUNJAB', '04': 'CHANDIGARH', '05': 'UTTARAKHAND', '06': 'HARYANA', '07': 'DELHI', '08': 'RAJASTHAN',
  '09': 'UTTAR PRADESH', '10': 'BIHAR', '11': 'SIKKIM', '12': 'ARUNACHAL PRADESH', '13': 'NAGALAND', '14': 'MANIPUR', '15': 'MIZORAM', '16': 'TRIPURA', '17': 'MEGHALAYA',
  '18': 'ASSAM', '19': 'WEST BENGAL', '20': 'JHARKHAND', '21': 'ODISHA', '22': 'CHHATTISGARH', '23': 'MADHYA PRADESH', '24': 'GUJARAT', '26': 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  '27': 'MAHARASHTRA', '29': 'KARNATAKA', '30': 'GOA', '31': 'LAKSHADWEEP', '32': 'KERALA', '33': 'TAMIL NADU', '34': 'PUDUCHERRY', '35': 'ANDAMAN AND NICOBAR ISLANDS',
  '36': 'TELANGANA', '37': 'ANDHRA PRADESH', '38': 'LADAKH',
};

const norm = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/\b(M\/S|PVT|PRIVATE|LTD|LIMITED|LLP|THE)\b/g, '').replace(/[^A-Z0-9]/g, '');

/**
 * Mismatches between the vendor master and what the GST portal shows (entered by the person who
 * checked the portal): PAN inside the GSTIN, state, legal / trade name, registration status.
 */
export function gstinMismatches(master: { name: string; gstNo: string | null; panNo: string | null; state: string | null }, portal: { gstin: string; legalName: string | null; tradeName: string | null; status: string | null }): string[] {
  const out: string[] = [];
  const c = checkGstin(portal.gstin);
  out.push(...c.problems);
  if (master.gstNo && master.gstNo.toUpperCase() !== c.gstin) out.push(`GSTIN in vendor master ${master.gstNo} ≠ checked ${c.gstin}`);
  if (master.panNo && c.pan && master.panNo.toUpperCase() !== c.pan) out.push(`PAN ${master.panNo} ≠ PAN in GSTIN ${c.pan}`);
  const st = c.stateCode ? GST_STATE_CODES[c.stateCode] : null;
  if (st && master.state && norm(master.state) !== norm(st)) out.push(`State ${master.state} ≠ GSTIN state ${st}`);
  if (portal.status && !/^active$/i.test(portal.status.trim())) out.push(`GST registration ${portal.status}`);
  const n = norm(master.name);
  if (n && (portal.legalName || portal.tradeName) && ![portal.legalName, portal.tradeName].some((x) => x && (norm(x) === n || norm(x).includes(n) || n.includes(norm(x)))))
    out.push(`Name on portal "${portal.legalName ?? portal.tradeName}" ≠ vendor master "${master.name}"`);
  return out;
}

/**
 * Documents-pending grace (existing vendors: 30 days to collect documents). While today ≤ endsOn,
 * "missing" document reasons do not block the PO (shown as "documents pending"); expired documents,
 * approval and on-hold reasons always block.
 */
export function applyDocsGrace(reasons: string[], graceEndsOn: string | null, today: string): { ok: boolean; reasons: string[]; pending: string[] } {
  if (!graceEndsOn || today > graceEndsOn) return { ok: reasons.length === 0, reasons, pending: [] };
  const pending = reasons.filter((r) => / missing$/.test(r));
  const rest = reasons.filter((r) => !/ missing$/.test(r));
  return { ok: rest.length === 0, reasons: rest, pending };
}

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Vendors to put on hold: a required document expired (and no grace running), or the GSTIN failed. */
export function holdReason(v: { reasons: string[]; vendorStatus: string; graceEndsOn: string | null }, today: string): string | null {
  if (v.vendorStatus === 'ON_HOLD') return null;
  const inGrace = !!v.graceEndsOn && today <= v.graceEndsOn;
  const expired = v.reasons.filter((r) => / expired$/.test(r));
  if (expired.length) return `Documents expired: ${expired.join(', ')}`;
  const missing = v.reasons.filter((r) => / missing$/.test(r));
  if (missing.length && v.graceEndsOn && !inGrace) return `Documents pending after the grace period (${v.graceEndsOn}): ${missing.join(', ')}`;
  return null;
}
