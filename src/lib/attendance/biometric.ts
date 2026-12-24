// Biometric punches (Puja 20-12-2026: "punch-in report through biometric … and validation via the in-house app i.e.
// manual entry register"). Pure module (tests/biometric.test.ts).
// - parsePunchCsv: the device's export (eSSL / ZKTeco style CSV or a sheet saved as CSV): a user id / emp code column
//   and either one date-time column or a date + a time column. Header names are matched loosely; dd-mm-yyyy and
//   yyyy-mm-dd both read. Rows that cannot be read are counted, never guessed.
// - dayPunches: first in / last out per device user for one day.
// - compareWithRegister: biometric vs the manual register line – status / in / out differences beyond the tolerance.

export interface Punch { userId: string; at: string /* yyyy-mm-dd HH:MM:SS local */; device: string | null }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Device ids "00012" and "12" are the same person; emp codes keep letters. */
export const userKey = (s: string | null | undefined) => {
  const t = String(s ?? '').trim().toUpperCase();
  return /^\d+$/.test(t) ? String(Number(t)) : t.replace(/\s+/g, '');
};

function splitCsv(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === sep && !q) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function readDate(s: string): string | null {
  const t = s.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(t);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
function readTime(s: string): string | null {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[4]) h = (h % 12) + (m[4].toUpperCase() === 'PM' ? 12 : 0);
  if (h > 23 || Number(m[2]) > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}:${m[3] ?? '00'}`;
}

/**
 * Savior "PUNCH.TXT" (Ceebuild factory reader 00014, Puja 24-12-2026): Sr. No. / Card No. / dd/mm/yyyy HH:MM:SS / Reader Id
 * in blocks under "Error Code & Desc". Only block 00 (Valid Punch) is a punch; the others (Invalid Finger …) are skipped.
 */
export function parseSaviorTxt(text: string): { punches: Punch[]; skipped: number; columns: string } | null {
  if (!/Card No\./i.test(text) || !/Reader Id/i.test(text)) return null;
  const punches: Punch[] = [];
  let skipped = 0;
  let valid = false;
  for (const l of text.split(/\r?\n/)) {
    const e = /Error Code & Desc\s*:\s*(\d+)/i.exec(l);
    if (e) {
      valid = Number(e[1]) === 0;
      continue;
    }
    const m = /^\s*\d+\s+(\S+)\s+(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2}:\d{2})\s+(\S+)\s*$/.exec(l);
    if (!m) continue;
    if (!valid || /^f+$/i.test(m[1])) skipped++;
    else punches.push({ userId: userKey(m[1]), at: `${m[4]}-${m[3]}-${m[2]} ${m[5]}`, device: `Reader ${m[6]}` });
  }
  return { punches, skipped, columns: 'Savior punch report: Card No., Punch Date and Time' };
}

export function parsePunchCsv(text: string): { punches: Punch[]; skipped: number; columns: string } {
  const savior = parseSaviorTxt(text);
  if (savior) return savior;
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { punches: [], skipped: 0, columns: 'empty file' };
  const sep = (lines[0].match(/\t/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const head = splitCsv(lines[0], sep).map(norm);
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iUser = find('empcode', 'employeecode', 'userid', 'enrollno', 'enrollid', 'acno', 'cardno', 'badgeno', 'employeeid', 'empid', 'id', 'code');
  const iDt = find('datetime', 'punchtime', 'logtime', 'checktime', 'attendancetime', 'timestamp');
  const iDate = iDt >= 0 ? -1 : find('date', 'logdate', 'punchdate');
  const iTime = iDt >= 0 ? -1 : find('time', 'logtime', 'punch');
  const iDev = find('device', 'terminal', 'machine', 'location');
  if (iUser < 0 || (iDt < 0 && (iDate < 0 || iTime < 0))) return { punches: [], skipped: lines.length - 1, columns: `not read – need a user id / emp code column and date-time (found: ${head.join(', ')})` };
  const punches: Punch[] = [];
  let skipped = 0;
  for (const l of lines.slice(1)) {
    const c = splitCsv(l, sep);
    const user = userKey(c[iUser]);
    const raw = iDt >= 0 ? c[iDt] ?? '' : `${c[iDate] ?? ''} ${c[iTime] ?? ''}`;
    const d = readDate(raw);
    const t = readTime(iDt >= 0 ? raw.replace(/^\S+\s*/, '') || raw : c[iTime] ?? '');
    if (!user || !d || !t) {
      skipped++;
      continue;
    }
    punches.push({ userId: user, at: `${d} ${t}`, device: iDev >= 0 ? c[iDev] || null : null });
  }
  return { punches, skipped, columns: `user=${head[iUser]}, ${iDt >= 0 ? `date-time=${head[iDt]}` : `date=${head[iDate]}, time=${head[iTime]}`}` };
}

export interface DayPunch { userId: string; firstIn: string; lastOut: string | null; count: number }

/** First in / last out (HH:MM) per user for the punches of one day (a single punch = in only). */
export function dayPunches(rows: { userId: string; at: string }[]): Map<string, DayPunch> {
  const out = new Map<string, DayPunch>();
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = userKey(r.userId);
    const hm = r.at.slice(11, 16);
    const cur = out.get(k);
    if (!cur) out.set(k, { userId: k, firstIn: hm, lastOut: null, count: 1 });
    else {
      cur.count++;
      cur.lastOut = hm;
    }
  }
  return out;
}

const mins = (hm: string | null) => (hm && /^\d{2}:\d{2}/.test(hm) ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) : null);

/** Biometric vs the manual register line: the differences (empty = matches). */
export function compareWithRegister(bio: DayPunch | null, reg: { status: string | null; inTime: string | null; outTime: string | null }, tolMin: number): string[] {
  const out: string[] = [];
  const present = reg.status === 'PRESENT' || reg.status === 'HALF_DAY';
  if (!bio) {
    if (present) out.push('marked present – no biometric punch');
    return out;
  }
  if (!reg.status) return ['punched in – not in the register yet'];
  if (!present) return [`punched ${bio.firstIn} – register says ${reg.status.replace('_', ' ').toLowerCase()}`];
  const di = mins(reg.inTime) !== null ? Math.abs(mins(reg.inTime)! - mins(bio.firstIn)!) : null;
  if (di !== null && di > tolMin) out.push(`in: register ${reg.inTime} vs punch ${bio.firstIn}`);
  if (bio.lastOut && mins(reg.outTime) !== null && Math.abs(mins(reg.outTime)! - mins(bio.lastOut)!) > tolMin) out.push(`out: register ${reg.outTime} vs punch ${bio.lastOut}`);
  if (!bio.lastOut && reg.outTime) out.push('no out punch');
  return out;
}
