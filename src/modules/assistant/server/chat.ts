import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';
import { cleanText, scrubMoney } from '@/lib/ai/askAbout';
import { DEPT_LABEL, NOT_FOR_ROLE, QUESTION_BY_KEY, isQuestionKey, questionAllowed, questionsFor, type QuickQuestion } from '@/lib/assistant/questions';
import { detectItemTypes, guidedSearch, questionsForSelection, selectionTerm, type SearchDoc } from '@/lib/assistant/search';
import type { AnswerSource, ChatMessageView, GuidedAnswer } from '@/lib/assistant/types';
import { contextFor, editLog, getAssistantSettings, guideDocs, type AssistantContext } from './common';
import { runQuestion } from './guided';
import { askAi } from './ai';
import { parseMentions, type MentionKind, MENTION_KINDS } from '@/lib/assistant/mentions';
import { lookupMention, recordsText, suggestMentions } from './records';
import type { AuthUser } from '@/lib/auth/server';
import { isMcText } from '@/lib/orders/mfgClearance';
import { readOnArrival } from '@/modules/drawingCapture/server/autoReadHook';

/**
 * Ask Ceebuild chat (side panel on every ops page). Guided mode for everyone (no AI, no API); AI mode only
 * when ctx.ai and the user switched the AI toggle on. Every question and answer is logged
 * (assistant_messages) for the usage report and the weekly unanswered list.
 */

const LANGS = new Set(['en', 'hi', 'bn', 'or']);
const langOf = (v: unknown) => (typeof v === 'string' && LANGS.has(v) ? v : 'en');
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export interface PanelInfo {
  signedIn: boolean;
  name: string;
  role: string;
  dept: string;
  deptLabel: string;
  ai: boolean;
  money: boolean;
  questions: { key: string; label: string; description: string }[];
  unread: number;
}

export async function panelInfo(user: AuthUser | null): Promise<PanelInfo> {
  if (!user) return { signedIn: false, name: '', role: 'Guest', dept: 'OFFICE', deptLabel: '', ai: false, money: false, questions: [], unread: 0 };
  const ctx = await contextFor(user);
  const unread = await prisma.appNotification.count({ where: { userId: user.id, readAt: null } });
  return {
    signedIn: true,
    name: user.name,
    role: user.role,
    dept: ctx.dept,
    deptLabel: DEPT_LABEL[ctx.dept],
    ai: ctx.ai,
    money: ctx.money,
    questions: questionsFor(ctx.dept, user.role).map((q) => ({ key: q.key, label: q.label, description: q.description })),
    unread,
  };
}

async function conversation(ctx: AssistantContext, id: unknown, page: string, aiMode: boolean): Promise<number> {
  const n = Number(id);
  if (Number.isInteger(n) && n > 0) {
    const c = await prisma.assistantConversation.findUnique({ where: { id: n } });
    if (c && c.userId === ctx.user.id) {
      await prisma.assistantConversation.update({ where: { id: n }, data: { updatedAt: new Date(), page, ...(aiMode ? { aiMode: true } : {}) } });
      return n;
    }
  }
  const c = await prisma.assistantConversation.create({ data: { userId: ctx.user.id, userName: ctx.user.name, role: ctx.user.role, dept: ctx.dept, page, aiMode } });
  return c.id;
}

type Choice = NonNullable<ChatMessageView['choices']>[number];

function view(m: { id: number; sender: string; mode: string; text: string; answerJson: Prisma.JsonValue | null; sources: Prisma.JsonValue; dataTime: Date | null; answered: boolean; createdAt: Date }): ChatMessageView {
  const j = (m.answerJson ?? {}) as { answers?: GuidedAnswer[]; choices?: Choice[] };
  return {
    id: m.id,
    sender: m.sender === 'USER' ? 'USER' : 'ASSISTANT',
    mode: m.mode,
    text: m.text,
    answers: j.answers ?? [],
    choices: j.choices,
    sources: (Array.isArray(m.sources) ? m.sources : []) as unknown as AnswerSource[],
    dataTime: m.dataTime?.toISOString() ?? null,
    answered: m.answered,
    createdAt: m.createdAt.toISOString(),
  };
}

async function logUser(ctx: AssistantContext, conversationId: number, mode: string, text: string, extra: { questionKey?: string; selection?: object | null; page: string; lang: string }) {
  await prisma.assistantMessage.create({
    data: {
      conversationId,
      sender: 'USER',
      mode,
      text: text.slice(0, 4000) || '(question)',
      questionKey: extra.questionKey ?? null,
      selection: (extra.selection ?? undefined) as Prisma.InputJsonValue | undefined,
      page: extra.page,
      lang: extra.lang,
      userId: ctx.user.id,
      dept: ctx.dept,
    },
  });
}

