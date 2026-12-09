// Galvanising lots and zinc (Puja / Satya 01-12-2026, mail "Galvanising rates"). Pure logic, no DB.
//
// A lot = one OUT challan (black material sent). It can come back in several IN challans (trips), and one
// trip can carry material of several lots, so IN challans are linked to OUT challans (galv_lot_links) with
// the black kg returned and the galvanised kg received on each link.
//   balance black kg   = black sent − Σ black returned on its links
//   actual zinc %      = (Σ galv kg − Σ black kg) / Σ black kg × 100, over links that carry a galv kg
//   zinc required      = black sent × zinc ratio of the lot (09-12-2026: decided on the lot > GI rate contract line on
//                        the OUT date > % stored on the lot > Costing Master GALV_ZINC_PCT – src/lib/registers/zincMap.ts)
//   zinc due (by us)   = Σ short on the lots after the zinc issues are mapped to them (zincMap.ts allocateZinc);
//                        issued but not on a lot = advance with the galvaniser. Without a mapping: required − issued.

import { partyKey } from '@/lib/legacy/masters';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Weights below this (kg) count as zero – rounding only, not a tolerance. */
const EPS_KG = 0.001;

export interface LotLinkFig {
  outId: number;
  inId: number;
  blackKg: number;
  galvKg: number | null;
}

export type LotStatus = 'AT_GALVANISER' | 'PART_RETURNED' | 'RETURNED' | 'OVER_RETURNED';
export const LOT_STATUS_LABEL: Record<LotStatus, string> = {
  AT_GALVANISER: 'At galvaniser',
  PART_RETURNED: 'Part returned',
  RETURNED: 'Fully returned',
  OVER_RETURNED: 'More returned than sent',
};

export interface LotFigures {
  blackSentKg: number;
  blackReturnedKg: number;
  galvReceivedKg: number;
  balanceBlackKg: number;
  actualZincPct: number | null;
  contractZincPct: number | null;
  /** actual − contract (percentage points); null when either is missing. */
  zincDiffPct: number | null;
  zincRequiredKg: number | null;
  trips: number;
  status: LotStatus;
}

/** Figures of one lot (OUT challan) from its links. */
export function lotFigures(blackSentKg: number, contractZincPct: number | null, links: LotLinkFig[]): LotFigures {
  const blackReturned = links.reduce((s, l) => s + l.blackKg, 0);
  const withGalv = links.filter((l) => l.galvKg !== null && l.galvKg > 0);
  const galvReceived = withGalv.reduce((s, l) => s + (l.galvKg ?? 0), 0);
  const blackOfGalv = withGalv.reduce((s, l) => s + l.blackKg, 0);
  const actual = blackOfGalv > EPS_KG ? r2(((galvReceived - blackOfGalv) / blackOfGalv) * 100) : null;
  const balance = r3(blackSentKg - blackReturned);
  const status: LotStatus =
    blackReturned <= EPS_KG ? 'AT_GALVANISER' : balance < -EPS_KG ? 'OVER_RETURNED' : balance <= EPS_KG ? 'RETURNED' : 'PART_RETURNED';
  return {
    blackSentKg: r3(blackSentKg),
    blackReturnedKg: r3(blackReturned),
    galvReceivedKg: r3(galvReceived),
    balanceBlackKg: balance,
    actualZincPct: actual,
    contractZincPct,
    zincDiffPct: actual !== null && contractZincPct !== null ? r2(actual - contractZincPct) : null,
    zincRequiredKg: contractZincPct !== null ? r3((blackSentKg * contractZincPct) / 100) : null,
    trips: new Set(links.map((l) => l.inId)).size,
    status,
  };
}

/**
 * Check a new link (or a changed one: pass the other links only). Black returned on all links of the
 * OUT challan cannot exceed the black sent; galvanised kg on all links of the IN challan cannot exceed
 * the IN challan's galvanised weight (when it is recorded).
 */
