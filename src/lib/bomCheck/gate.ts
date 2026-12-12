// Gate logic of the BOM auto-check (Puja 01-12-2026). Pure: tests/bomCheck.test.ts.
import { createHash } from 'crypto';
import { RUN_STATUS_LABEL, type CheckResult, type RunStatus } from './types';

/** Check codes whose failure can never be approved, only corrected. C3 Unit is soft: Puja approves or sends back (Minmoy 10/11-12-2026). */
export const HARD_CHECKS = ['C2', 'C4'] as const;

export interface RunOutcome {
  status: RunStatus;
  hardFail: boolean;
  counts: { pass: number; fail: number; na: number; pending: number };
}

/** All pass (N/A counts as pass) = Approved – auto. Any FAIL or PENDING (AI unavailable) = Pending – Puja. */
export function runOutcome(results: CheckResult[]): RunOutcome {
  const n = (s: string) => results.filter((r) => r.status === s).length;
  const counts = { pass: n('PASS'), fail: n('FAIL'), na: n('NA'), pending: n('PENDING') };
  return { status: counts.fail || counts.pending ? 'PENDING_PUJA' : 'APPROVED_AUTO', hardFail: results.some((r) => r.status === 'FAIL' && r.hardFail), counts };
}

/** Why Puja may not approve this run (null = she may). Approve only for soft fails / AI-pending. */
export function approveBlocker(run: { status: string; hardFail: boolean; stale: boolean; superseded: boolean }): string | null {
  if (run.superseded) return 'A newer check of this docket exists – decide on the latest one.';
  if (run.stale) return 'The BOM changed after this check – the new check decides.';
  if (run.status !== 'PENDING_PUJA') return `This check is ${RUN_STATUS_LABEL[run.status as RunStatus] ?? run.status}, not pending.`;
  if (run.hardFail) return 'Hard fail (material / finish, drawing match or section missing): the BOM must be corrected – it cannot be approved.';
  return null;
}

export interface OfferGate {
  ok: boolean;
  /** Label shown on the docket / quotation. */
  label: string;
  reason: string | null;
  runId: number | null;
}

/**
 * Can the offer (quotation PDF / freeze) be generated? Only when the latest check of the CURRENT BOM
 * version is Approved – auto / Approved – Puja. A docket never checked (made before the BOM check went
 * live, not yet activated) keeps the earlier rules (legacy = true).
 */
export function offerGate(latest: { id: number; status: string; hardFail: boolean; fingerprint: string } | null, currentFingerprint: string | null): OfferGate {
  if (!latest) return { ok: true, label: 'Not checked (docket before the BOM auto-check)', reason: null, runId: null };
  const label = RUN_STATUS_LABEL[latest.status as RunStatus] ?? latest.status;
  if (currentFingerprint !== null && latest.fingerprint !== currentFingerprint) return { ok: false, label: 'BOM changed – check running', reason: 'The BOM changed after the last check: wait for the new check (or run it now).', runId: latest.id };
  if (latest.status === 'APPROVED_AUTO' || latest.status === 'APPROVED_PUJA') return { ok: true, label, reason: null, runId: latest.id };
  if (latest.status === 'SENT_BACK') return { ok: false, label, reason: 'BOM sent back by Puja: correct the BOM (a new check runs automatically).', runId: latest.id };
  return { ok: false, label: latest.hardFail ? `${label} (hard fail – correct the BOM)` : label, reason: latest.hardFail ? 'BOM check hard fail: correct the BOM.' : 'BOM check failed: waiting for Puja’s approval.', runId: latest.id };
}

/** Stable SHA-256 of a JSON value (object keys sorted): one run per BOM version. */
export function fingerprintOf(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object' && !(x instanceof Date)) return Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, norm((x as Record<string, unknown>)[k])]));
    if (x instanceof Date) return x.toISOString();
    return x;
  };
  return createHash('sha256').update(JSON.stringify(norm(v))).digest('hex');
}

/** Differences fed to the explanation (one AI call per failed run) – numbered keys. */
export function explanationItems(results: CheckResult[]): { key: string; code: string; text: string }[] {
  return results
    .filter((r) => r.status === 'FAIL' || r.status === 'PENDING')
    .flatMap((r) => (r.diffs.length ? r.diffs : [r.reason]).slice(0, 25).map((t, n) => ({ key: `${r.code}.${n + 1}`, code: r.code, text: t.slice(0, 400) })));
}

/** The plain rule reason per failed check: the explanation when AI is not available. */
export function fallbackExplanations(results: CheckResult[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of results) if (r.status === 'FAIL' || r.status === 'PENDING') out[r.code] = r.reason;
  return out;
}

export const EXPLAIN_PROMPT = `You help a steel fabrication company's general manager review a bill of materials (BOM) against the customer's enquiry and drawing.
Fixed rules have ALREADY decided each difference below; do not judge pass / fail and do not add new differences.
For each check code, write 1-3 short plain sentences: what differs, the likely cause (typing error, wrong drawing revision, missing member, unit / finish wording …) and what to correct. Use the numbers given. No greetings.`;

export const EXPLAIN_SCHEMA = {
  type: 'object',
  properties: { explanations: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, text: { type: 'string' } }, required: ['code', 'text'] } } },
  required: ['explanations'],
};

/** Merge the AI answer onto the fallback: a check without an AI text keeps its plain reason. */
export function mergeExplanations(fallback: Record<string, string>, ai: unknown): Record<string, string> {
  const out = { ...fallback };
  const arr = (ai && typeof ai === 'object' ? (ai as { explanations?: unknown }).explanations : null) as { code?: unknown; text?: unknown }[] | null;
  if (Array.isArray(arr))
    for (const e of arr) {
      const code = String(e?.code ?? '').trim().toUpperCase();
      const text = String(e?.text ?? '').trim();
      if (code in out && text) out[code] = text.slice(0, 1500);
    }
  return out;
}
