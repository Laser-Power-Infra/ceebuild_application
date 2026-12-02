/**
 * Order set-up / contract review (spec 7C, Puja 01-12-2026): the PO is read once by the existing PO
 * extraction (Gemini, stored in orders.po_extract / the order's columns) – no new AI call here. Each
 * contract parameter becomes one row: PO value vs our standard (contract_standards master) with a
 * proposed decision (Accept / Reject / Deviation) and a proposed deviation comment. Non-standard
 * clauses are "Other term 1, 2 …". Pure module.
 */

export const DECISIONS = ['ACCEPT', 'REJECT', 'DEVIATION'] as const;
export type Decision = (typeof DECISIONS)[number];
export const isDecision = (v: unknown): v is Decision => typeof v === 'string' && (DECISIONS as readonly string[]).includes(v);
export const DECISION_LABEL: Record<Decision, string> = { ACCEPT: 'Accept', REJECT: 'Reject', DEVIATION: 'Deviation' };

export const REVIEW_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'RETURNED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface StandardDef {
  paramKey: string;
  label: string;
  standardText: string;
  /** TEXT | MAX:<n> | LD:<ratePctPerWeek>:<maxPct> | DATE_FORECAST */
  rule: string;
}

export interface ProposedRow {
  paramKey: string;
  label: string;
  poValue: string | null;
  standardValue: string;
  decision: Decision | null;
  aiComment: string | null;
}

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const firstNum = (s: string): number | null => {
  const m = s.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};

// ------------------------------------------------------------------ LD clause
export interface LdTerms {
  ratePctWeek: number | null;
  maxPct: number | null;
  basis: 'UNDELIVERED' | 'CONTRACT';
}

