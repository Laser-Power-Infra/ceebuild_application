/**
 * Shared "Fix" for every flag / gap / pending list (Puja 06-12-2026, app-wide rule):
 *  1. each row has a Fix button (never a raw "open" link);
 *  2. Fix opens one simple screen: what is wrong, the suggested fix (best match first), one-tap actions
 *     (Link / Map / Create entry / Mark as not applicable + reason);
 *  3. a mapping saved once applies to all similar rows (now and future) automatically;
 *  4. rule-following fixes apply at once and are recorded "Auto – within Puja rules"; only rule breaks wait for Admin;
 *  5. the row closes and shows who fixed it and when; each owner sees only their own rows;
 *  6. plain words only – no tables, ids or SQL for non-Admin users.
 * Pure: types, the row state from the fix records, and the rule checks used by the list providers.
 */

export type FixAction = 'LINK' | 'MAP' | 'CREATE' | 'NOT_APPLICABLE' | 'CONFIRM' | 'TALLY_TODO';
export type FixStatus = 'AUTO' | 'PENDING_ADMIN' | 'APPROVED' | 'REJECTED' | 'UNDONE' | 'NOTED';
export const FIX_STATUS_LABEL: Record<FixStatus, string> = {
  AUTO: 'Auto – within Puja rules',
  PENDING_ADMIN: 'Waiting for Admin',
  APPROVED: 'Approved by Admin',
  REJECTED: 'Rejected by Admin',
  UNDONE: 'Undone',
  NOTED: 'Noted – waiting for the entry',
};
export const FIX_ACTION_LABEL: Record<FixAction, string> = {
  LINK: 'Linked',
  MAP: 'Mapped',
  CREATE: 'Entry created',
  NOT_APPLICABLE: 'Not applicable',
  CONFIRM: 'Confirmed',
  TALLY_TODO: 'To be booked in Tally',
};

export interface FixRecordLite {
  id: number;
  listKey: string;
  rowKey: string;
  alsoCloses: string[];
  action: string;
  status: string;
  targetLabel: string | null;
  reason: string | null;
  ruleNote: string | null;
  fixedByName: string;
  fixedAt: Date | string;
  decidedByName?: string | null;
  decidedAt?: Date | string | null;
  decisionRemark?: string | null;
}

export type RowFixState =
  | { state: 'CLOSED'; by: string; at: string; text: string; recordId: number }
  | { state: 'WAITING_ADMIN'; by: string; at: string; text: string; recordId: number }
  | { state: 'NOTED'; by: string; at: string; text: string; recordId: number }
  | { state: 'REJECTED'; by: string; at: string; text: string; recordId: number };

const iso = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString());

/**
 * State of every row of a list from its fix records (latest record wins per row; a record also speaks for the rows
 * it closes). AUTO / APPROVED = closed; PENDING_ADMIN = waiting; NOTED = open with a note; REJECTED = open again with
 * the Admin's remark; UNDONE = as if never fixed.
 */
export function rowStates(records: FixRecordLite[]): Map<string, RowFixState> {
  const out = new Map<string, RowFixState>();
  const sorted = [...records].sort((a, b) => iso(a.fixedAt).localeCompare(iso(b.fixedAt)) || a.id - b.id);
  for (const r of sorted) {
    const keys = [r.rowKey, ...r.alsoCloses];
    const what = `${FIX_ACTION_LABEL[r.action as FixAction] ?? r.action}${r.targetLabel ? `: ${r.targetLabel}` : ''}${r.reason ? ` (${r.reason})` : ''}`;
    let s: RowFixState | null = null;
    if (r.status === 'AUTO' || r.status === 'APPROVED') s = { state: 'CLOSED', by: r.status === 'APPROVED' && r.decidedByName ? `${r.fixedByName}, approved by ${r.decidedByName}` : r.fixedByName, at: iso(r.fixedAt), text: `${what} · ${FIX_STATUS_LABEL[r.status as FixStatus]}`, recordId: r.id };
    else if (r.status === 'PENDING_ADMIN') s = { state: 'WAITING_ADMIN', by: r.fixedByName, at: iso(r.fixedAt), text: `${what} · waiting for Admin${r.ruleNote ? ` – ${r.ruleNote}` : ''}`, recordId: r.id };
    else if (r.status === 'NOTED') s = { state: 'NOTED', by: r.fixedByName, at: iso(r.fixedAt), text: what, recordId: r.id };
    else if (r.status === 'REJECTED') s = { state: 'REJECTED', by: r.decidedByName ?? 'Admin', at: iso(r.decidedAt ?? r.fixedAt), text: `Fix rejected${r.decisionRemark ? `: ${r.decisionRemark}` : ''}`, recordId: r.id };
    for (const k of keys) {
      if (s) out.set(k, s);
      else out.delete(k);
    }
  }
  return out;
}

export const isClosed = (s: RowFixState | undefined) => s?.state === 'CLOSED';

