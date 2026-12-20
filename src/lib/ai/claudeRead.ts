import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { UserError } from '@/lib/actionResult';
import { guardedAiCall } from '@/lib/ai/guard';
import { costUsd, maxOutputTokens, MIN_USEFUL_OUTPUT_TOKENS, parseJsonAnswer, RunBudget, RUN_MAX_USD_DEFAULT, type TokenPrice } from '@/lib/ai/runBudget';

/**
 * Claude reading of drawings / GTPs / PO copies (user 11-12-2026: use the Anthropic API, every run under
 * USD 1). Key from env CLAUDE_API_KEY (or ANTHROPIC_API_KEY), same key as Ask Ceebuild. Model and cap from
 * the AI guard settings (drawing_ai_model, ai_run_max_usd), defaults claude-opus-5-5 / USD 1.
 * Every call is in the ai_calls ledger (guardedAiCall); the monthly budget pause applies.
 */

export const DEFAULT_DRAWING_MODEL = 'claude-opus-5-5';
/** Claude request limit is 32 MB incl. base64 (4/3): keep raw files per request under this. */
export const CLAUDE_MAX_FILE_BYTES = 22 * 1024 * 1024;
/** PDF page limit per request. */
export const CLAUDE_MAX_PAGES = 100;

const PRICES: Record<string, TokenPrice> = {
  'claude-opus-5-5': { inUsdPerM: 4, outUsdPerM: 20 },
  'claude-opus-5': { inUsdPerM: 5, outUsdPerM: 25 },
  'claude-opus-4-8': { inUsdPerM: 5, outUsdPerM: 25 },
  'claude-sonnet-5-5': { inUsdPerM: 2, outUsdPerM: 10 },
  'claude-sonnet-5': { inUsdPerM: 2, outUsdPerM: 10 },
  'claude-haiku-5-5': { inUsdPerM: 0.1, outUsdPerM: 0.5 },
  // Mythos tier (Puja 21-12-2026: Fable as the part drawing tie-break reader) – priced high on purpose so the run cap holds.
  'claude-fable-5-2': { inUsdPerM: 15, outUsdPerM: 75 },
};
/** Worst price a call can be billed at (a refused request may run on the fallback model). */
const WORST: TokenPrice = { inUsdPerM: 5, outUsdPerM: 25 };
const priceOf = (model: string): TokenPrice => PRICES[Object.keys(PRICES).filter((k) => model.startsWith(k)).sort((a, b) => b.length - a.length)[0]] ?? WORST;

const key = () => (process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY || '').replace(/^["']|["']$/g, '').trim();
export const claudeConfigured = () => key() !== '';

let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic({ apiKey: key(), timeout: 600_000, maxRetries: 2 }));

/** Model and per-run cap from the AI guard settings (Admin), else the defaults. */
export async function claudeRunSettings(): Promise<{ model: string; capUsd: number }> {
  try {
    const { guardSettingRows } = await import('@/modules/aiGuard/server/deps');
    const rows = await guardSettingRows();
    const cap = Number(rows.ai_run_max_usd);
    return { model: (rows.drawing_ai_model || '').trim() || DEFAULT_DRAWING_MODEL, capUsd: Number.isFinite(cap) && cap > 0 ? cap : RUN_MAX_USD_DEFAULT };
  } catch {
    return { model: DEFAULT_DRAWING_MODEL, capUsd: RUN_MAX_USD_DEFAULT };
  }
}

export interface ClaudeFile {
  mimeType: string;
  data: Buffer;
  name: string;
}

const IMAGE = /^image\/(png|jpeg|gif|webp)$/;

function blocks(files: ClaudeFile[]): Anthropic.Beta.BetaContentBlockParam[] {
  return files.map((f) => {
    const data = f.data.toString('base64');
    if (f.mimeType === 'application/pdf') return { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data }, title: f.name.slice(0, 200) };
    if (IMAGE.test(f.mimeType)) return { type: 'image' as const, source: { type: 'base64' as const, media_type: f.mimeType as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data } };
    throw new UserError(`${f.name}: Claude reads PDF, PNG, JPG, GIF or WEBP files.`);
  });
}

