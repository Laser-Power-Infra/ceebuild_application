/**
 * Job-work bill -> order through the legacy Material Transaction sheet (Samrat's file S1, Puja 17-12-2026 "month-wise
 * backward mapping on the complete material movement"). Each bill is the material that came back: the IN entry (docket) of
 * the same party near the bill date with a close weight. The docket's marks carry the planning no., so its kg per order is
 * known; one truck often holds marks of several orders, then the bill is shared by kg. Pure (tested).
 */
export interface MoveDocket {
  docket: string;
  date: string;
  partyId: number | null;
  party: string | null;
  kg: number;
  /** kg per app order; kg whose order is not known is only in kg. */
  orders: Map<number, number>;
}

export interface MovementBill {
  key: string;
  date: string;
  kg: number | null;
  partyOk: (m: { partyId: number | null; party: string | null }) => boolean;
}

export interface MovementHit {
  docket: string;
  date: string;
  kg: number;
  parts: { orderId: number; share: number }[];
  /** Share of the docket's kg whose order is known (0..1). */
  known: number;
}

const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86_400_000;

/** One docket to one bill: closest weight first, then closest date; a docket is never used for two bills. */
export function assignDockets(bills: MovementBill[], dockets: MoveDocket[], o: { days: number; kgTolPct: number }): Map<string, MovementHit> {
  const pairs: { b: MovementBill; d: MoveDocket; off: number; gap: number }[] = [];
  for (const b of bills) {
    if (!b.kg || b.kg <= 0) continue;
    for (const d of dockets) {
      const gap = Math.abs(day(d.date) - day(b.date));
      if (gap > o.days || !b.partyOk(d)) continue;
      const off = (Math.abs(d.kg - b.kg) / b.kg) * 100;
      if (off <= o.kgTolPct) pairs.push({ b, d, off, gap });
    }
  }
  pairs.sort((x, y) => Math.round(x.off) - Math.round(y.off) || x.gap - y.gap || x.off - y.off);
  const out = new Map<string, MovementHit>();
  const used = new Set<MoveDocket>();
  for (const p of pairs) {
    if (out.has(p.b.key) || used.has(p.d)) continue;
    used.add(p.d);
    const known = [...p.d.orders.values()].reduce((t, k) => t + k, 0);
    out.set(p.b.key, {
      docket: p.d.docket,
      date: p.d.date,
      kg: p.d.kg,
      known: p.d.kg > 0 ? known / p.d.kg : 0,
      parts: shares([...p.d.orders]),
    });
  }
  return out;
}

/** Shares of 1 in the kg ratio, rounded to 4 decimals, the rounding on the biggest. */
export function shares(kg: [number, number][]): { orderId: number; share: number }[] {
  const rows = kg.filter(([, k]) => k > 0).sort((a, b) => b[1] - a[1]);
  const sum = rows.reduce((t, [, k]) => t + k, 0);
  if (!sum) return [];
  const out = rows.map(([orderId, k]) => ({ orderId, share: Math.round((k / sum) * 10000) / 10000 })).filter((x) => x.share > 0);
  const diff = 1 - out.reduce((t, x) => t + x.share, 0);
  if (out.length) out[0].share = Math.round((out[0].share + diff) * 10000) / 10000;
  return out;
}
