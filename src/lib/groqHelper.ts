import 'server-only';
import { aiCacheKey, guardedAiCall } from '@/lib/ai/guard';

/**
 * The Groq API key comes from the server environment (GROQ_API_KEY in .env) only.
 * It is never read from or written to the database and never accepted from a request,
 * so it cannot leak through an API response or be replaced by a non-Admin user.
 */
export function getGroqApiKey(): string {
  return (process.env.GROQ_API_KEY || '').replace(/^["']|["']$/g, '').trim();
}

/** master_values types that hold secrets/settings and must never be returned by the public API. */
export const SECRET_MASTER_VALUE_TYPES = ['GROQ_API_KEY', 'SETTING'];

export type GroqMessage = { role: 'system' | 'user' | 'assistant'; content: unknown };
export type GroqChatResult = { ok: true; text: string; model: string } | { ok: false; error: string; status: number; invalidKey: boolean };

/**
 * One Groq chat completion, trying the models in order, through the AI spend guard
 * (src/lib/ai/guard.ts): the same purpose + models + messages within the cache window return the stored
 * answer, every call is logged in ai_calls, and while AI is paused the guard throws a UserError
 * ("AI paused – budget reached"). Failed answers are never cached. Every Groq call of the app uses this.
 */
export async function groqChat(opts: {
  purpose: string;
  models: string[];
  messages: GroqMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Send the browser-like User-Agent the older routes used. */
  browserAgent?: boolean;
  /** Return at once on an invalid key / no access (default true). */
  stopOnAuthError?: boolean;
}): Promise<GroqChatResult> {
  const key = getGroqApiKey();
  if (!key) return { ok: false, error: 'GROQ_API_KEY missing', status: 503, invalidKey: false };
  const cacheKey = aiCacheKey('groq', opts.models, opts.messages, opts.temperature ?? null, opts.maxTokens ?? null);
  return guardedAiCall<GroqChatResult>({ purpose: opts.purpose, provider: 'groq', model: opts.models[0] ?? null, cacheKey, cacheIf: (r) => (r as GroqChatResult).ok }, async (ctx) => {
    let last = '';
    let lastStatus = 500;
    for (const model of opts.models) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
            ...(opts.browserAgent ? { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Antigravity/1.0' } : {}),
          },
          body: JSON.stringify({ model, messages: opts.messages, temperature: opts.temperature ?? 0.1, ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}) }),
          ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
          ctx.reportUsage({ inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0, model });
          const text = String(data.choices?.[0]?.message?.content ?? '');
          if (text.trim()) return { ok: true as const, text, model };
          last = 'empty reply';
          continue;
        }
        last = (await res.text()).slice(0, 600);
        lastStatus = res.status;
        // Only a rejected key stops the chain. A retired / unavailable model (model_not_found, "do not have
        // access to it" – groq/compound, 09-12-2026) just moves on to the next model; it used to stop here
        // and answer 401, which logged the user out of the dashboard on "Autofill by AI".
        const invalidKey = res.status === 401 || /invalid_api_key/.test(last);
        console.warn(`[groq] model ${model} failed (${res.status}): ${last.slice(0, 200)}`);
        if (invalidKey && opts.stopOnAuthError !== false) return { ok: false as const, error: last, status: res.status, invalidKey: true };
      } catch (e) {
        last = e instanceof Error ? e.message : String(e);
        console.warn(`[groq] model ${model} error: ${last}`);
      }
    }
    return { ok: false as const, error: last || 'Failed to reach Groq API', status: lastStatus, invalidKey: false };
  });
}
