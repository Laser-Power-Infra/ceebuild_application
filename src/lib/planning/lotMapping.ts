// RM receipt auto-mapping (Puja 28-11-2026). Pure functions, all lengths in whole mm.
//
// Rules:
//  - Every received lot (section + measured length + nos) is mapped against the open demand of
//    its section (pieces still to cut: order, mark, length, qty).
//  - Measured >= ordered: cut as planned (Accept).
//  - Shorter: re-nest the lot: first the planned pieces as far as they fit, then the best fill
//    from any mark of that section. If that gives more extra scrap than the limit, the tightest
//    (least-scrap) pattern over the whole demand is tried. Within the limit -> "Accept – re-planned"
//    plus a debit note for the short length. Otherwise the WHOLE lot is rejected.
//  - The decision is per lot (section + length, all nos together), never per bar.
//  - Remnants >= minOffcutMm go back to store; shorter leftovers are scrap.

/** VENDOR_HOLD (Puja 06-12-2026): waiting for the vendor's reply – kept like an override, its bars are not cut. */
export type LotDecisionCode = 'PENDING' | 'ACCEPTED' | 'ACCEPTED_REPLANNED' | 'REJECTED' | 'DEBIT_NOTE' | 'VENDOR_HOLD';

export interface DemandPiece {
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  qty: number;
  sectionKey?: string;
}

export interface MapLotInput {
  id: number;
  sectionKey: string;
  sectionLabel: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  kgPerM: number | null;
  /** Piece lengths the bar was ordered for (indent pattern), null when not known. */
  plannedCuts: number[] | null;
  /** RM rate Rs/kg used for the debit note (null: not priced). */
  ratePerKg: number | null;
  /** Admin override: this decision is kept, the mapping is still shown. */
  overrideDecision?: LotDecisionCode | null;
}

export interface MapSettings {
  kerfMm: number;
  endAllowanceMm: number;
  minOffcutMm: number;
  /** Max extra scrap % over the planned pattern for "Accept – re-planned". */
  scrapLimitPct: number;
  /** The receiving order: its pieces are used first; other open orders only when they cut scrap within the limit. */
  ownOrderId?: number;
}

export interface MappedCut {
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
}

export interface LotPattern {
  /** Cuts of one bar (marks of the first bar). */
  cuts: MappedCut[];
  /** All pieces the `bars` bars give, per order and mark. */
  takes: (MappedCut & { qty: number })[];
  bars: number;
  /** Leftover per bar that goes back to store (>= min offcut), else 0. */
  remnantMm: number;
  /** Scrap per bar (mm): bar - pieces - store remnant (kerf and trims included). */
  scrapMm: number;
}

export interface LotMapping {
  lotId: number;
  sectionKey: string;
  sectionLabel: string;
  orderedLengthMm: number;
  measuredLengthMm: number;
  nos: number;
  planned: { cuts: number[]; scrapMm: number; scrapPct: number; piecesPerBar: number };
  patterns: LotPattern[];
  /** 'PLANNED_FIRST' | 'BEST_FIT' | 'AS_PLANNED' | 'NONE' */
  method: string;
  piecesPlanned: number;
  piecesGot: number;
  piecesGained: number;
  /** Planned pieces (by length) the lot no longer gives: move to the shortfall. */
  lostByLength: { lengthMm: number; pcs: number }[];
  scrapKg: number;
  scrapPct: number;
  extraScrapPct: number;
  remnants: { lengthMm: number; count: number }[];
  unusedBars: number;
  autoDecision: LotDecisionCode;
  decision: LotDecisionCode;
  reason: string;
  debitKg: number;
  debitAmount: number | null;
}

