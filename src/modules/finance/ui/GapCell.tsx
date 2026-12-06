import Link from 'next/link';
import { ageDays, gapLevel, gapState, markKey, AGE_BUCKETS } from '@/lib/finance/gapMarks';
import { beforeSteelFrom, gapCtx, gapRegister } from '@/modules/accounts/server/gapRegister';
import { AForm } from '@/modules/accounts/ui/kit';
import { Pill, ds } from '@/components/ui/ds';

// Age + "Fixed in Tally" tick on every Accounts gap row, and the ageing strip (Puja 06-12-2026).

const dmy = (s: string | null | undefined) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
const rs = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const TONE = { new: 'neutral', ageing: 'amber', escalated: 'red', marked: 'green' } as const;

/** One <td>: age (amber after GAP_WARN_DAYS, red "escalated" after GAP_ESCALATE_DAYS), tick state, tick / undo form. */
export async function GapCell({ check, k, date, text, amount, canEdit, back }: { check: string; k: string; date: string | null; text?: string | null; amount?: number | null; canEdit: boolean; back?: string }) {
  const ctx = await gapCtx();
  const mark = ctx.marks.get(markKey(check, k)) ?? null;
  const days = ageDays(date, ctx.today);
  const state = gapState(mark, ctx.lastLoadOf(check));
  const level = gapLevel(days, state, ctx);
  const to = back ?? `/accounts/tally?t=${check}`;
  // Fix list 14: a steel gap dated before the opening-stock date is not a gap (not ticked, not aged, not mailed).
  if (beforeSteelFrom(ctx, check, date))
    return (
      <td className={`${ds.td} min-w-[11rem]`}>
        <Pill tone="neutral">Before opening stock {dmy(ctx.steelFrom)} – not a gap</Pill>
      </td>
    );
  return (
    <td className={`${ds.td} min-w-[11rem]`}>
      <div className="flex flex-wrap items-center gap-1">
        {days !== null && <Pill tone={TONE[level]}>{level === 'escalated' && state !== 'STILL_OPEN' ? `${days} d · escalated` : `${days} d`}</Pill>}
        {state === 'STILL_OPEN' && <Pill tone="red">Marked fixed – still in Tally after load</Pill>}
        {state === 'MARKED' && <Pill tone="green">✓ Fixed in Tally – waiting for next load</Pill>}
      </div>
      {mark && (
        <div className="mt-0.5 text-[11px] text-slate-600">
          {mark.remark} · {mark.markedBy ?? ''} {dmy(mark.markedAt)}
          <AForm op="gap.unmark" back={to} canEdit={canEdit && ctx.ready} className="inline">
            <input type="hidden" name="check" value={check} />
            <input type="hidden" name="key" value={k} />
            <button type="submit" className="ml-1 text-[11px] text-blue-700 underline">undo</button>
          </AForm>
        </div>
      )}
      {(!mark || state === 'STILL_OPEN') && (
        <AForm op="gap.mark" back={to} canEdit={canEdit && ctx.ready} className="mt-0.5 flex items-center gap-1">
          <input type="hidden" name="check" value={check} />
          <input type="hidden" name="key" value={k} />
          {date && <input type="hidden" name="date" value={date.slice(0, 10)} />}
          {text && <input type="hidden" name="text" value={text.slice(0, 300)} />}
          {amount !== null && amount !== undefined && <input type="hidden" name="amount" value={String(Math.round(amount * 100) / 100)} />}
          <input name="remark" required maxLength={300} placeholder="Remark" className="h-7 w-28 rounded border border-slate-300 px-1 text-[11px]" />
          <button type="submit" className="h-7 rounded border border-emerald-400 px-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50">Fixed in Tally</button>
        </AForm>
      )}
    </td>
  );
}

/** Ageing strip on top of Accounts: open gaps by age, escalated, ticked, per check (links to the check). */
export async function GapAgeing() {
  const r = await gapRegister().catch(() => null);
  if (!r) return null;
  const s = r.summary;
  return (
    <section className={`${ds.panel} flex flex-col gap-2 p-3`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <b>Gap ageing</b>
        <span><b className={s.open ? 'text-rose-700' : ''}>{s.open}</b> open{s.rsOpen ? ` · ${rs(s.rsOpen)}` : ''}</span>
        <span><b className={s.escalated ? 'text-rose-700' : ''}>{s.escalated}</b> escalated (&gt; {r.ctx.escalateDays} days or still in Tally after a fix)</span>
        <span>{s.stillOpen} marked fixed, still in Tally</span>
        <span className="text-emerald-700">{s.marked} marked fixed – waiting for the next Tally load</span>
        {!r.ctx.ready && <span className="text-amber-800">Tick needs migration 20261207200000_tally_payments_gap_marks</span>}
        <span className="text-slate-600">Steel gaps from the opening stock {dmy(r.steelFrom)}{r.steelOlder ? ` – ${r.steelOlder} older not listed` : ''} (Accounts setting STEEL_STOCK_FROM)</span>
      </div>
      <div className="flex flex-wrap gap-2 text-[11px]">
        {AGE_BUCKETS.filter((b) => s.buckets[b].n).map((b) => (
          <span key={b} className="rounded border border-slate-200 bg-white px-2 py-0.5">{b === 'no date' ? 'No date' : `${b} days`}: <b>{s.buckets[b].n}</b>{s.buckets[b].rs ? ` · ${rs(s.buckets[b].rs)}` : ''}</span>
        ))}
      </div>
      {s.byCheck.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-700">
          {s.byCheck.map((c) => (
            <Link key={c.check} href={c.href} className={ds.link}>
              {c.label}: {c.open} open{c.escalated ? `, ${c.escalated} escalated` : ''}{c.marked ? `, ${c.marked} ticked` : ''}{c.oldestDays !== null ? ` (oldest ${c.oldestDays} d)` : ''}
            </Link>
          ))}
        </div>
      )}
      <p className={ds.muted}>
        Age = days since the entry date. Amber after {r.ctx.warnDays} days, escalated after {r.ctx.escalateDays} days (Accounts settings GAP_WARN_DAYS / GAP_ESCALATE_DAYS). Correct the entry in Tally, then tick &quot;Fixed in Tally&quot; with a remark: the gap is set aside until the next Tally load and shows red if it is still there. The same summary is mailed on the 5th (scheduler job accounts-gaps-monthly, auto-send OFF until switched on).
        {r.notLoaded.length > 0 && <> Not checked: {r.notLoaded.join(' · ')}.</>}
      </p>
    </section>
  );
}
