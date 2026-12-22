'use client';

import { useMemo, useState } from 'react';

/**
 * Stage entry › Add entry (Puja 22-12-2026 "entry krte waqt first selection m only section do … ya fir bar jisko cut
 * kia wo do"): the first select lists only the sections (with how many lines are ready) and the bar cards that were
 * cut; the second lists only that section's / that bar's lines. The line value posted is unchanged (`line`), so the
 * server action stays the same.
 */
export function SectionLinePicker({
  options,
  fieldClass,
  t,
}: {
  options: { value: string; label: string; section: string; bar: string | null }[];
  fieldClass: string;
  t: { first: string; pickFirst: string; sections: string; bars: string; line: string; pickLine: string; firstFirst: string };
}) {
  const count = (pick: (o: (typeof options)[number]) => string | null) => {
    const m = new Map<string, number>();
    for (const o of options) {
      const k = pick(o);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  };
  const sections = useMemo(() => count((o) => o.section), [options]); // eslint-disable-line react-hooks/exhaustive-deps
  const bars = useMemo(() => count((o) => o.bar), [options]); // eslint-disable-line react-hooks/exhaustive-deps
  const [first, setFirst] = useState(sections.length === 1 && !bars.length ? `S:${sections[0][0]}` : '');
  const [line, setLine] = useState('');
  const lines = options.filter((o) => (first.startsWith('S:') ? o.section === first.slice(2) : first.startsWith('B:') ? o.bar === first.slice(2) : false));
  return (
    <>
      <label className="text-sm">
        {t.first}
        <select required value={first} onChange={(e) => { setFirst(e.target.value); setLine(''); }} className={`${fieldClass} w-full`}>
          <option value="" disabled>{t.pickFirst}</option>
          <optgroup label={t.sections}>
            {sections.map(([s, n]) => <option key={`S:${s}`} value={`S:${s}`}>{s} ({n})</option>)}
          </optgroup>
          {bars.length > 0 && (
            <optgroup label={t.bars}>
              {bars.map(([b, n]) => <option key={`B:${b}`} value={`B:${b}`}>{b} ({n})</option>)}
            </optgroup>
          )}
        </select>
      </label>
      <label className="text-sm">
        {t.line}
        <select name="line" required value={line} onChange={(e) => setLine(e.target.value)} disabled={!first} className={`${fieldClass} w-full`}>
          <option value="" disabled>{first ? t.pickLine : t.firstFirst}</option>
          {lines.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
    </>
  );
}
