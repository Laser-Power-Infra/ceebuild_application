'use client';

/**
 * Stage entry › Cutting: section + cut-length filter (Puja 10-12-2026). A plain GET form (fsec / flen, keeping home and
 * stage) that submits itself on change; a new section clears the length (its lengths differ). The filtering itself is
 * done on the server in memory (src/lib/factory/cutFilter.ts) – this is only the form.
 */
export function CutFilterBar({
  stage,
  sections,
  lengths,
  sec,
  len,
  count,
  clearHref,
  fieldClass,
  btnClass,
  t,
}: {
  stage: string;
  sections: { key: string; label: string }[];
  lengths: number[];
  sec: string | null;
  len: number | null;
  /** "N of M lines · n of m bar cards" (already translated). */
  count: string;
  clearHref: string;
  fieldClass: string;
  btnClass: string;
  t: { section: string; length: string; all: string; show: string; clear: string };
}) {
  return (
    <form key={`${sec ?? ''}|${len ?? ''}`} action="/receive" method="get" className="flex flex-wrap items-end gap-2" style={{ marginBottom: 10 }}>
      <input type="hidden" name="home" value="production" />
      <input type="hidden" name="stage" value={stage} />
      <label className="text-sm">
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
      <label className="text-sm">
        {t.length}
        <br />
        <select name="flen" defaultValue={len ?? ''} className={fieldClass} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
          <option value="">{t.all}</option>
          {lengths.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <button className={btnClass}>{t.show}</button>
      <span className="small">{count}</span>
      {sec || len != null ? (
        <a className="lnk small" href={clearHref}>
          {t.clear}
        </a>
      ) : null}
    </form>
  );
}