/** Rule check for a link: dates within ±days, quantities within ±pct, same party (when both known). */
export function linkRules(o: { dateA: string | null; dateB: string | null; qtyA: number | null; qtyB: number | null; partyA: string | null; partyB: string | null; days: number; pct: number; sameParty: (a: string, b: string) => boolean }): { ok: boolean; breaks: string[] } {
  const breaks: string[] = [];
  if (o.partyA && o.partyB && !o.sameParty(o.partyA, o.partyB)) breaks.push('party differs');
  if (o.dateA && o.dateB) {
    const d = Math.abs(Date.parse(`${o.dateA.slice(0, 10)}T00:00:00Z`) - Date.parse(`${o.dateB.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
    if (d > o.days) breaks.push(`dates ${Math.round(d)} days apart (rule ±${o.days})`);
  }
  if (o.qtyA != null && o.qtyB != null && Math.max(Math.abs(o.qtyA), Math.abs(o.qtyB)) > 0) {
    const p = (Math.abs(o.qtyA - o.qtyB) / Math.max(Math.abs(o.qtyA), Math.abs(o.qtyB))) * 100;
    if (p > o.pct) breaks.push(`quantity differs ${Math.round(p * 10) / 10} % (rule ±${o.pct} %)`);
  }
  return { ok: breaks.length === 0, breaks };
}

/** Score for ordering suggestions: closer date + quantity + same party = higher (0..1). */
export function matchScore(o: { days: number | null; qtyPct: number | null; sameParty: boolean | null }): number {
  const d = o.days == null ? 0.5 : Math.max(0, 1 - o.days / 30);
  const q = o.qtyPct == null ? 0.5 : Math.max(0, 1 - o.qtyPct / 20);
  const p = o.sameParty == null ? 0.5 : o.sameParty ? 1 : 0;
  return Math.round(((d + q + 2 * p) / 4) * 100) / 100;
}

// ---------------------------------------------------------------- the screen model a list provider returns

export interface FixFact {
  label: string;
  value: string;
}
export interface FixSuggestion {
  /** Opaque choice id the provider understands (never shown). */
  choice: string;
  title: string;
  detail: string;
  /** Rules met = applies at once; else waits for Admin with these reasons. */
  ruleOk: boolean;
  ruleNote: string | null;
  score: number;
  /** Suggested by AI (shown as "AI suggestion"). */
  ai?: boolean;
}
export interface FixCreate {
  label: string;
  href: string;
  note?: string;
}
export interface FixMapField {
  /** e.g. section key / app party: value + label pairs for the dropdown; first = best match. */
  label: string;
  options: { value: string; label: string; hint?: string }[];
  /** Best match (rule or AI), preselected. */
  suggested: string | null;
  suggestedBy: 'rule' | 'AI' | null;
  /** Extra plain-words help under the dropdown. */
  help?: string;
  /** "Not steel" style option value, when the mapping can say "not applicable". */
  notApplicableLabel?: string;
}
export interface FixModel {
  listKey: string;
  rowKey: string;
  title: string;
  owner: string;
  whatsWrong: string;
  facts: FixFact[];
  suggestions: FixSuggestion[];
  creates: FixCreate[];
  map?: FixMapField;
  /** Mark as not applicable: label + whether it follows the rules (auto) or waits for Admin. */
  notApplicable?: { label: string; ruleOk: boolean; ruleNote: string | null; placeholder?: string };
  /** "Will book in Tally" style note that keeps the row open until the next data load clears it. */
  note?: { label: string; help: string };
  state?: RowFixState;
  /** Bill / challan / packing list copies to upload against the row (Puja 06-12-2026). */
  copies?: { register: string; entryId: number; label: string }[];
  /** Where to go back to. */
  back: string;
}

// ---------------------------------------------------------------- no money for factory roles (Puja: "factory part
// again showing values"): the Fix screen of a role without money.view shows kg / docs only.

const MONEY_LABEL = /\b(value|rate|amount|price|paid|payment|₹|rs\.?)\b|₹/i;
/** Drop ₹ amounts from a text ("Vendor PAID … ₹1,20,000" -> "Vendor PAID … ₹ –"). */
export const stripMoney = (s: string) => s.replace(/(?:₹|\bRs\.?)\s?-?[\d,]+(?:\.\d+)?(?:\s?(?:lakh|lac|cr|crore|k))?/gi, '₹ –').replace(/@\s?[\d,.]+/g, '@ –');

/** The Fix screen model without money: value / rate facts removed, ₹ amounts blanked in every text. */
export function moneySafeFix(m: FixModel): FixModel {
  return {
    ...m,
    whatsWrong: stripMoney(m.whatsWrong),
    facts: m.facts.filter((f) => !MONEY_LABEL.test(f.label) && !/₹/.test(f.value)).map((f) => ({ ...f, value: stripMoney(f.value) })),
    suggestions: m.suggestions.map((s) => ({ ...s, title: stripMoney(s.title), detail: stripMoney(s.detail), ruleNote: s.ruleNote ? stripMoney(s.ruleNote) : s.ruleNote })),
    map: m.map ? { ...m.map, options: m.map.options.map((o) => ({ ...o, label: stripMoney(o.label), hint: o.hint ? stripMoney(o.hint) : o.hint })), help: m.map.help ? stripMoney(m.map.help) : m.map.help } : m.map,
    notApplicable: m.notApplicable ? { ...m.notApplicable, ruleNote: m.notApplicable.ruleNote ? stripMoney(m.notApplicable.ruleNote) : null } : m.notApplicable,
    // Bill / invoice copies carry amounts: not for roles without money.
    copies: undefined,
  };
}
