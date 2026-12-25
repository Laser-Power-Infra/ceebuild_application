import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AI_GUARD_DEFAULTS, aiCacheKey, budgetStatus, costOf, createAiGuard, istMonth, priceFor, type AiCallRow, type AiGuardDeps, type AiGuardSettings, type AiGuardState } from '../src/lib/ai/guard';
import { cronMatches, cronValid, minutesBetween, nextRun, parseCron, schedulerAllowed, slotKey, summariseResult } from '../src/lib/scheduler/cron';
import { executeDelivery, isDeliverable, planDelivery, recipientList, type DeliverySenders } from '../src/lib/scheduler/delivery';

describe('scheduler delivery from the app (mocks)', () => {
  const on = { autoSend: true, mailTo: ['puja@x.com'], whatsappTo: ['919000000001'] };
  const off = { ...on, autoSend: false };
  const mockSenders = () => {
    const sent: { ch: string; to: string[]; text: string }[] = [];
    const s: DeliverySenders = {
      mail: async (to, _subj, body) => (sent.push({ ch: 'mail', to, text: body }), { ok: true }),
      whatsapp: async (to, text) => (sent.push({ ch: 'wa', to, text }), { ok: true }),
    };
    return { s, sent };
  };

  it('auto-send OFF by default = would send, nothing sent', async () => {
    const p = planDelivery('enquiry-reminders', { rows: [1], red: 1, text: 'E1 due' }, off);
    assert.equal(p.send, false);
    assert.match(p.reason ?? '', /would send/);
    const m = mockSenders();
    assert.match((await executeDelivery(p, m.s)).status, /not sent/);
    assert.equal(m.sent.length, 0);
  });
  it('sends mail + WhatsApp when ON and there is something to send', async () => {
    const m = mockSenders();
    const r = await executeDelivery(planDelivery('cockpit-digest', { subject: 'Digest', whatsapp: '*Actions* 3' }, on), m.s);
    assert.equal(r.status, 'sent');
    assert.deepEqual(m.sent.map((x) => x.ch), ['mail', 'wa']);
  });
  it('nothing to send = no message', () => {
    assert.equal(planDelivery('cash-alert', { alert: false, message: '' }, on).send, false);
    assert.equal(planDelivery('enquiry-reminders', { rows: [], text: '' }, on).send, false);
    assert.equal(planDelivery('growth-daily', { quoteFollowups: 0, dormant: 0, renewals: 0, text: 'x' }, on).send, false);
  });
  it('cash alert: the Accounts CASH_ALERT_AUTO_SEND flag also allows it', () => {
    assert.equal(planDelivery('cash-alert', { alert: true, send: true, message: 'Week 3 below min' }, off).send, true);
    assert.equal(planDelivery('cash-alert', { alert: true, send: false, message: 'Week 3 below min' }, off).send, false);
  });
  it('MIS: only when locked with approved commentary', () => {
    assert.equal(planDelivery('mis-monthly', { status: 'NOT_DUE', due: 'day 5' }, on).send, false);
    assert.equal(planDelivery('mis-monthly', { status: 'DRAFT', sendAllowed: false, note: 'Commentary not approved' }, on).send, false);
    const p = planDelivery('mis-monthly', { status: 'LOCKED', sendAllowed: true, month: '2026-11', headline: 'Sales up', pdfUrl: 'u/pdf', reviewUrl: 'u/r' }, on);
    assert.equal(p.send, true);
    assert.match(p.text, /Sales up/);
  });
  it('reports format approvals / leakage text', () => {
    const a = planDelivery('approvals-report', { month: '2026-11', rows: [{ approvalType: 'PO', approved: 2, rejected: 1, escalated: 0, viaLink: 1, avgHours: 3.25 }] }, on);
    assert.match(a.text, /PO: approved 2, rejected 1/);
    const l = planDelivery('leakage-summary', { period: '2026-11', total: 2, open: 1, overdue: 0, closed: 1, escalated: 0, byCheck: [{ code: 'ZINC', count: 2, open: 1 }], repeatParties: [] }, on);
    assert.match(l.text, /ZINC: 2/);
  });
  it('no recipient = not sent; failures are reported, never thrown', async () => {
    assert.equal(planDelivery('growth-daily', { quoteFollowups: 1, text: 'x' }, { autoSend: true, mailTo: [], whatsappTo: [] }).send, false);
    const r = await executeDelivery(planDelivery('usage-summary-daily', { subject: 's', text: 't' }, on), {
      mail: async () => ({ ok: false, error: 'n8n down' }),
      whatsapp: async () => {
        throw new Error('no key');
      },
    });
    assert.equal(r.status, 'partly failed');
    assert.match(r.whatsapp ?? '', /no key/);
  });
  it('recipient lists and deliverable jobs', () => {
    assert.deepEqual(recipientList('a@x.com, ADMINS; 9190'), ['a@x.com', 'ADMINS', '9190']);
    assert.equal(isDeliverable('mis-monthly'), true);
    assert.equal(isDeliverable('hourly-check'), false);
  });
});

