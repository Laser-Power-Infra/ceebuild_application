// Per-run AI cost cap (user 11-12-2026: "for every run take less than 1 dollar API cost"). Pure (tested).
//
// One "run" = everything the AI does for one upload (all page chunks of the drawing / GTP). Before each
// call the input tokens are counted (free count_tokens call) and max_tokens is set so that
//   spent so far + input × input price + max_tokens × output price  <=  cap
// with the WORST price the call can be billed at (fallback model included). The model can therefore
// never cost more than the cap, whatever it writes. A call that would not fit is refused before it is made.

export interface TokenPrice {
  inUsdPerM: number;
  outUsdPerM: number;
}

/** Default cap per run in USD (Admin: AI guard setting ai_run_max_usd). */
export const RUN_MAX_USD_DEFAULT = 1;
/** Below this many output tokens the answer would be cut off: refuse instead of paying for half a reading. */
export const MIN_USEFUL_OUTPUT_TOKENS = 6000;
/** Safety margin kept under the cap (token counts of the count call vs the real call may differ slightly). */
export const CAP_MARGIN = 0.95;

/** Largest max_tokens that keeps this call (and the run) under the cap; 0 = cannot afford the input. */
export function maxOutputTokens(inputTokens: number, spentUsd: number, capUsd: number, worst: TokenPrice, ceiling = 64000): number {
  const left = capUsd * CAP_MARGIN - spentUsd - (inputTokens * worst.inUsdPerM) / 1e6;
  if (left <= 0) return 0;
  return Math.max(0, Math.min(ceiling, Math.floor(left / (worst.outUsdPerM / 1e6))));
}

export const costUsd = (inputTokens: number, outputTokens: number, p: TokenPrice) => Math.round(((inputTokens * p.inUsdPerM + outputTokens * p.outUsdPerM) / 1e6) * 1e6) / 1e6;

/** Running spend of one run. */
export class RunBudget {
  spentUsd = 0;
  calls = 0;
  constructor(readonly capUsd: number = RUN_MAX_USD_DEFAULT) {}
  add(usd: number) {
    this.spentUsd = Math.round((this.spentUsd + usd) * 1e6) / 1e6;
    this.calls += 1;
  }
  get leftUsd() {
    return Math.max(0, Math.round((this.capUsd - this.spentUsd) * 1e6) / 1e6);
  }
  summary() {
    return `AI cost this run USD ${this.spentUsd.toFixed(3)} of the USD ${this.capUsd.toFixed(2)} cap (${this.calls} call${this.calls === 1 ? '' : 's'})`;
  }
}

/** First JSON object in a model answer (```json fences and text around it are dropped). */
export function parseJsonAnswer(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('The AI answer had no JSON.');
  return JSON.parse(t.slice(a, b + 1));
}
