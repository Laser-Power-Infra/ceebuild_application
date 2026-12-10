// OZ26826-003 M1 / M2 short supply (Puja 09-12-2026, Maintenance job ORDER9_M1M2_0912): pure helpers – pieces per bar
// with the saw kerf, the open short-supply quantity after the pieces already cut, whether entry #10 is shown to have
// used store row #27, and the small text input of the job. Tests in tests/m1m2Short.test.ts.

/** n pieces of `pieceMm` from one `barMm` bar: every piece takes one cut (kerf per cut, conservative). */
export function barFit(barMm: number, pieceMm: number, n: number, kerfMm: number): { fits: boolean; usedMm: number; leftMm: number } {
  const usedMm = n * pieceMm + n * Math.max(0, kerfMm);
  return { fits: n > 0 && pieceMm > 0 && usedMm <= barMm, usedMm, leftMm: barMm - usedMm };
}

/** Most pieces of `pieceMm` one bar gives (kerf per cut). */
export function piecesPerBar(barMm: number, pieceMm: number, kerfMm: number): number {
  if (!(barMm > 0) || !(pieceMm > 0)) return 0;
  return Math.floor(barMm / (pieceMm + Math.max(0, kerfMm)));
}

/** Still to make of a short supply: short qty less the pieces already cut (never below 0). */
export const openShort = (shortQty: number, cutQty: number) => Math.max(0, Math.floor(shortQty) - Math.max(0, Math.floor(cutQty)));

/**
 * Texts (entry remark / material source, scrap rows of the entry, store-row edit logs) that name store row `row` as
 * the bars of the entry: "row #27", "store #27", "stock row 27", "Store #27 (kept)". A bare 27 is never taken.
 */
export function rowEvidence(texts: { source: string; text: string | null | undefined }[], row: number): string[] {
  const re = new RegExp(`(?:store|stock)\\s*(?:row)?\\s*#?\\s*${row}(?!\\d)|row\\s*#?\\s*${row}(?!\\d)`, 'i');
  return texts.filter((t) => re.test(String(t.text ?? ''))).map((t) => `${t.source}: "${String(t.text).slice(0, 120)}"`);
}

export interface M1M2Input {
  /** Cutting date (yyyy-mm-dd) of the balance pieces cut from the Aanchal 6100 bars (invoice 1340). */
  date: string | null;
  shift: string | null;
  operator: string | null;
  labourBy: 'INHOUSE' | 'CONTRACTOR' | null;
  /** Balance pieces cut per mark from the Aanchal 6100 bars (new back-dated entries; entry #10's 28 are not here). */
  pcs: Record<string, number>;
  /** Satya's / Puja's word on store row #27: USED = entry #10 was cut from it, FREE = not from it, null = not given. */
  row27: 'USED' | 'FREE' | null;
  /** fill=true: post exactly the balance to reach the short-supply qty (date = given date, else today). */
  fill: boolean;
  /** Short-supply quantity per mark, when Puja corrects the recorded figure. */
  short: Record<string, number>;
  /** Mark of a found entry with no M1 / M2 on it: "E123=M1" (entry no. -> mark). */
  entryMark: Record<number, string>;
  errors: string[];
}

/**
 * The job's input box: "date=2026-12-08; M1=180; M2=70; row27=used; shift=A; operator=Raju; labour=inhouse;
 * M1short=225; M2short=90" (any order, ";" "," or new lines between; keys case-insensitive). Empty = no inputs.
 * Nothing is guessed: a value that cannot be read is an error and the job refuses to apply.
 */