export interface MapResult {
  lots: LotMapping[];
  /** Pieces still uncut after all accepted lots (this order's demand only). */
  shortfall: DemandPiece[];
  /** Lots rejected, in totality: what purchase sends back. */
  rejected: { sectionLabel: string; lengthMm: number; nos: number; wtKg: number | null }[];
  debitNotes: { lotId: number; sectionLabel: string; orderedLengthMm: number; measuredLengthMm: number; nos: number; kg: number; amount: number | null }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Material k cuts consume: sum of lengths + kerf between them. */
export const consumedMm = (lengths: number[], kerf: number) => (lengths.length ? lengths.reduce((a, b) => a + b, 0) + (lengths.length - 1) * kerf : 0);

/** Scrap and store remnant of one bar cut to `lengths`. */
export function barWaste(barMm: number, lengths: number[], s: Pick<MapSettings, 'kerfMm' | 'endAllowanceMm' | 'minOffcutMm'>) {
  const pieces = lengths.reduce((a, b) => a + b, 0);
  // Leftover after the cuts, the kerf of the last cut (when a piece is left over) and the end trim.
  const left = barMm - consumedMm(lengths, s.kerfMm) - s.endAllowanceMm - (lengths.length ? s.kerfMm : 0);
  const remnantMm = left >= s.minOffcutMm ? left : 0;
  return { remnantMm, scrapMm: barMm - pieces - remnantMm };
}

/** Demand pool of one section: length -> pieces (order, mark) still to cut. */
class Pool {
  private byLen = new Map<number, DemandPiece[]>();
  constructor(pieces: DemandPiece[]) {
    for (const p of pieces) {
      if (p.qty <= 0) continue;
      const list = this.byLen.get(p.lengthMm) ?? [];
      list.push({ ...p });
      this.byLen.set(p.lengthMm, list);
    }
  }
  avail(len: number, onlyOrder?: number) {
    return (this.byLen.get(len) ?? []).filter((p) => onlyOrder === undefined || p.orderId === onlyOrder).reduce((a, p) => a + p.qty, 0);
  }
  lengths() {
    return [...this.byLen.keys()].filter((l) => this.avail(l) > 0).sort((a, b) => b - a);
  }
  take(len: number, n: number): MappedCut[] {
    const out: MappedCut[] = [];
    for (const p of this.byLen.get(len) ?? []) {
      while (n > 0 && p.qty > 0) {
        out.push({ orderId: p.orderId, poNumber: p.poNumber, markNo: p.markNo, lengthMm: len });
        p.qty--;
        n--;
      }
    }
    return out;
  }
  clone() {
    const c = new Pool([]);
    for (const [l, list] of this.byLen) c.byLen.set(l, list.map((p) => ({ ...p })));
    return c;
  }
  remaining(): DemandPiece[] {
    return [...this.byLen.values()].flat().filter((p) => p.qty > 0);
  }
}

const fitsIn = (usable: number, lengths: number[], kerf: number) => consumedMm(lengths, kerf) <= usable;

/**
 * Least-leftover fill of `usable` mm from the lengths available (counts capped by the demand).
 * Ties: more pieces of `prefer` lengths, then longer pieces first. Bounded search.
 */
export function bestFill(usable: number, start: number[], avail: Map<number, number>, kerf: number, prefer: Set<number>): number[] {
  const lens = [...avail.keys()].filter((l) => (avail.get(l) ?? 0) > 0).sort((a, b) => b - a);
  let best = [...start];
  let bestUsed = consumedMm(best, kerf);
  let bestPref = best.filter((l) => prefer.has(l)).length;
  let steps = 0;
  const cur = [...start];
  const used = new Map<number, number>();
  for (const l of start) used.set(l, (used.get(l) ?? 0) + 1);
  const go = (i: number) => {
    if (++steps > 200_000) return;
    const c = consumedMm(cur, kerf);
    const pref = cur.filter((l) => prefer.has(l)).length;
    if (c > bestUsed || (c === bestUsed && pref > bestPref)) {
      best = [...cur];
      bestUsed = c;
      bestPref = pref;
    }
    for (let j = i; j < lens.length; j++) {
      const l = lens[j];
      if ((used.get(l) ?? 0) >= (avail.get(l) ?? 0)) continue;
      if (!fitsIn(usable, [...cur, l], kerf)) continue;
      cur.push(l);
      used.set(l, (used.get(l) ?? 0) + 1);
      go(j);
      cur.pop();
      used.set(l, used.get(l)! - 1);
    }
  };
  go(0);
  return best.sort((a, b) => b - a);
}

function fillFrom(barMm: number, avail: Map<number, number>, planned: number[], mode: 'PLANNED_FIRST' | 'BEST_FIT', s: MapSettings): number[] {
  const usable = barMm - s.endAllowanceMm;
  const prefer = new Set(planned);
  if (mode === 'BEST_FIT') return bestFill(usable, [], avail, s.kerfMm, prefer);
  // Planned pieces first (longest first) as far as they fit and are still wanted.
  const start: number[] = [];
  const left = new Map(avail);
  for (const l of [...planned].sort((a, b) => b - a)) {
    if ((left.get(l) ?? 0) <= 0 || !fitsIn(usable, [...start, l], s.kerfMm)) continue;
    start.push(l);
    left.set(l, left.get(l)! - 1);
  }
  return bestFill(usable, start, avail, s.kerfMm, prefer);
}

/** One bar pattern (lengths) for `barMm`: from the receiving order's pieces only (OWN) or any open order (ALL). */
function choosePattern(barMm: number, pool: Pool, planned: number[], mode: 'PLANNED_FIRST' | 'BEST_FIT', s: MapSettings, scope: Scope = 'ALL'): { lens: number[]; only?: number } {
  const only = scope === 'OWN' ? s.ownOrderId : undefined;
  const avail = new Map(pool.lengths().map((l) => [l, pool.avail(l, only)] as [number, number]).filter(([, n]) => n > 0));
  return { lens: fillFrom(barMm, avail, planned, mode, s), only };
}

const METHOD_TEXT: Record<string, string> = {
  PLANNED_FIRST: 'planned pieces first, rest from this order',
  BEST_FIT: 'best fit over all marks of this order',
  PLANNED_FIRST_ANY_ORDER: 'planned pieces first, rest from other open orders of the section',
  BEST_FIT_ANY_ORDER: 'best fit over all open orders of the section',
};

/** Cut `nos` bars of `barMm` from the pool; patterns repeat while the demand lasts. */
type Scope = 'OWN' | 'ALL';

function cutLot(barMm: number, nos: number, pool: Pool, planned: number[], mode: 'PLANNED_FIRST' | 'BEST_FIT', s: MapSettings, scope: Scope = 'ALL') {
  const patterns: LotPattern[] = [];
  let bars = nos;
  while (bars > 0) {
    const { lens, only } = choosePattern(barMm, pool, planned, mode, s, scope);
    if (lens.length === 0) break;
    const count = new Map<number, number>();
    for (const l of lens) count.set(l, (count.get(l) ?? 0) + 1);
    let reps = bars;
    for (const [l, c] of count) reps = Math.min(reps, Math.floor(pool.avail(l, only) / c));
    if (reps <= 0) break;
    const cuts: MappedCut[] = [];
    // Marks of the first bar describe the pattern; all reps take pieces from the pool.
    const taken = new Map<number, MappedCut[]>();
    for (const [l, c] of count) taken.set(l, pool.take(l, c * reps));
    const takeMap = new Map<string, MappedCut & { qty: number }>();
    for (const list of taken.values())
      for (const c of list) {
        const k = `${c.orderId}|${c.markNo}|${c.lengthMm}`;
        const cur = takeMap.get(k);
        if (cur) cur.qty++;
        else takeMap.set(k, { ...c, qty: 1 });
      }
    for (const l of lens) cuts.push(taken.get(l)!.shift()!);
    const w = barWaste(barMm, lens, s);
    patterns.push({ cuts, takes: [...takeMap.values()], bars: reps, remnantMm: w.remnantMm, scrapMm: w.scrapMm });
    bars -= reps;
  }
  return { patterns, unusedBars: bars };
}

function summarise(lot: MapLotInput, planned: number[], patterns: LotPattern[], unusedBars: number, s: MapSettings) {
  const plannedWaste = barWaste(lot.orderedLengthMm, planned, s);
  const plannedScrapPct = planned.length ? (plannedWaste.scrapMm / lot.orderedLengthMm) * 100 : 0;
  const usedBars = patterns.reduce((a, p) => a + p.bars, 0);
  const scrapMm = patterns.reduce((a, p) => a + p.scrapMm * p.bars, 0);
  const scrapPct = usedBars ? (scrapMm / (usedBars * lot.measuredLengthMm)) * 100 : 0;
  const piecesGot = patterns.reduce((a, p) => a + p.cuts.length * p.bars, 0);
  const piecesPlanned = planned.length * lot.nos;
  const got = new Map<number, number>();
  for (const p of patterns) for (const c of p.cuts) got.set(c.lengthMm, (got.get(c.lengthMm) ?? 0) + p.bars);
  const want = new Map<number, number>();
  for (const l of planned) want.set(l, (want.get(l) ?? 0) + lot.nos);
  const lostByLength = [...want].map(([lengthMm, n]) => ({ lengthMm, pcs: n - (got.get(lengthMm) ?? 0) })).filter((x) => x.pcs > 0);
  const remnants = new Map<number, number>();
  for (const p of patterns) if (p.remnantMm > 0) remnants.set(p.remnantMm, (remnants.get(p.remnantMm) ?? 0) + p.bars);
  return {
    planned: { cuts: planned, scrapMm: plannedWaste.scrapMm, scrapPct: r2(plannedScrapPct), piecesPerBar: planned.length },
    piecesPlanned,
    piecesGot,
    piecesGained: piecesGot - piecesPlanned,
    lostByLength,
    scrapKg: lot.kgPerM ? r3((scrapMm / 1000) * lot.kgPerM) : 0,
    scrapPct: r2(scrapPct),
    extraScrapPct: r2(Math.max(0, scrapPct - plannedScrapPct)),
    remnants: [...remnants].map(([lengthMm, count]) => ({ lengthMm, count })),
    unusedBars,
  };
}

/**
 * Map the received lots of one order against the open demand, in order: lots at/over the ordered
 * length first (they cut as planned), then short lots (longest first). `demand` = pieces still to
 * cut, per section; pieces taken by a lot are not offered to the next one.
 */
export function mapLots(lots: MapLotInput[], demand: Record<string, DemandPiece[]>, s: MapSettings): MapResult {
  const pools = new Map<string, Pool>();
  const poolOf = (key: string) => {
    let p = pools.get(key);
    if (!p) {
      p = new Pool(demand[key] ?? []);
      pools.set(key, p);
    }
    return p;
  };
  const order = [...lots].sort((a, b) => {
    const sa = a.measuredLengthMm >= a.orderedLengthMm ? 0 : 1;
    const sb = b.measuredLengthMm >= b.orderedLengthMm ? 0 : 1;
    return sa - sb || b.measuredLengthMm - a.measuredLengthMm || a.id - b.id;
  });
  const out = new Map<number, LotMapping>();
  for (const lot of order) {
    const pool = poolOf(lot.sectionKey);
    const short = lot.measuredLengthMm < lot.orderedLengthMm;
    // Planned pattern: from the indent, else the tightest fill of the ordered length.
    const planned = lot.plannedCuts && lot.plannedCuts.length ? [...lot.plannedCuts].sort((a, b) => b - a) : choosePattern(lot.orderedLengthMm, pool, [], 'BEST_FIT', s).lens;
    const base = { lotId: lot.id, sectionKey: lot.sectionKey, sectionLabel: lot.sectionLabel, orderedLengthMm: lot.orderedLengthMm, measuredLengthMm: lot.measuredLengthMm, nos: lot.nos };
    const shortKg = lot.kgPerM ? r3(((lot.orderedLengthMm - lot.measuredLengthMm) / 1000) * lot.nos * lot.kgPerM) : 0;

    let chosen: { method: string; pool: Pool; patterns: LotPattern[]; unusedBars: number } | null = null;
    let auto: LotDecisionCode;
    let reason: string;
    if (!short) {
      const p = pool.clone();
      const r = cutLot(lot.measuredLengthMm, lot.nos, p, planned, 'PLANNED_FIRST', s);
      chosen = { method: 'AS_PLANNED', pool: p, ...r };
      auto = 'ACCEPTED';
      reason = `Measured ${lot.measuredLengthMm} mm >= ordered ${lot.orderedLengthMm} mm: cut as planned.`;
      if (r.unusedBars > 0) reason += ` ${r.unusedBars} bar(s) have no open demand: to store.`;
    } else {
      type Attempt = { method: string; pool: Pool; patterns: LotPattern[]; unusedBars: number; sum: ReturnType<typeof summarise> };
      const attempts: Attempt[] = [];
      let ok: Attempt | null = null;
      // This order's pieces first (planned pieces first, then best fit), then any open order of the section.
      const tries: [ 'PLANNED_FIRST' | 'BEST_FIT', Scope][] = s.ownOrderId === undefined ? [['PLANNED_FIRST', 'ALL'], ['BEST_FIT', 'ALL']] : [['PLANNED_FIRST', 'OWN'], ['BEST_FIT', 'OWN'], ['PLANNED_FIRST', 'ALL'], ['BEST_FIT', 'ALL']];
      for (const [mode, scope] of tries) {
        const p = pool.clone();
        const r = cutLot(lot.measuredLengthMm, lot.nos, p, planned, mode, s, scope);
        const method = scope === 'ALL' && s.ownOrderId !== undefined ? `${mode}_ANY_ORDER` : mode;
        const a = { method, pool: p, ...r, sum: summarise(lot, planned, r.patterns, r.unusedBars, s) };
        attempts.push(a);
        if (a.sum.piecesGot > 0 && a.sum.extraScrapPct <= s.scrapLimitPct + 1e-9) {
          ok = a;
          break;
        }
      }
      const shortBy = lot.orderedLengthMm - lot.measuredLengthMm;
      if (ok) {
        chosen = ok;
        auto = 'ACCEPTED_REPLANNED';
        reason = `Short ${shortBy} mm. Re-nested (${METHOD_TEXT[ok.method] ?? ok.method}): extra scrap ${ok.sum.extraScrapPct}% <= limit ${s.scrapLimitPct}%. Debit note for the short length.`;
      } else {
        const usable = attempts.filter((a) => a.sum.piecesGot > 0).sort((x, y) => x.sum.extraScrapPct - y.sum.extraScrapPct);
        chosen = usable[0] ?? attempts[0];
        auto = 'REJECTED';
        reason = usable.length
          ? `Short ${shortBy} mm. Best re-nest gives extra scrap ${usable[0].sum.extraScrapPct}% > limit ${s.scrapLimitPct}%: whole lot rejected (Admin can override with a remark).`
          : `Short ${shortBy} mm and no open demand of ${lot.sectionLabel} fits in ${lot.measuredLengthMm} mm: whole lot rejected.`;
      }
    }
    const decision = lot.overrideDecision && lot.overrideDecision !== 'PENDING' ? lot.overrideDecision : auto;
    const accepted = decision !== 'REJECTED' && decision !== 'VENDOR_HOLD';
    if (accepted && chosen) pools.set(lot.sectionKey, chosen.pool);
    const sum = summarise(lot, planned, chosen?.patterns ?? [], chosen?.unusedBars ?? lot.nos, s);
    const debit = accepted && short;
    out.set(lot.id, {
      ...base,
      ...sum,
      patterns: chosen?.patterns ?? [],
      method: chosen?.method ?? 'NONE',
      autoDecision: auto,
      decision,
      reason: decision === 'VENDOR_HOLD' ? `On hold – vendor's reply (auto: ${auto}). ${reason}` : decision !== auto ? `Admin override (auto: ${auto}). ${reason}` : reason,
      debitKg: debit ? shortKg : 0,
      debitAmount: debit && lot.ratePerKg !== null ? r2(shortKg * lot.ratePerKg) : null,
    });
  }

  const mapped = lots.map((l) => out.get(l.id)!);
  const shortfall = [...pools.values()].flatMap((p) => p.remaining());
  // Sections with demand but no lot at all are short too.
  for (const [key, list] of Object.entries(demand)) if (!pools.has(key)) shortfall.push(...list.filter((p) => p.qty > 0).map((p) => ({ ...p })));
  return {
    lots: mapped,
    shortfall,
    rejected: mapped
      .filter((m) => m.decision === 'REJECTED')
      .map((m) => {
        const kgm = lots.find((l) => l.id === m.lotId)?.kgPerM ?? null;
        return { sectionLabel: m.sectionLabel, lengthMm: m.measuredLengthMm, nos: m.nos, wtKg: kgm ? r3((m.measuredLengthMm / 1000) * m.nos * kgm) : null };
      }),
    debitNotes: mapped
      .filter((m) => m.debitKg > 0)
      .map((m) => ({ lotId: m.lotId, sectionLabel: m.sectionLabel, orderedLengthMm: m.orderedLengthMm, measuredLengthMm: m.measuredLengthMm, nos: m.nos, kg: m.debitKg, amount: m.debitAmount })),
  };
}

/** "1940 + 1940 + 1737 (x15) | scrap 173" */
export function describeLotPattern(p: LotPattern): string {
  return `${p.cuts.map((c) => c.lengthMm).join(' + ')} (×${p.bars})${p.remnantMm ? ` | to store ${p.remnantMm}` : ''} | scrap ${p.scrapMm}`;
}