async function logAnswer(
  ctx: AssistantContext,
  conversationId: number,
  mode: string,
  a: { text: string; answers?: GuidedAnswer[]; choices?: Choice[]; sources?: AnswerSource[]; dataTime?: string | null; answered: boolean; questionKey?: string; inputTokens?: number; outputTokens?: number },
  page: string,
  lang: string,
) {
  const m = await prisma.assistantMessage.create({
    data: {
      conversationId,
      sender: 'ASSISTANT',
      mode,
      text: a.text.slice(0, 20000),
      questionKey: a.questionKey ?? null,
      answerJson: { answers: a.answers ?? [], choices: a.choices ?? [] } as unknown as Prisma.InputJsonValue,
      sources: (a.sources ?? []) as unknown as Prisma.InputJsonValue,
      dataTime: a.dataTime ? new Date(a.dataTime) : null,
      answered: a.answered,
      page,
      lang,
      inputTokens: a.inputTokens ?? null,
      outputTokens: a.outputTokens ?? null,
      userId: ctx.user.id,
      dept: ctx.dept,
    },
  });
  return view(m);
}

const questionAnswerText = (a: GuidedAnswer) => `${a.title}: ${a.summary}${a.more ? ` (first ${a.rows.length} shown, ${a.more} more on the screen)` : ''}`;

async function answerQuestion(ctx: AssistantContext, q: QuickQuestion, search: string, conversationId: number, page: string, lang: string) {
  const s = await getAssistantSettings();
  const a = await runQuestion(q.key, search, s.guidedRowLimit);
  return logAnswer(ctx, conversationId, 'GUIDED', { text: questionAnswerText(a), answers: [a], sources: [a.source], dataTime: a.source.dataTime, answered: true, questionKey: q.key }, page, lang);
}

function selectionOf(input: Record<string, unknown>, money: boolean): { text: string; page: string; title: string } | null {
  const sel = input.selection && typeof input.selection === 'object' ? (input.selection as Record<string, unknown>) : null;
  if (!sel) return null;
  const text = cleanText(str(sel.text, 4000), 3000);
  if (!text) return null;
  // Selection gives no extra access: money is scrubbed for roles without money.view.
  return { text: money ? text : scrubMoney(text), page: str(sel.page, 300), title: str(sel.title, 200) };
}

/**
 * One chat turn. input: { conversationId?, page, lang, ai?: boolean, questionKey?, search?, text?,
 * selection?: {text, page, title}, attachmentIds? }.
 */
