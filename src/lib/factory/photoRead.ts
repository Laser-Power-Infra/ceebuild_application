/**
 * "Add photos" on RM inward and on galvanising OUT / IN challans (Puja 06-12-2026: "one Add photos button … and let
 * OCR do the rest"). The photo of the challan / weighbridge slip is read once (one lite AI call per file, cached by
 * file hash) and the read values pre-fill the entry form; the user checks them and saves as usual. Pure, client-safe.
 */

export const PHOTO_KINDS = ['RM_INWARD', 'GALV_OUT', 'GALV_IN'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export const isPhotoKind = (k: unknown): k is PhotoKind => typeof k === 'string' && (PHOTO_KINDS as readonly string[]).includes(k);

/** What the AI returns (raw, every field optional). */
export interface PhotoReadRaw {
  docType?: string;
  challanNo?: string;
  invoiceNo?: string;
  date?: string;
  vehicleNo?: string;
  partyName?: string;
  weighbridgeName?: string;
  slipNo?: string;
  grossKg?: number | string;
  tareKg?: number | string;
  netKg?: number | string;
  lines?: { description?: string; pcs?: number | string; kg?: number | string }[];
}

/** Cleaned read. Dates yyyy-mm-dd, kg numbers, vehicle no. upper-case without spaces. */
export interface PhotoRead {
  docType: string | null;
  challanNo: string | null;
  invoiceNo: string | null;
  date: string | null;
  vehicleNo: string | null;
  partyName: string | null;
  weighbridgeName: string | null;
  slipNo: string | null;
  grossKg: number | null;
  tareKg: number | null;
  netKg: number | null;
  /** True when net = gross − tare was worked out here (not printed). */
  netWorkedOut: boolean;
  lines: { description: string; pcs: number | null; kg: number | null }[];
}

export const PHOTO_READ_PROMPT =
  'This is a photo or scan of a delivery challan, tax invoice or weighbridge slip received at a steel fabrication factory. ' +
  'Read only what is printed or written on it, never guess. Return: docType (challan / invoice / weighbridge slip / other), ' +
  'challanNo, invoiceNo, date (as written), vehicleNo, partyName (the sender), weighbridgeName, slipNo (weighbridge slip / ticket no.), ' +
  'grossKg, tareKg, netKg (weights in kg; convert MT / tonnes to kg), and the item lines (description, pcs, kg). Leave a field out when it is not on the document.';

export const PHOTO_READ_SCHEMA = {
  type: 'object',
  properties: {
    docType: { type: 'string' },
    challanNo: { type: 'string' },
    invoiceNo: { type: 'string' },
    date: { type: 'string' },
    vehicleNo: { type: 'string' },
    partyName: { type: 'string' },
    weighbridgeName: { type: 'string' },
    slipNo: { type: 'string' },
    grossKg: { type: 'number' },
    tareKg: { type: 'number' },
    netKg: { type: 'number' },
    lines: { type: 'array', items: { type: 'object', properties: { description: { type: 'string' }, pcs: { type: 'number' }, kg: { type: 'number' } } } },
  },
};

const str = (v: unknown, max = 80): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s && s !== '-' && s.toLowerCase() !== 'null' ? s.slice(0, max) : null;
};
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
};

/** Date as written (dd-mm-yyyy, dd/mm/yy, dd.mm.yyyy, yyyy-mm-dd) -> yyyy-mm-dd; unreadable = null. */
export function readDate(v: unknown): string | null {
  const s = str(v, 40);
  if (!s) return null;
  let y: number, m: number, d: number;
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function normaliseRead(raw: PhotoReadRaw | null | undefined): PhotoRead {
  const r = raw ?? {};
  const grossKg = num(r.grossKg);
  const tareKg = num(r.tareKg);
  let netKg = num(r.netKg);
  let netWorkedOut = false;
  if (netKg === null && grossKg !== null && tareKg !== null && grossKg > tareKg) {
    netKg = Math.round((grossKg - tareKg) * 1000) / 1000;
    netWorkedOut = true;
  }
  const vehicle = str(r.vehicleNo, 20);
  return {
    docType: str(r.docType, 30),
    challanNo: str(r.challanNo, 40),
    invoiceNo: str(r.invoiceNo, 40),
    date: readDate(r.date),
    vehicleNo: vehicle ? vehicle.toUpperCase().replace(/[\s-]/g, '') : null,
    partyName: str(r.partyName, 120),
    weighbridgeName: str(r.weighbridgeName, 80),
    slipNo: str(r.slipNo, 40),
    grossKg,
    tareKg,
    netKg,
    netWorkedOut,
    lines: (r.lines ?? []).slice(0, 50).map((l) => ({ description: str(l.description, 120) ?? '', pcs: num(l.pcs), kg: num(l.kg) })).filter((l) => l.description || l.pcs || l.kg),
  };
}

/**
 * Form fields to pre-fill (input name -> value) for the entry form of each kind. Only read values; empty ones are
 * left out, so the user's own typing is never replaced by a blank.
 *  - RM inward (form of /factory/rm-inward): date, vehicle no., vendor invoice / challan no., remarks (weighbridge).
 *  - Galvanising OUT / IN (weighbridge, vehicle form of the challan): weighbridge name, net kg, slip no., vehicle.
 */
export function prefillFields(kind: PhotoKind, r: PhotoRead): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: string | number | null) => {
    if (v !== null && v !== '') out[k] = String(v);
  };
  if (kind === 'RM_INWARD') {
    put('date', r.date);
    put('vehicleNo', r.vehicleNo);
    put('invoiceNo', r.invoiceNo ?? r.challanNo);
    const wb = r.netKg !== null ? `Weighbridge net ${r.netKg} kg${r.netWorkedOut ? ' (gross − tare)' : ''}${r.slipNo ? `, slip ${r.slipNo}` : ''}${r.weighbridgeName ? ` at ${r.weighbridgeName}` : ''}` : null;
    put('remarks', [wb, r.challanNo && r.invoiceNo ? `challan ${r.challanNo}` : null].filter(Boolean).join(' · ') || null);
  } else {
    put('weighbridgeName', r.weighbridgeName);
    put('weighbridgeKg', r.netKg);
    put('weighbridgeSlip', r.slipNo);
    put('vehicleNo', r.vehicleNo);
  }
  return out;
}

/** Several photos of one entry: the first read value of each field wins (photos in upload order). */
export function mergePrefill(list: Record<string, string>[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of list) for (const [k, v] of Object.entries(p)) if (!(k in out) && v) out[k] = v;
  return out;
}

/** Plain one-line summary of a read, for the user to check against the photo. */
export function readSummary(r: PhotoRead): string {
  const parts: string[] = [];
  if (r.docType) parts.push(r.docType);
  if (r.challanNo) parts.push(`challan ${r.challanNo}`);
  if (r.invoiceNo) parts.push(`invoice ${r.invoiceNo}`);
  if (r.date) parts.push(r.date.split('-').reverse().join('-'));
  if (r.vehicleNo) parts.push(`vehicle ${r.vehicleNo}`);
  if (r.partyName) parts.push(r.partyName);
  if (r.netKg !== null) parts.push(`net ${r.netKg.toLocaleString('en-IN')} kg${r.netWorkedOut ? ' (gross − tare)' : ''}`);
  if (r.slipNo) parts.push(`slip ${r.slipNo}`);
  if (r.lines.length) parts.push(`${r.lines.length} item line(s)`);
  return parts.length ? parts.join(' · ') : 'nothing readable on the photo';
}
