import { Card, Lnk, PageHead, Screen, Tbl } from '@/components/hub/ui';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { createMergedPlanForm } from '@/app/actions/stores';
import { currentMergedPlan } from '@/modules/rm/server/mergedPlans';
import { barText, buyList } from '@/lib/rm/mergedPlan';

export const metadata = { title: 'Merged indent plan · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** Rule 260 (Puja 16-12-2026): all indents without a PO in one cutting plan – weekly, and now with the button. Indent nos. only. */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const [{ msg }, p, role] = await Promise.all([searchParams, currentMergedPlan(), currentRole()]);
  return (
    <Screen>
      <PageHead eyebrow="Indents" title="Merged plan (all indents without a PO)" />
      {msg && <p className="mb-3 rounded-lg border px-3 py-2 text-sm" style={{ color: msg.startsWith('ERR:') ? 'var(--bad)' : undefined }}>{msg.replace(/^ERR:/, '')}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {can(role, 'indent.approve') && (
          <form action={createMergedPlanForm}>
            <input type="hidden" name="_back" value="/planning/indent/merged" />
            <button className="rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Create a merged plan now</button>
          </form>
        )}
        <span className="text-sm text-slate-600">Made by itself every Monday 7 am. Lengths of all orders are reshuffled; a section that is already ordered or received is never touched.</span>
      </div>
      {!p ? (
        <Card title="No merged plan yet"><p className="text-sm">Press “Create a merged plan now”.</p></Card>
      ) : (
        <>
          <Card title={`${p.planNo} · ${p.beforeBars} → ${p.afterBars} bars · ${kg(p.beforeKg)} → ${kg(p.afterKg)} kg`}>
            <p className="mb-2 text-sm">{new Date(p.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {p.trigger === 'WEEKLY' ? 'weekly' : `by ${p.by ?? '–'}`} · <b>{kg(p.beforeKg - p.afterKg)} kg less to buy</b>. A plan to check: the indents themselves are not changed by it. <Lnk href="/planning/indent">RM indent →</Lnk></p>
            <Tbl
              head={['Section', 'Indents', 'Separate: bars', 'Separate: kg', 'Merged: bars', 'Merged: kg', 'Saved kg', 'Bars to buy']}
              rows={p.sections.map((s) => [<a key="s" href={`#${encodeURIComponent(s.sectionKey)}`} className="text-blue-700 underline">{s.section}</a>, s.indents.join(', '), s.beforeBars, kg(s.beforeKg), s.afterBars, kg(s.afterKg), s.merged ? <b key="k">{kg(s.savedKg)}</b> : 'same', buyList(s).map((b) => `${b.bars} x ${b.lengthMm}`).join(', ')])}
              empty="–"
            />
          </Card>
          {p.sections.map((s) => (
            <div key={s.sectionKey} id={encodeURIComponent(s.sectionKey)} className="mt-3">
              <Card title={`${s.section} · ${s.afterBars} bars${s.merged ? ` · ${kg(s.savedKg)} kg saved` : ' · no gain from merging, separate plans kept'}`}>
                <Tbl head={['Bar mm', 'Bars', 'Cuts on one bar (indent · mark · mm)', 'Left over mm']} rows={s.bars.map((b) => [b.barLengthMm, b.count, barText(b), b.offcutMm])} empty="–" />
              </Card>
            </div>
          ))}
          {p.leftOut.length > 0 && (
            <div className="mt-3"><Card title={`Left out · ${p.leftOut.length}`}><Tbl head={['Indent', 'Why']} rows={p.leftOut.map((l) => [l.indentNo, l.why])} empty="–" /></Card></div>
          )}
        </>
      )}
    </Screen>
  );
}