export async function chatTurn(user: AuthUser, input: Record<string, unknown>): Promise<{ conversationId: number; messages: ChatMessageView[] }> {
  const ctx = await contextFor(user);
  const page = str(input.page, 300);
  const lang = langOf(input.lang);
  const wantAi = input.ai === true;
  if (wantAi && !ctx.ai) throw new UserError('AI mode is only for Admin users (or users Admin has switched on).');
  const selection = selectionOf(input, ctx.money);
  const convId = await conversation(ctx, input.conversationId, page, wantAi);
  const out: ChatMessageView[] = [];

  // 1. A quick-question button.
  if (isQuestionKey(input.questionKey)) {
    const q = QUESTION_BY_KEY[input.questionKey];
    const search = str(input.search, 100);
    await logUser(ctx, convId, 'GUIDED', `${q.label}${search ? `: ${search}` : ''}`, { questionKey: q.key, selection, page, lang });
    if (!questionAllowed(q, ctx.dept, user.role)) {
      out.push(await logAnswer(ctx, convId, 'GUIDED', { text: NOT_FOR_ROLE, answered: false, questionKey: q.key }, page, lang));
    } else out.push(await answerQuestion(ctx, q, search, convId, page, lang));
    return { conversationId: convId, messages: out };
  }

  const text = str(input.text, 2000);
  const attachmentIds = Array.isArray(input.attachmentIds) ? input.attachmentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5) : [];

  // @record mentions (BOT-01 "@record"): each @PO / @docket / @mark / @lot / @vendor / @card / @indent is
  // looked up read-only and shown as a record card; in AI mode the cards are also Claude's context.
  const { mentions, rest } = parseMentions(text);
  const records = mentions.length ? await Promise.all(mentions.map((m) => lookupMention(m, ctx))) : [];

  // 2. AI mode (Admin / named user with the toggle on).
  if (wantAi) {
    const question = (mentions.length ? rest : text) || (selection || records.length ? 'What is this and what should I do with it?' : '');
    if (!question) throw new UserError('Type a question.');
    await logUser(ctx, convId, 'AI', text || question, { selection, page, lang });
    const context = [selection?.text, records.length ? `Records the user mentioned:\n${recordsText(records)}` : ''].filter(Boolean).join('\n\n') || undefined;
    const a = await askAi(ctx, { conversationId: convId, question, page: selection?.page || page, title: selection?.title, selection: context, lang, attachmentIds });
    out.push(await logAnswer(ctx, convId, 'AI', { ...a, answers: [...records, ...(a.answers ?? [])], sources: [...records.map((r) => r.source), ...(a.sources ?? [])] }, page, lang));
    return { conversationId: convId, messages: out };
  }

  // 2b. Guided mode with @mentions: the record cards (no AI).
  if (records.length) {
    await logUser(ctx, convId, 'SEARCH', text, { selection, page, lang });
    const found = records.filter((r) => r.rows.length).length;
    const msg = `${found} of ${records.length} mentioned record(s) found.${rest ? ` For "${rest}" pick a quick question or switch to AI (Admin).` : ''}`;
    out.push(await logAnswer(ctx, convId, 'SEARCH', { text: msg, answers: records, sources: records.map((r) => r.source), dataTime: new Date().toISOString(), answered: found > 0 }, page, lang));
    return { conversationId: convId, messages: out };
  }

  // 3. Guided "Ask about this" (selection, no typed text): the role's questions for that kind of item.
  if (selection && !text) {
    await logUser(ctx, convId, 'GUIDED', `Ask about: ${selection.text.slice(0, 200)}`, { selection, page, lang });
    const types = detectItemTypes(selection.text, selection.page || page);
    const qs = questionsForSelection(types, ctx.dept, user.role);
    if (!qs.length) {
      out.push(await logAnswer(ctx, convId, 'GUIDED', { text: `${NOT_FOR_ROLE}. Press "Ask admin" to send the question to Admin.`, answered: false }, page, lang));
    } else {
      const term = selectionTerm(selection.text);
      out.push(
        await logAnswer(
          ctx,
          convId,
          'GUIDED',
          { text: `Questions you can ask about this${term ? ` (${term})` : ''}:`, choices: qs.map((q) => ({ kind: 'QUESTION', key: q.key, search: q.takesSearch ? term : '', label: `${q.label}${term && q.takesSearch ? ` – ${term}` : ''}` })), answered: true },
          page,
          lang,
        ),
      );
    }
    return { conversationId: convId, messages: out };
  }

  // 4. Guided keyword search (typed or spoken words).
  if (!text) throw new UserError('Type a question or pick a quick question.');
  await logUser(ctx, convId, 'SEARCH', text, { selection, page, lang });
  const { guides, faq } = await guideDocs();
  const docs: SearchDoc[] = [
    ...guides.map((g) => ({ kind: 'GUIDE' as const, id: g.id, dept: g.dept, title: g.title, keywords: `${g.keywords ?? ''} ${g.section ?? ''}`, link: g.link })),
    ...faq.map((f) => ({ kind: 'FAQ' as const, id: f.id, dept: f.dept, title: f.question, keywords: f.keywords })),
  ];
  const hits = guidedSearch(text, ctx.dept, user.role, docs);
  const top = hits[0];
  if (top.kind === 'NONE' || top.kind === 'NOT_FOR_ROLE') {
    const msg = top.kind === 'NOT_FOR_ROLE' ? `${NOT_FOR_ROLE}.` : 'I could not find this in your questions or guides.';
    out.push(await logAnswer(ctx, convId, 'SEARCH', { text: `${msg} Press "Ask admin" to send it to Admin.`, answered: false }, page, lang));
    return { conversationId: convId, messages: out };
  }
  // A clear single best question match runs at once; otherwise offer the matches as buttons.
  const second = hits[1];
  if (top.kind === 'QUESTION' && (!second || ('score' in second && top.score - second.score >= 1))) {
    out.push(await answerQuestion(ctx, top.question, top.search, convId, page, lang));
    return { conversationId: convId, messages: out };
  }
  if (top.kind === 'GUIDE' || top.kind === 'FAQ') {
    if (!second || ('score' in second && top.score - second.score >= 1)) {
      out.push(await logAnswer(ctx, convId, 'SEARCH', docAnswer(top.kind, top.id, guides, faq), page, lang));
      return { conversationId: convId, messages: out };
    }
  }
  const choices: Choice[] = hits.flatMap((h): Choice[] =>
    h.kind === 'QUESTION' ? [{ kind: 'QUESTION', key: h.question.key, search: h.search, label: `${h.question.label}${h.search ? ` – ${h.search}` : ''}` }] : h.kind === 'GUIDE' || h.kind === 'FAQ' ? [{ kind: h.kind, id: h.id, label: h.title }] : [],
  );
  out.push(await logAnswer(ctx, convId, 'SEARCH', { text: 'Did you mean:', choices, answered: true }, page, lang));
  return { conversationId: convId, messages: out };
}