/** Reads "0.5% per week subject to max 10% of undelivered value" style clauses. */
export function parseLd(clause: string | null | undefined): LdTerms {
  const s = txt(clause).replace(/,/g, '');
  const basis: LdTerms['basis'] = /undeliver|delayed (portion|supply|qty|quantity|material)|unsupplied|late(ly)? delivered/i.test(s) ? 'UNDELIVERED' : 'CONTRACT';
  if (!s) return { ratePctWeek: null, maxPct: null, basis };
  let ratePctWeek: number | null = null;
  const rate = s.match(/(\d+(?:\.\d+)?)\s*%\s*(?:per|\/|for each|each|every|a)\s*(?:completed\s+)?(week|wk|day|month|fortnight)/i);
  if (rate) {
    const r = Number(rate[1]);
    const unit = rate[2].toLowerCase();
    ratePctWeek = unit.startsWith('day') ? r * 7 : unit.startsWith('month') ? r / (30 / 7) : unit.startsWith('fort') ? r / 2 : r;
    ratePctWeek = Math.round(ratePctWeek * 1000) / 1000;
  }
  let maxPct: number | null = null;
  const max = s.match(/(?:max(?:imum)?|cap(?:ped)?(?:\s+at)?|subject to(?:\s+a)?(?:\s+max(?:imum)?)?(?:\s+of)?|limit(?:ed)?\s+to|not\s+exceed(?:ing)?|ceiling(?:\s+of)?|upto|up to)[^0-9%]{0,25}(\d+(?:\.\d+)?)\s*%/i);
  if (max) maxPct = Number(max[1]);
  else {
    // "... 0.5% per week, 10% max" – a second percentage after the rate.
    const all = [...s.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
    if (rate && all.length >= 2) maxPct = Math.max(...all.slice(1));
  }
  return { ratePctWeek, maxPct, basis };
}

// ------------------------------------------------------------------ proposing rows
export interface ReviewInput {
  /** Order / extraction values per parameter key (text as printed). */
  values: Record<string, unknown>;
  /** Forecast completion date (yyyy-mm-dd) from the cockpit forecast, if known. */
  forecastDate?: string | null;
}

/** Proposed decision + deviation comment for one parameter. */
export function proposeRow(std: StandardDef, input: ReviewInput): ProposedRow {
  const po = txt(input.values[std.paramKey]);
  const base = { paramKey: std.paramKey, label: std.label, poValue: po || null, standardValue: std.standardText };
  const [kind, a, b] = std.rule.split(':');
  if (kind === 'MAX') {
    const limit = Number(a);
    const n = po ? firstNum(po) : null;
    if (n === null) return { ...base, decision: po ? null : 'ACCEPT', aiComment: po ? 'Value not readable – check the PO wording.' : null };
    if (Number.isFinite(limit) && n > limit) return { ...base, decision: 'DEVIATION', aiComment: `PO asks ${n}; our standard is at most ${limit}. We request ${std.label} of ${limit}.` };
    return { ...base, decision: 'ACCEPT', aiComment: null };
  }
  if (kind === 'LD') {
    if (!po) return { ...base, decision: 'ACCEPT', aiComment: 'No LD clause in the PO.' };
    const ld = parseLd(po);
    const stdRate = Number(a);
    const stdMax = Number(b);
    if (ld.ratePctWeek === null && ld.maxPct === null) return { ...base, decision: null, aiComment: 'LD clause not readable – rate / cap to be confirmed.' };
    const over = (ld.ratePctWeek ?? 0) > stdRate || (ld.maxPct ?? Infinity) > stdMax || ld.basis === 'CONTRACT';
    if (!over) return { ...base, decision: 'ACCEPT', aiComment: null };
    return {
      ...base,
      decision: 'DEVIATION',
      aiComment: `PO LD: ${ld.ratePctWeek ?? '?'}% per week, cap ${ld.maxPct ?? 'not stated'}% of ${ld.basis === 'UNDELIVERED' ? 'undelivered value' : 'contract value'}. We request LD of ${stdRate}% per week, maximum ${stdMax}% of the value of the delayed (undelivered) portion only, with delays caused by approvals / clearances / DI from your side excluded.`,
    };
  }
  if (kind === 'DATE_FORECAST') {
    const due = /^\d{4}-\d{2}-\d{2}/.test(po) ? po.slice(0, 10) : null;
    const fc = input.forecastDate ?? null;
    if (!po) return { ...base, decision: 'DEVIATION', aiComment: 'No completion date in the PO. We propose delivery as per our programme from drawing approval / DI.' };
    if (due && fc && fc > due) return { ...base, decision: 'DEVIATION', aiComment: `Completion by ${due} is not achievable on the current load; earliest forecast ${fc}. We request the completion date to be ${fc}.` };
    return { ...base, decision: 'ACCEPT', aiComment: null };
  }
  // TEXT: a missing value is a deviation (we state our standard); otherwise a few known checks.
  if (!po) return { ...base, decision: 'DEVIATION', aiComment: `Not stated in the PO. We propose: ${std.standardText}.` };
  if (std.paramKey === 'paymentTerms') {
    const days = [...po.matchAll(/(\d{2,3})\s*days/gi)].map((m) => Number(m[1]));
    const stdDays = Number(std.standardText.match(/(\d{2,3})\s*days/i)?.[1] ?? 45);
    const worst = days.length ? Math.max(...days) : null;
    if (worst !== null && worst > stdDays && !/(^|\D)(100|0)\s*%\s*advance/i.test(po))
      return { ...base, decision: 'DEVIATION', aiComment: `Payment in ${worst} days; our standard is ${stdDays} days (LC / MSME). We request payment within ${stdDays} days of receipt of material.` };
  }
  if (std.paramKey === 'priceBasis' && /ex[-\s]?works/i.test(po)) return { ...base, decision: 'ACCEPT', aiComment: 'Ex-works: freight not in price – transport arranged by client.' };
  if (std.paramKey === 'galvSpec' && /(\d{3,4})\s*g/i.test(po)) {
    const g = Number(po.match(/(\d{3,4})\s*g/i)![1]);
    if (g > 610) return { ...base, decision: 'DEVIATION', aiComment: `Coating ${g} g/m² is above our 610 g/m² costing basis – confirm price or request 610 g/m².` };
  }
  return { ...base, decision: 'ACCEPT', aiComment: null };
}

/** Rows for all active standards, in order. */
export function proposeRows(stds: StandardDef[], input: ReviewInput): ProposedRow[] {
  return stds.map((s) => proposeRow(s, input));
}

/** Label of the n-th non-standard clause. */
export const otherTermLabel = (n: number) => `Other term ${n}`;

/** Problem that blocks submitting the review for approval, or null. */
export function submitProblem(rows: { label: string; decision: string | null; finalComment: string | null; aiComment: string | null }[]): string | null {
  if (!rows.length) return 'No review rows – run the contract review first.';
  const open = rows.filter((r) => !isDecision(r.decision));
  if (open.length) return `Decide every row (Accept / Reject / Deviation): ${open.map((r) => r.label).join(', ')}.`;
  const noComment = rows.filter((r) => r.decision !== 'ACCEPT' && !txt(r.finalComment) && !txt(r.aiComment));
  if (noComment.length) return `Give the deviation comment for: ${noComment.map((r) => r.label).join(', ')}.`;
  return null;
}

/**
 * "AI check" column (ORD-02, UI templates rev 1): what the PO read (AI) found for one row – PO value
 * against our standard. Silent PO = "Not stated in PO"; a proposed request / objection = "Differs from
 * standard"; an unreadable value = "Check wording"; else "Matches standard".
 */
export function aiCheck(row: { poValue: string | null; aiComment: string | null }): { label: string; tone: 'green' | 'amber' | 'red' } {
  const c = txt(row.aiComment);
  if (/not readable|to be confirmed/i.test(c)) return { label: 'Check wording', tone: 'amber' };
  if (!txt(row.poValue)) return { label: 'Not stated in PO', tone: 'amber' };
  if (/we request|we propose|not achievable|above our|our standard is|confirm price/i.test(c)) return { label: 'Differs from standard', tone: 'red' };
  return { label: 'Matches standard', tone: 'green' };
}

/** Paragraphs of the deviation letter (only Reject / Deviation rows). */
export function deviationPoints(rows: { label: string; poValue: string | null; decision: string | null; finalComment: string | null; aiComment: string | null }[]): string[] {
  return rows
    .filter((r) => r.decision === 'REJECT' || r.decision === 'DEVIATION')
    .map((r) => {
      const comment = txt(r.finalComment) || txt(r.aiComment);
      const po = txt(r.poValue);
      return `${r.label}${po ? ` (PO: ${po})` : ''}: ${r.decision === 'REJECT' ? 'Not acceptable. ' : ''}${comment}`.trim();
    });
}