export function linkProblems(
  input: { blackKg: number; galvKg: number | null },
  out: { blackSentKg: number | null; linkedBlackKg: number; direction: string; partyKey: string },
  inn: { galvWtKg: number | null; linkedGalvKg: number; direction: string; partyKey: string },
): string[] {
  const p: string[] = [];
  if (out.direction !== 'OUT') p.push('The lot must be an OUT challan.');
  if (inn.direction !== 'IN') p.push('The trip must be an IN challan.');
  if (out.partyKey && inn.partyKey && out.partyKey !== inn.partyKey) p.push('The IN challan is from a different galvaniser than the lot.');
  if (!(input.blackKg > 0)) p.push('Black kg returned must be above 0.');
  if (input.galvKg !== null && !(input.galvKg > 0)) p.push('Galvanised kg must be above 0 (or blank).');
  if (input.galvKg !== null && input.galvKg + EPS_KG < input.blackKg) p.push('Galvanised kg cannot be less than the black kg it covers.');
  if (out.blackSentKg === null) p.push('The OUT challan has no black weight – enter it first.');
  else if (out.linkedBlackKg + input.blackKg > out.blackSentKg + EPS_KG)
    p.push(`Black returned would be ${r3(out.linkedBlackKg + input.blackKg)} kg, above the ${r3(out.blackSentKg)} kg sent on the lot.`);
  if (input.galvKg !== null && inn.galvWtKg !== null && inn.linkedGalvKg + input.galvKg > inn.galvWtKg + EPS_KG)
    p.push(`Galvanised kg on this trip would be ${r3(inn.linkedGalvKg + input.galvKg)} kg, above the ${r3(inn.galvWtKg)} kg on the IN challan.`);
  return p;
}

export interface OpenLot {
  outId: number;
  balanceBlackKg: number;
  /** Contract zinc % used to convert galvanised kg back to black kg (null = 0). */
  zincPct: number | null;
}

/**
 * Proposal: spread an IN challan's galvanised kg over the galvaniser's open lots, oldest first
 * (black = galv / (1 + zinc %)), each lot up to its balance. Only a proposal – the user edits it.
 */
export function proposeSplit(galvKg: number, lots: OpenLot[]): { outId: number; blackKg: number; galvKg: number }[] {
  const out: { outId: number; blackKg: number; galvKg: number }[] = [];
  let left = galvKg;
  for (const l of lots) {
    if (left <= EPS_KG) break;
    if (l.balanceBlackKg <= EPS_KG) continue;
    const f = 1 + (l.zincPct ?? 0) / 100;
    const g = Math.min(left, l.balanceBlackKg * f);
    out.push({ outId: l.outId, blackKg: r3(g / f), galvKg: r3(g) });
    left -= g;
  }
  return out;
}

export interface ZincRateRow {
  subject: string;
  value: number;
  effectiveFrom: string; // yyyy-mm-dd
}

/**
 * The galvaniser's contract zinc % on `date` from Costing Master GALV_ZINC_PCT rows (subject
 * "GALVANISER" or "GALVANISER|ITEM|SPEC"). A plain galvaniser row wins; if only item rows exist and they
 * differ, the % must be typed on the lot (null + note).
 */
export function contractZincPct(party: string, rows: ZincRateRow[], date: string): { pct: number | null; note: string | null } {
  const key = partyKey(party);
  if (!key) return { pct: null, note: 'No galvaniser' };
  const mine = rows.filter((r) => r.effectiveFrom <= date && partyKey(r.subject.split('|')[0]) === key);
  const latest = (list: ZincRateRow[]) => {
    const bySubject = new Map<string, ZincRateRow>();
    for (const r of list) {
      const cur = bySubject.get(r.subject.toUpperCase());
      if (!cur || r.effectiveFrom > cur.effectiveFrom) bySubject.set(r.subject.toUpperCase(), r);
    }
    return [...bySubject.values()];
  };
  const plain = latest(mine.filter((r) => !r.subject.includes('|')));
  if (plain.length) return { pct: plain[0].value, note: null };
  const items = latest(mine);
  if (!items.length) return { pct: null, note: 'Contract zinc % not in Costing Master (GALV_ZINC_PCT)' };
  const vals = [...new Set(items.map((r) => r.value))];
  if (vals.length === 1) return { pct: vals[0], note: null };
  return { pct: null, note: `Zinc % differs by item (${vals.join(' / ')} %) – enter it on the lot` };
}

export interface GalvaniserLot {
  partyId: number | null;
  party: string;
  figures: LotFigures;
}
export interface ZincIssueFig {
  partyId: number;
  kg: number;
  rate: number | null;
}

export interface GalvaniserBalance {
  partyId: number | null;
  party: string;
  lots: number;
  openLots: number;
  blackSentKg: number;
  blackReturnedKg: number;
  galvReceivedKg: number;
  /** Black due = black still with the galvaniser. */
  blackDueKg: number;
  zincRequiredKg: number;
  /** Lots without a contract zinc % (their zinc requirement is not counted). */
  lotsWithoutPct: number;
  zincIssuedKg: number;
  zincIssuedRs: number | null;
  /**
   * Zinc still to be issued by us. With the lot mapping (09-12-2026) = Σ short on the lots (excess issued =
   * zincAdvanceKg); without it = required − issued (negative = excess zinc with the galvaniser).
   */
  zincDueKg: number;
  /** Zinc of the issues mapped to lots (null = no mapping given). */
  zincMappedKg: number | null;
  /** Issued but not on any lot yet = advance lying with the galvaniser (null = no mapping given). */
  zincAdvanceKg: number | null;
  actualZincPct: number | null;
  /** Weighted average contract % over lots with a %. */
  contractZincPct: number | null;
}

