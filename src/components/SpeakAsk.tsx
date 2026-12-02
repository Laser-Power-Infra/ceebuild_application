'use client';

import { useEffect, useRef, useState } from 'react';
import { HelpCircle, Square, Volume2 } from 'lucide-react';
import { cleanText, scrubMoney, speakable } from '@/lib/ai/askAbout';

/**
 * Read aloud + "Ask about this" on every screen element (Puja 01-12-2026, design reference rev 4).
 *
 *  - <SpeakAskLayer> (mounted once in OpsShell): hovering / focusing a heading, panel, table row, tab or
 *    any element with `data-speak` shows a small toolbar (speaker, ask) next to it – no page needs editing.
 *  - <SpeakAskButtons> for a fixed place (panel / card headers): same two buttons for given text.
 * Reading uses the browser's speechSynthesis (EN / HI / BN, click again to stop).
 * "Ask about this" (02-12-2026, spec 7D) opens the Ask Ceebuild side panel with the element's visible
 * text (or the text selected inside it) as selection context – askAssistant(); guided mode maps it to
 * the role's quick questions, AI mode (Admin with the toggle on) answers it. Money is scrubbed for roles
 * without money.view before it leaves the page (and again on the server).
 */

const TARGETS = 'h1, h2, h3, h4, [data-speak], tbody tr, [role="tab"], li, section, [class*="rounded-xl"][class*="border"]';
const STORE_OFF = 'ceebuild.speakAsk.off';
export const ASK_EVENT = 'ceebuild:ask';
export type AskDetail = { text: string; page: string; title: string };

let speakingId: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** BCP-47 voice language for the app's EN / HI / BN choice. */
export const speechLang = (lang: string) => (lang === 'hi' ? 'hi-IN' : lang === 'bn' ? 'bn-IN' : 'en-IN');

/** Read `text` aloud (default en-IN); calling again with the same id stops it. */
export function toggleSpeak(id: string, text: string, lang = 'en-IN', rate = 0.95) {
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
  const voice = synth.getVoices().find((v) => v.lang.replace('_', '-') === lang) ?? synth.getVoices().find((v) => v.lang.startsWith(base)) ?? synth.getVoices().find((v) => v.lang.startsWith('en'));
  if (voice) u.voice = voice;
  u.rate = rate;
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

/** Open the Ask Ceebuild panel with `text` as selection context (the panel listens for ASK_EVENT). */
export function askAssistant(text: string, money: boolean) {
  if (typeof window === 'undefined') return;
  const t = cleanText(text, 3000);
  const detail: AskDetail = { text: money ? t : scrubMoney(t), page: window.location.pathname + window.location.search, title: document.title };
  window.dispatchEvent(new CustomEvent<AskDetail>(ASK_EVENT, { detail }));
}

export function SpeakButton({ id, text, className = '', lang = 'en-IN' }: { id: string; text: string | (() => string); className?: string; lang?: string }) {
  const on = useSpeaking(id);
  return (
    <button
      type="button"
      data-speakask-ui
      onClick={(e) => {
        e.stopPropagation();
        toggleSpeak(id, typeof text === 'function' ? text() : text, lang);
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
  return (
    <span className="inline-flex items-center" data-speakask-ui>
      <SpeakButton id={id} text={getText} />
      <button
        type="button"
        title="Ask assistant about this"
        aria-label="Ask assistant about this"
        onClick={() => askAssistant(getText(), money)}
        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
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

/** Text the user selected inside `el`, else the element's visible text. */
function selectedOrElementText(el: HTMLElement): string {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  const s = sel?.toString().trim();
  if (s && sel?.anchorNode && el.contains(sel.anchorNode)) return cleanText(s, 3000);
  return elementText(el);
}

/** One floating toolbar for the whole page: appears next to the hovered / focused element. */
export function SpeakAskLayer({ money }: { money: boolean }) {
  const [off, setOff] = useState(false);
  const [target, setTarget] = useState<{ el: HTMLElement; top: number; left: number } | null>(null);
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
          <SpeakButton id="layer" text={() => selectedOrElementText(target.el)} />
          <button
            type="button"
            title="Ask assistant about this"
            aria-label="Ask assistant about this"
            onClick={() => askAssistant(selectedOrElementText(target.el), money)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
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
