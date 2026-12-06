// Load path for the Job-work Bill Check legacy records (Puja 06-12-2026): the "AD Report Ceebuild" gate sheet (OUT =
// black sent to the galvaniser / job worker, IN-OUT = galvanised / job-work material back, Consumption + Sheet13/14/15
// = older challan lists) and the server 242 job-work challans (to Jul 2025), as xlsx / csv exports. Every sheet with a
// date, a party and a weight column is read; the header row is found by its names. Pure: rows in, movements +
// skipped rows (with the reason) out. Tests in tests/jwLegacyFile.test.ts.

export interface SheetRows {
  name: string;
  rows: unknown[][];
}

export interface FileMove {
  dir: 'OUT' | 'IN';
  date: string;
  challanNo: string | null;
  party: string;
  description: string | null;
  process: string | null;
  kg: number;
  sheet: string;
  rowNo: number;
}

export interface FileSkip {
  sheet: string;
  rowNo: number;
  why: string;
  text: string;
}

const norm = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const COLS = {
  date: ['DATE', 'RECEIVEDDATE', 'RECEIPTDATE', 'CHALLANDATE', 'CHDATE', 'OUTDATE', 'INDATE', 'DOCDATE', 'DCDATE', 'ENTRYDATE'],
  challan: ['OURCHALLANNO', 'CHALLANNO', 'GRNJOBINNO', 'JOBINNO', 'JOBWORKCHALLANNO', 'GRNNO', 'CHNO', 'DCNO', 'CHALLAN', 'DOCNO', 'INVOICENO', 'VOUCHERNO'],
  party: ['PARTYNAME', 'PARTY', 'NAMEOFPARTY', 'VENDOR', 'VENDORNAME', 'JOBWORKER', 'GALVANISER', 'GALVANIZER', 'SUPPLIER', 'SUPPLIERNAME'],
  desc: ['MATERIALSDESCRIPTION', 'DESCRIPTIONOFGOODS', 'DESCRIPTION', 'MATERIAL', 'ITEM', 'ITEMNAME', 'PARTICULARS'],
  kg: ['WTMT', 'SELLWTMT', 'RECEIVEQTY', 'WEIGHTKG', 'WTKG', 'QTYKG', 'NETWT', 'NETWEIGHT', 'WEIGHT', 'RAWMATERIALWEIGHT', 'TOTALWEIGHT', 'QTY', 'QUANTITY'],
  unit: ['UNIT', 'UOM', 'UNITS'],
  dir: ['DIRECTION', 'TYPE', 'INOUT', 'MOVEMENT', 'MOVETYPE', 'CHALLANTYPE'],
  process: ['PROCESS', 'JOBTYPE', 'NATUREOFJOB', 'NATUREOFWORK', 'OPERATION'],
} as const;
type ColKey = keyof typeof COLS;

function findCols(header: unknown[]): Partial<Record<ColKey, number>> {
  const h = header.map(norm);
  const out: Partial<Record<ColKey, number>> = {};
  for (const k of Object.keys(COLS) as ColKey[]) {
    for (const a of COLS[k]) {
      const i = h.findIndex((x, j) => x === a && !Object.values(out).includes(j));
      if (i >= 0) {
        out[k] = i;
        break;
      }
    }
  }
  return out;
}

