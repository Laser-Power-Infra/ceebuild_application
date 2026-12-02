import { CONTEXT_MENU_ITEMS } from './template';

/**
 * Right-click / long-press menu items (common_ui.every_page + Ask Ceebuild rev 4): the element items, and
 * with nothing selected also "Read this page / Ask about this page". Pure (tested).
 */
export const PAGE_MENU_ITEMS = ['Read this page', 'Ask about this page'] as const;
export type MenuItem = (typeof CONTEXT_MENU_ITEMS)[number] | (typeof PAGE_MENU_ITEMS)[number];

export function menuItemsFor(opts: { hasSelection: boolean; hasElementText: boolean }): MenuItem[] {
  const out: MenuItem[] = opts.hasElementText ? [...CONTEXT_MENU_ITEMS] : [];
  if (!opts.hasSelection) out.push(...PAGE_MENU_ITEMS);
  return out;
}

/** Long-press on touch screens: hold this long without moving more than LONG_PRESS_MOVE_PX opens the menu. */
export const LONG_PRESS_MS = 550;
export const LONG_PRESS_MOVE_PX = 10;

export function movedTooFar(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) > LONG_PRESS_MOVE_PX;
}

/** Visible text of the page's main area for "Read this page / Ask about this page" (max chars). */
export function pageTextOf(raw: string, max = 3000): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max);
}
