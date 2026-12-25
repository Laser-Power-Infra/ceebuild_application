// Mill TC values vs OUR internal checks (Puja 25-12-2026, RM receipt rule): per lot / heat, every property read from the
// supplier's TC is compared with the value our own check found (NABL / in-house lab report, QC incoming readings) and
// with the IS limit. Pure rules, unit-tested in tests/tcInternal.test.ts.

export interface TcInternalRow {
  param: string;
  tc: number | null;
  internal: number | null;
  limit: string | null;
  /** OK | DIFFERS (TC and our value apart by more than the tolerance) | OUT_OF_LIMIT (our value outside the IS limit) | INTERNAL_PENDING */
  status: 'OK' | 'DIFFERS' | 'OUT_OF_LIMIT' | 'INTERNAL_PENDING';
}

export interface Limit {
  param: string;
  min: number | null;
  max: number | null;
}

const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(x) ? x : null;
};
const fmt = (l: Limit) => (l.min !== null && l.max !== null ? `${l.min}–${l.max}` : l.min !== null ? `≥ ${l.min}` : l.max !== null ? `≤ ${l.max}` : null);

/** Property name as written on a lab report ("Carbon", "C %", "Yield strength", "El.") → TC key. */
export function paramKey(raw: string): string | null {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!s) return null;
  const map: [RegExp, string][] = [
    [/^(C|CARBON)$/, 'C'],
    [/^(MN|MANGANESE)$/, 'Mn'],
    [/^(S|SULPHUR|SULFUR)$/, 'S'],
    [/^(P|PHOSPHORUS|PHOSPHOROUS)$/, 'P'],
    [/^(SI|SILICON)$/, 'Si'],
    [/^(CE|CEV|CARBONEQUIVALENT)$/, 'CE'],
    [/^(YS|YIELD|YIELDSTRENGTH|YIELDSTRESS|RE|REH)$/, 'YS'],
    [/^(UTS|TS|TENSILE|TENSILESTRENGTH|ULTIMATETENSILESTRENGTH|RM)$/, 'UTS'],
    [/^(EL|ELONGATION|E|A)$/, 'EL'],
  ];
  for (const [re, k] of map) if (re.test(s)) return k;
  return null;
}

/**
 * Compare one heat: `tc` = values read from the TC (chem + mech), `internal` = our values by TC key, `limits` = the
 * grade limits. tolPct = allowed relative difference between TC and our value (chemistry and mechanical alike).
 */
export function compareTcInternal(tc: Record<string, unknown>, internal: Record<string, unknown> | null, limits: Limit[], tolPct: number): TcInternalRow[] {
  const keys = new Set<string>([...Object.keys(tc).filter((k) => n(tc[k]) !== null), ...Object.keys(internal ?? {}).filter((k) => n(internal![k]) !== null)]);
  const out: TcInternalRow[] = [];
  for (const k of keys) {
    const t = n(tc[k]);
    const i = internal ? n(internal[k]) : null;
    const lim = limits.find((l) => l.param.toUpperCase() === k.toUpperCase()) ?? null;
    const limit = lim ? fmt(lim) : null;
    if (!internal || i === null) {
      out.push({ param: k, tc: t, internal: null, limit, status: 'INTERNAL_PENDING' });
      continue;
    }
    if (lim && ((lim.min !== null && i < lim.min) || (lim.max !== null && i > lim.max))) {
      out.push({ param: k, tc: t, internal: i, limit, status: 'OUT_OF_LIMIT' });
      continue;
    }
    const base = Math.max(Math.abs(t ?? 0), Math.abs(i), 1e-9);
    const differs = t !== null && (Math.abs(t - i) / base) * 100 > tolPct;
    out.push({ param: k, tc: t, internal: i, limit, status: differs ? 'DIFFERS' : 'OK' });
  }
  return out.sort((a, b) => a.param.localeCompare(b.param));
}

/** Lot status from its rows: worst first. */
export function tcInternalStatus(rows: TcInternalRow[]): 'OK' | 'DIFFERS' | 'OUT_OF_LIMIT' | 'INTERNAL_PENDING' | 'NO_TC' {
  if (!rows.length) return 'NO_TC';
  if (rows.some((r) => r.status === 'OUT_OF_LIMIT')) return 'OUT_OF_LIMIT';
  if (rows.some((r) => r.status === 'DIFFERS')) return 'DIFFERS';
  if (rows.every((r) => r.status === 'INTERNAL_PENDING')) return 'INTERNAL_PENDING';
  return 'OK';
}

/** Internal values from a NABL / lab report's rows ({ property, found }). */
export function internalFromReportRows(rows: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const k = paramKey(String(o.property ?? ''));
    const v = n(o.found);
    if (k && v !== null) out[k] = v;
  }
  return out;
}
