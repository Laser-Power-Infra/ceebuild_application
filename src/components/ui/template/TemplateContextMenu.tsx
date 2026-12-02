'use client';

import { useEffect, useRef, useState } from 'react';
import { askAssistant, toggleSpeak } from '@/components/SpeakAsk';
import { cleanText } from '@/lib/ai/askAbout';
import { copyWithSource, explainPrompt } from '@/lib/ui/template';
import { LONG_PRESS_MS, menuItemsFor, movedTooFar, pageTextOf, type MenuItem } from '@/lib/ui/contextMenu';

const TARGETS = '[data-speak], td, th, tbody tr, h1, h2, h3, h4, li, section, button, a, span, div';
const SKIP = 'input, textarea, select, [contenteditable="true"], [data-no-menu]';

/** Selected text inside the element, else its visible text (without speak / help UI). */
function textOf(el: HTMLElement): { text: string; selected: boolean } {
  const sel = window.getSelection();
  const s = sel?.toString().trim();
  if (s && sel?.anchorNode && el.contains(sel.anchorNode)) return { text: cleanText(s, 3000), selected: true };
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-speakask-ui], script, style, svg, [aria-hidden="true"]').forEach((n) => n.remove());
  return { text: cleanText(clone.innerText || clone.textContent || '', 3000), selected: false };
}

function pageText(): string {
  const main = document.querySelector('main') as HTMLElement | null;
  return pageTextOf(main?.innerText ?? '');
}

type Menu = { x: number; y: number; text: string; items: MenuItem[] };

/**
 * Right-click menu on every page (common_ui.every_page, Puja's UI templates rev 1; Ask Ceebuild rev 4):
 * Read aloud / Ask about this / Explain this figure / Copy with source, and with nothing selected also
 * Read this page / Ask about this page. On phones / tablets a long-press opens the same menu. Inside
 * inputs, or with Shift held, the browser's own menu stays. Money is scrubbed for roles without money.view.
 */
export function TemplateContextMenu({ money }: { money: boolean }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [done, setDone] = useState('');
  const openRef = useRef(false);
  openRef.current = !!menu;

  useEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const build = (t: HTMLElement | null, x: number, y: number): Menu | null => {
      if (!t || t.closest(SKIP)) return null;
      const el = t.closest(TARGETS) as HTMLElement | null;
      const got = el && main.contains(el) ? textOf(el) : { text: '', selected: false };
      const items = menuItemsFor({ hasSelection: got.selected, hasElementText: !!got.text });
      if (!items.length) return null;
      return { x: Math.min(x, window.innerWidth - 210), y: Math.min(y, window.innerHeight - 40 - items.length * 28), text: got.text, items };
    };
    const on = (e: MouseEvent) => {
      if (e.shiftKey) return;
      const m = build(e.target as HTMLElement | null, e.clientX, e.clientY);
      if (!m) return;
      e.preventDefault();
      setDone('');
      setMenu(m);
    };

    // Long-press (touch): hold without moving -> same menu; the click that follows is swallowed.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let start: { x: number; y: number } | null = null;
    let fired = false;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return cancel();
      const tch = e.touches[0];
      const target = e.target as HTMLElement | null;
      start = { x: tch.clientX, y: tch.clientY };
      fired = false;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        if (openRef.current) return; // the browser's own contextmenu (Android) already opened it
        const m = build(target, start!.x, start!.y);
        if (!m) return;
        fired = true;
        window.getSelection()?.removeAllRanges();
        setDone('');
        setMenu(m);
      }, LONG_PRESS_MS);
    };
    const touchMove = (e: TouchEvent) => {
      const tch = e.touches[0];
      if (start && tch && movedTooFar(start, { x: tch.clientX, y: tch.clientY })) cancel();
    };
    const touchEnd = (e: TouchEvent) => {
      cancel();
      if (fired) e.preventDefault();
    };
    const swallowClick = (e: MouseEvent) => {
      if (fired) {
        e.preventDefault();
        e.stopPropagation();
        fired = false;
      }
    };

    const close = () => setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    main.addEventListener('contextmenu', on);
    main.addEventListener('touchstart', touchStart, { passive: true });
    main.addEventListener('touchmove', touchMove, { passive: true });
    main.addEventListener('touchend', touchEnd);
    main.addEventListener('touchcancel', cancel);
    main.addEventListener('click', swallowClick, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', esc);
    return () => {
      cancel();
      main.removeEventListener('contextmenu', on);
      main.removeEventListener('touchstart', touchStart);
      main.removeEventListener('touchmove', touchMove);
      main.removeEventListener('touchend', touchEnd);
      main.removeEventListener('touchcancel', cancel);
      main.removeEventListener('click', swallowClick, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  if (!menu) return null;
  const run = async (item: MenuItem) => {
    if (item === 'Read aloud') toggleSpeak('ctx-menu', menu.text);
    else if (item === 'Ask about this') askAssistant(menu.text, money);
    else if (item === 'Explain this figure') askAssistant(explainPrompt(menu.text), money);
    else if (item === 'Read this page') toggleSpeak('page', pageText());
    else if (item === 'Ask about this page') askAssistant(pageText(), money);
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
      <div className="fixed inset-0 z-[60]" onMouseDown={() => setMenu(null)} onTouchStart={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
      <ul role="menu" data-speakask-ui className="fixed z-[61] w-52 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-lg" style={{ top: Math.max(4, menu.y), left: Math.max(4, menu.x) }}>
        {menu.items.map((i, n) => (
          <li key={i} className={n > 0 && i === 'Read this page' && menu.items.length > 2 ? 'border-t border-slate-100' : undefined}>
            <button type="button" role="menuitem" onClick={() => void run(i)} className="w-full px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-100 sm:py-1.5">
              {i}
            </button>
          </li>
        ))}
        {done && <li className="px-3 py-1 text-[11px] text-emerald-700">{done}</li>}
      </ul>
    </>
  );
}
