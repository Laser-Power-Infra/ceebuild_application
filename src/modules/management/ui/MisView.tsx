import Link from 'next/link';
import { fmtFig } from '@/lib/management/kpis';
import type { MisData } from '@/lib/management/mis';
import { card, td, th } from '@/modules/costing/ui/shared';

/** The 9 MIS sections as cards: figures ("–" + reason when not loaded), tables, notes. */
export function MisView({ data, skip = [] }: { data: MisData; skip?: string[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {data.sections
        .filter((s) => !skip.includes(s.key))
        .map((s) => (
          <section key={s.key} className={`${card} overflow-x-auto`}>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">{s.title}</h2>
            {s.figures.length > 0 && (
              <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                {s.figures.map((f) => (
                  <div key={f.label} className="flex flex-col border-b border-slate-100 py-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">{f.label}</span>
                    <span className="text-[15px] font-semibold text-slate-900">
                      {f.href ? <Link className="hover:underline" href={f.href}>{fmtFig(f)}</Link> : fmtFig(f)}
                    </span>
                    {f.reason && <span className={`text-[11px] ${f.value === null ? 'text-amber-800' : 'text-slate-500'}`}>{f.reason}</span>}
                  </div>
                ))}
              </div>
            )}
            {s.tables.map((t) => (
              <div key={t.title} className="mt-3">
                <div className="text-[12px] font-semibold text-slate-800">{t.title}</div>
                <table className="mt-1 w-full border-collapse">
                  <thead>
                    <tr>
                      {t.head.map((h) => (
                        <th key={h} className={th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!t.rows.length && (
                      <tr>
                        <td colSpan={t.head.length} className={`${td} text-center text-slate-600`}>No rows.</td>
                      </tr>
                    )}
                    {t.rows.slice(0, 25).map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j} className={td}>{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            {s.notes.map((n) => (
              <p key={n} className="mt-2 text-[12px] text-amber-900">{n}</p>
            ))}
          </section>
        ))}
    </div>
  );
}