/** Anthropic API / network errors -> a readable UserError (19-12-2026: "Could not read the PO" hid the reason). */
export function claudeUserError(e: unknown): Error {
  if (e instanceof UserError) return e;
  const err = e as { status?: number; message?: string; error?: { error?: { message?: string } } };
  const msg = err?.error?.error?.message || err?.message || String(e);
  console.error('[claude]', err?.status ?? '', msg);
  if (err?.status === 401) return new UserError('Claude rejected the API key (CLAUDE_API_KEY on the server).');
  if (err?.status === 400 && /credit|billing/i.test(msg)) return new UserError(`Claude account has no credit: ${msg.slice(0, 200)}`);
  return new UserError(`Claude error${err?.status ? ` ${err.status}` : ''}: ${msg.slice(0, 300)}`);
}

/**
 * One JSON answer from Claude for the files + prompt, inside the run budget. The input is counted first;
 * max_tokens is set so the call cannot take the run over its cap; a call that cannot fit is refused
 * (UserError) before anything is billed.
 */
export async function claudeJson<T = unknown>(opts: {
  files: ClaudeFile[];
  system: string;
  prompt: string;
  budget: RunBudget;
  model?: string;
  purpose: string;
  refTable?: string | null;
  refId?: number | null;
  userName?: string | null;
  effort?: 'low' | 'medium' | 'high';
}): Promise<{ data: T; model: string; costUsd: number; inputTokens: number; outputTokens: number }> {
  if (!claudeConfigured()) throw new UserError('Claude is not configured on the server (CLAUDE_API_KEY).');
  const model = opts.model || DEFAULT_DRAWING_MODEL;
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: [...blocks(opts.files), { type: 'text', text: opts.prompt }] }];
  const counted = await api()
    .messages.countTokens({ model, system: opts.system, messages: messages as Anthropic.MessageParam[] })
    .catch((e: unknown) => {
      throw claudeUserError(e);
    });
  const worst = priceOf(model).outUsdPerM > WORST.outUsdPerM ? priceOf(model) : WORST;
  const maxTokens = maxOutputTokens(counted.input_tokens, opts.budget.spentUsd, opts.budget.capUsd, worst);
  if (maxTokens < MIN_USEFUL_OUTPUT_TOKENS) {
    const inUsd = (counted.input_tokens * worst.inUsdPerM) / 1e6;
    throw new UserError(
      `AI reading not started: it would go over the USD ${opts.budget.capUsd.toFixed(2)} per-run limit (this file alone is ~${counted.input_tokens.toLocaleString('en-IN')} tokens ≈ USD ${inUsd.toFixed(2)} to read; already spent this run USD ${opts.budget.spentUsd.toFixed(2)}). Upload only the approved drawing / GTP sheets needed (fewer pages), or ask Admin to raise ai_run_max_usd.`,
    );
  }
  return guardedAiCall({ purpose: opts.purpose, provider: 'anthropic', model, cacheKey: null, refTable: opts.refTable ?? null, refId: opts.refId ?? null, userName: opts.userName ?? null }, async (ctx) => {
    const params = {
      model,
      max_tokens: maxTokens,
      system: opts.system,
      messages,
      thinking: { type: 'adaptive' },
      output_config: { effort: opts.effort ?? 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    };
    const msg = await api()
      .beta.messages.stream(params as unknown as Parameters<Anthropic['beta']['messages']['stream']>[0])
      .finalMessage()
      .catch((e: unknown) => {
        throw claudeUserError(e);
      });
    const u = msg.usage;
    const inTok = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    const outTok = u.output_tokens ?? 0;
    const usd = costUsd(inTok, outTok, priceOf(msg.model ?? model));
    opts.budget.add(usd);
    ctx.reportUsage({ inputTokens: inTok, outputTokens: outTok, costUsd: usd, model: msg.model ?? model });
    if (msg.stop_reason === 'refusal') throw new UserError('The AI declined to read this file. Enter the values by hand.');
    if (msg.stop_reason === 'max_tokens') throw new UserError(`The AI answer was cut off at the per-run cost limit (USD ${opts.budget.capUsd.toFixed(2)}). Upload fewer pages per file.`);
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    let data: T;
    try {
      data = parseJsonAnswer(text) as T;
    } catch {
      throw new UserError('Claude did not answer with valid JSON. Try Read again.');
    }
    return { data, model: msg.model ?? model, costUsd: usd, inputTokens: inTok, outputTokens: outTok };
  });
}