// ---------- mock store

function mockDeps(over: Partial<AiGuardSettings> = {}, now = new Date('2026-12-10T06:30:00Z')) {
  const settings: AiGuardSettings = { ...AI_GUARD_DEFAULTS, allowedPurposes: ['po_extract', 'ask_ceebuild'], prices: { 'gemini-2.5-flash': { inUsdPerM: 0.3, outUsdPerM: 2.5 }, 'provider:groq': { inUsdPerM: 0, outUsdPerM: 0 } }, ...over };
  const state: AiGuardState = { paused: false, pausedReason: null, pausedMonth: null, overrideMonth: null };
  const calls: AiCallRow[] = [];
  const cache = new Map<string, { value: unknown; exp: Date }>();
  const alerts = new Map<string, string>();
  const sent: string[] = [];
  let clock = now;
  const deps: AiGuardDeps = {
    now: () => clock,
    settings: async () => settings,
    state: async () => ({ ...state }),
    setPaused: async (p) => {
      state.paused = p.paused;
      state.pausedReason = p.reason;
      state.pausedMonth = p.month;
    },
    monthSpendInr: async (m) => calls.filter((c) => c.month === m).reduce((s, c) => s + c.costInr, 0),
    callsSince: async (since) => calls.filter((c) => c.at >= since && (c.status === 'OK' || c.status === 'ERROR')).length,
    refusalsSince: async (p, k, since) => calls.filter((c) => c.at >= since && c.status === 'REFUSED' && c.purpose === p && c.cacheKey === k).length,
    cacheGet: async (p, k, n) => {
      const h = cache.get(`${p}|${k}`);
      return h && h.exp > n ? { value: h.value } : null;
    },
    cachePut: async (p, k, v, exp) => void cache.set(`${p}|${k}`, { value: v, exp }),
    logCall: async (r) => void calls.push(r),
    alert: async (key, _kind, msg) => {
      if (alerts.has(key)) return; // one per event
      alerts.set(key, msg);
      sent.push(key);
    },
    who: async () => ({ userId: 7, userName: 'Puja', page: '/costing' }),
    userError: (m) => new Error(m),
  };
  return { deps, settings, state, calls, cache, alerts, sent, setNow: (d: Date) => (clock = d) };
}

const meta = (p: Partial<Parameters<ReturnType<typeof createAiGuard>['guardedAiCall']>[0]> = {}) => ({ purpose: 'po_extract', provider: 'gemini' as const, model: 'gemini-2.5-flash', ...p });

