import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { aiAllowed, deptFor, questionsFor, QUESTION_BY_KEY, questionAllowed } from '../src/lib/assistant/questions';
import { detectItemTypes, guidedSearch, questionsForSelection, selectionTerm, tokenize } from '../src/lib/assistant/search';
import { canMove, findDuplicates, moveProblem, notifyText, proposePriority, similarity, moduleOfPage, autoTitle } from '../src/lib/assistant/feedback';
import { callCostUsd, capState, monthKey, parseSettings, settingProblem } from '../src/lib/assistant/settings';
import { DOC_TOOL, GUIDE_TOOL, parseToolCall, systemPrompt, toolsFor } from '../src/lib/assistant/ai';
import { runToolLoop, type MessagesApi } from '../src/lib/assistant/aiLoop';

describe('Ask Ceebuild – departments and AI access', () => {
  it('Production is always PRODUCTION; Admin = ADMIN; others OFFICE unless profiled', () => {
    assert.equal(deptFor('Production', 'ACCOUNTS'), 'PRODUCTION');
    assert.equal(deptFor('Admin'), 'ADMIN');
    assert.equal(deptFor('User'), 'OFFICE');
    assert.equal(deptFor('User', 'ACCOUNTS'), 'ACCOUNTS');
    assert.equal(deptFor('Viewer', 'BOGUS'), 'OFFICE');
  });
  it('AI only for Admin or a named user switched on', () => {
    assert.equal(aiAllowed('Admin'), true);
    assert.equal(aiAllowed('User'), false);
    assert.equal(aiAllowed('User', true), true);
    assert.equal(aiAllowed('Guest', true), false);
  });
  it('role quick questions: Satya gets production ones, no money', () => {
    const keys = questionsFor('PRODUCTION', 'Production').map((q) => q.key);
    assert.deepEqual(keys, ['ready_for_cutting', 'my_pending_cards', 'machine_plan_vs_actual', 'section_stock', 'order_status']);
    assert.equal(questionAllowed(QUESTION_BY_KEY.bills_due, 'ADMIN', 'Production'), false);
    assert.ok(questionsFor('ACCOUNTS', 'User').some((q) => q.key === 'bills_due'));
    assert.ok(questionsFor('PURCHASE', 'User').some((q) => q.key === 'vendor_followups'));
    assert.equal(questionsFor('ADMIN', 'Admin').length, Object.keys(QUESTION_BY_KEY).length);
  });
});

describe('Ask Ceebuild – guided keyword search', () => {
  it('tokenizes any script', () => {
    assert.deepEqual(tokenize('Order status, CEE-000540?'), ['order', 'status', 'cee-000540']);
    assert.deepEqual(tokenize('स्टॉक दिखाओ'), ['स्टॉक', 'दिखाओ']);
  });
  it('maps words to the role question with a leftover search term', () => {
    const r = guidedSearch('order status lanarsy', 'PRODUCTION', 'Production', []);
    assert.equal(r[0].kind, 'QUESTION');
    if (r[0].kind === 'QUESTION') {
      assert.equal(r[0].question.key, 'order_status');
      assert.equal(r[0].search, 'lanarsy');
    }
  });
  it('Hindi speech-to-text words find section stock', () => {
    const r = guidedSearch('ISA 50 स्टॉक', 'PRODUCTION', 'Production', []);
    assert.equal(r[0].kind === 'QUESTION' && r[0].question.key, 'section_stock');
  });
  it('outside the role -> Not available for your role', () => {
    const r = guidedSearch('bills due payables', 'PRODUCTION', 'Production', []);
    assert.equal(r[0].kind, 'NOT_FOR_ROLE');
  });
  it('nothing matching -> NONE (Ask admin)', () => {
    assert.equal(guidedSearch('weather in kolkata', 'OFFICE', 'User', [])[0].kind, 'NONE');
  });
  it('guides only of the department or ALL', () => {
    const docs = [
      { kind: 'GUIDE' as const, id: 1, dept: 'ACCOUNTS', title: 'How to add an invoice', keywords: 'invoice billing' },
      { kind: 'GUIDE' as const, id: 2, dept: 'ALL', title: 'How to use Ask Ceebuild', keywords: 'assistant voice' },
    ];
    assert.ok(!guidedSearch('add invoice billing', 'PRODUCTION', 'Production', docs).some((h) => h.kind === 'GUIDE' && h.id === 1));
    assert.ok(guidedSearch('assistant voice', 'PRODUCTION', 'Production', docs).some((h) => h.kind === 'GUIDE' && h.id === 2));
  });
  it('"Ask about this" selection -> item types -> role questions', () => {
    const t = detectItemTypes('PO 4500012345 Lanarsy delivery due 12-12', '/orders/5');
    assert.ok(t.includes('order'));
    assert.ok(questionsForSelection(t, 'PRODUCTION', 'Production').some((q) => q.key === 'order_status'));
    assert.ok(detectItemTypes('Machine UP-1 punching load').includes('machine'));
    assert.ok(detectItemTypes('ISA 50x50x5 offcut 1200').includes('section'));
    assert.deepEqual(questionsForSelection(['invoice'], 'PRODUCTION', 'Production'), []);
    assert.equal(selectionTerm('Docket CEE-000540 rev 2'), 'CEE-000540');
  });
});

