// Galvaniser dropdowns follow the GI master (Puja 06-12-2026, fix list item 20 – "Satya's GI master"): a galvanising
// OUT / IN challan, zinc issue or stage plan lists only galvanisers with a GALVANISING rate contract in force
// (vendor_rate_contracts, `src/lib/accounts/giContract.ts`); the contract zinc % and labour Rs/kg come from it.
// Others are an Admin-only fallback ("Other – no GI contract"). While no galvaniser has a contract loaded at all
// (GALV_MASTERS job not run), nothing is restricted. Pure; tests in tests/vendorMerge.test.ts.

import { GI_PROCESS, parseGiBasis, type GiSpec } from '../accounts/giContract';

export interface GalvContractRow {
  partyId: number;
  process: string | null;
  item: string;
  basis: string | null;
  rate: number;
  effectiveFrom: string;
  validTo: string | null;
}
export interface GalvContractLine {
  item: string;
  spec: GiSpec | null;
  zincPct: number | null;
  rate: number;
  effectiveFrom: string;
}
export interface GalvContractSummary {
  partyId: number;
  lines: GalvContractLine[];
  /** One contract zinc % when every line agrees, else null (lot uses the Costing Master GALV_ZINC_PCT). */
  zincPct: number | null;
  /** "zinc 12 % · Rs 9.50–11 /kg" for the dropdown. */
  label: string;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** Galvanising contract lines in force on `date`, latest per item + coating, per galvaniser. */
export function galvContracts(rows: GalvContractRow[], date: string): Map<number, GalvContractSummary> {
  const live = rows
    .filter((r) => String(r.process ?? '').toUpperCase() === GI_PROCESS && r.effectiveFrom <= date && (!r.validTo || r.validTo >= date) && r.rate > 0)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const seen = new Set<string>();
  const out = new Map<number, GalvContractSummary>();
  for (const r of live) {
    const { spec, zincPct } = parseGiBasis(r.basis);
    const k = `${r.partyId}|${r.item.toUpperCase()}|${spec ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const s = out.get(r.partyId) ?? { partyId: r.partyId, lines: [], zincPct: null, label: '' };
    s.lines.push({ item: r.item, spec, zincPct, rate: r.rate, effectiveFrom: r.effectiveFrom });
    out.set(r.partyId, s);
  }
  for (const s of out.values()) {
    const z = [...new Set(s.lines.map((l) => l.zincPct).filter((x): x is number => x !== null))].sort((a, b) => a - b);
    s.zincPct = z.length === 1 && s.lines.every((l) => l.zincPct !== null) ? z[0] : null;
    const rates = s.lines.map((l) => l.rate).sort((a, b) => a - b);
    const zTxt = z.length ? `zinc ${z.length === 1 ? fmt(z[0]) : `${fmt(z[0])}–${fmt(z[z.length - 1])}`} %` : 'zinc % not in contract';
    const rTxt = rates.length ? `Rs ${rates[0] === rates[rates.length - 1] ? fmt(rates[0]) : `${fmt(rates[0])}–${fmt(rates[rates.length - 1])}`}/kg` : '';
    s.label = [zTxt, rTxt].filter(Boolean).join(' · ');
  }
  return out;
}

/**
 * Galvaniser options for a dropdown: with a contract first; the rest only for Admin (marked "other"). `restricted`
 * is false while no galvaniser has a contract (then everyone is listed as before).
 */
export function galvOptionSplit<T extends { id: number }>(vendors: T[], contracts: Map<number, GalvContractSummary>, isAdmin: boolean) {
  const restricted = contracts.size > 0;
  const contracted = vendors.filter((v) => contracts.has(v.id));
  const others = vendors.filter((v) => !contracts.has(v.id));
  return { restricted, contracted: restricted ? contracted : vendors, others: restricted && isAdmin ? others : [] };
}

/** May this galvaniser be used on a galvanising entry? Non-contract vendors need Admin once contracts exist. */
export function galvVendorAllowed(vendorId: number, contracts: Map<number, GalvContractSummary>, isAdmin: boolean): { ok: boolean; why: string | null } {
  if (contracts.size === 0 || contracts.has(vendorId)) return { ok: true, why: null };
  if (isAdmin) return { ok: true, why: 'Other – no GI contract (Admin)' };
  return { ok: false, why: 'This galvaniser has no galvanising rate contract in the GI master. Pick a galvaniser with a contract, or ask Admin.' };
}