/** Zinc mapping figures of one galvaniser (src/lib/registers/zincMap.ts allocateZinc). */
export interface GalvaniserZincMap {
  mappedKg: number;
  advanceKg: number;
  dueKg: number;
}

/** Per galvaniser: black due and zinc due from the lots and the zinc issued (and the lot mapping, when given). */
export function galvaniserBalances(lots: GalvaniserLot[], issues: ZincIssueFig[], names: Map<number, string> = new Map(), maps?: Map<number, GalvaniserZincMap>): GalvaniserBalance[] {
  const map = new Map<string, GalvaniserBalance & { _bGalv: number; _bBlackOfGalv: number; _pctBlack: number }>();
  const keyOf = (id: number | null, name: string) => (id !== null ? `#${id}` : `N:${partyKey(name)}`);
  const get = (id: number | null, name: string) => {
    const k = keyOf(id, name);
    let b = map.get(k);
    if (!b) {
      b = {
        partyId: id, party: name, lots: 0, openLots: 0, blackSentKg: 0, blackReturnedKg: 0, galvReceivedKg: 0, blackDueKg: 0,
        zincRequiredKg: 0, lotsWithoutPct: 0, zincIssuedKg: 0, zincIssuedRs: null, zincDueKg: 0, zincMappedKg: null, zincAdvanceKg: null, actualZincPct: null, contractZincPct: null,
        _bGalv: 0, _bBlackOfGalv: 0, _pctBlack: 0,
      };
      map.set(k, b);
    }
    return b;
  };
  for (const l of lots) {
    const b = get(l.partyId, l.party);
    const f = l.figures;
    b.lots++;
    if (f.status === 'AT_GALVANISER' || f.status === 'PART_RETURNED') b.openLots++;
    b.blackSentKg += f.blackSentKg;
    b.blackReturnedKg += f.blackReturnedKg;
    b.galvReceivedKg += f.galvReceivedKg;
    if (f.zincRequiredKg === null) b.lotsWithoutPct++;
    else {
      b.zincRequiredKg += f.zincRequiredKg;
      b._pctBlack += f.blackSentKg;
    }
    if (f.actualZincPct !== null) {
      // black of the galvanised links = galv / (1 + actual %)
      const blackOfGalv = f.galvReceivedKg / (1 + f.actualZincPct / 100);
      b._bGalv += f.galvReceivedKg;
      b._bBlackOfGalv += blackOfGalv;
    }
  }
  for (const z of issues) {
    const b = get(z.partyId, names.get(z.partyId) ?? `Party ${z.partyId}`);
    b.zincIssuedKg += z.kg;
    if (z.rate !== null) b.zincIssuedRs = (b.zincIssuedRs ?? 0) + z.kg * z.rate;
  }
  return [...map.values()]
    .map(({ _bGalv, _bBlackOfGalv, _pctBlack, ...b }) => {
      const m = maps && b.partyId !== null ? maps.get(b.partyId) : undefined;
      return {
      ...b,
      blackSentKg: r3(b.blackSentKg),
      blackReturnedKg: r3(b.blackReturnedKg),
      galvReceivedKg: r3(b.galvReceivedKg),
      blackDueKg: r3(b.blackSentKg - b.blackReturnedKg),
      zincRequiredKg: r3(b.zincRequiredKg),
      zincIssuedKg: r3(b.zincIssuedKg),
      zincIssuedRs: b.zincIssuedRs === null ? null : r2(b.zincIssuedRs),
      zincDueKg: m ? r3(m.dueKg) : r3(b.zincRequiredKg - b.zincIssuedKg),
      zincMappedKg: m ? r3(m.mappedKg) : null,
      zincAdvanceKg: m ? r3(m.advanceKg) : null,
      actualZincPct: _bBlackOfGalv > EPS_KG ? r2(((_bGalv - _bBlackOfGalv) / _bBlackOfGalv) * 100) : null,
      contractZincPct: _pctBlack > EPS_KG ? r2((b.zincRequiredKg / _pctBlack) * 100) : null,
      };
    })
    .sort((a, b) => a.party.localeCompare(b.party));
}
