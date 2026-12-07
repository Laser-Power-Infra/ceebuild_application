import { createHash } from 'crypto';

/**
 * AI spend guard (02-12-2026 r2). EVERY AI call of the app goes through `guardedAiCall`:
 *   (a) dedupe – the same purpose + cacheKey within `ai_cache_hours` returns the stored answer (no new call);
 *   (b) ledger – every call (OK / CACHED / REFUSED / ERROR) is one row in `ai_calls` with cost in Rs;
 *   (c) budget – when the month's spend (IST calendar month) reaches `ai_budget_inr` ALL AI calls pause
 *       until an Admin resumes or raises the budget (/admin/ai-guard);
 *   (d) anomaly – burst (> ai_burst_max_per_hour calls in an hour), the same purpose + input refused more
 *       than ai_refusal_max times in an hour, or a purpose not on the allow-list = flagged + alerted;
 *   (e) alerts by WhatsApp to `ai_alert_whatsapp` – one per event (80 %, pause, anomaly).
 * This file is pure (no DB / server imports) so the rules are unit tested with mock deps; the Prisma
 * implementation is `src/modules/aiGuard/server/deps.ts`, loaded lazily.
 */

export type AiProvider = 'gemini' | 'gemini-n8n' | 'groq' | 'anthropic' | 'openai';

export interface AiPrice {
  inUsdPerM?: number;
  outUsdPerM?: number;
  perUnitUsd?: number;
}

export interface AiGuardSettings {
  budgetInr: number;
  usdInr: number;
  alertPct: number;
  burstMaxPerHour: number;
  refusalMax: number;
  cacheHours: number;
  alertWhatsapp: string;
  allowedPurposes: string[];
  prices: Record<string, AiPrice>;
}

export const AI_GUARD_DEFAULTS: AiGuardSettings = {
  budgetInr: 500,
  usdInr: 85,
  alertPct: 80,
  burstMaxPerHour: 30,
  refusalMax: 5,
  cacheHours: 24,
  alertWhatsapp: '919123835780',
  allowedPurposes: [],
  prices: {},
};

export interface AiGuardState {
  paused: boolean;
  pausedReason: string | null;
  pausedMonth: string | null;
  /** Admin resumed while over the budget: the budget does not pause again in this month. */
  overrideMonth: string | null;
}

export interface AiCallMeta {
  purpose: string;
  provider: AiProvider;
  model: string | null;
  /** Hash of the input (use aiCacheKey). null = never deduped (e.g. a chat turn). */
  cacheKey?: string | null;
  /** Used as the cost when the call reports no usage. */
  estCostInr?: number;
  /** Override of ai_cache_hours for this call. */
  cacheHours?: number;
  /** Cache only answers that pass this test (default: every answer). */
  cacheIf?: (result: unknown) => boolean;
  refTable?: string | null;
  refId?: number | null;
  userId?: number | null;
  userName?: string | null;
  page?: string | null;
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
  units?: number;
  costUsd?: number;
  costInr?: number;
  model?: string | null;
}

export type AiCallStatus = 'OK' | 'CACHED' | 'REFUSED' | 'ERROR' | 'EXTERNAL';

export interface AiCallRow {
  at: Date;
  month: string;
  provider: string;
  model: string | null;
  purpose: string;
  cacheKey: string | null;
  status: AiCallStatus;
  inputTokens: number;
  outputTokens: number;
  units: number;
  costUsd: number;
  costInr: number;
  userId: number | null;
  userName: string | null;
  page: string | null;
  refTable: string | null;
  refId: number | null;
  durationMs: number | null;
  flags: string | null;
  error: string | null;
}

export type AlertKind = 'WARN' | 'PAUSE' | 'BURST' | 'REFUSALS' | 'UNLISTED';

export interface AiGuardDeps {
  now(): Date;
  settings(): Promise<AiGuardSettings>;
  state(): Promise<AiGuardState>;
  setPaused(p: { paused: boolean; reason: string | null; month: string | null }): Promise<void>;
  monthSpendInr(month: string): Promise<number>;
  /** Calls actually made (not CACHED / REFUSED) since the time. */
  callsSince(since: Date): Promise<number>;
  refusalsSince(purpose: string, cacheKey: string | null, since: Date): Promise<number>;
  cacheGet(purpose: string, cacheKey: string, now: Date): Promise<{ value: unknown } | null>;
  cachePut(purpose: string, cacheKey: string, value: unknown, expiresAt: Date): Promise<void>;
  logCall(row: AiCallRow): Promise<void>;
  /** Store + send one alert per eventKey (the store ignores a repeated key). */
  alert(eventKey: string, kind: AlertKind, message: string, to: string): Promise<void>;
  /** Current user / page when known (best effort). */
  who(): Promise<{ userId: number | null; userName: string | null; page: string | null }>;
  /** Error type the UI shows as-is (UserError in the app). */
  userError(message: string): Error;
}

