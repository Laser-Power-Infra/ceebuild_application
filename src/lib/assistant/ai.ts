/**
 * AI mode of Ask Ceebuild (Admin users / named users only): Claude tool definitions, the system prompt and
 * tool-input validation. Pure – the loop that calls the API lives in src/modules/assistant/server/ai.ts and
 * takes the client as a parameter (tests pass a mock; the real API is never called in tests).
 *
 * Tools are read-only and parameterised: each quick question of the user's department (the same fixed
 * queries as guided mode) plus document search (Postgres full-text over doc_chunks) and guide search.
 * The model never writes SQL. Phase 1: answers only – never approves, changes or sends anything.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { isQuestionKey, questionsFor, type Dept, type QuestionKey } from './questions';

export const DOC_TOOL = 'search_documents';
export const GUIDE_TOOL = 'search_guides';

const SEARCH_PROP = {
  type: 'string',
  description: 'Optional narrowing term: PO no., docket (CEE-…), client / project, section (e.g. ISA 50x50x5), machine code, card no., vendor. Leave empty for all.',
} as const;
const LIMIT_PROP = { type: 'integer', minimum: 1, maximum: 50, description: 'Most rows to return (default 20).' } as const;

/** Claude tools for a user: their department's quick questions (money ones only with money.view) + search. */
export function toolsFor(dept: Dept, role: string): Anthropic.Beta.BetaTool[] {
  const tools: Anthropic.Beta.BetaTool[] = questionsFor(dept, role).map((q) => ({
    name: q.key,
    description: `${q.label}: ${q.description} Read-only live app data; returns rows, a source link and the data time.`,
    input_schema: { type: 'object', properties: q.takesSearch ? { search: SEARCH_PROP, limit: LIMIT_PROP } : { limit: LIMIT_PROP }, additionalProperties: false },
  }));
  tools.push(
    {
      name: DOC_TOOL,
      description:
        'Full-text search over indexed project documents (QAPs, POs / contract terms, drawings text, TCs, manuals, SOPs, standards, mail threads). Returns matching passages with title, link and date. Use for anything not in live data.',
      input_schema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Words to search for (2–8 words).' }, limit: { type: 'integer', minimum: 1, maximum: 10 } },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: GUIDE_TOOL,
      description: 'Search the app how-to guides, SOP sections and FAQ (how to do something in the Ceebuild app).',
      input_schema: { type: 'object', properties: { query: { type: 'string', description: 'What the user wants to do.' } }, required: ['query'], additionalProperties: false },
    },
  );
  return tools;
}

export type ToolCall =
  | { kind: 'QUESTION'; key: QuestionKey; search: string; limit: number }
  | { kind: 'DOCS'; query: string; limit: number }
  | { kind: 'GUIDES'; query: string }
  | { kind: 'INVALID'; error: string };

const clampLimit = (v: unknown, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : dflt;
};
const cleanTerm = (v: unknown, max = 100) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

/**
 * Validate a model tool call against the user's own tool list. Unknown tools, tools outside the user's
 * department and bad inputs come back INVALID (sent to the model as an error result, never run).
 */
export function parseToolCall(name: string, input: unknown, allowed: Set<string>, rowLimit: number): ToolCall {
  if (!allowed.has(name)) return { kind: 'INVALID', error: `Tool ${name} is not available for this user.` };
  const o = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!o) return { kind: 'INVALID', error: 'Tool input must be an object.' };
  if (name === DOC_TOOL) {
    const query = cleanTerm(o.query, 200);
    return query.length >= 2 ? { kind: 'DOCS', query, limit: clampLimit(o.limit, 10, 5) } : { kind: 'INVALID', error: 'query is required.' };
  }
  if (name === GUIDE_TOOL) {
    const query = cleanTerm(o.query, 200);
    return query.length >= 2 ? { kind: 'GUIDES', query } : { kind: 'INVALID', error: 'query is required.' };
  }
  if (!isQuestionKey(name)) return { kind: 'INVALID', error: `Unknown tool ${name}.` };
  return { kind: 'QUESTION', key: name, search: cleanTerm(o.search), limit: clampLimit(o.limit, 50, rowLimit) };
}

export const LANG_NAME: Record<string, string> = { en: 'English', hi: 'Hindi', bn: 'Bengali', or: 'Odia' };

export function systemPrompt(opts: { userName: string; dept: Dept; money: boolean; lang: string; today: string }): string {
  return `You are "Ask Ceebuild", the assistant inside the Ceebuild app (steel structure fabrication and hot-dip galvanising: enquiries, offers, orders, BOM, RM indent, cutting, production cards, stage inspection, galvanising, QA, inspection, DI, dispatch, billing).
You help ${opts.userName} (department ${opts.dept}). Today is ${opts.today} (IST).

Rules:
- Answer only from the tool results in this conversation. Use the tools to look up live data and documents; never guess figures, names or dates.
- Every answer names its source (the screen or document link from the tool result) and the data time.
- If the tools return nothing relevant, say plainly that it was not found in the app data or documents. Do not invent an answer.
- You can only read. Never approve, change, create or send anything; if asked, say which screen the user should open.
- Keep answers short: a few sentences or a small table / list.${opts.money ? '' : '\n- This user may not see money: never mention prices, rates, values or amounts.'}
- Reply in ${LANG_NAME[opts.lang] ?? 'English'}.`;
}

/** User turn text with the "Ask about this" selection context and attachment names. */
export function userTurnText(question: string, ctx: { page?: string | null; title?: string | null; selection?: string | null; attachments?: string[] }): string {
  const parts = [question.trim()];
  if (ctx.page || ctx.title) parts.push(`(Asked on page: ${ctx.title ?? ''} ${ctx.page ?? ''})`.replace(/\s+/g, ' '));
  if (ctx.selection) parts.push(`Selected on screen:\n"""${ctx.selection.slice(0, 3000)}"""`);
  if (ctx.attachments?.length) parts.push(`Attached: ${ctx.attachments.join(', ')}`);
  return parts.join('\n\n');
}

/** Server-side fallback (refusal -> another model) for models that support it. */
export const supportsServerFallback = (model: string) => /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model);
