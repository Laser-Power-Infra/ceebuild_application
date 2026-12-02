// Item / BOM master rules (Puja's enquiries/admin mail 01-12-2026 §6). Pure (tests/itemMasterEnquiries.test.ts).
//   - A BOM is created only once per item and enters the item master with an item code; duplicates are
//     blocked and likely matches are shown instead.
//   - The master BOM is revised only from an approved drawing or an approved revision (Rev n, approval ref,
//     change comparison). Factory modifications never change it.
//   - Utilities marked "state-specific mandatory" (SBPDCL – Bihar, KESCo – UP): only that utility's approved
//     drawings may be referred; none available = "subject to approval" or "regret".
//   - Every enquiry lists the pre-approved drawing options for item + utility + state.

import { rankDrawings, utilityKeys, type MatchLevel } from '@/lib/costing/drawings';
import { familyOf, pickRate, type RateRow } from '@/lib/costing/calc';

const norm = (s: string | null | undefined) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const STOP = new Set(['OF', 'THE', 'AND', 'FOR', 'WITH', 'SET', 'SETS', 'NO', 'NOS', 'TYPE', 'AS', 'PER', 'DRG', 'DRAWING', 'IN', 'A', 'TO']);

/** Words of an item name, upper-case, without filler words ("Set of", "as per drg"). */
export function nameTokens(name: string | null | undefined): string[] {
  return [
    ...new Set(
      String(name ?? '')
        .toUpperCase()
        .replace(/[^A-Z0-9.]+/g, ' ')
        .split(' ')
        .map((w) => w.replace(/\.+$/, ''))
        .filter((w) => w && !STOP.has(w)),
    ),
  ].sort();
}

/** Duplicate key of an item name: sorted tokens joined ("V CROSS ARM 11KV" == "11KV V Cross Arm"). */
export const nameKey = (name: string | null | undefined) => nameTokens(name).join(' ');

/** Token similarity 0..100 (Dice coefficient on name tokens). */
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = nameTokens(a);
  const tb = new Set(nameTokens(b));
  if (!ta.length || !tb.size) return 0;
  const common = ta.filter((t) => tb.has(t)).length;
  return Math.round(((2 * common) / (ta.length + tb.size)) * 1000) / 10;
}

export interface MasterBomLine {
  markNo: string | null;
  description?: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  unitWtKg?: number | null;
  kgPerM?: number | null;
  category: string;
  rateKey?: string | null;
}

/** BOM signature: section|length|qty of every line, sorted. Same signature = the same BOM. */
export function bomSignature(lines: MasterBomLine[]): string {
  return lines
    .map((l) => `${norm(l.sectionKey ?? l.section ?? l.rateKey)}|${l.lengthMm ?? ''}|${l.qtyPerSet ?? ''}|${l.category}`)
    .sort()
    .join(';');
}

/** Item code: prefix + zero-padded running number (enquiry_item_settings). */
export function nextItemCode(prefix: string, digits: number, existing: string[]): string {
  const p = (prefix || 'ITM').trim().toUpperCase();
  const re = new RegExp(`^${p.replace(/[^A-Z0-9]/g, '')}-(\\d+)$`);
  const max = existing.reduce((m, c) => {
    const x = re.exec(c);
    return x ? Math.max(m, Number(x[1])) : m;
  }, 0);
  return `${p}-${String(max + 1).padStart(Math.max(1, digits), '0')}`;
}

export interface MasterItemLite {
  id: number;
  itemCode: string;
  name: string;
  nameKey: string;
  itemType: string | null;
  utility: string | null;
  bomSig: string | null;
  setWtKg: number | null;
}

export interface LikelyMatch {
  item: MasterItemLite;
  /** EXACT_NAME | SAME_BOM = blocked; SIMILAR_NAME | SIMILAR_WEIGHT = shown, may be overridden with a reason. */
  why: 'EXACT_NAME' | 'SAME_BOM' | 'SIMILAR_NAME' | 'SIMILAR_WEIGHT';
  score: number;
}

/**
 * Likely matches of a new item against the master. Exact duplicates (same name key + item type + utility,
 * or the identical BOM) are blocking; similar names (>= likelyMatchPct) or the same type with a set weight
 * within likelyWtPct are shown so the user picks the existing item instead.
 */