export interface AiCallContext {
  reportUsage(u: AiUsage): void;
}

export const AI_PAUSED_MESSAGE = 'AI paused – budget reached. Use the guided / manual way for now; an Admin can resume or raise the budget on /admin/ai-guard.';

// ---------- pure helpers

const IST_MS = 330 * 60_000;
/** yyyy-mm of the IST calendar month. */
export const istMonth = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 7);
/** yyyy-mm-ddThh of the IST hour (burst alert key). */
export const istHour = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 13);

/** Stable hash of any JSON-able input (Buffers hashed by content). */
export function aiCacheKey(...parts: unknown[]): string {
  const h = createHash('sha256');
  const feed = (v: unknown) => {
    if (Buffer.isBuffer(v)) h.update(createHash('sha256').update(v).digest('hex'));
    else if (v && typeof v === 'object') {
      if (Array.isArray(v)) {
        h.update('[');
        v.forEach((x) => {
          feed(x);
          h.update(',');
        });
        h.update(']');
      } else {
        h.update('{');
        for (const k of Object.keys(v as object).sort()) {
          h.update(JSON.stringify(k) + ':');
          feed((v as Record<string, unknown>)[k]);
          h.update(',');
        }
        h.update('}');
      }
    } else h.update(JSON.stringify(v ?? null));
  };
  parts.forEach((p) => {
    feed(p);
    h.update('|');
  });
  return h.digest('hex');
}

/** Price of a model: longest model-prefix match, else "provider:<name>", else null. */
export function priceFor(prices: Record<string, AiPrice>, provider: string, model: string | null): AiPrice | null {
  const m = (model ?? '').toLowerCase();
  let best: string | null = null;
  for (const k of Object.keys(prices)) {
    if (k.startsWith('provider:')) continue;
    if (m.startsWith(k.toLowerCase()) && (!best || k.length > best.length)) best = k;
  }
  if (best) return prices[best];
  return prices[`provider:${provider}`] ?? null;
}

/** Cost of one call in Rs: explicit Rs > explicit USD > tokens × price table > estimate. */
export function costOf(u: AiUsage | null, meta: Pick<AiCallMeta, 'provider' | 'model' | 'estCostInr'>, s: AiGuardSettings): { usd: number; inr: number } {
  const r = (n: number) => Math.round(n * 10000) / 10000;
  if (u?.costInr !== undefined) return { usd: r(u.costInr / (s.usdInr || 1)), inr: r(u.costInr) };
  if (u?.costUsd !== undefined) return { usd: u.costUsd, inr: r(u.costUsd * s.usdInr) };
  const p = priceFor(s.prices, meta.provider, u?.model ?? meta.model);
  if (u && p && (u.inputTokens || u.outputTokens || u.units)) {
    const usd = ((u.inputTokens ?? 0) * (p.inUsdPerM ?? 0) + (u.outputTokens ?? 0) * (p.outUsdPerM ?? 0)) / 1e6 + (u.units ?? 0) * (p.perUnitUsd ?? 0);
    return { usd: Math.round(usd * 1e6) / 1e6, inr: r(usd * s.usdInr) };
  }
  const est = meta.estCostInr ?? 0;
  return { usd: r(est / (s.usdInr || 1)), inr: r(est) };
}

/** Budget position of the month. */
export function budgetStatus(spentInr: number, s: AiGuardSettings, st: AiGuardState, month: string) {
  const pct = s.budgetInr > 0 ? Math.round((spentInr / s.budgetInr) * 1000) / 10 : 100;
  const overridden = st.overrideMonth === month;
  const overBudget = spentInr >= s.budgetInr;
  // A pause of an earlier month for the budget ends with the new month; any other pause stays until resumed.
  const budgetPauseOld = st.paused && st.pausedMonth !== null && st.pausedMonth !== month && /budget/i.test(st.pausedReason ?? '');
  const paused = (st.paused && !budgetPauseOld) || (overBudget && !overridden);
  return { spentInr: Math.round(spentInr * 100) / 100, budgetInr: s.budgetInr, pct, warn: pct >= s.alertPct, overBudget, overridden, paused, staleBudgetPause: budgetPauseOld };
}

const money = (n: number) => `Rs ${n.toFixed(2)}`;

// ---------- the guard

