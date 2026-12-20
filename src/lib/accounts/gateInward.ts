// Gate inward sheet helpers (AD Report IN-OUT, Puja 20-12-2026). Pure.
const MON: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** "15-Apr-24", "15/04/2024", "2024-04-15", "4/15/2024 10:12:00" (Google Forms timestamp, m/d/yyyy) -> YYYY-MM-DD. */
export function gateDate(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[-\s/.]([A-Za-z]{3})[A-Za-z]*[-\s/.](\d{2,4})/);
  if (m && MON[m[2].toUpperCase()]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${MON[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(\s+\d{1,2}:\d{2})?/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    // a time part = Google Forms timestamp (m/d/yyyy); otherwise the Indian d/m/yyyy
    const [d, mo] = m[4] ? [m[2], m[1]] : [m[1], m[2]];
    if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return null;
}

/** kg of a gate row: KG / KGS as is, MT / MTS x 1000, else null (pieces, sets, metres are not weight). */
export function gateKg(unit: string | null, qty: number | null): number | null {
  if (qty == null || !Number.isFinite(qty) || qty <= 0) return null;
  const u = String(unit ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (u === 'KG' || u === 'KGS') return qty;
  if (u === 'MT' || u === 'MTS' || u === 'TON' || u === 'TONS') return qty * 1000;
  return null;
}
