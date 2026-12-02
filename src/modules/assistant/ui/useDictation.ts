'use client';

import { useRef, useState } from 'react';
import { speechLang } from '@/components/SpeakAsk';

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null; start: () => void; stop: () => void };

function speechRecognition(): SpeechRec | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return C ? new C() : null;
}

/** Hook: dictate into a text setter (browser speech-to-text, free, no API). */
export function useDictation(lang: string, onText: (t: string) => void) {
  const [on, setOn] = useState(false);
  const rec = useRef<SpeechRec | null>(null);
  const supported = typeof window !== 'undefined' && !!((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition);
  const toggle = () => {
    if (on) {
      rec.current?.stop();
      return;
    }
    const r = speechRecognition();
    if (!r) return;
    r.lang = speechLang(lang);
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      const t = Array.from(e.results)
        .map((x) => x[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (t) onText(t);
    };
    r.onend = r.onerror = () => setOn(false);
    rec.current = r;
    setOn(true);
    r.start();
  };
  return { on, toggle, supported };
}

