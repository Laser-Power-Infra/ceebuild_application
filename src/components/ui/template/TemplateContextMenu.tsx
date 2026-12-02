'use client';

import { useEffect, useState } from 'react';
import { askAssistant, toggleSpeak } from '@/components/SpeakAsk';
import { cleanText } from '@/lib/ai/askAbout';
import { CONTEXT_MENU_ITEMS, copyWithSource, explainPrompt } from '@/lib/ui/template';

const TARGETS = '[data-speak], td, th, tbody tr, h1, h2, h3, h4, li, section, button, a, span, div';

/** Selected text inside the element, else its visible text (without speak / help UI). */
function textOf(el: HTMLElement): string {
  const sel = window.getSelection();
  const s = sel?.toString().trim();
  if (s && sel?.anchorNode && el.contains(sel.anchorNode)) return cleanText(s, 3000);
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-speakask-ui], script, style, svg, [aria-hidden="true"]').forEach((n) => n.remove());
  return cleanText(clone.innerText || clone.textContent || '', 3000);
}

/**
 * Right-click menu on every page (common_ui.every_page, Puja's UI templates rev 1):
 * Read aloud / Ask about this / Explain this figure / Copy with source. Inside inputs, or with Shift held,
 * the browser's own menu stays. Money is scrubbed for roles without money.view (askAssistant).
 */
export function TemplateContextMenu({ money }: { money: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const [done, setDone] = useState('');

  useEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const on = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.shiftKey || !t || t.closest('input, textarea, select, [contenteditable="true"], [data-no-menu]')) return;
      const el = t.closest(TARGETS) as HTMLElement | null;
      if (!el || !main.contains(el)) return;
      const text = textOf(el);
      if (!text) return;
      e.preventDefault();
      setDone('');
      setMenu({ x: Math.min(e.clientX, window.innerWidth - 210), y: Math.min(e.clientY, window.innerHeight - 170), text });
    };
    const close = () => setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    main.addEventListener('contextmenu', on);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      main.removeEventListener('contextmenu', on);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  if (!menu) return null;
  const run = async (item: (typeof CONTEXT_MENU_ITEMS)[number]) => {
    if (item === 'Read aloud') toggleSpeak('ctx-menu', menu.text);
    else if (item === 'Ask about this') askAssistant(menu.text, money);
    else if (item === 'Explain this figure') askAssistant(explainPrompt(menu.text), money);
    else {
      try {
        await navigator.clipboard.writeText(copyWithSource(menu.text, { title: document.title, url: window.location.href, at: new Date() }));
        setDone('Copied');
        setTimeout(() => setMenu(null), 700);
        return;
      } catch {
        setDone('Copy blocked by the browser');
        return;
      }
    }
    setMenu(null);
  };
  return (
    <>
      <div className="fixed inset-0 z-[60]" onMouseDown={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
      <ul role="menu" data-speakask-ui className="fixed z-[61] w-52 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-lg" style={{ top: menu.y, left: menu.x }}>
        {CONTEXT_MENU_ITEMS.map((i) => (
          <li key={i}>
            <button type="button" role="menuitem" onClick={() => void run(i)} className="w-full px-3 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100">
              {i}
            </button>
          </li>
        ))}
        {done && <li className="px-3 py-1 text-[11px] text-emerald-700">{done}</li>}
      </ul>
    </>
  );
}
