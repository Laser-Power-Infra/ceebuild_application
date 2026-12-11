/**
 * "Map to order" on the Flags to Puja tab (Puja 05-12-2026). Pieces cut outside a card ("Other") or beyond a card line
 * are never excess – they are short supply of some order ("its never excess booked its short supplied"). They are
 * mapped to that order: suggested lines first (short-supply orders, same section + cut length with a pending balance),
 * split across orders if needed. Within Puja's rules (same section, same cut length, pcs ≤ the line's pending balance)
 * the mapping is automatic ("Auto – within Puja rules"); anything else waits for Admin. What is not mapped stays as
 * "cut – free" stock and can be mapped later from the same button. Pure.
 */

import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const AUTO_RULE_NOTE = 'Auto – within Puja rules';

export interface FlagPieces {
  sectionKey: string | null;
  lengthMm: number | null;
  pieces: number;
}

export interface CandidateLine {
  orderId: number;
  poNumber: string;
  client: string | null;
  state: string | null;
  /** Rework / short-supply order (order_type REWORK). */
  shortSupply: boolean;
  bomPieceId: number;
  markNo: string;
  sectionKey: string | null;
  lengthMm: number | null;
  /** BOM total qty of the line. */
  totalQty: number;
  /** Pieces already cut for the line (production entries at the cutting stage). */
  cut: number;
}

/** Section keys compared without spaces / case ("FLAT 75X6" = "flat75x6"). */
export const sameSection = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase();

export const balanceOf = (l: Pick<CandidateLine, 'totalQty' | 'cut'>) => Math.max(0, Math.round(l.totalQty - l.cut));

/** Rank 0 = same size with a balance on a short-supply order … 4 = other. */
export function rankOf(f: FlagPieces, l: CandidateLine): number {
  const size = sameSection(f.sectionKey, l.sectionKey);
  const len = size && !!f.lengthMm && l.lengthMm === f.lengthMm;
  const bal = balanceOf(l) > 0;
  if (len && bal) return l.shortSupply ? 0 : 1;
  if (size && bal) return 2;
  if (size) return 3;
  return 4;
}

/** Suggested lines first, then by balance (largest), order no., mark. */
export function suggest(f: FlagPieces, lines: CandidateLine[]): (CandidateLine & { rank: number; balance: number })[] {
  return lines
    .map((l) => ({ ...l, rank: rankOf(f, l), balance: balanceOf(l) }))
    .sort((a, b) => a.rank - b.rank || b.balance - a.balance || a.poNumber.localeCompare(b.poNumber) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
}

/** Search by works order no. (WO-29, rule 241), PO no., client or state (e.g. "Assam") – the factory dialog shows only the WO no. Empty query = everything. */
export function matchesQuery(l: Pick<CandidateLine, 'poNumber' | 'client' | 'state' | 'markNo'> & { orderId?: number | null }, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const wo = parseWorksOrderNo(q);
  if (wo) return l.orderId === wo;
  return [l.orderId ? worksOrderNo(l.orderId) : null, l.poNumber, l.client, l.state, l.markNo].some((x) => String(x ?? '').toLowerCase().includes(t));
}

/** Auto within Puja's rules, else the reason it waits for Admin. */
export function ruleFor(f: FlagPieces, l: CandidateLine, pcs: number): { auto: boolean; reason: string } {
  if (!sameSection(f.sectionKey, l.sectionKey)) return { auto: false, reason: `Size differs: cut ${f.sectionKey ?? '–'}, line ${l.sectionKey ?? '–'}` };
  if (!f.lengthMm || l.lengthMm !== f.lengthMm) return { auto: false, reason: `Length differs: cut ${f.lengthMm ?? '–'} mm, line ${l.lengthMm ?? '–'} mm` };
  const bal = balanceOf(l);
  if (pcs > bal) return { auto: false, reason: `More than the pending balance (${pcs} > ${bal})` };
  return { auto: true, reason: AUTO_RULE_NOTE };
}

/** Pieces of the flag still free (not mapped, not waiting for Admin). */
export function freePieces(total: number, allocations: { pieces: number; status: string }[]): number {
  return Math.max(0, total - allocations.filter((a) => a.status !== 'REJECTED').reduce((t, a) => t + a.pieces, 0));
}

/** Validates a split: whole pcs > 0, total ≤ free. Returns an error text or null. */
export function checkSplit(free: number, parts: { pieces: number }[]): string | null {
  if (!parts.length) return 'Pick at least one order line.';
  if (parts.some((p) => !Number.isInteger(p.pieces) || p.pieces <= 0)) return 'Pieces must be whole numbers above 0.';
  const sum = parts.reduce((t, p) => t + p.pieces, 0);
  if (sum > free) return `Only ${free} pcs are free on this flag (${sum} chosen).`;
  return null;
}
