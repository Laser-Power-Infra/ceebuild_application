/**
 * Manual tool-use loop for AI mode (Messages API, beta endpoint for the server-side refusal fallback).
 * A manual loop (not the SDK tool runner) because every call is costed into the spend ledger and the
 * monthly cap is checked before each call. The client is passed in: tests use a mock, never the real API.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { supportsServerFallback } from './ai';

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** The one SDK method the loop needs (`client.beta.messages` of a real Anthropic client). */
export interface MessagesApi {
  create(params: Params): Promise<Anthropic.Beta.BetaMessage>;
}

export interface ToolExec {
  content: string;
  isError?: boolean;
}

export interface LoopInput {
  api: MessagesApi;
  model: string;
  system: string;
  tools: Anthropic.Beta.BetaTool[];
  messages: Anthropic.Beta.BetaMessageParam[];
  maxTurns: number;
  maxTokens: number;
  execTool: (name: string, input: unknown) => Promise<ToolExec>;
  /** Called after every model call with its usage (spend ledger). */
  onUsage: (usage: Anthropic.Beta.BetaUsage, model: string) => Promise<void>;
  /** Checked before every model call (monthly cap). */
  canContinue: () => Promise<boolean>;
}

export type LoopStop = 'done' | 'cap' | 'refusal' | 'turns' | 'max_tokens';
export interface LoopResult {
  text: string;
  stop: LoopStop;
  calls: number;
  toolCalls: { name: string; input: unknown; isError: boolean }[];
  inputTokens: number;
  outputTokens: number;
}

const textOf = (content: Anthropic.Beta.BetaContentBlock[]) =>
  content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

export async function runToolLoop(input: LoopInput): Promise<LoopResult> {
  const messages = [...input.messages];
  const out: LoopResult = { text: '', stop: 'turns', calls: 0, toolCalls: [], inputTokens: 0, outputTokens: 0 };
  const fallback = supportsServerFallback(input.model);
  for (let turn = 0; turn < input.maxTurns; turn++) {
    if (!(await input.canContinue())) {
      out.stop = 'cap';
      out.text = out.text || 'The monthly AI limit has been reached. Use the guided questions, or ask Admin.';
      return out;
    }
    const res = await input.api.create({
      model: input.model,
      max_tokens: input.maxTokens,
      system: input.system,
      tools: input.tools,
      messages,
      ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    });
    out.calls++;
    out.inputTokens += res.usage?.input_tokens ?? 0;
    out.outputTokens += res.usage?.output_tokens ?? 0;
    await input.onUsage(res.usage, res.model ?? input.model);

    if (res.stop_reason === 'refusal') {
      out.stop = 'refusal';
      out.text = 'The AI declined to answer this question. Try the guided questions or ask Admin.';
      return out;
    }
    // Keep the full content (incl. thinking / fallback blocks) for the next turn.
    messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'pause_turn') continue;

    const uses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !uses.length) {
      out.text = textOf(res.content);
      out.stop = res.stop_reason === 'max_tokens' ? 'max_tokens' : 'done';
      return out;
    }
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const u of uses) {
      let r: ToolExec;
      try {
        r = await input.execTool(u.name, u.input);
      } catch (e) {
        r = { content: `Tool failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
      out.toolCalls.push({ name: u.name, input: u.input, isError: !!r.isError });
      results.push({ type: 'tool_result', tool_use_id: u.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
    }
    // All results of one turn go back in one user message.
    messages.push({ role: 'user', content: results });
  }
  out.text = out.text || 'The question needed too many look-ups. Please ask a narrower question.';
  return out;
}
