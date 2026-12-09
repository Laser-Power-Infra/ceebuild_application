// ZINC_MAP_0912 (Puja 09-12-2026: "Zinc issued auto mapping to the lot based on zinc ratio decided or fixed at contract
// level"): backfill of zinc_issue_allocations for the zinc issues and lots already entered. Every lot gets its ratio
// (decided on the lot > GI rate contract line on the OUT date > % stored on the lot > Costing Master GALV_ZINC_PCT);
// zinc issues are mapped per galvaniser (named lot first, then oldest OUT first, MANUAL rows kept; the rest = advance).
// Dry run = report per galvaniser / lot / allocation; apply = AUTO rows rewritten (created_by_name = run user);
// Undo deletes the run's rows and puts the AUTO rows from before the run back (from the copy of the table).
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { ZINC_RATIO_SOURCE_LABEL } from '@/lib/registers/zincMap';

export const ZINC_MAP_LABEL =
  'Zinc issued -> lots (Puja 09-12-2026): zinc ratio per lot (decided on the lot by Admin > galvaniser\'s GI rate contract on the OUT date – item line, else default line > % stored on the lot > Costing Master GALV_ZINC_PCT), zinc required = black kg × ratio; every zinc issue mapped to the galvaniser\'s lots – lot named on the issue first, then oldest OUT first, each up to required − mapped, rest = advance with the galvaniser; manual re-allocations kept. Dry run = report per galvaniser / lot / allocation; apply = AUTO allocations written (edit_logs); Undo = back to the rows before the run – needs migration 20261215100000_zinc_issue_allocations';

const r3 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 1000) / 1000);

export async function runZincMap(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { galvOverview } = await import('@/modules/registers/server/galvLots');
  const { remapZinc, zincMapTables } = await import('@/modules/registers/server/zincMap');
  const tables = await zincMapTables();
  if (apply && !tables.alloc) {
    return { Summary: [{ Item: 'zinc_issue_allocations', Value: 'NOT CREATED – apply migration 20261215100000_zinc_issue_allocations first (Pending migrations above)' }] };
  }
  const ov = await galvOverview(true);
  let written: { deleted: number; written: number } | null = null;
  if (apply) {
    const r = await remapZinc(null, user!.name);
    written = { deleted: r.deleted, written: r.written };
    const { prisma } = await import('@/lib/prisma');
    await prisma.editLog.create({
      data: { tableName: 'zinc_issue_allocations', recordId: 0, fieldName: 'ZINC_MAP_0912', oldValue: `${r.deleted} AUTO rows`, newValue: `${r.written} AUTO rows`, userName: user!.name, userId: user!.id },
    });
  }
  const lotById = new Map(ov.lots.map((l) => [l.id, l]));
  const issueById = new Map(ov.zincIssues.map((z) => [z.id, z]));
  const bySource = new Map<string, number>();
  for (const l of ov.lots) {
    const k = l.ratio.source ? ZINC_RATIO_SOURCE_LABEL[l.ratio.source] : 'No ratio';
    bySource.set(k, (bySource.get(k) ?? 0) + 1);
  }
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Mapping table', Value: tables.alloc ? 'zinc_issue_allocations present' : 'NOT CREATED – migration 20261215100000_zinc_issue_allocations pending (dry run computes only)' },
      { Item: 'Lots (OUT challans)', Value: ov.lots.length },
      ...[...bySource].map(([k, n]) => ({ Item: `Ratio source: ${k}`, Value: n })),
      { Item: 'Lots without a galvaniser in the vendor master', Value: ov.zincMap.lotsWithoutParty },
      { Item: 'Zinc issues', Value: ov.zincIssues.length },
      { Item: 'Allocations (AUTO)', Value: ov.zincMap.allocations.filter((a) => a.basis === 'AUTO').length },
      { Item: 'Allocations (MANUAL, kept)', Value: ov.zincMap.allocations.filter((a) => a.basis === 'MANUAL').length },
      { Item: 'Galvanisers whose stored mapping differed', Value: ov.zincMap.staleParties.length },
      ...(written ? [{ Item: 'AUTO rows deleted / written', Value: `${written.deleted} / ${written.written}` }] : []),
    ],
    'By galvaniser': ov.balances.map((b) => ({
      Galvaniser: b.party || '(no galvaniser)',
      Lots: b.lots,
      'Lots without ratio': b.lotsWithoutPct,
      'Black sent kg': b.blackSentKg,
      'Zinc ratio % (avg)': b.contractZincPct,
      'Zinc required kg': b.zincRequiredKg,
      'Zinc issued kg': b.zincIssuedKg,
      'Mapped to lots kg': b.zincMappedKg,
      'Advance with galvaniser kg': b.zincAdvanceKg,
      'Zinc due kg': b.zincDueKg,
      'Stored mapping differed': b.partyId !== null && ov.zincMap.staleParties.includes(b.partyId) ? 'yes' : '',
    })),
    Lots: [...ov.lots].reverse().map((l) => ({
      Lot: l.challanNo,
      'OUT date': l.date,
      PO: l.poNumber,
      Galvaniser: l.party,
      'Black sent kg': l.figures.blackSentKg,
      'Ratio %': l.ratio.pct,
      'Ratio source': l.ratio.source ? ZINC_RATIO_SOURCE_LABEL[l.ratio.source] : 'No ratio',
      'Ratio basis': l.ratio.label,
      Note: l.ratio.note ?? '',
      '% stored on the lot': l.lotZincPct,
      'Zinc required kg': l.zinc.requiredKg,
      'Mapped kg': l.zinc.mappedKg,
      'Short kg': l.zinc.shortKg,
      'Excess kg': l.zinc.excessKg,
    })),
    Allocations: ov.zincMap.allocations.map((a) => {
      const z = issueById.get(a.issueId);
      const l = lotById.get(a.lotId);
      return {
        Galvaniser: z?.party ?? '',
        'Issue date': z?.date ?? '',
        'Issue doc': z?.docNo ?? z?.lotRef ?? `#${a.issueId}`,
        'Issue kg': z?.kg ?? null,
        Lot: l?.challanNo ?? `#${a.lotId}`,
        'Lot OUT date': l?.date ?? '',
        PO: l?.poNumber ?? '',
        Kg: r3(a.kg),
        Basis: a.basis,
        Reason: a.reason ?? '',
      };
    }),
    'Issues – advance': ov.zincIssues
      .filter((z) => z.advanceKg > 0 || z.kg < 0)
      .map((z) => ({ Galvaniser: z.party, Date: z.date, Doc: z.docNo ?? z.lotRef ?? `#${z.id}`, Kg: z.kg, 'Mapped kg': z.mappedKg, 'Advance kg': z.advanceKg, Note: z.kg < 0 ? 'zinc returned – reduces the advance' : '' })),
  };
}
