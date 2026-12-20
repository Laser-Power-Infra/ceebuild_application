import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { getObject } from '@/lib/s3';
import { DOC_TOOL, GUIDE_TOOL, parseToolCall, systemPrompt, toolsFor, userTurnText } from '@/lib/assistant/ai';
import { runToolLoop, type MessagesApi } from '@/lib/assistant/aiLoop';
import { guidedSearch } from '@/lib/assistant/search';
import { callCostUsd, capState, monthKey } from '@/lib/assistant/settings';
import type { AnswerSource, GuidedAnswer } from '@/lib/assistant/types';
import { adminUserIds, getAssistantSettings, guideDocs, notify, searchDocs, type AssistantContext } from './common';
import { runQuestion } from './guided';
import { guardedAiCall } from '@/lib/ai/guard';
import { isOpenAiModel, openAiMessagesApi } from '@/lib/assistant/openaiAdapter';

/**
 * Every Messages API call of the tool loop goes through the AI spend guard (ai_calls ledger, budget
 * pause, burst alerts). A chat turn is never deduped (cacheKey null). While AI is paused the guard
 * throws "AI paused – budget reached" and the user stays on the guided questions.
 */
export function guardedMessagesApi(api: MessagesApi, who: { userId: number; userName: string; conversationId: number; page?: string | null }): MessagesApi {
  return {
    create: (params) =>
      guardedAiCall({ purpose: 'ask_ceebuild', provider: isOpenAiModel(String((params as { model?: string }).model ?? '')) ? 'openai' : 'anthropic', model: String((params as { model?: string }).model ?? ''), cacheKey: null, userId: who.userId, userName: who.userName, page: who.page ?? null, refTable: 'assistant_conversations', refId: who.conversationId }, async (ctx) => {
        const res = await api.create(params);
        const u = res.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined;
        ctx.reportUsage({ inputTokens: (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0), outputTokens: u?.output_tokens ?? 0, model: res.model ?? null });
        return res;
      }),
  };
}

/**
 * AI mode (Admin users / named users, AI toggle on): Claude answers from read-only tools only.
 * Key from env CLAUDE_API_KEY (or ANTHROPIC_API_KEY) (no Integrations store exists in the app yet). Model from
 * assistant_settings.AI_MODEL. Every call goes into ai_spend_ledger; the monthly company cap is checked
 * before each call; at AI_ALERT_PCT the Admins (Puja) get one in-app alert per month.
 */

let realApi: MessagesApi | null = null;
let openAiApi: MessagesApi | null = null;
/**
 * The real API for the model, or null when its key is not set. Tests never reach this (they pass `api`).
 * A GPT model id in AI_MODEL (Puja 20-12-2026: ChatGPT) = OpenAI Responses API with OPENAI_API_KEY; else Claude.
 */
function defaultApi(model?: string): MessagesApi | null {
  if (isOpenAiModel(model)) {
    const ok = (process.env.OPENAI_API_KEY ?? '').trim();
    if (!ok) return null;
    if (!openAiApi) openAiApi = openAiMessagesApi(ok);
    return openAiApi;
  }
  const key = process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  if (!realApi) realApi = new Anthropic({ apiKey: key }).beta.messages;
  return realApi;
}

export async function monthSpendUsd(month = monthKey()): Promise<number> {
  const s = await prisma.assistantSpendLedger.aggregate({ where: { month }, _sum: { costUsd: true } });
  return Number(s._sum.costUsd ?? 0);
}

async function maybeAlert(month: string) {
  const s = await getAssistantSettings();
  const st = capState(await monthSpendUsd(month), s);
  if (!st.alert) return;
  const exists = await prisma.aiSpendAlert.findUnique({ where: { month_thresholdPct: { month, thresholdPct: Math.round(s.alertPct) } } });
  if (exists) return;
  await prisma.aiSpendAlert.create({ data: { month, thresholdPct: Math.round(s.alertPct), spendUsd: st.spentUsd, capUsd: st.capUsd } }).catch(() => null);
  await notify(prisma, await adminUserIds(), {
    kind: 'AI_SPEND',
    title: `AI spend ${st.pct}% of the monthly cap (${month})`,
    body: `USD ${st.spentUsd.toFixed(2)} of ${st.capUsd.toFixed(2)}. AI mode stops at the cap; guided mode keeps working.`,
    link: '/admin/assistant',
  });
}

export interface AiAnswer {
  text: string;
  answers: GuidedAnswer[];
  sources: AnswerSource[];
  dataTime: string | null;
  answered: boolean;
  inputTokens: number;
  outputTokens: number;
}

