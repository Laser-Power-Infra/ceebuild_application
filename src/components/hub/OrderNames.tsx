'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { nameWorksOrders, type OrderNames as Names } from '@/lib/orders/orderNames';

/**
 * Office logins read "Project · PO no." where a screen says WO-<id> (16-12-2026). One layer over every page (like
 * TableSort / TableSearch) instead of a role check at each place; mounted by OpsShell for office logins only.
 * - Only the text shown changes. An <option> whose value is its text is left alone (its value would change with it).
 * - Print-outs go to the factory: WO-<id> is put back while printing (rule 241).
 * - The rule book (/rules) explains WO-<id> itself and is left as written.
 * - A part of the page React has not hydrated yet is left until it has (else the hydration would not match).
 */
const SKIP = 'script,style,textarea,[contenteditable="true"],option:not([value])';
const hydrated = (el: Element) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'));

export function OrderNames({ names }: { names: Names }) {
  const ruleBook = usePathname()?.startsWith('/rules') ?? false;
  useEffect(() => {
    if (ruleBook) return;
    /** Text node -> what React wrote and what is shown instead. */
    const done = new WeakMap<Text, { own: string; shown: string }>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retries = 0;
    let printing = false;

    const textsIn = (root: Node): Text[] => {
      if (root instanceof Text) return [root];
      const out: Text[] = [];
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) out.push(w.currentNode as Text);
      return out;
    };
    const apply = (root: Node) => {
      if (printing) return;
      for (const t of textsIn(root)) {
        const own = t.data;
        if (!own.includes('WO-') || done.get(t)?.shown === own) continue;
        const el = t.parentElement;
        if (!el || el.closest(SKIP)) continue;
        const shown = nameWorksOrders(own, names);
        if (shown === own) continue;
        if (!hydrated(el)) {
          // Text outside React (a small DOM helper) never hydrates: stop after ~10 s.
          if (retries < 40) timer ??= setTimeout(() => { timer = null; retries += 1; apply(document.body); }, 250);
          continue;
        }
        done.set(t, { own, shown });
        t.data = shown;
      }
    };

    const before = () => {
      printing = true;
      for (const t of textsIn(document.body)) {
        const d = done.get(t);
        if (d && t.data === d.shown) {
          t.data = d.own;
          done.delete(t);
        }
      }
    };
    const after = () => {
      printing = false;
      apply(document.body);
    };

    const mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') apply(m.target);
        else m.addedNodes.forEach(apply);
      }
    });
    apply(document.body);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      mo.disconnect();
      if (timer) clearTimeout(timer);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      before();
    };
  }, [names, ruleBook]);
  return null;
}
