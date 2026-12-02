/**
 * Ask Ceebuild settings (table assistant_settings, seeded by migration 20261203090000_ask_ceebuild) and
 * the AI spend arithmetic: cost per call, month key (IST), monthly company cap and the 80 % alert. Pure.
 * The fallbacks below only apply when a row is missing; the seeded rows are the source.
 */

export interface AssistantSettings {
  aiModel: string;
  monthlyCapUsd: number;
  alertPct: number;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  maxToolTurns: number;
  maxTokens: number;
  faqSuggestMin: number;
  dupThreshold: number;
  guidedRowLimit: number;
  uploadMaxMb: number;
}

export const SETTING_KEYS: Record<keyof AssistantSettings, string> = {
  aiModel: 'AI_MODEL',
  monthlyCapUsd: 'AI_MONTHLY_CAP_USD',
  alertPct: 'AI_ALERT_PCT',
  inputUsdPerMTok: 'AI_INPUT_USD_PER_MTOK',
  outputUsdPerMTok: 'AI_OUTPUT_USD_PER_MTOK',
  maxToolTurns: 'AI_MAX_TOOL_TURNS',
  maxTokens: 'AI_MAX_TOKENS',
  faqSuggestMin: 'FAQ_SUGGEST_MIN',
  dupThreshold: 'FEEDBACK_DUP_THRESHOLD',
  guidedRowLimit: 'GUIDED_ROW_LIMIT',
  uploadMaxMb: 'UPLOAD_MAX_MB',
};

/** Same values as the migration seed (used only when a row is missing). */
const FALLBACK: AssistantSettings = {
  aiModel: 'claude-sonnet-5-5',
  monthlyCapUsd: 50,
  alertPct: 80,
  inputUsdPerMTok: 2,
  outputUsdPerMTok: 10,
  maxToolTurns: 6,
  maxTokens: 4000,
  faqSuggestMin: 3,
  dupThreshold: 0.45,
  guidedRowLimit: 20,
  uploadMaxMb: 10,
};

/** Typed settings from key / value rows; bad numbers fall back. */
export function parseSettings(rows: { key: string; value: string }[]): AssistantSettings {
  const m = new Map(rows.map((r) => [r.key, r.value]));
  const out = { ...FALLBACK } as Record<keyof AssistantSettings, string | number>;
  for (const [field, key] of Object.entries(SETTING_KEYS) as [keyof AssistantSettings, string][]) {
    const v = m.get(key);
    if (v === undefined || v.trim() === '') continue;
    if (field === 'aiModel') out[field] = v.trim();
    else {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) out[field] = n;
    }
  }
  return out as unknown as AssistantSettings;
}

/** Validate an Admin edit of one setting; returns the problem or null. */
export function settingProblem(key: string, value: string): string | null {
  const field = (Object.entries(SETTING_KEYS).find(([, k]) => k === key) ?? [])[0];
  if (!field) return 'Unknown setting.';
  if (field === 'aiModel') return /^[a-z0-9][a-z0-9.\-]{2,60}$/.test(value.trim()) ? null : 'Model id: lower-case letters, digits, dots and dashes.';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 'Enter a number (0 or more).';
  if (field === 'alertPct' && n > 100) return 'Alert % is 0–100.';
  if (field === 'dupThreshold' && n > 1) return 'Similarity threshold is 0–1.';
  return null;
}

/** IST calendar month "YYYY-MM" of a moment (the cap runs per IST month). */
export function monthKey(d: Date = new Date()): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 7);
}

/** Cost of one call in USD from its token usage and the per-million prices. */
export function callCostUsd(usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }, s: Pick<AssistantSettings, 'inputUsdPerMTok' | 'outputUsdPerMTok'>): number {
  // Cache reads bill at 0.1x, cache writes at 1.25x of the input price.
  const input = (usage.input_tokens ?? 0) + 0.1 * (usage.cache_read_input_tokens ?? 0) + 1.25 * (usage.cache_creation_input_tokens ?? 0);
  const cost = (input * s.inputUsdPerMTok + (usage.output_tokens ?? 0) * s.outputUsdPerMTok) / 1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}

export interface CapState {
  spentUsd: number;
  capUsd: number;
  pct: number;
  /** Spend reached the cap: AI mode refuses until next month (guided still works). */
  blocked: boolean;
  /** Spend reached the alert %: Admin (Puja) is told once a month. */
  alert: boolean;
}
export function capState(spentUsd: number, s: Pick<AssistantSettings, 'monthlyCapUsd' | 'alertPct'>): CapState {
  const cap = s.monthlyCapUsd;
  const pct = cap > 0 ? Math.round((spentUsd / cap) * 1000) / 10 : 100;
  return { spentUsd: Math.round(spentUsd * 10000) / 10000, capUsd: cap, pct, blocked: cap <= 0 || spentUsd >= cap, alert: cap > 0 && pct >= s.alertPct };
}