function docAnswer(kind: 'GUIDE' | 'FAQ', id: number, guides: Awaited<ReturnType<typeof guideDocs>>['guides'], faq: Awaited<ReturnType<typeof guideDocs>>['faq']) {
  if (kind === 'GUIDE') {
    const g = guides.find((x) => x.id === id);
    if (!g) return { text: 'Guide not found.', answered: false };
    return { text: `${g.title}${g.section ? ` (${g.section})` : ''}\n\n${g.body}`, sources: [{ label: `Guide: ${g.title}`, link: g.link, dataTime: g.updatedAt.toISOString() }], dataTime: g.updatedAt.toISOString(), answered: true };
  }
  const f = faq.find((x) => x.id === id);
  if (!f) return { text: 'FAQ not found.', answered: false };
  return { text: `${f.question}\n\n${f.answer}`, sources: [{ label: 'FAQ', link: null, dataTime: f.updatedAt.toISOString() }], dataTime: f.updatedAt.toISOString(), answered: true };
}

/** Open a guide / FAQ from a "Did you mean" button (only the user's department's). */
export async function openDoc(user: AuthUser, input: Record<string, unknown>) {
  const ctx = await contextFor(user);
  const kind = input.kind === 'FAQ' ? 'FAQ' : 'GUIDE';
  const id = Number(input.id);
  const page = str(input.page, 300);
  const lang = langOf(input.lang);
  const { guides, faq } = await guideDocs();
  const dept = kind === 'GUIDE' ? guides.find((g) => g.id === id)?.dept : faq.find((f) => f.id === id)?.dept;
  const convId = await conversation(ctx, input.conversationId, page, false);
  if (!dept || !(dept === 'ALL' || ctx.dept === 'ADMIN' || dept === ctx.dept)) {
    return { conversationId: convId, messages: [await logAnswer(ctx, convId, 'SEARCH', { text: NOT_FOR_ROLE, answered: false }, page, lang)] };
  }
  return { conversationId: convId, messages: [await logAnswer(ctx, convId, 'SEARCH', docAnswer(kind, id, guides, faq), page, lang)] };
}

export async function loadConversation(user: AuthUser, id: unknown): Promise<{ conversationId: number | null; messages: ChatMessageView[] }> {
  const n = Number(id);
  const c = Number.isInteger(n) && n > 0 ? await prisma.assistantConversation.findUnique({ where: { id: n } }) : await prisma.assistantConversation.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: 'desc' } });
  if (!c || c.userId !== user.id) return { conversationId: null, messages: [] };
  const msgs = await prisma.assistantMessage.findMany({ where: { conversationId: c.id }, orderBy: { id: 'asc' }, take: 200 });
  return { conversationId: c.id, messages: msgs.map(view) };
}

// ---- Ask admin

export async function askAdmin(user: AuthUser, input: Record<string, unknown>) {
  const ctx = await contextFor(user);
  const question = str(input.question, 2000);
  if (question.length < 3) throw new UserError('Write the question for Admin.');
  const selection = selectionOf(input, ctx.money);
  const row = await prisma.assistantAdminQueue.create({
    data: { userId: user.id, userName: user.name, role: user.role, dept: ctx.dept, question, page: str(input.page, 300), selection: (selection ?? undefined) as Prisma.InputJsonValue | undefined },
  });
  await editLog(prisma, user, 'assistant_admin_queue', row.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ question, dept: ctx.dept }));
  return { id: row.id };
}

// ---- Notifications

export async function myNotifications(user: AuthUser) {
  const rows = await prisma.appNotification.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 50 });
  return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, read: !!r.readAt, createdAt: r.createdAt.toISOString() }));
}
export async function markNotificationsRead(user: AuthUser) {
  await prisma.appNotification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  return { ok: true };
}

// ---- Attachments (stored against a record only after the user confirms)

const ALLOWED_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp)|application\/vnd\.openxmlformats-officedocument\.(spreadsheetml\.sheet|wordprocessingml\.document)|application\/vnd\.ms-excel|text\/csv)$/;

