import { CUT_GROUPS, CUT_TYPES, cutTypeSvg } from '@/lib/fabdrawing/cutTypes';

/** Cut name master: one name per shape of cut, with its picture (Puja 22-12-2026). */
export function CutTypesTab() {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Cut names</h1>
        <p className="text-sm text-slate-600">Red dashed = steel removed. a, b, c, x are letters only: the size always comes from the approved drawing of the mark.</p>
      </div>
      {CUT_GROUPS.map((g) => (
        <section key={g}>
          <h2 className="mb-2 text-base font-semibold text-slate-900">{g}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {CUT_TYPES.filter((t) => t.group === g).map((t) => (
              <article key={t.key} className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
                <h3 className="text-base font-semibold text-slate-900">{t.name}</h3>
                <p>{t.hindi}</p>
                {t.also && <p className="text-xs text-slate-500">Also called: {t.also}</p>}
                {/* Drawn from our own fixed shapes in cutTypes.ts, no user text. */}
                <div className="my-2" dangerouslySetInnerHTML={{ __html: cutTypeSvg(t) }} />
                <p>{t.what}</p>
                <p><b>Sections:</b> {t.sections}</p>
                <p><b>Write as:</b> {t.write}</p>
                {t.usedOn && <p><b>Used on:</b> {t.usedOn}</p>}
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