describe('AI guard – pure helpers', () => {
  it('IST month boundary', () => {
    assert.equal(istMonth(new Date('2026-11-30T18:29:00Z')), '2026-11');
    assert.equal(istMonth(new Date('2026-11-30T18:31:00Z')), '2026-12');
  });
  it('cache key is stable and content based', () => {
    assert.equal(aiCacheKey('a', { x: 1, y: [1, 2] }), aiCacheKey('a', { y: [1, 2], x: 1 }));
    assert.notEqual(aiCacheKey('a', Buffer.from('one')), aiCacheKey('a', Buffer.from('two')));
  });
  it('price lookup: longest prefix, provider default', () => {
    const prices = { 'gemini-2.5-flash': { inUsdPerM: 0.3 }, 'gemini-2.5-flash-lite': { inUsdPerM: 0.1 }, 'provider:groq': { inUsdPerM: 0 } };
    assert.equal(priceFor(prices, 'gemini', 'gemini-2.5-flash-lite')?.inUsdPerM, 0.1);
    assert.equal(priceFor(prices, 'gemini', 'gemini-2.5-flash')?.inUsdPerM, 0.3);
    assert.equal(priceFor(prices, 'groq', 'llama-3.1-8b')?.inUsdPerM, 0);
    assert.equal(priceFor(prices, 'openai', 'gpt-image-1'), null);
  });
  it('cost in Rs from tokens × price × usd_inr, else estimate', () => {
    const s = { ...AI_GUARD_DEFAULTS, prices: { 'gemini-2.5-flash': { inUsdPerM: 0.3, outUsdPerM: 2.5 } } };
    const c = costOf({ inputTokens: 1_000_000, outputTokens: 100_000 }, { provider: 'gemini', model: 'gemini-2.5-flash' }, s);
    assert.equal(c.usd, 0.55);
    assert.equal(c.inr, 46.75);
    assert.equal(costOf(null, { provider: 'openai', model: 'x', estCostInr: 12 }, s).inr, 12);
    assert.equal(costOf({ costInr: 9 }, { provider: 'openai', model: 'x' }, s).inr, 9);
  });
  it('budget status: warn + over budget reported, never paused (no cap, 21-12-2026)', () => {
    const s = { ...AI_GUARD_DEFAULTS, budgetInr: 500, alertPct: 80 };
    const st: AiGuardState = { paused: false, pausedReason: null, pausedMonth: null, overrideMonth: null };
    assert.equal(budgetStatus(399, s, st, '2026-12').warn, false);
    assert.equal(budgetStatus(400, s, st, '2026-12').warn, true);
    assert.equal(budgetStatus(500, s, st, '2026-12').overBudget, true);
    assert.equal(budgetStatus(500, s, st, '2026-12').paused, false);
    assert.equal(budgetStatus(0, s, { ...st, paused: true, pausedReason: 'Admin: anomaly', pausedMonth: '2026-11' }, '2026-12').paused, false);
  });
});

