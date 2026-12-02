/**
 * "Read aloud" and "Ask about this" on every screen element (Puja 01-12-2026, design reference rev 4).
 * Pure helpers shared by the client layer (src/components/SpeakAsk.tsx) and the route
 * (src/app/api/ai/explain/ask/route.ts).
 */

export const ASK_MAX_TEXT = 3000;

/**
 * Money out of a text for roles without money.view: Rs / ₹ / INR amounts and "<money word>: <number>"
 * become "[hidden]". The screens already hide money from these roles; this is the second guard.
 */
export function scrubMoney(text: string): string {
  return text
    .replace(/(?:₹|\bRs\.?|\bINR)\s*-?[\d,]+(?:\.\d+)?(?:\s*(?:lakh|lac|cr|crore|k|L))?/gi, '[hidden]')
    .replace(/\b(?:-?[\d,]+(?:\.\d+)?)\s*(?:\/-|rupees?)/gi, '[hidden]')
    .replace(/\b(value|rate|price|amount|billed|collected|outstanding|profit|cost|overdue|receivable|payable)(\s*(?:\([^)]*\))?\s*[:=]?\s*)-?[\d,]+(?:\.\d+)?/gi, '$1$2[hidden]');
}

/** Visible text of an element, whitespace collapsed and clipped. */
export function cleanText(text: string, max = ASK_MAX_TEXT): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)} …` : t;
}

/** Text to read aloud: symbols spoken as words (en-IN voice). */
export function speakable(text: string): string {
  return cleanText(text, 4000)
    .replace(/₹\s*/g, 'rupees ')
    .replace(/\bRs\.?\s*/g, 'rupees ')
    .replace(/\bMT\b/g, 'metric tonnes')
    .replace(/\bkg\b/g, 'kilograms')
    .replace(/\s·\s/g, ', ')
    .replace(/–/g, ' to ');
}

export type AskInput = { text: string; page: string; title?: string; question?: string; money: boolean };

/** Prompt for the AI: explain one screen element of the Ceebuild app in plain words. */
export function buildAskPrompt(input: AskInput): { system: string; user: string } {
  const text = cleanText(input.money ? input.text : scrubMoney(input.text));
  const system = `You explain screens of the Ceebuild app (a steel structure fabrication and galvanising factory: enquiries, offers, orders, BOM, RM indent, cutting, production cards, stage inspection, galvanising, QA, inspection, DI, dispatch, billing).
Answer in plain, short English (at most 6 sentences or a short list): what the element shows, what the numbers / flags mean and what the user should do next.
Use only the text given. Do not invent figures. If something is not in the text, say so.${input.money ? '' : ' Never mention money, prices, rates or values: they are hidden for this user.'}`;
  const user = `Page: ${cleanText(input.title || '', 200)} (${cleanText(input.page, 200)})
Screen element text:
"""${text}"""
${input.question ? `Question: ${cleanText(input.question, 500)}` : 'Question: What is this and what should I do with it?'}`;
  return { system, user };
}
