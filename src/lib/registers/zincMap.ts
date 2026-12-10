// Zinc issued -> galvanising lots, auto mapping (Puja 09-12-2026: "Zinc issued auto mapping to the lot based on zinc
// ratio decided or fixed at contract level"). Pure, client-safe; tests in tests/zincMap.test.ts.
//
// Ratio of a lot (zinc kg per 100 kg black sent), first that applies:
//   1. LOT_DECIDED      – decided on the lot by Admin with a reason (galv_lot_zinc_ratio)
//   2. CONTRACT_ITEM    – the galvaniser's GI rate contract (vendor_rate_contracts, process GALVANISING, "zinc x %" in
//                         the basis) in force on the OUT date, line(s) of the lot's item type (pipe / thin / structural);
//                         several item types in one lot = weighted by their kg
//   3. CONTRACT_DEFAULT – the galvaniser's default line (a line without an item type, else the one % all lines share,
//                         else the structural line)
//   4. LOT_TYPED        – the % stored on the lot before 09-12-2026 (typed, or stamped from the contract at OUT)
//   5. MASTER           – Costing Master GALV_ZINC_PCT of the galvaniser
// Zinc required of a lot = black kg sent × ratio / 100.
//
// Mapping (per galvaniser): MANUAL rows (Admin, reason) stay as they are; the rest of every issue is spread AUTO over
// the galvaniser's lots: first the lot the issue names (zinc sent on the same OUT challan), then the lots oldest OUT
// first (FIFO), each lot up to its required − already mapped. What is left of an issue = advance with the galvaniser,
// mapped to the next lots as they go OUT (the mapping is rebuilt on every zinc issue / OUT lot / ratio change).
// A zinc return (negative kg) first reduces the unmapped balance of the latest issues before it.

import { giClass, type GiClass, type GiSpec } from '@/lib/accounts/giContract';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const EPS = 0.0005;

export type ZincRatioSource = 'LOT_DECIDED' | 'CONTRACT_ITEM' | 'CONTRACT_DEFAULT' | 'LOT_TYPED' | 'MASTER';
export const ZINC_RATIO_SOURCE_LABEL: Record<ZincRatioSource, string> = {
  LOT_DECIDED: 'Decided on the lot',
  CONTRACT_ITEM: 'GI contract – item line',
  CONTRACT_DEFAULT: 'GI contract – default line',
  LOT_TYPED: '% stored on the lot',
  MASTER: 'Costing Master GALV_ZINC_PCT',
};