export function findLikelyMatches(
  cand: { name: string; itemType: string | null; utility: string | null; bomSig: string | null; setWtKg: number | null },
  items: MasterItemLite[],
  s: { likelyMatchPct: number; likelyWtPct: number },
): LikelyMatch[] {
  const key = nameKey(cand.name);
  const out: LikelyMatch[] = [];
  for (const it of items) {
    const sameType = norm(it.itemType) === norm(cand.itemType);
    const sameUtil = norm(it.utility) === norm(cand.utility);
    if (it.nameKey === key && sameType && sameUtil) {
      out.push({ item: it, why: 'EXACT_NAME', score: 100 });
      continue;
    }
    if (cand.bomSig && it.bomSig && cand.bomSig === it.bomSig) {
      out.push({ item: it, why: 'SAME_BOM', score: 100 });
      continue;
    }
    const sim = nameSimilarity(cand.name, it.name);
    if (sim >= s.likelyMatchPct) {
      out.push({ item: it, why: 'SIMILAR_NAME', score: sim });
      continue;
    }
    if (sameType && cand.setWtKg && it.setWtKg && Math.abs(cand.setWtKg - it.setWtKg) / it.setWtKg <= s.likelyWtPct / 100) {
      out.push({ item: it, why: 'SIMILAR_WEIGHT', score: Math.round((100 - (Math.abs(cand.setWtKg - it.setWtKg) / it.setWtKg) * 100) * 10) / 10 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export const isBlocking = (m: LikelyMatch) => m.why === 'EXACT_NAME' || m.why === 'SAME_BOM';

// ---------------------------------------------------------------- revisions

export type RevisionSource = 'FIRST_BOM' | 'APPROVED_DRAWING' | 'APPROVED_REVISION';

/**
 * A master BOM revision is allowed only from an approved drawing (library status APPROVED) or an approved
 * revision with its approval reference. Returns the refusal text, or null when allowed.
 */
export function revisionRefusal(r: { source: string; drawingStatus?: string | null; approvalRef?: string | null }): string | null {
  if (r.source === 'APPROVED_DRAWING') return r.drawingStatus === 'APPROVED' ? null : 'The master BOM is revised only from an APPROVED drawing of the library.';
  if (r.source === 'APPROVED_REVISION') return String(r.approvalRef ?? '').trim() ? null : 'An approved revision needs the client approval reference (letter / mail).';
  return 'The master BOM is revised only from an approved drawing or an approved revision; factory modifications do not change it.';
}

export interface LineChange {
  key: string;
  kind: 'ADDED' | 'REMOVED' | 'CHANGED';
  before?: string;
  after?: string;
}

const lineKey = (l: MasterBomLine) => (l.markNo ? `MARK ${norm(l.markNo)}` : `${norm(l.sectionKey ?? l.section ?? l.rateKey)}@${l.lengthMm ?? ''}`);
const lineText = (l: MasterBomLine) => `${l.section ?? l.rateKey ?? '–'} × ${l.lengthMm ?? '–'} mm × ${l.qtyPerSet ?? '–'}/set`;

/** Change comparison between two BOMs, line by line (mark no., else section + length). */
export function compareBoms(before: MasterBomLine[], after: MasterBomLine[], wtBefore: number | null, wtAfter: number | null) {
  const a = new Map(before.map((l) => [lineKey(l), l]));
  const b = new Map(after.map((l) => [lineKey(l), l]));
  const changes: LineChange[] = [];
  for (const [k, l] of b) {
    const o = a.get(k);
    if (!o) changes.push({ key: k, kind: 'ADDED', after: lineText(l) });
    else if (norm(o.sectionKey ?? o.section) !== norm(l.sectionKey ?? l.section) || o.lengthMm !== l.lengthMm || Number(o.qtyPerSet ?? 0) !== Number(l.qtyPerSet ?? 0))
      changes.push({ key: k, kind: 'CHANGED', before: lineText(o), after: lineText(l) });
  }
  for (const [k, l] of a) if (!b.has(k)) changes.push({ key: k, kind: 'REMOVED', before: lineText(l) });
  const wtDeltaKg = wtBefore !== null && wtAfter !== null ? Math.round((wtAfter - wtBefore) * 1000) / 1000 : null;
  return { changes, wtDeltaKg, wtDeltaPct: wtDeltaKg !== null && wtBefore ? Math.round((wtDeltaKg / wtBefore) * 1000) / 10 : null };
}

/** Structure weight of one set (kg): qty × length × kg/m (GTP first), or qty × unit weight. */
export function setWeight(lines: MasterBomLine[], gtp: Map<string, number>): number {
  let kg = 0;
  for (const l of lines) {
    if (l.category !== 'STRUCTURE') continue;
    const q = l.qtyPerSet ?? 0;
    const kgm = (l.sectionKey ? gtp.get(l.sectionKey) : undefined) ?? l.kgPerM ?? null;
    if (l.lengthMm && kgm) kg += (q * l.lengthMm * kgm) / 1000;
    else if (l.unitWtKg) kg += q * l.unitWtKg;
  }
  return Math.round(kg * 1000) / 1000;
}

// ---------------------------------------------------------------- state-specific mandatory utilities

export interface UtilityRule {
  utility: string;
  stateName: string | null;
  mandatory: boolean;
  active: boolean;
}

/** The mandatory rule that applies to an enquiry (utility match on any key; state when the rule has one). */
export function mandatoryRule(rules: UtilityRule[], utility: string | null, states: (string | null)[]): UtilityRule | null {
  const uk = new Set(utilityKeys(utility));
  if (!uk.size) return null;
  const st = new Set(states.map(norm).filter(Boolean));
  for (const r of rules) {
    if (!r.active || !r.mandatory) continue;
    if (!utilityKeys(r.utility).some((k) => uk.has(k))) continue;
    if (r.stateName && st.size && !st.has(norm(r.stateName))) continue;
    return r;
  }
  return null;
}

// ---------------------------------------------------------------- enquiry options

export interface OptionDrawing {
  id: number;
  utility: string;
  state: string | null;
  itemType: string;
  status: string;
  drawingNo: string;
  revision: string;
  approvalLetterNo: string | null;
  approvalDate: string | null;
  setWtKg: number;
  marks: number;
  ordersSupplied: number;
  complaints: number;
  estCostPerSet: number | null;
  itemCode?: string | null;
}

export interface EnquiryItemWant {
  itemType: string | null;
  name: string | null;
  utility: string | null;
  states: (string | null)[];
  /** kg per set read from the enquiry, if any. */
  enquiryWtKg: number | null;
}

export interface DrawingOption<D extends OptionDrawing = OptionDrawing> {
  drawing: D;
  level: MatchLevel;
  differences: string[];
}

export type OptionFlag = 'SUBJECT_TO_APPROVAL_OR_REGRET' | null;

/**
 * Pre-approved drawing options of one enquiry item, best first. With a mandatory utility only that
 * utility's drawings are options; when there is none the item is flagged (quote subject to approval, or regret).
 */
export function enquiryOptions<D extends OptionDrawing>(drawings: D[], want: EnquiryItemWant, rules: UtilityRule[], wtDiffPct: number): { options: DrawingOption<D>[]; mandatory: UtilityRule | null; flag: OptionFlag } {
  const mandatory = mandatoryRule(rules, want.utility, want.states);
  let ranked = rankDrawings(drawings, { itemType: want.itemType, utility: want.utility, states: want.states });
  if (mandatory) ranked = ranked.filter((r) => r.level === 'UTILITY_ITEM');
  const options = ranked.map(({ drawing, level }) => {
    const differences: string[] = [];
    if (level !== 'UTILITY_ITEM') differences.push(`Other utility (${drawing.utility}) – reference only, client to confirm`);
    if (want.states.some(Boolean) && drawing.state && !want.states.some((s) => norm(s) === norm(drawing.state))) differences.push(`Drawing state ${drawing.state}`);
    if (want.enquiryWtKg && drawing.setWtKg) {
      const d = ((drawing.setWtKg - want.enquiryWtKg) / want.enquiryWtKg) * 100;
      if (Math.abs(d) > wtDiffPct) differences.push(`Set weight ${drawing.setWtKg} kg vs enquiry ${want.enquiryWtKg} kg (${d > 0 ? '+' : ''}${Math.round(d * 10) / 10} %)`);
    }
    if (!drawing.marks) differences.push('No BOM lines in the library');
    return { drawing, level, differences };
  });
  return { options, mandatory, flag: mandatory && options.length === 0 ? 'SUBJECT_TO_APPROVAL_OR_REGRET' : null };
}

/**
 * Rough cost of one set at today's Costing Master rates, for comparing options only (before VA, freight,
 * interest; the real costing runs on the chosen BOM): structure kg × (RM rate by size, else family + FAB
 * DEFAULT Rs/kg + galvanising when galvanised: GALV_RATE + ZINC_PCT × ZINC_RATE + GI transport); nuts & bolts
 * at NB_RATE DEFAULT. Null when an RM rate is missing.
 */
export function roughCostPerSet(lines: MasterBomLine[], gtp: Map<string, number>, rates: RateRow[], date: string, galvanised: boolean): number | null {
  const rate = (k: Parameters<typeof pickRate>[1], subj: string | null, fb = true) => pickRate(rates, k, subj, date, fb)?.value ?? null;
  const fabRow = pickRate(rates, 'FAB_RATE', 'DEFAULT', date);
  const fab = fabRow?.unit === 'Rs/kg' ? fabRow.value : 0;
  const galv = galvanised ? (rate('GALV_RATE', 'DEFAULT') ?? 0) + ((rate('ZINC_PCT', 'DEFAULT') ?? 0) / 100) * (rate('ZINC_RATE', 'DEFAULT') ?? 0) + (rate('GALV_TRANSPORT', 'DEFAULT') ?? 0) : 0;
  let total = 0;
  for (const l of lines) {
    const q = l.qtyPerSet ?? 0;
    if (l.category === 'STRUCTURE') {
      const kgm = (l.sectionKey ? gtp.get(l.sectionKey) : undefined) ?? l.kgPerM ?? null;
      const kg = l.lengthMm && kgm ? (q * l.lengthMm * kgm) / 1000 : l.unitWtKg ? q * l.unitWtKg : 0;
      if (!kg) continue;
      const fam = familyOf(l.sectionKey);
      const rm = rate('RM_RATE', l.sectionKey, false) ?? (fam ? rate('RM_RATE', fam, false) : null);
      if (rm === null) return null;
      total += kg * (rm + fab + galv);
    } else if (l.category === 'NUTS_BOLTS') {
      const nb = rate('NB_RATE', 'DEFAULT');
      if (nb && l.unitWtKg) total += q * l.unitWtKg * nb;
    }
  }
  return Math.round(total * 100) / 100;
}