export async function attachFile(user: AuthUser, form: FormData) {
  const ctx = await contextFor(user);
  const file = form.get('file');
  if (!(file instanceof File) || !file.size) throw new UserError('Choose a file.');
  const s = await getAssistantSettings();
  if (file.size > s.uploadMaxMb * 1024 * 1024) throw new UserError(`File is larger than ${s.uploadMaxMb} MB.`);
  const type = file.type || 'application/octet-stream';
  if (!ALLOWED_TYPES.test(type)) throw new UserError('PDF, image, Excel / CSV or Word files only.');
  if (!s3Configured) throw new UserError('File storage (S3) is not configured.');
  const page = str(form.get('page'), 300);
  const convId = await conversation(ctx, form.get('conversationId'), page, false);
  const key = `assistant/${convId}/${Date.now()}_${cleanFileName(file.name)}`;
  await putObject(key, Buffer.from(await file.arrayBuffer()), type);
  const a = await prisma.assistantAttachment.create({ data: { conversationId: convId, fileName: file.name.slice(0, 200), contentType: type, sizeBytes: file.size, s3Key: key, uploadedById: user.id, uploadedByName: user.name } });
  return { conversationId: convId, attachment: { id: a.id, fileName: a.fileName, status: a.status, contentType: type } };
}

/** User confirmed: store the attachment on an order (order_documents, kind OTHER) – logged. */
export async function storeAttachment(user: AuthUser, input: Record<string, unknown>) {
  const a = await prisma.assistantAttachment.findUnique({ where: { id: Number(input.id) }, include: { conversation: true } });
  if (!a || a.conversation.userId !== user.id) throw new UserError('Attachment not found.');
  if (a.status !== 'ATTACHED') throw new UserError('This file was already stored or discarded.');
  if (input.confirm !== true) throw new UserError('Confirm that the file belongs to this record.');
  const po = str(input.poNumber, 100);
  const order = await prisma.order.findFirst({ where: { poNumber: { equals: po, mode: 'insensitive' } }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError(`No order with PO ${po}.`);
  const kind = ['PO', 'BOM', 'DRAWING', 'OTHER'].includes(String(input.kind)) ? String(input.kind) : 'OTHER';
  // Rule 244: a file named as an MC is an MC document of the order – the order's MCs before it.
  const mcRel = isMcText(a.fileName) ? await import('@/modules/orders/server/mcRelease') : null;
  const mcBefore = mcRel ? await mcRel.mcSnapshot(order.id) : null;
  const out = await prisma.$transaction(async (tx) => {
    const doc = await tx.orderDocument.create({ data: { orderId: order.id, kind, fileName: a.fileName, s3Key: a.s3Key, mimeType: a.contentType, sizeBytes: a.sizeBytes, source: 'UPLOAD', uploadedByName: user.name } });
    await tx.assistantAttachment.update({ where: { id: a.id }, data: { status: 'STORED', recordTable: 'orders', recordId: order.id, recordDocId: doc.id, confirmedByName: user.name, confirmedAt: new Date() } });
    await editLog(tx, user, 'order_documents', doc.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ orderId: order.id, kind, fileName: a.fileName, from: `assistant_attachments #${a.id}` }));
    return { stored: true, orderId: order.id, poNumber: order.poNumber, documentId: doc.id };
  });
  mcRel?.mcArrivedLater(order.id, mcBefore, user.name, 'MC document stored on the order');
  // Rule 242: a drawing / BOM stored on the order is read on arrival.
  if (kind === 'BOM' || kind === 'DRAWING') readOnArrival({ kind: 'ORDER_DOCUMENT', documentId: out.documentId, why: `${kind.toLowerCase()} ${a.fileName} stored from the assistant by ${user.name}` });
  return out;
}

export async function discardAttachment(user: AuthUser, id: unknown) {
  const a = await prisma.assistantAttachment.findUnique({ where: { id: Number(id) }, include: { conversation: true } });
  if (!a || a.conversation.userId !== user.id) throw new UserError('Attachment not found.');
  if (a.status !== 'ATTACHED') return { ok: true };
  await prisma.assistantAttachment.update({ where: { id: a.id }, data: { status: 'DISCARDED' } });
  return { ok: true };
}

// ---- @record suggestions while typing

export async function mentionSuggestions(user: AuthUser, input: Record<string, unknown>) {
  const ctx = await contextFor(user);
  const k = typeof input.kind === 'string' && (MENTION_KINDS as readonly string[]).includes(input.kind) ? (input.kind as MentionKind) : null;
  return suggestMentions(k, str(input.term, 60), ctx);
}
