import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromResponses, isOpenAiModel, openAiMessagesApi, toResponsesInput } from '../src/lib/assistant/openaiAdapter';

test('isOpenAiModel picks GPT ids only', () => {
  assert.equal(isOpenAiModel('gpt-6.2-sol'), true);
  assert.equal(isOpenAiModel('chat-latest'), true);
  assert.equal(isOpenAiModel('claude-sonnet-5-5'), false);
});

test('messages with tool use / results map to Responses items and back', async () => {
  const input = toResponsesInput([
    { role: 'user', content: 'stock of 50x6?' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'q_stock', input: { search: '50x6' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{"rows":1}' }] },
  ] as never);
  assert.deepEqual(input[1], { type: 'function_call', call_id: 'c1', name: 'q_stock', arguments: '{"search":"50x6"}' });
  assert.deepEqual(input[2], { type: 'function_call_output', call_id: 'c1', output: '{"rows":1}' });
  const m = fromResponses({ id: 'r', model: 'gpt-6.2-sol', status: 'completed', usage: { input_tokens: 10, output_tokens: 5 }, output: [{ type: 'function_call', call_id: 'c2', name: 'q_x', arguments: '{"a":1}' }] }, 'gpt-6.2-sol');
  assert.equal(m.stop_reason, 'tool_use');
  assert.equal(m.usage.input_tokens, 10);
  let sent: Record<string, unknown> = {};
  const api = openAiMessagesApi('k', (async (_u: string, init: { body: string }) => {
    sent = JSON.parse(init.body);
    return { ok: true, json: async () => ({ id: 'r2', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }], usage: {} }) };
  }) as never);
  const r = await api.create({ model: 'gpt-6.2-sol', max_tokens: 100, system: 'S', tools: [{ name: 't', description: 'd', input_schema: { type: 'object' } }], messages: [{ role: 'user', content: 'hi' }] } as never);
  assert.equal(sent.instructions, 'S');
  assert.equal(r.stop_reason, 'end_turn');
  assert.equal((r.content[0] as { text: string }).text, 'Done');
});
