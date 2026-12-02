// Enquiries page completion (Puja's enquiries/admin mail 01-12-2026 §1). Pure (tests/itemMasterEnquiries.test.ts).
// Pipeline tiles by stage, period filter, Laser (group) by party group / name / mail domain with an
// Include / Exclude switch, party-wise summary with average VA and main lost reason, state-wise view.

import { LASER_GROUP, isLaserParty } from '@/lib/growth/pipeline';

export const PIPE_STAGES = ['RECEIVED', 'BOM', 'COSTING', 'APPROVAL', 'OFFER_SENT', 'FOLLOW_UP', 'WON', 'LOST'] as const;
export type PipeStage = (typeof PIPE_STAGES)[number];
export const PIPE_LABEL: Record<PipeStage, string> = {
  RECEIVED: 'Received',
  BOM: 'BOM / drawing',
  COSTING: 'Costing',
  APPROVAL: 'Approval',
  OFFER_SENT: 'Offer sent',
  FOLLOW_UP: 'Follow-up',
  WON: 'Won',
  LOST: 'Lost / regret',
};

export interface StageInput {
  outcome: string | null;
  ordered: boolean;
  sentOn: string | null;
  docketId: number | null;
  items: number;
  bomReady: number;
  costed: number;
  /** Follow-ups logged on the sent offer. */
  followups: number;
  /** Days since the offer was sent (null = not sent). */
  sentAgeDays: number | null;
  /** First follow-up day (growth_settings.quote_followup_days). */
  firstFollowupDay: number | null;
}

/** Stage tile of an enquiry: Received → BOM / drawing → Costing → Approval → Offer sent → Follow-up → Won → Lost. */
export function pipeStage(e: StageInput): PipeStage {
  if (e.ordered || e.outcome === 'PO') return 'WON';
  if (e.outcome === 'LOST' || e.outcome === 'REGRET') return 'LOST';
  if (e.sentOn) return e.followups > 0 || (e.firstFollowupDay !== null && e.sentAgeDays !== null && e.sentAgeDays >= e.firstFollowupDay) ? 'FOLLOW_UP' : 'OFFER_SENT';
  if (!e.docketId || e.items === 0) return 'RECEIVED';
  if (e.bomReady < e.items) return 'BOM';
  if (e.costed < e.items) return 'COSTING';
  return 'APPROVAL';
}

/** yyyy-mm-dd inside [from, to] (either may be blank). A row without a date is kept only without a filter. */
export function inPeriod(date: string | null, from: string | null, to: string | null): boolean {
  if (!from && !to) return true;
  if (!date) return false;
  const d = date.slice(0, 10);
  return (!from || d >= from) && (!to || d <= to);
}

/** Domain of a mail address ("Name <a@laserpowerinfra.com>" -> "laserpowerinfra.com"). */
export function mailDomain(sender: string | null | undefined): string | null {
  const m = /@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(String(sender ?? ''));
  return m ? m[1].toLowerCase() : null;
}

export interface GroupRules {
  laserPatterns: string[];
  laserDomains: string[];
  /** party_master.party_group value meaning Laser ("Laser"). */
  laserGroupName: string;
}

/**
 * Group of an enquiry: party master "Party group" first (the Laser group value = "Laser (group)", any other
 * group = "<group> (group)"), else Laser by name pattern or Laser mail domain, else the party name.
 */
export function enquiryGroup(e: { party: string | null; partyGroup: string | null; sender: string | null }, r: GroupRules): string {
  const g = String(e.partyGroup ?? '').trim();
  if (g) return g.toLowerCase() === r.laserGroupName.trim().toLowerCase() ? LASER_GROUP : `${g} (group)`;
  if (isLaserParty(e.party, r.laserPatterns)) return LASER_GROUP;
  const dom = mailDomain(e.sender);
  if (dom && r.laserDomains.some((d) => d && (dom === d || dom.endsWith(`.${d}`)))) return LASER_GROUP;
  return String(e.party ?? '').trim().replace(/\s+/g, ' ') || 'Unknown party';
}

