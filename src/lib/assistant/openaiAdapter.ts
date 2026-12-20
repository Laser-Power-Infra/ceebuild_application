/**
 * Ask Ceebuild on ChatGPT (Puja 20-12-2026: "ChatGPT kro"). The tool loop (./aiLoop) speaks the Anthropic Messages
 * shape; this adapter turns one Messages call into one OpenAI Responses API call and the answer back, so the loop,
 * the spend ledger, the monthly cap and the AI guard stay the same. Responses API (not Chat Completions) because the
 * GPT-6 models need it for tool calling. Key: env OPENAI_API_KEY (never in the repo / DB / a log).
 * Model: assistant_settings.AI_MODEL – a GPT id (gpt-…, o…, chat-latest) selects this adapter (isOpenAiModel).
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { MessagesApi } from './aiLoop';

/** A GPT / OpenAI model id (the AI_MODEL setting decides the provider). */
export const isOpenAiModel = (model: string | null | undefined) => /^(gpt-|o\d|chatgpt|chat-latest)/i.test(String(model ?? '').trim());

type Block = Record<string, unknown> & { type: string };
type InItem = Record<string, unknown>;

/** Anthropic messages (text / image / document / tool_use / tool_result blocks) -> Responses API input items. */
export function toResponsesInput(messages: Anthropic.Beta.BetaMessageParam[]): InItem[] {
  const out: InItem[] = [];
  for (const m of messages) {
    const blocks: Block[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as unknown as Block[]);
    const parts: InItem[] = [];
    const flush = () => {
      if (!parts.length) return;
      out.push({ role: m.role, content: parts.splice(0) });
    };
    for (const b of blocks) {
      if (b.type === 'text') parts.push({ type: m.role === 'assistant' ? 'output_text' : 'input_text', text: String(b.text ?? '') });
      else if (b.type === 'image' && m.role === 'user') {
        const s = b.source as { media_type?: string; data?: string } | undefined;
        if (s?.data) parts.push({ type: 'input_image', image_url: `data:${s.media_type ?? 'image/png'};base64,${s.data}` });
      } else if (b.type === 'document' && m.role === 'user') {
        const s = b.source as { data?: string } | undefined;
        if (s?.data) parts.push({ type: 'input_file', filename: String(b.title ?? 'attachment.pdf'), file_data: `data:application/pdf;base64,${s.data}` });
      } else if (b.type === 'tool_use') {
        flush();
        out.push({ type: 'function_call', call_id: String(b.id), name: String(b.name), arguments: JSON.stringify(b.input ?? {}) });
      } else if (b.type === 'tool_result') {
        flush();
        const c = b.content;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as Block[]).map((x) => String(x.text ?? '')).join('\n') : '';
        out.push({ type: 'function_call_output', call_id: String(b.tool_use_id), output: b.is_error ? `ERROR: ${text}` : text });
      }
      // thinking / other provider-only blocks are dropped.
    }
    flush();
  }
  return out;
}

/** Responses API answer -> Anthropic message (text + tool_use blocks, stop_reason, usage). */
export function fromResponses(r: Record<string, unknown>, model: string): Anthropic.Beta.BetaMessage {
  const content: Block[] = [];
  for (const it of (r.output as Block[] | undefined) ?? []) {
    if (it.type === 'message') {
      for (const c of (it.content as Block[] | undefined) ?? []) {
        if (c.type === 'output_text' && String(c.text ?? '').trim()) content.push({ type: 'text', text: String(c.text), citations: null });
        if (c.type === 'refusal') return { ...base(r, model), content: [{ type: 'text', text: String(c.refusal ?? ''), citations: null }], stop_reason: 'refusal' } as unknown as Anthropic.Beta.BetaMessage;
      }
    } else if (it.type === 'function_call') {
      let input: unknown = {};
      try {
        input = JSON.parse(String(it.arguments ?? '{}'));
      } catch {
        input = {};
      }
      content.push({ type: 'tool_use', id: String(it.call_id ?? it.id), name: String(it.name), input });
    }
  }
  const incomplete = r.status === 'incomplete' && (r.incomplete_details as { reason?: string } | undefined)?.reason === 'max_output_tokens';
  const stop = content.some((c) => c.type === 'tool_use') ? 'tool_use' : incomplete ? 'max_tokens' : 'end_turn';
  return { ...base(r, model), content, stop_reason: stop } as unknown as Anthropic.Beta.BetaMessage;
}

function base(r: Record<string, unknown>, model: string) {
  const u = (r.usage as { input_tokens?: number; output_tokens?: number } | undefined) ?? {};
  return { id: String(r.id ?? ''), type: 'message', role: 'assistant', model: String(r.model ?? model), stop_sequence: null, usage: { input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0 } };
}

/** MessagesApi backed by OpenAI (fetch – no extra package). `fetcher` is for tests. */
export function openAiMessagesApi(apiKey: string, fetcher: typeof fetch = fetch): MessagesApi {
  return {
    async create(params) {
      const p = params as unknown as { model: string; max_tokens: number; system?: string; tools?: { name: string; description?: string; input_schema: unknown }[]; messages: Anthropic.Beta.BetaMessageParam[] };
      const body = {
        model: p.model,
        instructions: typeof p.system === 'string' ? p.system : undefined,
        input: toResponsesInput(p.messages),
        tools: (p.tools ?? []).map((t) => ({ type: 'function', name: t.name, description: t.description ?? '', parameters: t.input_schema, strict: false })),
        max_output_tokens: p.max_tokens,
        store: false,
      };
      const res = await fetcher('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(`OpenAI ${res.status}: ${String((json.error as { message?: string } | undefined)?.message ?? 'request failed').slice(0, 300)}`);
      return fromResponses(json, p.model);
    },
  };
}
