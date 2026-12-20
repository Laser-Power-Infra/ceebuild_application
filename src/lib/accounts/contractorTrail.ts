// Contractor bill line -> order trail (Puja 21-12-2026: "sale, segregation bhi alag se mapping … respective incoming
// outgoing ke saath, taki kis order me kitni bar joda gaya dikhe"). Pure, unit-tested in tests/contractorTrail.test.ts.
// Every stage of the mark on its order (GI out / in, re-GI out / in, segregation, sale) is listed with its gate record:
// the kanta slip / gate arrival of the same challan no., else the same flow + party within gateDays. Segregation is
// internal (no gate). The order summary counts how many times each stage was booked for the order, so a lot billed or
// sent twice shows up.
import { markKey } from './contractorBillMap';

export type Stage = 'GI_OUT' | 'GI_IN' | 'REGI_OUT' | 'REGI_IN' | 'SEGREGATION' | 'SALE';
export const STAGE_LABEL: Record<Stage, string> = { GI_OUT: 'GI out', GI_IN: 'GI in', REGI_OUT: 'Re-GI out', REGI_IN: 'Re-GI in', SEGREGATION: 'Segregation', SALE: 'Sale / dispatch' };
export interface Move { stage: Stage; orderId: number; mark: string; date: string; challan: string | null; party: string | null; pcs: number | null; kg: number | null; source: string }
export interface Gate { flow: 'GALV_OUT' | 'GALV_IN' | 'SALE'; date: string; docNo: string | null; party: string | null; kg: number | null; ref: string }
export interface TrailStep { stage: Stage; date: string; challan: string | null; party: string | null; pcs: number | null; source: string; gate: string | null }

const FLOW: Partial<Record<Stage, Gate['flow']>> = { GI_OUT: 'GALV_OUT', REGI_OUT: 'GALV_OUT', GI_IN: 'GALV_IN', REGI_IN: 'GALV_IN', SALE: 'SALE' };
const days = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const docKey = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
const firstWord = (s: string | null) => String(s ?? '').toUpperCase().replace(/^M\/?S\.?\s*/, '').replace(/[^A-Z ]/g, ' ').trim().split(/\s+/)[0] ?? '';

/** The gate record of one movement: same challan / document no., else same flow + party first word within gateDays. */
export function gateFor(m: Move, gates: Gate[], gateDays = 1): Gate | null {
  const flow = FLOW[m.stage];
  if (!flow) return null;
  const same = gates.filter((g) => g.flow === flow);
  const ck = docKey(m.challan);
  if (ck) {
    const byDoc = same.find((g) => docKey(g.docNo) === ck && Math.abs(days(m.date, g.date)) <= 30);
    if (byDoc) return byDoc;
  }
  const pw = firstWord(m.party);
  const near = same.filter((g) => Math.abs(days(m.date, g.date)) <= gateDays && (!pw || firstWord(g.party) === pw));
  return near.length === 1 ? near[0] : null;
}

/** Stages of the line's mark on its order, from 7 days before the line date to `afterDays` after it. */
export function trailFor(line: { date: string | null; mark: string }, orderId: number, moves: Move[], gates: Gate[], o: { afterDays: number; gateDays: number }): TrailStep[] {
  if (!line.date) return [];
  const mk = markKey(line.mark);
  return moves
    // GI-outs only around the statement date (other lots of the same mark go out on other dates); later stages up to afterDays.
    .filter((m) => m.orderId === orderId && markKey(m.mark) === mk && days(m.date, line.date!) >= -7 && days(m.date, line.date!) <= (m.stage === 'GI_OUT' || m.stage === 'REGI_OUT' ? 7 : o.afterDays))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => {
      const g = gateFor(m, gates, o.gateDays);
      return { stage: m.stage, date: m.date, challan: m.challan, party: m.party, pcs: m.pcs, source: m.source, gate: m.stage === 'SEGREGATION' ? 'internal – no gate' : g ? `${g.ref} (${g.date}${g.kg != null ? `, ${Math.round(g.kg)} kg` : ''})` : null };
    });
}

export interface OrderSummary { orderId: number; billed: number; billedKg: number; billedPcs: number; giOutPcs: number; counts: Partial<Record<Stage, number>>; noGate: number; flags: string[] }

/** Per order: contractor bill lines and how many times each stage was booked, with the obvious mismatches named. */
export function orderSummary(lines: { orderId: number | null; kg: number | null; nos?: number | null; trail: TrailStep[] }[]): OrderSummary[] {
  const by = new Map<number, OrderSummary>();
  for (const l of lines) {
    if (!l.orderId) continue;
    const s = by.get(l.orderId) ?? { orderId: l.orderId, billed: 0, billedKg: 0, billedPcs: 0, giOutPcs: 0, counts: {}, noGate: 0, flags: [] };
    s.billed += 1;
    s.billedKg += l.kg ?? 0;
    s.billedPcs += l.nos ?? 0;
    // A GI-out of the same mark seen by several bill lines is counted once (same date + challan).
    for (const t of l.trail) {
      s.counts[t.stage] = (s.counts[t.stage] ?? 0) + 1;
      if (!t.gate) s.noGate += 1;
    }
    by.set(l.orderId, s);
  }
  const seen = new Map<number, Set<string>>();
  for (const l of lines) {
    if (!l.orderId) continue;
    const set = seen.get(l.orderId) ?? new Set<string>();
    for (const t of l.trail) if (t.stage === 'GI_OUT') {
      const k = `${t.date}|${t.challan ?? ''}|${t.pcs ?? ''}`;
      if (!set.has(k)) {
        set.add(k);
        by.get(l.orderId)!.giOutPcs += t.pcs ?? 0;
      }
    }
    seen.set(l.orderId, set);
  }
  for (const s of by.values()) {
    if (s.billedPcs > s.giOutPcs * 1.05) s.flags.push(`billed ${Math.round(s.billedPcs)} pcs, GI-out on our records ${Math.round(s.giOutPcs)} pcs`);
    if (s.giOutPcs > s.billedPcs * 1.05) s.flags.push(`GI-out ${Math.round(s.giOutPcs)} pcs, billed ${Math.round(s.billedPcs)} pcs`);
    if ((s.counts.REGI_OUT ?? 0) > 0) s.flags.push(`${s.counts.REGI_OUT} re-GI`);
    if (s.noGate) s.flags.push(`${s.noGate} stage(s) without a gate / kanta record`);
  }
  return [...by.values()].sort((a, b) => b.billedKg - a.billedKg);
}
