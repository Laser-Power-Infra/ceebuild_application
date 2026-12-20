import { Card, Lnk, PageHead, Screen, Tbl } from '@/components/hub/ui';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { approveClubbedIndentForm, createMergedPlanForm, undoClubbedIndentForm } from '@/app/actions/stores';
import { clubbedIndents, currentMergedPlan } from '@/modules/rm/server/mergedPlans';
import { barText, buyList, clubShares } from '@/lib/rm/mergedPlan';

export const metadata = { title: 'Merged indent plan · Ceebuild' };
export const dynamic = 'force-dynamic';

const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** Rule 260 (Puja 16-12-2026): all indents without a PO in one cutting plan – weekly, and now with the button. Indent nos. only. */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const [{ msg }, p, role, clubs] = await Promise.all([searchParams, currentMergedPlan(), currentRole(), clubbedIndents()]);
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
      {p && !clubs.some((c) => c.planId === p.id) && (
        <div className="mb-3">
          <Card title={p.club.length ? `Clubbed indent not made · ${p.club.length} section(s) · ${kg(p.club.reduce((t, s) => t + s.savedKg, 0))} kg saved` : 'Clubbed indent: nothing to club now'}>
            {p.club.length ? (
              <>
                <p className="mb-2 text-sm">Clubbed indents are made automatically with every merged plan (no approval). This one was not made – the reason is in the plan message; Make now retries. These lines replace the lines of the issued indents below. Every bar is bought on one indent; a shared bar also gives pieces to the other one.</p>
                <Tbl
                  head={['Section', 'Indent', 'Bars to buy', 'Gets from another indent']}
                  rows={p.club.flatMap((s) => clubShares(s).map((x) => [s.section, x.indentNo, x.lines.map((l) => `${l.bars} x ${l.barLengthMm}`).join(', ') || 'none', x.fromOthers.map((f) => `${f.pcs} x ${f.markNo} ${f.lengthMm} (${f.homeIndent})`).join(', ') || '–']))}
                  empty="–"
                />
                {role === 'Admin' ? (
                  <form action={approveClubbedIndentForm} className="mt-2">
                    <input type="hidden" name="_back" value="/planning/indent/merged" />
                    <input type="hidden" name="planId" value={p.id} />
                    <button className="rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Make the clubbed indent now</button>
                  </form>
                ) : (
                  <p className="mt-2 text-sm">Admin can retry with Make now.</p>
                )}
              </>
            ) : (
              <p className="text-sm">It needs a section on two or more ISSUED indents without a PO where sharing bars saves steel. Drafts join once they are issued.</p>
            )}
          </Card>
        </div>
      )}
      {clubs.map((c) => (
        <div key={c.id} className="mb-3">
          <Card title={`${c.clubNo} · made by ${c.by ?? '–'} · ${new Date(c.at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`}>
            <Tbl head={['Section', 'Bar mm', 'Bars', 'Bought on', 'Cuts on one bar']} rows={c.sections.flatMap((s) => s.bars.map((b) => [s.section, b.barLengthMm, b.count, b.home ?? '–', barText(b)]))} empty="–" />
            {role === 'Admin' && (
              <form action={undoClubbedIndentForm} className="mt-2">
                <input type="hidden" name="_back" value="/planning/indent/merged" />
                <input type="hidden" name="clubId" value={c.id} />
                <button className="rounded border px-3 py-1.5 text-sm">Undo (only before a PO or receipt)</button>
              </form>
            )}
          </Card>
        </div>
      ))}
      {!p ? (
        <Card title="No merged plan yet"><p className="text-sm">Press “Create a merged plan now”.</p></Card>
      ) : (
        <>
          <Card title={`${p.planNo} · ${p.beforeBars} → ${p.afterBars} bars · ${kg(p.beforeKg)} → ${kg(p.afterKg)} kg`}>
            <p className="mb-2 text-sm">{new Date(p.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {p.trigger === 'WEEKLY' ? 'weekly' : `by ${p.by ?? '–'}`} · <b>{kg(p.beforeKg - p.afterKg)} kg less to buy</b>. A plan to check; only an approved clubbed indent changes the indents. <Lnk href="/planning/indent">RM indent →</Lnk></p>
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
