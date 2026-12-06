/**
 * Tally item name -> app section, rule part (Puja 06-12-2026, Fix screen "b. Not mapped"). Pure.
 * Rule match first: the section read from the item name (size + family) when it is in the section master; else the
 * same family with the nearest size. The AI is asked only when the rules find nothing (see modules/fix/server).
 * itemKey = the normalised name: a mapping saved for one name applies to every name with the same key.
 */
import { cleanItem, sectionFromItem } from '@/lib/stores/tallyIncoming';
import { sectionSig } from '@/lib/finance/reconcile';

export const itemKey = (s: string | null | undefined) => cleanItem(String(s ?? '')).replace(/[^A-Z0-9]/g, '');

export interface SectionOpt {
  sectionKey: string;
  label: string;
}

export function ruleSectionMatch(itemName: string, sections: SectionOpt[]): { sectionKey: string; how: string }[] {
  const out: { sectionKey: string; how: string }[] = [];
  const keys = new Set(sections.map((s) => s.sectionKey));
  const direct = sectionFromItem(itemName);
  if (direct && keys.has(direct)) out.push({ sectionKey: direct, how: 'size read from the item name' });
  const sig = sectionSig(cleanItem(itemName));
  if (sig.family && sig.dims.length) {
    const near = sections
      .map((s) => ({ s, g: sectionSig(s.sectionKey) }))
      .filter((x) => x.g.family === sig.family && x.g.dims.length && x.s.sectionKey !== direct)
      .map((x) => ({ s: x.s, d: dist(sig.dims, x.g.dims) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    for (const n of near) out.push({ sectionKey: n.s.sectionKey, how: n.d === 0 ? 'same family and size' : 'same family, nearest size' });
  }
  return out;
}

function dist(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  let d = 0;
  for (let i = 0; i < n; i++) d += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return d;
}
