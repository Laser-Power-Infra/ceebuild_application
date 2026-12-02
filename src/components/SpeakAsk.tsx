'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Loader2, MessageCircleQuestion, Square, Volume2, X } from 'lucide-react';
import { cleanText, scrubMoney, speakable } from '@/lib/ai/askAbout';

/**
 * Read aloud + "Ask about this" on every screen element (Puja 01-12-2026, design reference rev 4).
 *
 *  - <SpeakAskLayer> (mounted once in OpsShell): hovering / focusing a heading, panel, table row, tab or
 *    any element with `data-speak` shows a small toolbar (speaker, ask) next to it – no page needs editing.
 *  - <SpeakAskButtons> for a fixed place (panel / card headers): same two buttons for given text.
 * Reading uses the browser's speechSynthesis (en-IN, click again to stop). Asking sends the element's
 * visible text + page title to /api/ai/explain/ask; money is scrubbed when the role may not see it.
 */

const TARGETS = 'h1, h2, h3, h4, [data-speak], tbody tr, [role="tab"], li, section, [class*="rounded-xl"][class*="border"]';
const STORE_OFF = 'ceebuild.speakAsk.off';

let speakingId: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** Read `text` aloud (en-IN, or `lang` e.g. bn-IN / hi-IN for the lot test manual); calling again with the same id stops it. */
export function toggleSpeak(id: string, text: string, lang = 'en-IN') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  const same = speakingId === id;
  synth.cancel();
  speakingId = null;
  notify();
  if (same || !text.trim()) return;
  const u = new SpeechSynthesisUtterance(lang.startsWith('en') ? speakable(text) : text);
  u.lang = lang;
  const base = lang.slice(0, 2);
  const voice = synth.getVoices().find((v) => v.lang.replace('_', '-') === lang) ?? synth.getVoices().find((v) => v.lang.startsWith(base));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  u.onend = u.onerror = () => {
    if (speakingId === id) {
      speakingId = null;
      notify();
    }
  };
  speakingId = id;
  notify();
  synth.speak(u);
}

export function useSpeaking(id: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const f = () => setOn(speakingId === id);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, [id]);
  return on;
}

async function askAbout(text: string, money: boolean, question?: string): Promise<string> {
  const res = await fetch('/api/ai/explain/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: money ? cleanText(text) : scrubMoney(cleanText(text)), page: window.location.pathname, title: document.title, question }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('Sign in to ask the AI.');
  if (!res.ok) throw new Error(data.error || 'The AI did not answer.');
  return String(data.answer ?? '');
}

/** Popover with the AI's answer (and a follow-up question box). */
function AnswerPopover({ text, money, anchor, onClose }: { text: string; money: boolean; anchor: { top: number; left: number }; onClose: () => void }) {
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [q, setQ] = useState('');
  const ask = useCallback(
    async (question?: string) => {
      setBusy(true);
      setError('');
      try {
        setAnswer(await askAbout(text, money, question));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [text, money],
  );
  useEffect(() => {
    void ask();
  }, [ask]);
  const top = Math.min(anchor.top, window.innerHeight - 320);
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 376));
  return (
    <div
      role="dialog"
      aria-label="Ask about this"
      data-speakask-ui
      className="fixed z-[60] w-[min(360px,calc(100vw-16px))] rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 shadow-xl"
      style={{ top: Math.max(8, top), left }}
    >
      <div className="mb-1 flex items-center gap-2">
        <MessageCircleQuestion className="h-4 w-4 text-blue-600" />
        <b className="flex-1">Ask about this</b>
        {answer && (
          <SpeakButton id="answer" text={answer} />
        )}
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-slate-100">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="mb-2 line-clamp-2 text-[11px] text-slate-500" title={cleanText(text, 500)}>
        {cleanText(text, 160)}
      </p>
      {busy ? (
        <p className="flex items-center gap-1 text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking…
        </p>
      ) : error ? (
        <p className="text-rose-700">{error}</p>
      ) : (
        <p className="max-h-60 overflow-auto whitespace-pre-wrap">{answer}</p>
      )}
      <form
        className="mt-2 flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask(q.trim());
        }}
      >
        <input className="flex-1 rounded-md border border-slate-300 px-2 py-1" placeholder="Ask a follow-up question" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" disabled={busy || !q.trim()} className="rounded-md bg-blue-600 px-2 py-1 font-semibold text-white disabled:opacity-50">
          Ask
        </button>
      </form>
    </div>
  );
}