describe('AI guard – guardedAiCall with mocks', () => {
  it('logs every call with tokens, cost, user and page', async () => {
    const m = mockDeps();
    const g = createAiGuard(m.deps);
    const r = await g.guardedAiCall(meta(), async (ctx) => {
      ctx.reportUsage({ inputTokens: 1000, outputTokens: 200 });
      return 'answer';
    });
    assert.equal(r, 'answer');
    assert.equal(m.calls.length, 1);
    assert.equal(m.calls[0].status, 'OK');
    assert.equal(m.calls[0].userName, 'Puja');
    assert.equal(m.calls[0].page, '/costing');
    assert.ok(m.calls[0].costInr > 0);
  });

  it('dedupe: same cacheKey within the window returns the stored answer without calling', async () => {
    const m = mockDeps();
    const g = createAiGuard(m.deps);
    let n = 0;
    const fn = async () => ++n;
    assert.equal(await g.guardedAiCall(meta({ cacheKey: 'k1' }), fn), 1);
    assert.equal(await g.guardedAiCall(meta({ cacheKey: 'k1' }), fn), 1);
    assert.equal(n, 1);
    assert.deepEqual(m.calls.map((c) => c.status), ['OK', 'CACHED']);
    // after the window a new call is made
    m.setNow(new Date(m.deps.now().getTime() + 25 * 3600_000));
    assert.equal(await g.guardedAiCall(meta({ cacheKey: 'k1' }), fn), 2);
    // no cacheKey = never deduped; cacheIf false = not stored
    await g.guardedAiCall(meta({ cacheKey: 'k2', cacheIf: () => false }), fn);
    await g.guardedAiCall(meta({ cacheKey: 'k2' }), fn);
    assert.equal(n, 4);
  });

  it('budget: 80 % warning once, NO pause over the budget – every call goes through (no cap, 21-12-2026)', async () => {
    const m = mockDeps({ budgetInr: 100 });
    const g = createAiGuard(m.deps);
    let called = 0;
    const spend = (inr: number) => g.guardedAiCall(meta(), async (ctx) => {
      called++;
      ctx.reportUsage({ costInr: inr });
      return 'ok';
    });
    await spend(50);
    assert.equal(m.sent.length, 0);
    await spend(31); // 81 %
    assert.deepEqual(m.sent, ['WARN80:2026-12']);
    await spend(5); // still warn – no second alert
    assert.deepEqual(m.sent, ['WARN80:2026-12']);
    await spend(20); // 106 %
    await spend(100); // 206 %
    assert.equal(await g.guardedAiCall(meta({ purpose: 'ask_ceebuild', provider: 'anthropic' }), async () => 'x'), 'x');
    assert.equal(called, 5);
    assert.equal(m.state.paused, false);
    assert.equal(m.sent.filter((k) => k.startsWith('PAUSE')).length, 0);
    assert.equal(m.calls.filter((c) => c.status === 'REFUSED').length, 0);
    assert.equal(await g.aiPausedNow(), false);
  });

  it('a pause flag stored before (budget or Admin) no longer blocks and is cleared', async () => {
    const m = mockDeps({ budgetInr: 10 });
    const g = createAiGuard(m.deps);
    m.state.paused = true;
    m.state.pausedReason = 'Admin: anomaly';
    m.state.pausedMonth = '2026-12';
    assert.equal(await g.guardedAiCall(meta(), async () => 'ok'), 'ok');
    assert.equal(m.state.paused, false);
  });

  it('budget pause of last month ends in the new month', async () => {
    const m = mockDeps({ budgetInr: 10 });
    const g = createAiGuard(m.deps);
    m.state.paused = true;
    m.state.pausedReason = 'Budget reached (Rs 10 of Rs 10)';
    m.state.pausedMonth = '2026-11';
    assert.equal(await g.guardedAiCall(meta(), async () => 'ok'), 'ok');
    assert.equal(m.state.paused, false);
  });

  it('hourly limit 0 = no limit, no alert (Puja 25-12-2026)', async () => {
    const m = mockDeps({ burstMaxPerHour: 0 });
    const g = createAiGuard(m.deps);
    for (let i = 0; i < 40; i++) await g.guardedAiCall(meta(), async () => i);
    assert.equal(m.sent.filter((k) => k.startsWith('BURST')).length, 0);
  });

  it('anomaly: burst over the hourly limit alerts once per hour (call still made)', async () => {
    const m = mockDeps({ burstMaxPerHour: 3 });
    const g = createAiGuard(m.deps);
    for (let i = 0; i < 6; i++) await g.guardedAiCall(meta(), async () => i);
    assert.deepEqual(m.sent.filter((k) => k.startsWith('BURST')), ['BURST:2026-12-10T12']);
    assert.equal(m.calls.filter((c) => c.flags?.includes('BURST')).length, 3);
  });

  it('nothing is refused any more: a stored pause does not loop into refusals (no cap, 21-12-2026)', async () => {
    const m = mockDeps({ refusalMax: 2 });
    const g = createAiGuard(m.deps);
    m.state.paused = true;
    m.state.pausedReason = 'Admin: test';
    m.state.pausedMonth = '2026-12';
    for (let i = 0; i < 5; i++) assert.equal(await g.guardedAiCall(meta({ cacheKey: `loop${i}` }), async () => 1), 1);
    assert.equal(m.sent.filter((k) => k.startsWith('REFUSALS')).length, 0);
  });
  it('external (n8n) calls are counted, never pause (no cap, 21-12-2026)', async () => {
    const m = mockDeps({ budgetInr: 1 });
    const g = createAiGuard(m.deps);
    await g.recordExternalAiCall({ purpose: 'po_mail_n8n', provider: 'gemini-n8n', model: 'gemini-2.5-flash' }, { inputTokens: 1_000_000, outputTokens: 0 });
    assert.equal(m.calls[0].status, 'EXTERNAL');
    assert.equal(m.state.paused, false);
    assert.equal(await g.aiPausedNow(), false);
  });
});

