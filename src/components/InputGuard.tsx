'use client';

import { useEffect } from 'react';

/**
 * App-wide input fixes (user 09-12-2026: entries sometimes glitch / numbers change by themselves):
 * the mouse wheel over a focused number box no longer changes its value – the page scrolls instead.
 */
export default function InputGuard() {
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = e.target as HTMLInputElement | null;
      if (el?.tagName === 'INPUT' && el.type === 'number' && document.activeElement === el) el.blur();
    };
    document.addEventListener('wheel', onWheel, { passive: true, capture: true });
    return () => document.removeEventListener('wheel', onWheel, { capture: true });
  }, []);
  return null;
}
