// Plan from received material (Puja 06-12-2026, points 3 / 4 / 6). Pure helpers, unit-tested in tests/receiptPlan.test.ts.
//
//  - Lots of the chosen receipts (vendor + receipt dates) are grouped per section + measured bar length; OK-length lots
//    are planned first, then lots whose short / over length was decided (Use = accepted / Debit note). Lots still
//    waiting for a decision (pending / vendor hold / short / over tolerance) and rejected lots are never planned.
//  - Each bar group is split per order by the lot shares (null order = Free stock, any receipt order by priority).
//  - Offcut use: the remnant of a planned bar (>= piece + kerf) takes pieces of orders whose manufacturing clearance is
//    received but which have no indent / RM ordered yet for that section. Only remnants – never a whole bar.
//  - Cards are dated the next working day (Sunday off).

import { consumedMm } from './lotMapping';
import { sortOpen, type BarPatternOut, type CutSettingsLite, type OpenLine } from './dailyPlan';

/** Decisions whose bars may be cut (same as USABLE_DECISIONS in src/modules/rm/columns.ts). */
export const USABLE_LOT_DECISIONS = ['ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE'] as const;

/** OK = usable, length OK (planned first); DECIDED = usable after a Use / Debit note decision; WAITING = no decision yet. */
export type LotClass = 'OK' | 'DECIDED' | 'WAITING' | 'REJECTED';

export function lotClass(decision: string, lengthStatus: string): LotClass {
  const d = String(decision ?? '').toUpperCase();
  if (d === 'REJECTED') return 'REJECTED';
  if (!(USABLE_LOT_DECISIONS as readonly string[]).includes(d)) return 'WAITING';
  return String(lengthStatus ?? '').toUpperCase() === 'OK' ? 'OK' : 'DECIDED';
}

/** Next working day after `today` (YYYY-MM-DD); `offDays` = weekdays off (0 = Sunday). */
export function nextWorkingDay(today: string, offDays: number[] = [0]): string {
  const d = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid date');
  for (let i = 0; i < 7; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (!offDays.includes(d.getUTCDay())) break;
  }
  return d.toISOString().slice(0, 10);
}

/** Default receipt window: the last `days` days up to today (inclusive). */
export function defaultWindow(today: string, days = 2): { from: string; to: string } {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - Math.max(0, days - 1));
  return { from: d.toISOString().slice(0, 10), to: today };
}