function SpeakButton({ id, text, className = '' }: { id: string; text: string | (() => string); className?: string }) {
  const on = useSpeaking(id);
  return (
    <button
      type="button"
      data-speakask-ui
      onClick={(e) => {
        e.stopPropagation();
        toggleSpeak(id, typeof text === 'function' ? text() : text);
      }}
      title={on ? 'Stop reading' : 'Read aloud'}
      aria-label={on ? 'Stop reading' : 'Read aloud'}
      aria-pressed={on}
      className={`rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 ${on ? 'text-blue-600' : ''} ${className}`}
    >
      {on ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Speaker + "Ask about this" for a fixed place (panel / card headers). `getText` returns the visible text. */
export function SpeakAskButtons({ id, getText, money }: { id: string; getText: () => string; money: boolean }) {
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const [text, setText] = useState('');
  return (
    <span className="inline-flex items-center" data-speakask-ui>
      <SpeakButton id={id} text={getText} />
      <button
        type="button"
        title="Ask about this"
        aria-label="Ask about this"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setText(getText());
          setAnchor({ top: r.bottom + 4, left: r.left - 300 });
        }}
        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {anchor && <AnswerPopover text={text} money={money} anchor={anchor} onClose={() => setAnchor(null)} />}
    </span>
  );
}

/** Visible text of an element without the speak / ask UI itself. */
function elementText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-speakask-ui], script, style, svg, [aria-hidden="true"]').forEach((n) => n.remove());
  const inputs = Array.from(el.querySelectorAll('input, select, textarea')) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
  const values = inputs.map((i) => (i instanceof HTMLSelectElement ? i.selectedOptions[0]?.text : i.type === 'password' ? '' : i.value)).filter(Boolean);
  return cleanText(`${clone.innerText || clone.textContent || ''} ${values.join(' ')}`, 4000);
}

/** One floating toolbar for the whole page: appears next to the hovered / focused element. */
export function SpeakAskLayer({ money }: { money: boolean }) {
  const [off, setOff] = useState(false);
  const [target, setTarget] = useState<{ el: HTMLElement; top: number; left: number } | null>(null);
  const [ask, setAsk] = useState<{ text: string; top: number; left: number } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      setOff(localStorage.getItem(STORE_OFF) === '1');
    } catch {
      /* storage blocked */
    }
  }, []);

  useEffect(() => {
    if (off) return;
    const main = document.querySelector('main');
    if (!main) return;
    const pick = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.closest('[data-speakask-ui]')) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        return;
      }
      const el = t.closest(TARGETS) as HTMLElement | null;
      if (!el || !main.contains(el) || el.closest('[data-speak-off]')) return;
      if (!elementText(el)) return;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      const r = el.getBoundingClientRect();
      setTarget({ el, top: Math.max(4, r.top + 2), left: Math.min(window.innerWidth - 64, r.right - 60) });
    };
    const leave = () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setTarget(null), 900);
    };
    const onScroll = () => setTarget(null);
    main.addEventListener('mouseover', pick);
    main.addEventListener('focusin', pick);
    main.addEventListener('mouseleave', leave);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      main.removeEventListener('mouseover', pick);
      main.removeEventListener('focusin', pick);
      main.removeEventListener('mouseleave', leave);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [off]);

  const setOffStored = (v: boolean) => {
    setOff(v);
    setTarget(null);
    if (v && typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    try {
      localStorage.setItem(STORE_OFF, v ? '1' : '0');
    } catch {
      /* storage blocked */
    }
  };

  return (
    <>
      {!off && target && (
        <div
          data-speakask-ui
          className="fixed z-50 flex items-center rounded-md border border-slate-200 bg-white/95 shadow-sm"
          style={{ top: target.top, left: target.left }}
          onMouseEnter={() => hideTimer.current && clearTimeout(hideTimer.current)}
        >
          <SpeakButton id="layer" text={() => elementText(target.el)} />
          <button
            type="button"
            title="Ask about this"
            aria-label="Ask about this"
            onClick={() => setAsk({ text: elementText(target.el), top: target.top + 28, left: target.left - 300 })}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {ask && <AnswerPopover text={ask.text} money={money} anchor={ask} onClose={() => setAsk(null)} />}
      <button
        type="button"
        data-speakask-ui
        onClick={() => setOffStored(!off)}
        title={off ? 'Turn on read aloud / ask about this' : 'Turn off read aloud / ask about this'}
        aria-pressed={!off}
        className="fixed bottom-3 right-3 z-40 hidden rounded-full border border-slate-200 bg-white p-2 text-slate-500 shadow hover:text-slate-900 lg:block print:hidden"
      >
        {off ? <Volume2 className="h-4 w-4 opacity-40" /> : <Volume2 className="h-4 w-4 text-blue-600" />}
      </button>
    </>
  );
}