export async function askAi(
  ctx: AssistantContext,
  input: { conversationId: number; question: string; page?: string | null; title?: string | null; selection?: string | null; lang: string; attachmentIds?: number[] },
  apiIn?: MessagesApi | null,
): Promise<AiAnswer> {
  if (!ctx.ai) throw new UserError('AI mode is only for Admin users (or users Admin has switched on).');
  const s = await getAssistantSettings();
  const api = apiIn === undefined ? defaultApi(s.aiModel) : apiIn;
  if (!api) throw new UserError(`AI is not configured on the server (${isOpenAiModel(s.aiModel) ? 'OPENAI_API_KEY' : 'CLAUDE_API_KEY'}). Use the guided questions.`);
  const month = monthKey();
  if (capState(await monthSpendUsd(month), s).blocked) throw new UserError('The monthly AI limit has been reached. Use the guided questions, or ask Admin to raise the cap.');

  const tools = toolsFor(ctx.dept, ctx.user.role);
  const allowed = new Set(tools.map((t) => t.name));
  const answers: GuidedAnswer[] = [];
  const sources: AnswerSource[] = [];
  const { guides, faq } = await guideDocs();

  // Earlier AI turns of this conversation (text only) for follow-up questions.
  const prev = await prisma.assistantMessage.findMany({ where: { conversationId: input.conversationId, mode: 'AI' }, orderBy: { id: 'desc' }, take: 6 });
  const history: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of prev.reverse()) {
    const role = m.sender === 'USER' ? 'user' : 'assistant';
    if (!history.length && role === 'assistant') continue;
    if (history.length && history[history.length - 1].role === role) continue;
    history.push({ role, content: m.text.slice(0, 4000) });
  }
  if (history.length && history[history.length - 1].role === 'user') history.pop();

  // Attachments of this conversation: images and PDFs go to the model (others by name only).
  const atts = input.attachmentIds?.length
    ? await prisma.assistantAttachment.findMany({ where: { id: { in: input.attachmentIds }, conversationId: input.conversationId, status: { not: 'DISCARDED' } } })
    : [];
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const a of atts) {
    if (!a.s3Key || (a.sizeBytes ?? 0) > 5 * 1024 * 1024) continue;
    const ct = a.contentType ?? '';
    if (!/^image\/(png|jpeg|gif|webp)$/.test(ct) && ct !== 'application/pdf') continue;
    const obj = await getObject(a.s3Key).catch(() => null);
    if (!obj) continue;
    const data = Buffer.from(obj.body).toString('base64');
    if (ct === 'application/pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: a.fileName });
    else blocks.push({ type: 'image', source: { type: 'base64', media_type: ct as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data } });
  }
  const text = userTurnText(input.question, { page: input.page, title: input.title, selection: input.selection, attachments: atts.map((a) => a.fileName) });

  const result = await runToolLoop({
    api: guardedMessagesApi(api, { userId: ctx.user.id, userName: ctx.user.name, conversationId: input.conversationId, page: input.page ?? null }),
    model: s.aiModel,
    system: systemPrompt({ userName: ctx.user.name, dept: ctx.dept, money: ctx.money, lang: input.lang, today: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) }),
    tools,
    messages: [...history, { role: 'user', content: [...blocks, { type: 'text', text }] }],
    maxTurns: s.maxToolTurns,
    maxTokens: s.maxTokens,
    canContinue: async () => !capState(await monthSpendUsd(month), s).blocked,
    onUsage: async (usage, model) => {
      await prisma.assistantSpendLedger.create({
        data: { month, userId: ctx.user.id, userName: ctx.user.name, conversationId: input.conversationId, model, inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0, costUsd: callCostUsd(usage ?? {}, s) },
      });
      await maybeAlert(month);
    },
    execTool: async (name, raw) => {
      const call = parseToolCall(name, raw, allowed, s.guidedRowLimit);
      if (call.kind === 'INVALID') return { content: call.error, isError: true };
      if (call.kind === 'QUESTION') {
        const a = await runQuestion(call.key, call.search, call.limit);
        answers.push(a);
        sources.push(a.source);
        return { content: JSON.stringify({ title: a.title, summary: a.summary, columns: a.columns, rows: a.rows, moreRows: a.more, source: a.source.link, dataTime: a.source.dataTime }) };
      }
      if (call.kind === 'DOCS') {
        const hits = await searchDocs(call.query, ctx.dept, ctx.money, call.limit);
        hits.forEach((h) => sources.push(h.source));
        return { content: hits.length ? JSON.stringify(hits.map((h) => ({ title: h.title, text: h.body, link: h.source.link, date: h.source.dataTime }))) : 'No document found.' };
      }
      const docs = [...guides.map((g) => ({ kind: 'GUIDE' as const, id: g.id, dept: g.dept, title: g.title, keywords: g.keywords })), ...faq.map((f) => ({ kind: 'FAQ' as const, id: f.id, dept: f.dept, title: f.question, keywords: f.keywords }))];
      const hits = guidedSearch(call.query, ctx.dept, ctx.user.role, docs, 3).filter((h) => h.kind === 'GUIDE' || h.kind === 'FAQ');
      const out = hits.map((h) => {
        if (h.kind === 'GUIDE') {
          const g = guides.find((x) => x.id === h.id)!;
          sources.push({ label: `Guide: ${g.title}`, link: g.link, dataTime: g.updatedAt.toISOString() });
          return { title: g.title, text: g.body, link: g.link };
        }
        const f = faq.find((x) => x.id === (h as { id: number }).id)!;
        sources.push({ label: `FAQ: ${f.question}`, link: null, dataTime: f.updatedAt.toISOString() });
        return { title: f.question, text: f.answer };
      });
      return { content: out.length ? JSON.stringify(out) : 'No guide found.' };
    },
  });

  const dataTime = sources.map((x) => x.dataTime).filter(Boolean).sort().pop() ?? null;
  const answered = result.stop === 'done' && result.text.length > 0 && !/not found/i.test(result.text.slice(0, 200));
  return { text: result.text || 'Not found.', answers, sources: dedupe(sources), dataTime, answered, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
}

function dedupe(s: AnswerSource[]): AnswerSource[] {
  const seen = new Set<string>();
  return s.filter((x) => {
    const k = `${x.label}|${x.link}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