/** Remnant (mm) of a bar after its cuts, kerfs and end trim. A piece fits the offcut when remnant >= piece + kerf. */
export function offcutMm(barMm: number, cuts: number[], s: CutSettingsLite): number {
  return Math.max(0, barMm - consumedMm(cuts, s.kerfMm) - s.endAllowanceMm);
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Bars of a pattern list as one cut list per bar. */
const expand = (patterns: { cuts: number[]; bars: number }[]) => patterns.flatMap((p) => Array.from({ length: p.bars }, () => [...p.cuts]));

/** Bars back to patterns (bars cut alike = one pattern), with scrap per bar. */
export function toPatterns(bars: number[][], barMm: number, s: CutSettingsLite): BarPatternOut[] {
  const groups = new Map<string, BarPatternOut>();
  for (const c of bars.filter((x) => x.length)) {
    const cuts = [...c].sort((a, b) => b - a);
    const scrap = offcutMm(barMm, cuts, s);
    const k = cuts.join(',');
    const g = groups.get(k);
    if (g) g.bars++;
    else groups.set(k, { cuts, bars: 1, scrapMm: scrap, scrapPct: r2((scrap / barMm) * 100) });
  }
  return [...groups.values()].sort((a, b) => b.bars - a.bars);
}

/**
 * Offcut use (Puja 06-12-2026): fill the remnant of every bar that already has cuts with pieces of `lines`
 * (orders with manufacturing clearance but no indent yet), priority order, a piece only when remnant >= piece + kerf.
 * Bars with no cut are never touched (offcut orders never take a whole bar).
 */
export function fillOffcuts(patterns: { cuts: number[]; bars: number }[], barMm: number, lines: OpenLine[], s: CutSettingsLite): { patterns: BarPatternOut[]; alloc: Map<string, number>; pieces: number } {
  const bars = expand(patterns);
  const order = sortOpen(lines).filter((l) => l.open > 0 && l.lengthMm > 0);
  const left = new Map(order.map((l) => [l.key, l.open]));
  const alloc = new Map<string, number>();
  let pieces = 0;
  for (const cuts of bars) {
    if (!cuts.length) continue;
    for (;;) {
      const rem = offcutMm(barMm, cuts, s);
      const l = order.find((x) => left.get(x.key)! > 0 && rem >= x.lengthMm + s.kerfMm);
      if (!l) break;
      cuts.push(l.lengthMm);
      left.set(l.key, left.get(l.key)! - 1);
      alloc.set(l.key, (alloc.get(l.key) ?? 0) + 1);
      pieces++;
    }
  }
  return { patterns: toPatterns(bars, barMm, s), alloc, pieces };
}

/** Smallest open piece + kerf: the shortest remnant that can still be used. */
export function smallestUsefulOffcut(lines: { lengthMm: number; open: number }[], kerfMm: number): number | null {
  const l = lines.filter((x) => x.open > 0 && x.lengthMm > 0).map((x) => x.lengthMm);
  return l.length ? Math.min(...l) + kerfMm : null;
}

export interface ShortFit {
  orderId: number;
  poNumber: string;
  markNo: string;
  lengthMm: number;
  open: number;
  perBar: number;
  wastePct: number;
}

/** Short / over bars: open pieces that fit the measured length (pieces per bar, waste %), best use first. */
export function shortBarFits(measuredMm: number, lines: OpenLine[], s: CutSettingsLite, limit = 5): ShortFit[] {
  const usable = measuredMm - s.endAllowanceMm;
  const out: ShortFit[] = [];
  const seen = new Set<string>();
  for (const l of sortOpen(lines)) {
    if (l.open <= 0 || l.lengthMm <= 0 || l.lengthMm > usable) continue;
    const k = `${l.orderId}|${l.markNo}|${l.lengthMm}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const perBar = Math.max(1, Math.floor((usable + s.kerfMm) / (l.lengthMm + s.kerfMm)));
    const n = Math.min(perBar, l.open);
    const waste = measuredMm - consumedMm(Array(n).fill(l.lengthMm), s.kerfMm);
    out.push({ orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, lengthMm: l.lengthMm, open: l.open, perBar: n, wastePct: r2((waste / measuredMm) * 100) });
  }
  return out.sort((a, b) => a.wastePct - b.wastePct).slice(0, limit);
}

export interface LotIn {
  lotId: number;
  sectionKey: string;
  measuredLengthMm: number;
  cls: LotClass;
  shares: { orderId: number | null; bars: number }[];
}

export interface BarGroup {
  sectionKey: string;
  lengthMm: number;
  cls: 'OK' | 'DECIDED';
  /** Bars per order; key null = Free stock. */
  byOrder: Map<number | null, number>;
  lotIds: number[];
  total: number;
}

/** Usable lots -> bar groups per section + measured length + class (OK first, then decided; longest bar first). */
export function groupReceiptBars(lots: LotIn[]): BarGroup[] {
  const m = new Map<string, BarGroup>();
  for (const l of lots) {
    if (l.cls !== 'OK' && l.cls !== 'DECIDED') continue;
    const k = `${l.cls}|${l.sectionKey}|${l.measuredLengthMm}`;
    const g: BarGroup = m.get(k) ?? { sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, cls: l.cls, byOrder: new Map(), lotIds: [], total: 0 };
    g.lotIds.push(l.lotId);
    for (const s of l.shares) {
      if (!(s.bars > 0)) continue;
      g.byOrder.set(s.orderId, (g.byOrder.get(s.orderId) ?? 0) + s.bars);
      g.total += s.bars;
    }
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => (a.cls === b.cls ? 0 : a.cls === 'OK' ? -1 : 1) || a.sectionKey.localeCompare(b.sectionKey) || b.lengthMm - a.lengthMm);
}

/**
 * Bars of the groups of one section + length are capped at what the plant still has (less bars on open plans and bars
 * already cut): Free stock is trimmed first, then the lowest-priority order (rank: lower = higher priority).
 */
export function capGroups(groups: BarGroup[], available: number, rank: (orderId: number) => number): number {
  let over = groups.reduce((a, g) => a + g.total, 0) - Math.max(0, available);
  if (over <= 0) return 0;
  const trimmed = over;
  // Decided lots are trimmed before OK lots (OK lots are planned first).
  const ordered = [...groups].sort((a, b) => (a.cls === b.cls ? 0 : a.cls === 'DECIDED' ? -1 : 1));
  for (const g of ordered) {
    const keys = [...g.byOrder.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : rank(b) - rank(a) || b - a));
    for (const k of keys) {
      if (over <= 0) break;
      const n = Math.min(over, g.byOrder.get(k)!);
      g.byOrder.set(k, g.byOrder.get(k)! - n);
      g.total -= n;
      over -= n;
    }
  }
  return trimmed - Math.max(0, over);
}

/** Tag of an offcut line on a card (shown on the card line). */
export const offcutTag = (poNumber: string, markNo: string) => `Offcut use – ${poNumber} ${markNo} (no indent yet)`;

/** Marker in the plan note: the plan was made from received material with these filters (regenerate uses it). */
export function receiptMarker(p: { vendorId: number | null; from: string; to: string }): string {
  return `[RCPT v=${p.vendorId ?? 0} f=${p.from} t=${p.to}]`;
}
export function parseReceiptMarker(note: string | null | undefined): { vendorId: number | null; from: string; to: string } | null {
  const m = /\[RCPT v=(\d+) f=(\d{4}-\d{2}-\d{2}) t=(\d{4}-\d{2}-\d{2})\]/.exec(note ?? '');
  return m ? { vendorId: Number(m[1]) || null, from: m[2], to: m[3] } : null;
}

/** WhatsApp link to a mobile (10 digits = India +91); null when no number is set (the user copies the text). */
export function waLink(mobile: string | null | undefined, text: string): string | null {
  const digits = String(mobile ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const num = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

/** Normalise the per-cut order tags planBars may return (Map or record of line key -> text). */
export function tagsOf(cut: unknown): Map<string, string> {
  const t = (cut as { tags?: unknown } | null)?.tags;
  if (t instanceof Map) return new Map([...t.entries()].filter(([, v]) => typeof v === 'string').map(([k, v]) => [String(k), v as string]));
  if (t && typeof t === 'object' && !Array.isArray(t)) return new Map(Object.entries(t as Record<string, unknown>).filter(([, v]) => typeof v === 'string') as [string, string][]);
  return new Map();
}