describe('Ask Ceebuild – developer feedback', () => {
  it('similarity and duplicate check', () => {
    assert.ok(similarity('Production entry save button not working', 'Save button on production entry not working') > 0.6);
    assert.equal(similarity('invoice pdf', 'cutting plan'), 0);
    const d = findDuplicates({ title: 'Indent PDF missing section', page: '/planning/indent' }, [{ id: 3, title: 'Section missing in indent PDF', page: '/planning/indent' }, { id: 4, title: 'Dark mode please' }], 0.45);
    assert.deepEqual(d.map((x) => x.id), [3]);
  });
  it('proposed priority', () => {
    assert.equal(proposePriority('BUG', 'cannot save dispatch', 0), 'HIGH');
    assert.equal(proposePriority('BUG', 'label spelling', 0), 'MEDIUM');
    assert.equal(proposePriority('CHANGE', 'move button', 1), 'MEDIUM');
    assert.equal(proposePriority('FEATURE', 'dark mode', 0), 'LOW');
  });
  it('status flow and required inputs', () => {
    assert.equal(canMove('SUBMITTED', 'ACCEPTED'), true);
    assert.equal(canMove('SUBMITTED', 'RELEASED'), false);
    assert.equal(canMove('ACCEPTED', 'IN_PROGRESS'), true);
    assert.equal(canMove('IN_TEST', 'RELEASED'), true);
    assert.equal(canMove('RELEASED', 'IN_PROGRESS'), false);
    assert.match(moveProblem('REJECTED', { note: '' }) ?? '', /reason/);
    assert.match(moveProblem('MERGED', {}) ?? '', /merge/);
    assert.equal(moveProblem('ACCEPTED', { priority: 'HIGH' }), null);
    assert.match(notifyText('RELEASED', 7, 'Fix', null).title, /^Released: #7/);
  });
  it('module of page and auto title', () => {
    assert.equal(moduleOfPage('/production/daily?x=1'), 'production/daily');
    assert.equal(moduleOfPage('/orders/5'), 'orders');
    assert.equal(autoTitle('BUG', 'Save fails. Then more.'), 'Save fails');
  });
});

describe('Ask Ceebuild – settings, spend and cap', () => {
  it('parses settings with fallbacks', () => {
    const s = parseSettings([{ key: 'AI_MODEL', value: 'claude-sonnet-5-5' }, { key: 'AI_MONTHLY_CAP_USD', value: '20' }, { key: 'AI_ALERT_PCT', value: 'x' }]);
    assert.equal(s.aiModel, 'claude-sonnet-5-5');
    assert.equal(s.monthlyCapUsd, 20);
    assert.equal(s.alertPct, 80);
    assert.equal(settingProblem('AI_ALERT_PCT', '120'), 'Alert % is 0–100.');
    assert.equal(settingProblem('AI_MODEL', 'claude-opus-5-5'), null);
  });
  it('cost, IST month and cap / 80 % alert', () => {
    assert.equal(callCostUsd({ input_tokens: 1_000_000, output_tokens: 100_000 }, { inputUsdPerMTok: 2, outputUsdPerMTok: 10 }), 3);
    assert.equal(monthKey(new Date('2026-11-30T19:00:00Z')), '2026-12');
    assert.deepEqual(capState(40, { monthlyCapUsd: 50, alertPct: 80 }), { spentUsd: 40, capUsd: 50, pct: 80, blocked: false, alert: true });
    assert.equal(capState(50, { monthlyCapUsd: 50, alertPct: 80 }).blocked, true);
    assert.equal(capState(0, { monthlyCapUsd: 0, alertPct: 80 }).blocked, true);
  });
});

describe('Ask Ceebuild – AI tools (no raw SQL, role-filtered)', () => {
  it('tools follow the department; Production gets no money tools', () => {
    const names = toolsFor('PRODUCTION', 'Production').map((t) => t.name);
    assert.ok(names.includes('ready_for_cutting') && names.includes(DOC_TOOL) && names.includes(GUIDE_TOOL));
    assert.ok(!names.includes('bills_due'));
  });
  it('validates tool calls against the allowed list', () => {
    const allowed = new Set(['order_status', DOC_TOOL]);
    assert.deepEqual(parseToolCall('order_status', { search: 'Lanarsy', limit: 500 }, allowed, 20), { kind: 'QUESTION', key: 'order_status', search: 'Lanarsy', limit: 50 });
    assert.equal(parseToolCall('bills_due', {}, allowed, 20).kind, 'INVALID');
    assert.equal(parseToolCall('run_sql', { sql: 'DROP TABLE orders' }, allowed, 20).kind, 'INVALID');
    assert.equal(parseToolCall(DOC_TOOL, { query: '' }, allowed, 20).kind, 'INVALID');
  });
  it('system prompt: read-only, sources, not found, money rule, language', () => {
    const p = systemPrompt({ userName: 'Puja', dept: 'ADMIN', money: false, lang: 'hi', today: '2026-12-03' });
    assert.match(p, /Never approve, change, create or send/);
    assert.match(p, /not found/);
    assert.match(p, /never mention prices/);
    assert.match(p, /Reply in Hindi/);
  });
});

describe('Ask Ceebuild – tool loop with a mocked client (never the real API)', () => {
  const usage = { input_tokens: 100, output_tokens: 20 } as never;
  it('runs a tool, returns the final text, logs usage per call, sends fallback beta', async () => {
    const calls: Record<string, unknown>[] = [];
    const replies = [
      { stop_reason: 'tool_use', model: 'claude-sonnet-5-5', usage, content: [{ type: 'tool_use', id: 't1', name: 'order_status', input: { search: 'Lanarsy' } }] },
      { stop_reason: 'end_turn', model: 'claude-sonnet-5-5', usage, content: [{ type: 'text', text: 'Order 4500 is on hold. Source: /orders' }] },
    ];
    const api: MessagesApi = { create: async (p) => (calls.push(structuredClone(p) as unknown as Record<string, unknown>), replies.shift() as never) };
    const used: number[] = [];
    const executed: string[] = [];
    const r = await runToolLoop({
      api,
      model: 'claude-sonnet-5-5',
      system: 's',
      tools: [],
      messages: [{ role: 'user', content: 'status of lanarsy' }],
      maxTurns: 5,
      maxTokens: 1000,
      execTool: async (name) => (executed.push(name), { content: '{"rows":[]}' }),
      onUsage: async (u) => void used.push(u.input_tokens),
      canContinue: async () => true,
    });
    assert.equal(r.stop, 'done');
    assert.match(r.text, /on hold/);
    assert.deepEqual(executed, ['order_status']);
    assert.equal(used.length, 2);
    assert.equal(r.inputTokens, 200);
    assert.deepEqual(calls[0].betas, ['server-side-fallback-2026-07-01']);
    assert.equal(calls[0].fallbacks, 'default');
    // Second call carries the assistant tool_use turn and one user message with the tool_result.
    const msgs = calls[1].messages as { role: string; content: unknown }[];
    assert.equal(msgs.length, 3);
    assert.equal((msgs[2].content as { type: string }[])[0].type, 'tool_result');
  });
  it('stops before calling when the cap is reached; handles refusal', async () => {
    let n = 0;
    const api: MessagesApi = { create: async () => (n++, { stop_reason: 'refusal', usage, content: [], model: 'x' } as never) };
    const base = { api, model: 'claude-haiku-5-5', system: 's', tools: [], messages: [{ role: 'user' as const, content: 'q' }], maxTurns: 3, maxTokens: 100, execTool: async () => ({ content: '' }), onUsage: async () => {} };
    const capped = await runToolLoop({ ...base, canContinue: async () => false });
    assert.equal(capped.stop, 'cap');
    assert.equal(n, 0);
    const refused = await runToolLoop({ ...base, canContinue: async () => true });
    assert.equal(refused.stop, 'refusal');
    assert.equal(n, 1);
  });
});
