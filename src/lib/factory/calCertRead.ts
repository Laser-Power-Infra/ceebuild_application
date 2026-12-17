// Calibration certificate read (Puja 17-12-2026: "certificate upload … validation manually ya OCR se auto update").
// One lite AI read per certificate file (cached by file hash) pre-fills the instrument form: certificate no., dates,
// lab, NABL, instrument / serial / range / least count and the measured values. The user checks and saves as usual –
// a new calibration of an approved instrument still goes to Puja. Pure, client-safe.

export interface CalCertRaw {
  certificateNo?: string;
  calibrationDate?: string;
  dueDate?: string;
  lab?: string;
  nablAccredited?: boolean | string;
  instrumentName?: string;
  make?: string;
  serialNo?: string;
  idNo?: string;
  range?: string;
  leastCount?: string;
  result?: string;
}

export interface CalCertRead {
  certificateNo: string | null;
  calibrationDate: string | null;
  dueDate: string | null;
  lab: string | null;
  nabl: boolean | null;
  instrumentName: string | null;
  make: string | null;
  serialNo: string | null;
  idNo: string | null;
  range: string | null;
  leastCount: string | null;
  result: string | null;
}

export const CAL_CERT_PROMPT =
  'This is a calibration certificate of a measuring instrument (vernier, tape, coating gauge, balance, UTM, spectrometer …). ' +
  'Read only what is printed on it, never guess. Return: certificateNo, calibrationDate and dueDate (as written), lab (the calibrating laboratory), ' +
  'nablAccredited (true when the NABL logo / accreditation no. is on it), instrumentName, make, serialNo, idNo (the owner\'s ID no.), ' +
  'range, leastCount (resolution), and result (the overall verdict, e.g. "within limits"). Leave a field out when it is not on the certificate.';

export const CAL_CERT_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(
    ['certificateNo', 'calibrationDate', 'dueDate', 'lab', 'instrumentName', 'make', 'serialNo', 'idNo', 'range', 'leastCount', 'result']
      .map((k) => [k, { type: 'string' }])
      .concat([['nablAccredited', { type: 'boolean' }]]),
  ),
};

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/** "28.02.2026", "28/02/26", "2026-02-28", "28 Feb 2026" -> 2026-02-28; anything else null. Day first (Indian certificates). */
export function certDate(v: unknown): string | null {
  const t = String(v ?? '').trim().toUpperCase();
  if (!t) return null;
  let m = t.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-./ ](\d{1,2})[-./ ](\d{2,4})$/);
  if (m) return ymd(year(+m[3]), +m[2], +m[1]);
  m = t.match(/^(\d{1,2})[-./ ]+([A-Z]{3})[A-Z]*[-./ ,]+(\d{2,4})$/);
  if (m && MONTHS[m[2]]) return ymd(year(+m[3]), MONTHS[m[2]], +m[1]);
  return null;
}
const year = (y: number) => (y < 100 ? 2000 + y : y);
function ymd(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const s = (v: unknown, n = 200) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, n) : null;
};

export function normaliseCalCert(r: CalCertRaw | null | undefined): CalCertRead {
  const x = r ?? {};
  const nabl = typeof x.nablAccredited === 'boolean' ? x.nablAccredited : /^(true|yes|y)$/i.test(String(x.nablAccredited ?? '')) ? true : /^(false|no|n)$/i.test(String(x.nablAccredited ?? '')) ? false : null;
  return {
    certificateNo: s(x.certificateNo, 80),
    calibrationDate: certDate(x.calibrationDate),
    dueDate: certDate(x.dueDate),
    lab: s(x.lab),
    nabl,
    instrumentName: s(x.instrumentName),
    make: s(x.make, 100),
    serialNo: s(x.serialNo, 100),
    idNo: s(x.idNo, 100),
    range: s(x.range, 100),
    leastCount: s(x.leastCount, 100),
    result: s(x.result, 300),
  };
}

/** Form fields the read fills (only those it found; the user's typed values are not overwritten when empty). */
export function calCertPrefill(r: CalCertRead): Record<string, string> {
  const out: Record<string, string> = {};
  if (r.calibrationDate) out.calibrationDate = r.calibrationDate;
  if (r.dueDate) out.dueDate = r.dueDate;
  if (r.lab) out.agency = r.nabl ? `${r.lab} (NABL)` : r.lab;
  if (r.make) out.make = r.make;
  if (r.serialNo) out.makerSerial = r.serialNo;
  if (r.range) out.rangeText = r.range;
  if (r.leastCount) out.leastCount = r.leastCount;
  const note = [r.certificateNo ? `Certificate no. ${r.certificateNo}` : null, r.result ? `Result: ${r.result}` : null].filter(Boolean).join(' · ');
  if (note) out.certNote = note;
  return out;
}
