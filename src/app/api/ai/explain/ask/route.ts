import { NextResponse } from 'next/server';
import { getGroqApiKey } from '@/lib/groqHelper';
import { requireUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { buildAskPrompt } from '@/lib/ai/askAbout';

/**
 * "Ask about this" on any screen element (Puja 01-12-2026, design reference rev 4): explains the
 * element's visible text in plain words. Part of the AI explain route (same Groq models as
 * /api/ai/explain). Any signed-in role; money is scrubbed for roles without money.view.
 * Nothing is stored. Kept small: one short answer, max 30 questions per user per hour.
 */
const MODELS = ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'groq/compound-mini'];
const PER_HOUR = 30;
const used = new Map<number, number[]>();

export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.error) return auth.error;
  const user = auth.user;

  const now = Date.now();
  const recent = (used.get(user.id) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_HOUR) return NextResponse.json({ error: 'Too many questions this hour – try again later.' }, { status: 429 });

  let body: { text?: unknown; page?: unknown; title?: unknown; question?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text.trim()) return NextResponse.json({ error: 'Nothing to explain' }, { status: 400 });

  const apiKey = getGroqApiKey();
  if (!apiKey) return NextResponse.json({ error: 'AI is not configured on the server (GROQ_API_KEY).' }, { status: 503 });

  const { system, user: prompt } = buildAskPrompt({
    text,
    page: typeof body.page === 'string' ? body.page : '',
    title: typeof body.title === 'string' ? body.title : '',
    question: typeof body.question === 'string' ? body.question : '',
    money: can(user.role, 'money.view'),
  });
  recent.push(now);
  used.set(user.id, recent);

  let lastError = '';
  for (const model of MODELS) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 350,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        lastError = `${res.status}`;
        continue;
      }
      const data = await res.json();
      const answer = String(data.choices?.[0]?.message?.content ?? '').trim();
      if (answer) return NextResponse.json({ answer });
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  console.warn('[ai/explain/ask] no answer:', lastError);
  return NextResponse.json({ error: 'The AI did not answer – try again in a minute.' }, { status: 502 });
}
