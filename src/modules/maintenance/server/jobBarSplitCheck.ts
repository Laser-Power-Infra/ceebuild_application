// "Bar card → orders split" check (backlog 3.4(d), Puja 09-12-2026) – REPORT ONLY. For every cutting save on a bar card the
// order · mark scrap rows must add up to the card: bars entered, input kg (bars × bar length × kg/m), pieces kg out; scrap =
// kerf / end loss + rejected on each row. Flags MISMATCH, NOT BOOKED (cutting entry without a split row – entries before
// scrap auto, or the migration not applied) and OVER CARD (bars booked above the card's bars). Apply is refused.
import type { JobCtx, JobReport } from './jobTypes';

export async function runBarSplitCheck(ctx: JobCtx): Promise<JobReport> {
  if (ctx.apply) throw new Error('Report only – use Dry run.');
  const { barSplitCheck } = await import('@/modules/production/server/stageScrap');
  const r = await barSplitCheck({ from: ctx.from ?? null });
  return {
    Summary: [
      { item: 'DRY RUN – report only, nothing written', value: `${r.summary.saves ?? 0} cutting save(s) checked` },
      { item: 'OK (orders add up to the card)', value: r.summary.OK ?? 0 },
      { item: 'MISMATCH (orders do not add up to the card)', value: r.summary.MISMATCH ?? 0 },
      { item: 'NOT BOOKED (cutting entry without a split row)', value: r.summary['NOT BOOKED'] ?? 0 },
      { item: 'OVER CARD (more bars booked than the card has)', value: r.summary['OVER CARD'] ?? 0 },
      { item: 'Scrap columns (migration 20261214130000_scrap_from_stage_entries)', value: r.columns ? 'applied' : 'NOT applied – every entry shows NOT BOOKED' },
    ],
    'Bar card → orders split': r.rows.map(({ cardId: _c, ...x }) => x),
  };
}
