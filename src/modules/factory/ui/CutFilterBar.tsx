'use client';

import type { CutFilter } from '@/lib/factory/cutFilter';

/**
 * Section + cut-length filter (Puja 10-12-2026) – Stage entry › Cutting first, then every cutting list (production
 * plan, the order's Production tab, Today on the floor). URL params fsec / flen everywhere. The filtering itself is done
 * in memory by the list (src/lib/factory/cutFilter.ts) – this is only the form.
 *
 * Two ways:
 * - GET form (server lists): submits itself on change to `action` with the `hidden` values kept (default: Stage entry,
 *   home=production + stage); a new section clears the length (its lengths differ).
 * - `onPick` (client lists with their own state): the selects call it, nothing is submitted; Clear calls it too.
 */
const EN = { section: 'Section', length: 'Cut length (mm)', all: 'All', show: 'Show', clear: 'Clear' };

export function CutFilterBar({
  stage,
  action = '/receive',
  hidden,
  sections,
  lengths,
  sec,
  len,
  count,
  clearHref,
  showLength = true,
  onPick,
  fieldClass = 'h-9 rounded border border-slate-300 bg-white px-2 text-xs',
  btnClass = 'h-9 rounded bg-slate-100 px-3 text-xs font-semibold',
  textClass,
  t = EN,
}: {
  /** Stage entry: the stage key kept with home=production (when `hidden` is not given). */
  stage?: string;
  /** GET form target (default Stage entry). */
  action?: string;
  /** Values kept on the GET form besides fsec / flen (blank values are left out). */
  hidden?: Record<string, string | null | undefined>;
  sections: { key: string; label: string }[];
  lengths: number[];
  sec: string | null;
  len: number | null;
  /** "N of M lines · n of m bar cards" (already translated). */
  count: string;
  /** GET form: the page without the filter. */
  clearHref?: string;
  /** false = a list without cut lengths (section only). */
  showLength?: boolean;
  /** Client list: called with the new filter instead of submitting. */
  onPick?: (f: CutFilter) => void;
  fieldClass?: string;
  btnClass?: string;
  /** Class of the labels / count / Clear (default: the hub's small text; Tailwind screens pass text-xs). */
  textClass?: string;
  t?: { section: string; length: string; all: string; show: string; clear: string };
}) {
  const small = textClass ?? 'small';
  const on = !!sec || len != null;
  const lengthSelect = showLength ? (
    <label className={textClass ?? 'text-sm'}>
      {t.length}
      <br />
      {onPick ? (
        <select name="flen" value={len ?? ''} className={fieldClass} onChange={(e) => onPick({ sec, len: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{t.all}</option>
          {lengths.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      ) : (
        <select name="flen" defaultValue={len ?? ''} className={fieldClass} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          <option value="">{t.all}</option>
          {lengths.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      )}
    </label>
  ) : null;

  if (onPick)
    return (
      <div className="flex flex-wrap items-end gap-2" style={{ marginBottom: 10 }} role="search" aria-label="Cutting filter">
        <label className={textClass ?? 'text-sm'}>
          {t.section}
          <br />
          <select name="fsec" value={sec ?? ''} className={fieldClass} onChange={(e) => onPick({ sec: e.target.value || null, len: null })}>
            <option value="">{t.all}</option>
            {sections.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {lengthSelect}
        <span className={small}>{count}</span>
        {on ? (
          <button type="button" className={textClass ? `${textClass} text-blue-700 underline` : 'lnk small'} onClick={() => onPick({ sec: null, len: null })}>
            {t.clear}
          </button>
        ) : null}
      </div>
    );

  const keep = hidden ?? { home: 'production', stage };
  return (
    <form key={`${sec ?? ''}|${len ?? ''}`} action={action} method="get" className="flex flex-wrap items-end gap-2" style={{ marginBottom: 10 }}>
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className={textClass ?? 'text-sm'}>
        {t.section}
        <br />
        <select
          name="fsec"
          defaultValue={sec ?? ''}
          className={fieldClass}
          onChange={(e) => {
            const f = e.currentTarget.form;
            const l = f?.elements.namedItem('flen');
            if (l instanceof HTMLSelectElement) l.value = '';
            f?.requestSubmit();
          }}
        >
          <option value="">{t.all}</option>
          {sections.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      {lengthSelect}
      <button className={btnClass}>{t.show}</button>
      <span className={small}>{count}</span>
      {on && clearHref ? (
        <a className={textClass ? `${textClass} text-blue-700 underline` : 'lnk small'} href={clearHref}>
          {t.clear}
        </a>
      ) : null}
    </form>
  );
}