export interface ContractZincLine {
  item: string;
  spec: GiSpec | null;
  zincPct: number | null;
  effectiveFrom: string;
  validTo: string | null;
}
export interface LotItemFig {
  /** Section / item text (e.g. "FLAT 50x6", "PIPE 40 NB"). */
  text: string;
  kg: number | null;
}
export interface ZincRatio {
  pct: number | null;
  source: ZincRatioSource | null;
  /** Where the ratio comes from, in words. */
  label: string;
  note: string | null;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/** Contract lines with a zinc % in force on `date`, latest per item + spec; IS lines preferred when the galvaniser has them. */
export function liveZincLines(lines: ContractZincLine[], date: string): ContractZincLine[] {
  const live = lines.filter((l) => l.zincPct !== null && l.effectiveFrom <= date && (!l.validTo || l.validTo >= date)).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const seen = new Set<string>();
  const latest: ContractZincLine[] = [];
  for (const l of live) {
    const k = `${l.item.toUpperCase().trim()}|${l.spec ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    latest.push(l);
  }
  // The lot's coating spec is not recorded: IS (86 micron, 610 g/m² – the standard) when the contract has IS lines.
  const is = latest.filter((l) => l.spec === 'IS' || l.spec === null);
  return is.length ? is : latest;
}

const distinct = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);

/** The galvaniser's default line: a line without an item type, else the one % all lines share, else the structural line. */
export function defaultZincLine(lines: ContractZincLine[]): { pct: number | null; why: string } {
  const generic = lines.filter((l) => giClass(l.item) === null);
  const g = distinct(generic.map((l) => l.zincPct!));
  if (g.length === 1) return { pct: g[0], why: `line "${generic[0].item}"` };
  const all = distinct(lines.map((l) => l.zincPct!));
  if (all.length === 1) return { pct: all[0], why: 'all contract lines' };
  const st = lines.filter((l) => giClass(l.item) === 'STRUCTURAL');
  const s = distinct(st.map((l) => l.zincPct!));
  if (s.length === 1) return { pct: s[0], why: `structural line "${st[0].item}"` };
  return { pct: null, why: `zinc % differs by line (${all.join(' / ')} %)` };
}

/** Ratio of one lot (see the header for the order). */
export function pickLotZincRatio(input: {
  date: string;
  decided: { pct: number; reason: string; by: string | null } | null;
  lines: ContractZincLine[];
  items: LotItemFig[];
  typedPct: number | null;
  master: { pct: number | null; note: string | null } | null;
}): ZincRatio {
  const { decided } = input;
  if (decided) return { pct: decided.pct, source: 'LOT_DECIDED', label: `Decided on the lot: ${decided.reason}${decided.by ? ` (${decided.by})` : ''}`, note: null };
  const live = liveZincLines(input.lines, input.date);
  let note: string | null = null;
  if (live.length) {
    // Item types of the lot, kg per type.
    const kgByClass = new Map<GiClass, number>();
    let unknownItems = 0;
    for (const it of input.items) {
      const c = giClass(it.text);
      if (!c) {
        unknownItems++;
        continue;
      }
      kgByClass.set(c, (kgByClass.get(c) ?? 0) + Math.max(0, it.kg ?? 0));
    }
    if (kgByClass.size && !unknownItems) {
      const per: { cls: GiClass; pct: number; kg: number; items: string[] }[] = [];
      let ok = true;
      for (const [cls, kg] of kgByClass) {
        const m = live.filter((l) => giClass(l.item) === cls);
        const v = distinct(m.map((l) => l.zincPct!));
        if (!v.length) {
          ok = false;
          break;
        }
        // Several lines of the same item type with different % (e.g. two flat bands): the highest applies.
        per.push({ cls, pct: v[v.length - 1], kg, items: m.map((l) => l.item) });
      }
      if (ok && per.length) {
        const totKg = per.reduce((s, p) => s + p.kg, 0);
        const vals = distinct(per.map((p) => p.pct));
        const pct = vals.length === 1 ? vals[0] : totKg > EPS ? r3(per.reduce((s, p) => s + p.pct * p.kg, 0) / totKg) : vals[vals.length - 1];
        const what = per.map((p) => `${p.items[0]} ${fmt(p.pct)} %`).join(', ');
        return {
          pct,
          source: 'CONTRACT_ITEM',
          label: `GI contract on ${input.date}: ${what}${vals.length > 1 ? (totKg > EPS ? ' – weighted by kg' : ' – highest (kg not known)') : ''}`,
          note: null,
        };
      }
      if (!ok) note = 'No contract line for an item type of the lot – default line used';
    } else if (unknownItems) note = 'Item type of the lot not known – default line used';
    const d = defaultZincLine(live);
    if (d.pct !== null) return { pct: d.pct, source: 'CONTRACT_DEFAULT', label: `GI contract on ${input.date}: ${d.why} – zinc ${fmt(d.pct)} %`, note };
    note = `GI contract: ${d.why} – decide the lot ratio`;
  }
  if (input.typedPct !== null) return { pct: input.typedPct, source: 'LOT_TYPED', label: `${fmt(input.typedPct)} % stored on the lot (no GI contract zinc % on the OUT date)`, note };
  if (input.master?.pct !== null && input.master?.pct !== undefined)
    return { pct: input.master.pct, source: 'MASTER', label: `Costing Master GALV_ZINC_PCT ${fmt(input.master.pct)} %`, note };
  return { pct: null, source: null, label: 'No zinc ratio', note: note ?? input.master?.note ?? 'No GI contract zinc % for the galvaniser on the OUT date' };
}

// ---------------------------------------------------------------- FIFO mapping

export interface MapIssue {
  id: number;
  date: string;
  kg: number;
  /** The lot the issue was entered against (zinc sent on the same OUT challan), if any. */
  lotId: number | null;
}
export interface MapLot {
  id: number;
  date: string;
  /** null = no ratio → not mappable. */
  requiredKg: number | null;
}
export interface ManualAlloc {
  issueId: number;
  lotId: number;
  kg: number;
}
export interface ZincAlloc {
  issueId: number;
  lotId: number;
  kg: number;
  basis: 'AUTO' | 'MANUAL';
}
export interface ZincMapResult {
  allocations: ZincAlloc[];
  lots: Map<number, { requiredKg: number | null; mappedKg: number; shortKg: number; excessKg: number }>;
  issues: Map<number, { kg: number; mappedKg: number; advanceKg: number }>;
  requiredKg: number;
  issuedKg: number;
  mappedKg: number;
  /** Issued but not on any lot = lying with the galvaniser for the next lots. */
  advanceKg: number;
  /** Sum of the lots' short kg = still to be issued by us. */
  dueKg: number;
  /** Lots without a ratio (their zinc is not counted). */
  lotsWithoutRatio: number;
  /** Zinc returned beyond what was unmapped (mapped zinc came back). */
  returnExcessKg: number;
}

const byDate = <T extends { date: string; id: number }>(a: T, b: T) => a.date.localeCompare(b.date) || a.id - b.id;

/** One galvaniser: allocate its zinc issues to its lots (MANUAL kept, AUTO = named lot first, then FIFO). */
export function allocateZinc(issues: MapIssue[], lots: MapLot[], manual: ManualAlloc[] = []): ZincMapResult {
  const lotIds = new Set(lots.map((l) => l.id));
  const issueIds = new Set(issues.map((i) => i.id));
  const man = manual.filter((m) => lotIds.has(m.lotId) && issueIds.has(m.issueId) && m.kg > EPS);
  const lotLeft = new Map<number, number>();
  for (const l of lots) lotLeft.set(l.id, l.requiredKg === null ? 0 : Math.max(0, l.requiredKg));
  for (const m of man) lotLeft.set(m.lotId, (lotLeft.get(m.lotId) ?? 0) - m.kg);

  const pos = issues.filter((i) => i.kg > 0).sort(byDate);
  const left = new Map<number, number>();
  for (const i of pos) left.set(i.id, i.kg - man.filter((m) => m.issueId === i.id).reduce((s, m) => s + m.kg, 0));
  // Returns: reduce the unmapped balance of the latest issues on / before the return, then any other.
  let returnExcess = 0;
  for (const r of issues.filter((i) => i.kg < 0).sort(byDate)) {
    let back = -r.kg;
    const order = [...pos.filter((i) => i.date <= r.date).reverse(), ...pos.filter((i) => i.date > r.date)];
    for (const i of order) {
      if (back <= EPS) break;
      const l = left.get(i.id) ?? 0;
      if (l <= EPS) continue;
      const t = Math.min(l, back);
      left.set(i.id, l - t);
      back -= t;
    }
    returnExcess += Math.max(0, back);
  }

  const auto = new Map<string, number>();
  const put = (issueId: number, lotId: number, kg: number) => {
    const k = `${issueId}|${lotId}`;
    auto.set(k, (auto.get(k) ?? 0) + kg);
    left.set(issueId, (left.get(issueId) ?? 0) - kg);
    lotLeft.set(lotId, (lotLeft.get(lotId) ?? 0) - kg);
  };
  // 1. the lot the issue names
  for (const i of pos) {
    if (i.lotId === null || !lotIds.has(i.lotId)) continue;
    const t = Math.min(left.get(i.id) ?? 0, lotLeft.get(i.lotId) ?? 0);
    if (t > EPS) put(i.id, i.lotId, t);
  }
  // 2. FIFO: issues oldest first over lots oldest OUT first
  const fifo = [...lots].sort(byDate);
  let li = 0;
  for (const i of pos) {
    while ((left.get(i.id) ?? 0) > EPS && li < fifo.length) {
      const lot = fifo[li];
      const room = lotLeft.get(lot.id) ?? 0;
      if (room <= EPS) {
        li++;
        continue;
      }
      put(i.id, lot.id, Math.min(left.get(i.id) ?? 0, room));
    }
  }

  const allocations: ZincAlloc[] = [
    ...man.map((m) => ({ issueId: m.issueId, lotId: m.lotId, kg: r3(m.kg), basis: 'MANUAL' as const })),
    ...[...auto].map(([k, kg]) => {
      const [issueId, lotId] = k.split('|').map(Number);
      return { issueId, lotId, kg: r3(kg), basis: 'AUTO' as const };
    }),
  ].filter((a) => a.kg > EPS);

  const lotOut = new Map<number, { requiredKg: number | null; mappedKg: number; shortKg: number; excessKg: number }>();
  for (const l of lots) {
    const mapped = r3(allocations.filter((a) => a.lotId === l.id).reduce((s, a) => s + a.kg, 0));
    const req = l.requiredKg === null ? null : r3(l.requiredKg);
    lotOut.set(l.id, { requiredKg: req, mappedKg: mapped, shortKg: req === null ? 0 : r3(Math.max(0, req - mapped)), excessKg: r3(Math.max(0, mapped - (req ?? 0))) });
  }
  const issueOut = new Map<number, { kg: number; mappedKg: number; advanceKg: number }>();
  for (const i of issues) {
    const mapped = r3(allocations.filter((a) => a.issueId === i.id).reduce((s, a) => s + a.kg, 0));
    issueOut.set(i.id, { kg: r3(i.kg), mappedKg: mapped, advanceKg: i.kg > 0 ? r3(Math.max(0, left.get(i.id) ?? 0)) : 0 });
  }
  const requiredKg = r3(lots.reduce((s, l) => s + (l.requiredKg ?? 0), 0));
  const issuedKg = r3(issues.reduce((s, i) => s + i.kg, 0));
  const mappedKg = r3(allocations.reduce((s, a) => s + a.kg, 0));
  return {
    allocations,
    lots: lotOut,
    issues: issueOut,
    requiredKg,
    issuedKg,
    mappedKg,
    advanceKg: r3([...issueOut.values()].reduce((s, i) => s + i.advanceKg, 0)),
    dueKg: r3([...lotOut.values()].reduce((s, l) => s + l.shortKg, 0)),
    lotsWithoutRatio: lots.filter((l) => l.requiredKg === null).length,
    returnExcessKg: r3(returnExcess),
  };
}

/** AUTO rows stored vs the mapping now: true when they differ (the stored mapping needs a re-map). */
export function autoRowsDiffer(stored: { issueId: number; lotId: number; kg: number }[], now: ZincAlloc[]): boolean {
  const key = (a: { issueId: number; lotId: number; kg: number }) => `${a.issueId}|${a.lotId}|${r3(a.kg).toFixed(3)}`;
  const s = stored.map(key).sort();
  const n = now.filter((a) => a.basis === 'AUTO').map(key).sort();
  return s.length !== n.length || s.some((x, i) => x !== n[i]);
}