export function parseM1M2Input(text: string | null | undefined, marks: readonly string[] = ['M1', 'M2'], today?: string): M1M2Input {
  const out: M1M2Input = { date: null, shift: null, operator: null, labourBy: null, pcs: {}, row27: null, fill: false, short: {}, entryMark: {}, errors: [] };
  const known = new Set(marks.map((m) => m.toUpperCase()));
  for (const part of String(text ?? '').split(/[;,\n]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^([^=:]+)\s*[=:]\s*(.*)$/.exec(p);
    if (!m) {
      out.errors.push(`"${p}" – write key=value`);
      continue;
    }
    const key = m[1].trim().toUpperCase().replace(/\s+/g, '');
    const val = m[2].trim();
    const int = () => {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0) {
        out.errors.push(`${m[1].trim()}: "${val}" is not a whole number`);
        return null;
      }
      return n;
    };
    if (key === 'DATE' || key === 'CUTDATE' || key === 'CUTTINGDATE') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(Date.parse(val))) out.errors.push(`date: "${val}" – use yyyy-mm-dd`);
      else if (today && val > today) out.errors.push(`date ${val} is in the future`);
      else out.date = val;
    } else if (key === 'SHIFT') {
      const s = val.toUpperCase();
      if (!['A', 'B', 'C'].includes(s)) out.errors.push(`shift: "${val}" – A, B or C`);
      else out.shift = s;
    } else if (key === 'OPERATOR') out.operator = val.slice(0, 100) || null;
    else if (key === 'LABOUR' || key === 'LABOURBY') {
      const v = val.toUpperCase().replace(/[\s-]+/g, '');
      if (v !== 'INHOUSE' && v !== 'CONTRACTOR') out.errors.push(`labour: "${val}" – inhouse or contractor`);
      else out.labourBy = v;
    } else if (key === 'FILL') {
      const v = val.toUpperCase();
      if (!['TRUE', 'YES', '1', 'FALSE', 'NO', '0'].includes(v)) out.errors.push(`fill: "${val}" – true or false`);
      else out.fill = ['TRUE', 'YES', '1'].includes(v);
    } else if (key === 'ROW27') {
      const v = val.toUpperCase();
      if (v !== 'USED' && v !== 'FREE') out.errors.push(`row27: "${val}" – used or free`);
      else out.row27 = v;
    } else if (/^E\d+$/.test(key)) {
      const mk = val.toUpperCase().replace(/\s+/g, '');
      if (!known.has(mk)) out.errors.push(`${m[1].trim()}: "${val}" – ${[...known].join(' or ')}`);
      else out.entryMark[Number(key.slice(1))] = mk;
    } else if (key.endsWith('SHORT') && known.has(key.slice(0, -5))) {
      const n = int();
      if (n !== null) out.short[key.slice(0, -5)] = n;
    } else if (known.has(key)) {
      const n = int();
      if (n !== null) out.pcs[key] = n;
    } else out.errors.push(`unknown input "${m[1].trim()}"`);
  }
  if (Object.values(out.pcs).some((n) => n > 0) && !out.date) out.errors.push('pieces given without the cutting date (date=yyyy-mm-dd)');
  return out;
}

/**
 * Material of the balance pieces by lot (Puja 09-12-2026): the lots' bars allocated to the order give `ppb` pieces each,
 * taken lot by lot in the given order; entries (in entry order) take their pieces from them. Pieces beyond the lots'
 * bars stay unassigned (`over`).
 */
export function splitByLots(lots: { lotId: number; bars: number }[], ppb: number, entries: { id: number; pcs: number }[]): { byEntry: Map<number, { lotId: number; pcs: number }[]>; over: number } {
  const cap = lots.map((l) => ({ lotId: l.lotId, left: Math.max(0, Math.floor(l.bars)) * Math.max(0, Math.floor(ppb)) }));
  const byEntry = new Map<number, { lotId: number; pcs: number }[]>();
  let over = 0;
  let k = 0;
  for (const e of entries) {
    let need = Math.max(0, Math.floor(e.pcs));
    const parts: { lotId: number; pcs: number }[] = [];
    while (need > 0 && k < cap.length) {
      const take = Math.min(need, cap[k].left);
      if (take > 0) parts.push({ lotId: cap[k].lotId, pcs: take });
      cap[k].left -= take;
      need -= take;
      if (cap[k].left <= 0) k += 1;
    }
    over += need;
    byEntry.set(e.id, parts);
  }
  return { byEntry, over };
}