describe('scheduler cron (IST)', () => {
  const ist = (s: string) => new Date(`${s}+05:30`);
  it('parses and validates', () => {
    assert.ok(cronValid('*/10 * * * *'));
    assert.ok(cronValid('0 9 5 * *'));
    assert.ok(cronValid('5 8 * * 1-5'));
    assert.equal(cronValid('60 * * * *'), false);
    assert.equal(cronValid('* * *'), false);
    assert.equal(cronValid('a * * * *'), false);
  });
  it('matches in IST', () => {
    assert.ok(cronMatches('0 9 * * *', ist('2026-12-03T09:00:00')));
    assert.equal(cronMatches('0 9 * * *', new Date('2026-12-03T09:00:00Z')), false);
    assert.ok(cronMatches('*/10 * * * *', ist('2026-12-03T10:20:00')));
    assert.equal(cronMatches('*/10 * * * *', ist('2026-12-03T10:21:00')), false);
    assert.ok(cronMatches('0 9 5 * *', ist('2026-12-05T09:00:00')));
    assert.equal(cronMatches('0 9 5 * *', ist('2026-12-06T09:00:00')), false);
    assert.ok(cronMatches('5 8 * * 1', ist('2026-12-07T08:05:00'))); // Monday
    assert.ok(cronMatches('0 0 * * 7', ist('2026-12-06T00:00:00'))); // Sunday as 7
    assert.ok(parseCron('0 7 1 * *'));
  });
  it('slot key, catch-up minutes, next run', () => {
    assert.equal(slotKey(ist('2026-12-03T10:05:42')), '2026-12-03T10:05');
    assert.equal(minutesBetween(new Date('2026-12-03T04:30:30Z'), new Date('2026-12-03T04:31:10Z')).length, 1);
    assert.equal(minutesBetween(new Date('2026-12-03T04:31:30Z'), new Date('2026-12-03T04:31:50Z')).length, 0);
    assert.equal(minutesBetween(new Date('2026-12-03T00:00:00Z'), new Date('2026-12-03T05:00:00Z')).length, 10);
    assert.equal(nextRun('0 9 5 * *', ist('2026-12-05T09:00:00'))?.toISOString(), ist('2027-01-05T09:00:00').toISOString());
  });
  it('scheduler only with SCHEDULER_ENABLED=1, never in tests', () => {
    assert.equal(schedulerAllowed({ SCHEDULER_ENABLED: '1', NODE_ENV: 'production' }), true);
    assert.equal(schedulerAllowed({ NODE_ENV: 'production' }), false);
    assert.equal(schedulerAllowed({ SCHEDULER_ENABLED: '1', NODE_ENV: 'test' }), false);
    assert.equal(schedulerAllowed({ SCHEDULER_ENABLED: '1', NODE_ENV: 'production', NODE_TEST_CONTEXT: 'child' }), false);
  });
  it('result summary is bounded', () => {
    assert.equal(summariseResult({ a: 1 }), '{"a":1}');
    assert.equal(summariseResult('x'.repeat(50), 10).length, 10);
  });
});

describe('enquiry reminders: one WhatsApp message per enquiry (Puja 21-12-2026)', () => {
  const cfg = { autoSend: true, mailTo: ['puja@x.com'], whatsappTo: ['919000000001'] };
  const senders = () => {
    const sent: { ch: string; text: string }[] = [];
    const s: DeliverySenders = {
      mail: async (_to, _subject, body) => (sent.push({ ch: 'mail', text: body }), { ok: true }),
      whatsapp: async (_to, text) => (sent.push({ ch: 'wa', text }), { ok: true }),
    };
    return { sent, s };
  };
  it('sends every enquiry as its own message and the mail as one digest', async () => {
    const { sent, s } = senders();
    const plan = planDelivery('enquiry-reminders', { rows: [1, 2, 3], red: 0, text: 'digest', items: ['E1', 'E2', 'E3'] }, cfg);
    const r = await executeDelivery(plan, s);
    assert.deepEqual(sent.filter((x) => x.ch === 'wa').map((x) => x.text), ['E1', 'E2', 'E3']);
    assert.equal(sent.filter((x) => x.ch === 'mail').length, 1);
    assert.match(r.whatsapp ?? '', /3 messages/);
  });
  it('keeps the single message for jobs that give no items, and reports a failed item', async () => {
    const { sent, s } = senders();
    await executeDelivery(planDelivery('enquiry-reminders', { rows: [1], red: 0, text: 'only text' }, cfg), s);
    assert.deepEqual(sent.filter((x) => x.ch === 'wa').map((x) => x.text), ['only text']);
    const bad: DeliverySenders = { mail: async () => ({ ok: true }), whatsapp: async (_t, text) => (text === 'E2' ? { ok: false, error: 'queue down' } : { ok: true }) };
    const r = await executeDelivery(planDelivery('enquiry-reminders', { rows: [1, 2], red: 0, text: 'd', items: ['E1', 'E2'] }, cfg), bad);
    assert.equal(r.status, 'partly failed');
  });
});