export const parseList = (s: string | null | undefined) =>
  String(s ?? '')
    .split(/[,;\s]+/)
    .map((x) => x.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

export interface SummaryRow {
  id: number;
  group: string;
  state: string | null;
  stage: PipeStage;
  quoted: boolean;
  qtyMt: number | null;
  value: number | null;
  vaPct: number | null;
  lostReason: string | null;
}

export interface GroupSummary {
  party: string;
  laser: boolean;
  states: string[];
  enquiries: number;
  offers: number;
  won: number;
  lost: number;
  qtyEnquired: number;
  qtyConverted: number;
  valueEnquired: number;
  valueConverted: number;
  convPctNo: number | null;
  convPctQty: number | null;
  convPctValue: number | null;
  avgVaPct: number | null;
  mainLostReason: string | null;
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Most frequent value (ties: alphabetical), null when none. */
export function mode(values: (string | null)[]): string | null {
  const m = new Map<string, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/**
 * Party-wise summary: enquiries, offers, won; MT and value enquired → converted; conversion % by number /
 * quantity / value (converted ÷ enquired); average VA; main lost reason. Laser (group) first.
 */
export function summaryByGroup(rows: SummaryRow[]): GroupSummary[] {
  const by = new Map<string, SummaryRow[]>();
  for (const r of rows) by.set(r.group, [...(by.get(r.group) ?? []), r]);
  const out: GroupSummary[] = [];
  for (const [party, rs] of by) {
    const won = rs.filter((r) => r.stage === 'WON');
    const vas = rs.map((r) => r.vaPct).filter((v): v is number => v !== null);
    const qtyE = rs.reduce((a, r) => a + (r.qtyMt ?? 0), 0);
    const qtyC = won.reduce((a, r) => a + (r.qtyMt ?? 0), 0);
    const valE = rs.reduce((a, r) => a + (r.value ?? 0), 0);
    const valC = won.reduce((a, r) => a + (r.value ?? 0), 0);
    out.push({
      party,
      laser: party === LASER_GROUP,
      states: [...new Set(rs.map((r) => r.state).filter((s): s is string => !!s))].sort(),
      enquiries: rs.length,
      offers: rs.filter((r) => r.quoted).length,
      won: won.length,
      lost: rs.filter((r) => r.stage === 'LOST').length,
      qtyEnquired: r2(qtyE),
      qtyConverted: r2(qtyC),
      valueEnquired: r2(valE),
      valueConverted: r2(valC),
      convPctNo: pct(won.length, rs.length),
      convPctQty: pct(qtyC, qtyE),
      convPctValue: pct(valC, valE),
      avgVaPct: vas.length ? Math.round((vas.reduce((a, b) => a + b, 0) / vas.length) * 10) / 10 : null,
      mainLostReason: mode(rs.filter((r) => r.stage === 'LOST').map((r) => r.lostReason)),
    });
  }
  return out.sort((a, b) => Number(b.laser) - Number(a.laser) || b.enquiries - a.enquiries || a.party.localeCompare(b.party));
}

export interface StateSummary {
  state: string;
  enquiries: number;
  won: number;
  qtyEnquired: number;
  qtyConverted: number;
  valueEnquired: number;
  valueConverted: number;
  convPctNo: number | null;
}

/** State-wise view (state missing = "State missing"). */
export function summaryByState(rows: SummaryRow[]): StateSummary[] {
  const by = new Map<string, StateSummary>();
  for (const r of rows) {
    const k = r.state?.trim() || 'State missing';
    const s = by.get(k) ?? { state: k, enquiries: 0, won: 0, qtyEnquired: 0, qtyConverted: 0, valueEnquired: 0, valueConverted: 0, convPctNo: null };
    s.enquiries++;
    s.qtyEnquired = r2(s.qtyEnquired + (r.qtyMt ?? 0));
    s.valueEnquired = r2(s.valueEnquired + (r.value ?? 0));
    if (r.stage === 'WON') {
      s.won++;
      s.qtyConverted = r2(s.qtyConverted + (r.qtyMt ?? 0));
      s.valueConverted = r2(s.valueConverted + (r.value ?? 0));
    }
    by.set(k, s);
  }
  return [...by.values()].map((s) => ({ ...s, convPctNo: pct(s.won, s.enquiries) })).sort((a, b) => b.enquiries - a.enquiries || a.state.localeCompare(b.state));
}

/** Tile counts per stage. */
export function stageCounts(rows: { stage: PipeStage }[]): Record<PipeStage, number> {
  const c = Object.fromEntries(PIPE_STAGES.map((s) => [s, 0])) as Record<PipeStage, number>;
  for (const r of rows) c[r.stage]++;
  return c;
}
