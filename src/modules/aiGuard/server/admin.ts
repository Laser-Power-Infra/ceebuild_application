import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit } from '@/modules/registers/server/parse';
import { budgetStatus, istMonth, type AiPrice } from '@/lib/ai/guard';
import { guardSettingRows, guardState, monthSpendInr, parseGuardSettings } from './deps';

/** /admin/ai-guard (Admin): month spend vs budget, by purpose / provider / user, pause state, alerts. */
export async function aiGuardView(month = istMonth(new Date())) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Month must be yyyy-mm.');
  const [rows, settingRows, st, spent] = await Promise.all([guardSettingRows(), prisma.aiGuardSetting.findMany({ orderBy: { key: 'asc' } }), guardState(), monthSpendInr(month)]);
  const s = parseGuardSettings(rows);
  const stRow = await prisma.aiGuardState.findUnique({ where: { id: 1 } });
  const group = async (by: 'purpose' | 'provider' | 'userName') => {
    const g = await prisma.aiCall.groupBy({ by: [by], where: { month }, _sum: { costInr: true, inputTokens: true, outputTokens: true }, _count: { _all: true } });
    return g
      .map((x) => ({ key: (x as Record<string, unknown>)[by] as string | null, calls: x._count._all, costInr: Number(x._sum.costInr ?? 0), inputTokens: x._sum.inputTokens ?? 0, outputTokens: x._sum.outputTokens ?? 0 }))
      .sort((a, b) => b.costInr - a.costInr);
  };
  const [byPurpose, byProvider, byUser, byStatus, calls, alerts] = await Promise.all([
    group('purpose'),
    group('provider'),
    group('userName'),
    prisma.aiCall.groupBy({ by: ['status'], where: { month }, _count: { _all: true } }),
    prisma.aiCall.findMany({ where: { month }, orderBy: { id: 'desc' }, take: 100 }),
    prisma.aiGuardAlert.findMany({ orderBy: { id: 'desc' }, take: 50 }),
  ]);
  const b = budgetStatus(spent, s, st, month);
  return {
    month,
    status: { ...b, paused: b.paused, pausedReason: st.pausedReason, pausedAt: stRow?.pausedAt?.toISOString() ?? null, overrideMonth: st.overrideMonth, resumedByName: stRow?.resumedByName ?? null, resumedAt: stRow?.resumedAt?.toISOString() ?? null },
    settings: settingRows.map((r) => ({ key: r.key, value: r.value, label: r.label, updatedByName: r.updatedByName, updatedAt: r.updatedAt.toISOString() })),
    byPurpose,
    byProvider,
    byUser,
    byStatus: byStatus.map((x) => ({ status: x.status, calls: x._count._all })),
    calls: calls.map((c) => ({ id: c.id, at: c.createdAt.toISOString(), provider: c.provider, model: c.model, purpose: c.purpose, status: c.status, inputTokens: c.inputTokens, outputTokens: c.outputTokens, costInr: Number(c.costInr), userName: c.userName, page: c.page, flags: c.flags, error: c.error })),
    alerts: alerts.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), kind: a.kind, eventKey: a.eventKey, message: a.message, toNumber: a.toNumber, status: a.status, error: a.error })),
  };
}

const NUMERIC = new Set(['ai_budget_inr', 'usd_inr', 'ai_alert_pct', 'ai_burst_max_per_hour', 'ai_refusal_max', 'ai_cache_hours']);

export async function setAiGuardSetting(key: string, value: unknown, user: AuthUser) {
  const row = await prisma.aiGuardSetting.findUnique({ where: { key } });
  if (!row) throw new UserError('Unknown setting.');
  const v = String(value ?? '').trim().slice(0, 4000);
  if (NUMERIC.has(key) && !(v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0)) throw new UserError('This setting must be a number (0 or more).');
  if (key === 'ai_alert_whatsapp' && v && !/^\+?\d{10,13}$/.test(v.replace(/\s+/g, ''))) throw new UserError('WhatsApp number: 10–13 digits, e.g. 919123835780.');
  if (key === 'ai_price_table') {
    try {
      const p = JSON.parse(v) as Record<string, AiPrice>;
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error();
    } catch {
      throw new UserError('Price table must be JSON: {"model-prefix": {"inUsdPerM": 0.3, "outUsdPerM": 2.5}}.');
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.aiGuardSetting.update({ where: { key }, data: { value: v, updatedByName: user.name, updatedAt: new Date() } });
    await logEdit(tx, user, 'ai_guard_settings', 0, key, row.value, v);
  });
  // Raising the budget above this month's spend lifts a budget pause.
  if (key === 'ai_budget_inr') {
    const month = istMonth(new Date());
    const st = await guardState();
    if (st.paused && /budget/i.test(st.pausedReason ?? '') && (await monthSpendInr(month)) < Number(v)) await resumeAi(user, 'budget raised');
  }
  return { key, value: v };
}

/** Admin resume: clears the pause; if the month is over the budget, the budget does not pause again this month. */
export async function resumeAi(user: AuthUser, why = 'resumed') {
  const month = istMonth(new Date());
  const st = await guardState();
  const s = parseGuardSettings(await guardSettingRows());
  const over = (await monthSpendInr(month)) >= s.budgetInr;
  await prisma.$transaction(async (tx) => {
    await tx.aiGuardState.upsert({
      where: { id: 1 },
      create: { id: 1, paused: false, overrideMonth: over ? month : null, resumedByName: user.name, resumedAt: new Date() },
      update: { paused: false, pausedReason: null, pausedMonth: null, overrideMonth: over ? month : st.overrideMonth, resumedByName: user.name, resumedAt: new Date(), updatedAt: new Date() },
    });
    await logEdit(tx, user, 'ai_guard_state', 1, 'paused', st.paused ? `paused: ${st.pausedReason ?? ''}` : 'running', `${why}${over ? ` (over budget – allowed for ${month})` : ''}`);
  });
  return { resumed: true, overBudgetAllowed: over };
}

/** Admin pause by hand (e.g. an anomaly). */
export async function pauseAi(user: AuthUser, reason: string) {
  const r = reason.trim().slice(0, 300);
  if (!r) throw new UserError('Give a reason.');
  const month = istMonth(new Date());
  await prisma.$transaction(async (tx) => {
    await tx.aiGuardState.upsert({ where: { id: 1 }, create: { id: 1, paused: true, pausedReason: `Admin: ${r}`, pausedMonth: month, pausedAt: new Date() }, update: { paused: true, pausedReason: `Admin: ${r}`, pausedMonth: month, pausedAt: new Date(), overrideMonth: null, updatedAt: new Date() } });
    await logEdit(tx, user, 'ai_guard_state', 1, 'paused', 'running', `paused by Admin: ${r}`);
  });
  return { paused: true };
}