/** Excel serial / Date / "dd-mm-yyyy" / "dd.mm.yy" / "dd/mm/yyyy" (day first) / "yyyy-mm-dd" / "12-Jun-2025" → yyyy-mm-dd. */
export function fileDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})$/);
  if (m) {
    let [d, mo] = [Number(m[1]), Number(m[2])];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  m = s.toUpperCase().match(/^(\d{1,2})[-\s.]([A-Z]{3})[A-Z]*[-\s.,]+(\d{2,4})$/);
  if (m && mon.includes(m[2])) return `${m[3].length === 2 ? 2000 + Number(m[3]) : m[3]}-${String(mon.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const amount = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/[,\s₹]/g, '').replace(/(KGS?|MT)$/i, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

/** Direction of a sheet from its name: IN-OUT / inward / receipt = IN; OUT / Consumption / Sheet13-15 = OUT. */
export function sheetDir(name: string): 'IN' | 'OUT' | null {
  const n = name.toUpperCase();
  if (/IN\s*[-–/]\s*OUT|INWARD|RECEI|\bIN\b|RETURN/.test(n)) return 'IN';
  if (/OUT|ISSUE|CONSUMPTION|SHEET\s*1[345]\b|SENT/.test(n)) return 'OUT';
  return null;
}

const rowDir = (v: unknown): 'IN' | 'OUT' | null => {
  const t = String(v ?? '').toUpperCase();
  if (/\bIN\b|RECEI|RETURN|INWARD|JOB\s*IN/.test(t) && !/OUT/.test(t)) return 'IN';
  if (/OUT|ISSUE|SENT|DISPATCH/.test(t)) return 'OUT';
  return null;
};

/**
 * Movements of an export. Weight: a UNIT column decides (KG = kg, MT / TON = × 1000, sets / nos = no kg); without
 * it, the AD Report "WT. (MT)" column holds kg (as the legacy loader reads it), a column named KG is kg, any other
 * MT column is × 1000.
 */
export function readJwFile(sheets: SheetRows[]): { moves: FileMove[]; skipped: FileSkip[]; sheetsRead: string[] } {
  const moves: FileMove[] = [];
  const skipped: FileSkip[] = [];
  const sheetsRead: string[] = [];
  for (const sh of sheets) {
    const hi = sh.rows.slice(0, 20).findIndex((r) => {
      const c = findCols(r ?? []);
      return c.date !== undefined && c.party !== undefined && c.kg !== undefined;
    });
    if (hi < 0) {
      if (sh.rows.length) skipped.push({ sheet: sh.name, rowNo: 0, why: 'No header with date, party and weight columns – sheet not read', text: '' });
      continue;
    }
    sheetsRead.push(sh.name);
    const header = sh.rows[hi];
    const c = findCols(header);
    const kgHead = norm(header[c.kg!]);
    const fromSheet = sheetDir(sh.name);
    for (let i = hi + 1; i < sh.rows.length; i++) {
      const r = sh.rows[i] ?? [];
      const get = (k: ColKey) => (c[k] === undefined ? null : r[c[k]!]);
      const text = r.filter((x) => x !== null && x !== undefined && String(x).trim()).map(String).join(' | ').slice(0, 200);
      if (!text) continue;
      const skip = (why: string) => skipped.push({ sheet: sh.name, rowNo: i + 1, why, text });
      const party = String(get('party') ?? '').replace(/\s+/g, ' ').trim();
      if (!party) {
        // A row with only a date (or a total line) is not a challan; one with a weight / challan no. is reported.
        if (amount(get('kg')) !== null || String(get('challan') ?? '').trim()) skip('No party');
        continue;
      }
      const date = fileDate(get('date'));
      if (!date) {
        skip('Date not readable');
        continue;
      }
      const qty = amount(get('kg'));
      const unit = norm(get('unit'));
      let kg: number | null = null;
      if (qty !== null) {
        if (unit) kg = /^KGS?$/.test(unit) ? qty : /^(MT|MTS|TON|TONS|TONNE)$/.test(unit) ? qty * 1000 : null;
        else kg = kgHead.includes('KG') || kgHead === 'WTMT' || kgHead === 'SELLWTMT' ? qty : kgHead.includes('MT') ? qty * 1000 : qty;
      }
      if (kg === null || !(kg > 0)) {
        skip(qty === null ? 'No weight' : `Quantity not in kg / MT (${unit || 'unit not given'})`);
        continue;
      }
      const dir = rowDir(get('dir')) ?? fromSheet;
      if (!dir) {
        skip('Direction (IN / OUT) not known – name the sheet OUT / IN-OUT or add a TYPE column');
        continue;
      }
      const ch = String(get('challan') ?? '').trim();
      moves.push({ dir, date, challanNo: ch || null, party, description: String(get('desc') ?? '').trim() || null, process: String(get('process') ?? '').trim() || null, kg: Math.round(kg * 1000) / 1000, sheet: sh.name, rowNo: i + 1 });
    }
  }
  return { moves, skipped, sheetsRead };
}

/** Same movement key for the import (idempotent re-load) and the "already in lg_s6_movement" check. */
export const fileMoveKey = (m: { dir: string; date: string; challanNo: string | null; party: string; kg: number }) =>
  `${m.dir}|${m.date}|${norm(m.challanNo) || '-'}|${norm(m.party).slice(0, 30)}|${Math.round(m.kg)}`;