export function createAiGuard(deps: AiGuardDeps) {
  async function pause(month: string, spent: number, s: AiGuardSettings) {
    await deps.setPaused({ paused: true, reason: `Budget reached (${money(spent)} of ${money(s.budgetInr)})`, month });
    await deps.alert(`PAUSE:${month}`, 'PAUSE', `Ceebuild AI PAUSED: spend ${money(spent)} reached the monthly budget ${money(s.budgetInr)} (${month}). All AI calls are stopped until an Admin resumes or raises the budget on /admin/ai-guard.`, s.alertWhatsapp);
  }

  async function guardedAiCall<T>(meta: AiCallMeta, fn: (ctx: AiCallContext) => Promise<T>): Promise<T> {
    const now = deps.now();
    const month = istMonth(now);
    const s = await deps.settings();
    const who = await deps.who().catch(() => ({ userId: null, userName: null, page: null }));
    const cacheKey = meta.cacheKey ?? null;
    const flags: string[] = [];
    const base = {
      at: now,
      month,
      provider: meta.provider,
      model: meta.model,
      purpose: meta.purpose,
      cacheKey,
      userId: meta.userId ?? who.userId,
      userName: meta.userName ?? who.userName,
      page: meta.page ?? who.page,
      refTable: meta.refTable ?? null,
      refId: meta.refId ?? null,
    };
    const row = (p: Partial<AiCallRow> & { status: AiCallStatus }): AiCallRow => ({
      ...base,
      inputTokens: 0,
      outputTokens: 0,
      units: 0,
      costUsd: 0,
      costInr: 0,
      durationMs: null,
      flags: flags.length ? flags.join(',') : null,
      error: null,
      ...p,
    });

    // (d) allow-list
    if (s.allowedPurposes.length && !s.allowedPurposes.includes(meta.purpose)) {
      flags.push('UNLISTED_PURPOSE');
      await deps.alert(`UNLISTED:${meta.purpose}:${month}`, 'UNLISTED', `Ceebuild AI anomaly: a call with purpose "${meta.purpose}" (${meta.provider} ${meta.model ?? ''}) is not on the allow-list.`, s.alertWhatsapp);
    }

    // (a) dedupe
    const hours = meta.cacheHours ?? s.cacheHours;
    if (cacheKey && hours > 0) {
      const hit = await deps.cacheGet(meta.purpose, cacheKey, now);
      // A stored answer the caller would not cache now (e.g. an empty read kept before cacheIf existed) is not served.
      if (hit && (!meta.cacheIf || meta.cacheIf(hit.value))) {
        await deps.logCall(row({ status: 'CACHED' }));
        return hit.value as T;
      }
    }

    // (c) budget / pause
    const st = await deps.state();
    let spent = await deps.monthSpendInr(month);
    const b = budgetStatus(spent, s, st, month);
    if (b.staleBudgetPause && !b.overBudget) await deps.setPaused({ paused: false, reason: null, month: null });
    if (b.paused) {
      if (!st.paused || b.staleBudgetPause) await pause(month, spent, s);
      flags.push('PAUSED');
      await deps.logCall(row({ status: 'REFUSED', error: 'AI paused' }));
      const since = new Date(now.getTime() - 3600_000);
      const refused = await deps.refusalsSince(meta.purpose, cacheKey, since);
      if (refused > s.refusalMax) {
        await deps.alert(`REFUSALS:${meta.purpose}:${cacheKey ?? '-'}:${istHour(now)}`, 'REFUSALS', `Ceebuild AI anomaly: "${meta.purpose}" was refused ${refused} times in the last hour while AI is paused (something keeps retrying).`, s.alertWhatsapp);
      }
      throw deps.userError(AI_PAUSED_MESSAGE);
    }

    // (d) burst
    const lastHour = await deps.callsSince(new Date(now.getTime() - 3600_000));
    if (lastHour + 1 > s.burstMaxPerHour) {
      flags.push('BURST');
      await deps.alert(`BURST:${istHour(now)}`, 'BURST', `Ceebuild AI anomaly: ${lastHour + 1} AI calls in the last hour (limit ${s.burstMaxPerHour}). Latest: ${meta.purpose} by ${base.userName ?? 'system'}.`, s.alertWhatsapp);
    }

    // the call
    let usage: AiUsage | null = null;
    const t0 = Date.now();
    let result: T;
    try {
      result = await fn({ reportUsage: (u) => (usage = { ...(usage ?? {}), ...u, inputTokens: (usage?.inputTokens ?? 0) + (u.inputTokens ?? 0), outputTokens: (usage?.outputTokens ?? 0) + (u.outputTokens ?? 0), units: (usage?.units ?? 0) + (u.units ?? 0) }) });
    } catch (e) {
      const c = usage ? costOf(usage, meta, s) : { usd: 0, inr: 0 };
      await deps.logCall(row({ status: 'ERROR', model: (usage as AiUsage | null)?.model ?? meta.model, inputTokens: (usage as AiUsage | null)?.inputTokens ?? 0, outputTokens: (usage as AiUsage | null)?.outputTokens ?? 0, costUsd: c.usd, costInr: c.inr, durationMs: Date.now() - t0, error: (e as Error).message?.slice(0, 500) ?? 'error' }));
      throw e;
    }
    const u = usage as AiUsage | null;
    const c = costOf(u, meta, s);
    await deps.logCall(row({ status: 'OK', model: u?.model ?? meta.model, inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0, units: u?.units ?? 0, costUsd: c.usd, costInr: c.inr, durationMs: Date.now() - t0 }));
    if (cacheKey && hours > 0 && (!meta.cacheIf || meta.cacheIf(result))) {
      await deps.cachePut(meta.purpose, cacheKey, result, new Date(now.getTime() + hours * 3600_000)).catch(() => undefined);
    }

    // alerts after the spend
    spent += c.inr;
    const after = budgetStatus(spent, s, { ...st, paused: false }, month);
    if (after.warn) await deps.alert(`WARN${s.alertPct}:${month}`, 'WARN', `Ceebuild AI spend ${money(spent)} = ${after.pct}% of the monthly budget ${money(s.budgetInr)} (${month}). At 100% all AI calls pause.`, s.alertWhatsapp);
    if (after.overBudget && !after.overridden) await pause(month, spent, s);
    return result;
  }

  /** A call made outside the app (n8n's own Gemini call): logged and counted, never blocked. */
  async function recordExternalAiCall(meta: AiCallMeta, u: AiUsage | null) {
    const now = deps.now();
    const month = istMonth(now);
    const s = await deps.settings();
    const c = costOf(u, meta, s);
    await deps.logCall({
      at: now,
      month,
      provider: meta.provider,
      model: u?.model ?? meta.model,
      purpose: meta.purpose,
      cacheKey: meta.cacheKey ?? null,
      status: 'EXTERNAL',
      inputTokens: u?.inputTokens ?? 0,
      outputTokens: u?.outputTokens ?? 0,
      units: u?.units ?? 0,
      costUsd: c.usd,
      costInr: c.inr,
      userId: null,
      userName: 'n8n',
      page: null,
      refTable: meta.refTable ?? null,
      refId: meta.refId ?? null,
      durationMs: null,
      flags: null,
      error: null,
    });
    const st = await deps.state();
    const spent = await deps.monthSpendInr(month);
    const b = budgetStatus(spent, s, { ...st, paused: false }, month);
    if (b.warn) await deps.alert(`WARN${s.alertPct}:${month}`, 'WARN', `Ceebuild AI spend ${money(spent)} = ${b.pct}% of the monthly budget ${money(s.budgetInr)} (${month}). At 100% all AI calls pause.`, s.alertWhatsapp);
    if (b.overBudget && !b.overridden && !st.paused) await pause(month, spent, s);
  }

  /** True while AI is paused (n8n feeds stop handing out mails to read). */
  async function aiPausedNow(): Promise<boolean> {
    const now = deps.now();
    const month = istMonth(now);
    const s = await deps.settings();
    return budgetStatus(await deps.monthSpendInr(month), s, await deps.state(), month).paused;
  }

  return { guardedAiCall, recordExternalAiCall, aiPausedNow };
}

// ---------- the app's guard (Prisma deps loaded lazily; tests use createAiGuard with mocks)

let appGuard: ReturnType<typeof createAiGuard> | null = null;
async function getGuard() {
  if (!appGuard) {
    const { prismaAiGuardDeps } = await import('@/modules/aiGuard/server/deps');
    appGuard = createAiGuard(prismaAiGuardDeps);
  }
  return appGuard;
}

export async function guardedAiCall<T>(meta: AiCallMeta, fn: (ctx: AiCallContext) => Promise<T>): Promise<T> {
  return (await getGuard()).guardedAiCall(meta, fn);
}

export async function recordExternalAiCall(meta: AiCallMeta, usage: AiUsage | null): Promise<void> {
  try {
    await (await getGuard()).recordExternalAiCall(meta, usage);
  } catch (e) {
    console.error('[ai-guard] external call not logged', e);
  }
}

export async function aiPausedNow(): Promise<boolean> {
  try {
    return await (await getGuard()).aiPausedNow();
  } catch {
    return false;
  }
}
