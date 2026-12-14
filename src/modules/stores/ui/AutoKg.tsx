'use client';
import { useEffect } from 'react';

/**
 * Manual RM inward (user 14-12-2026): each row's kg = section kg/m × length × bars, filled automatically; a kg typed by
 * hand is kept (the row stops auto-filling until its kg box is emptied).
 */
export function AutoKg({ formId, kgPerM, rows }: { formId: string; kgPerM: Record<string, number>; rows: number }) {
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const val = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value?.trim() ?? '';
    const norm = (s: string) => s.toUpperCase().replace(/\s+/g, '');
    const kgm = (s: string) => kgPerM[s] ?? kgPerM[norm(s)] ?? null;
    const fill = () => {
      for (let n = 0; n < rows; n++) {
        const box = form.elements.namedItem(`kg_${n}`) as HTMLInputElement | null;
        if (!box || box.dataset.typed === '1') continue;
        const k = kgm(val(`sec_${n}`) || val('sectionKey'));
        const len = Number(val(`len_${n}`));
        const pcs = Number(val(`pcs_${n}`));
        box.value = k && len > 0 && pcs > 0 ? String(Math.round(k * (len / 1000) * pcs * 1000) / 1000) : '';
        box.placeholder = k ? `${k} kg/m` : '';
      }
    };
    const onInput = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t.name?.startsWith('kg_')) t.dataset.typed = t.value.trim() ? '1' : '';
      fill();
    };
    form.addEventListener('input', onInput);
    fill();
    return () => form.removeEventListener('input', onInput);
  }, [formId, kgPerM, rows]);
  return <p className="small muted" style={{ margin: 0 }}>Weight (kg) = section kg/m × length × bars – filled by itself; type over it to change.</p>;
}
