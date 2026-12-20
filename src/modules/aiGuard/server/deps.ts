import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { AI_GUARD_DEFAULTS, type AiGuardDeps, type AiGuardSettings, type AiGuardState, type AiPrice } from '@/lib/ai/guard';

/** Prisma implementation of the AI guard's store (src/lib/ai/guard.ts). */

const num = (v: string | undefined, d: number) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : d;
};

export function parseGuardSettings(rows: Record<string, string>): AiGuardSettings {
  let prices: Record<string, AiPrice> = {};
  try {
    prices = rows.ai_price_table ? (JSON.parse(rows.ai_price_table) as Record<string, AiPrice>) : {};
  } catch {
    prices = {};
  }
  return {
    budgetInr: num(rows.ai_budget_inr, AI_GUARD_DEFAULTS.budgetInr),
    usdInr: num(rows.usd_inr, AI_GUARD_DEFAULTS.usdInr),
    alertPct: num(rows.ai_alert_pct, AI_GUARD_DEFAULTS.alertPct),
    burstMaxPerHour: num(rows.ai_burst_max_per_hour, AI_GUARD_DEFAULTS.burstMaxPerHour),
    refusalMax: num(rows.ai_refusal_max, AI_GUARD_DEFAULTS.refusalMax),
    cacheHours: num(rows.ai_cache_hours, AI_GUARD_DEFAULTS.cacheHours),
    alertWhatsapp: (rows.ai_alert_whatsapp ?? AI_GUARD_DEFAULTS.alertWhatsapp).trim(),
    allowedPurposes: (rows.ai_allowed_purposes ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    prices,
  };
}

export async function guardSettingRows(): Promise<Record<string, string>> {
  const rows = await prisma.aiGuardSetting.findMany();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function guardState(): Promise<AiGuardState> {
  const st = await prisma.aiGuardState.findUnique({ where: { id: 1 } });
  return { paused: st?.paused ?? false, pausedReason: st?.pausedReason ?? null, pausedMonth: st?.pausedMonth ?? null, overrideMonth: st?.overrideMonth ?? null };
}

export async function monthSpendInr(month: string): Promise<number> {
  const s = await prisma.aiCall.aggregate({ where: { month }, _sum: { costInr: true } });
  return Number(s._sum.costInr ?? 0);
}

/**
 * One alert per event key: the row is inserted first (unique key), only the inserting caller sends.
 * WhatsApp goes through the office Evolution helper (EVOLUTION_API_KEY from env). This owner alert
 * ignores the modules' auto-send switches on purpose (it goes to the owner's own number), but never
 * sends under NODE_ENV=test (or node --test).
 */
export async function sendGuardAlert(eventKey: string, kind: string, message: string, to: string) {
  let row;
  try {
    row = await prisma.aiGuardAlert.create({ data: { eventKey, kind, message: message.slice(0, 2000), toNumber: to || null } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already alerted
    console.error('[ai-guard] alert not stored', e);
    return;
  }
  let status = 'SENT';
  let error: string | null = null;
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) status = 'SKIPPED_TEST';
  else if (!to) status = 'NO_NUMBER';
  else {
    try {
      const { waQueue } = await import('@/lib/wa/outbox');
      const [r] = await waQueue([to], message, { kind: 'AI_GUARD', urgent: true });
      if (!r?.ok) {
        status = 'FAILED';
        error = r?.error ?? 'not sent';
      }
    } catch (e) {
      status = 'FAILED';
      error = (e as Error).message;
    }
  }
  await prisma.aiGuardAlert.update({ where: { id: row.id }, data: { status, error: error?.slice(0, 500) ?? null } }).catch(() => undefined);
}

async function who() {
  let userId: number | null = null;
  let userName: string | null = null;
  let page: string | null = null;
  try {
    const { getSessionUser } = await import('@/lib/auth/server');
    const u = await getSessionUser();
    if (u) {
      userId = u.id;
      userName = u.name;
    }
  } catch {
    /* outside a request (scheduler, n8n) */
  }
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const ref = h.get('referer');
    page = ref ? new URL(ref).pathname.slice(0, 200) : null;
  } catch {
    /* outside a request */
  }
  return { userId, userName, page };
}

export const prismaAiGuardDeps: AiGuardDeps = {
  now: () => new Date(),
  settings: async () => parseGuardSettings(await guardSettingRows().catch(() => ({}))),
  state: () => guardState().catch(() => ({ paused: false, pausedReason: null, pausedMonth: null, overrideMonth: null })),
  setPaused: async ({ paused, reason, month }) => {
    await prisma.aiGuardState.upsert({
      where: { id: 1 },
      create: { id: 1, paused, pausedReason: reason, pausedMonth: month, pausedAt: paused ? new Date() : null },
      update: paused ? { paused, pausedReason: reason, pausedMonth: month, pausedAt: new Date(), updatedAt: new Date() } : { paused: false, pausedReason: null, pausedMonth: null, updatedAt: new Date() },
    });
  },
  monthSpendInr: (month) => monthSpendInr(month).catch(() => 0),
  callsSince: (since) => prisma.aiCall.count({ where: { createdAt: { gte: since }, status: { in: ['OK', 'ERROR'] } } }).catch(() => 0),
  refusalsSince: (purpose, cacheKey, since) => prisma.aiCall.count({ where: { createdAt: { gte: since }, status: 'REFUSED', purpose, cacheKey } }).catch(() => 0),
  cacheGet: async (purpose, cacheKey, now) => {
    const hit = await prisma.aiCallCache.findUnique({ where: { purpose_cacheKey: { purpose, cacheKey } } }).catch(() => null);
    if (!hit || hit.expiresAt <= now) return null;
    await prisma.aiCallCache.update({ where: { id: hit.id }, data: { hits: { increment: 1 } } }).catch(() => undefined);
    return { value: hit.result };
  },
  cachePut: async (purpose, cacheKey, value, expiresAt) => {
    const result = JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
    await prisma.aiCallCache.upsert({ where: { purpose_cacheKey: { purpose, cacheKey } }, create: { purpose, cacheKey, result, expiresAt }, update: { result, expiresAt, createdAt: new Date(), hits: 0 } });
  },
  logCall: async (r) => {
    await prisma.aiCall
      .create({
        data: {
          createdAt: r.at,
          month: r.month,
          provider: r.provider,
          model: r.model?.slice(0, 100) ?? null,
          purpose: r.purpose,
          cacheKey: r.cacheKey,
          status: r.status,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          units: r.units,
          costUsd: r.costUsd,
          costInr: r.costInr,
          userId: r.userId,
          userName: r.userName,
          page: r.page,
          refTable: r.refTable,
          refId: r.refId,
          durationMs: r.durationMs,
          flags: r.flags,
          error: r.error,
        },
      })
      .catch((e) => console.error('[ai-guard] call not logged', e));
  },
  alert: (eventKey, kind, message, to) => sendGuardAlert(eventKey, kind, message, to),
  who,
  userError: (m) => new UserError(m),
};
