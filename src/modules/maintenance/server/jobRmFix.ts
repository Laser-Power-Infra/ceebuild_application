// RM fixes of 06-12-2026 (Puja's fix list 16 / 17 / 18 + "101.7 MT received on 04–05 Dec"), one maintenance job:
//  1. Receipt weights: a lot whose typed weight is further from its standard weight (length × nos × section master
//     kg/m) than Costing Master BOM_CHECK RECEIPT_WT_PCT gets the standard kg (old value in edit_logs). The vendor
//     checks of those receipts re-run WITHOUT messaging the vendor (vendor score recomputes from them) and unsent
//     receipt notes are rebuilt.
//  2. Legacy indent bars: bars of LEGACY indent lines = legacyBars (weight / (bar length × kg/m), never pieces).
//  Report only (nothing changed): received MT by receipt date vs by entry date, the same invoice entered twice, and
//  receipts on Draft indents (Fix 18).
// Idempotent: a second run finds nothing left to change. Undo restores wt_kg / bars from the run's table copy.
import { legacyBars, LEGACY_INDENT_STATUS } from '@/lib/legacy/legacyIndent';
import { RECEIPT_WT_FALLBACK_PCT, receiptWtCheck } from '@/lib/stores/inward';
import { normNo } from '@/lib/dedupe';
import { currentKeyKgm } from '@/lib/bom/sectionRekey';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const mt = (kg: number) => Math.round(kg) / 1000;

/**
 * Step "lot weights" (shared by RM_FIX_0612 and SECTION_REKEY_0612): every lot whose typed kg is outside the limit of
 * its standard kg (incl. a figure typed in MT: × 1000 fits) gets the standard kg. The kg/m is found for the stored key,
 * else through the current key function (old keys "FT75X40" / "L75X75X6", FT / FL by the master), else the lot label –
 * so lots with keys from before the 28-11 rules are no longer skipped. Lots still without a kg/m are listed.
 */
export async function lotWeightStep(ctx: JobCtx) {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { pickRate } = await import('@/lib/costing/calc');
  const { allRates } = await import('@/modules/costing/server/master');
  const today = ist(new Date());
  const rates = await allRates().catch(() => []);
  const limit = pickRate(rates, 'BOM_CHECK', 'RECEIPT_WT_PCT', today, false)?.value ?? RECEIPT_WT_FALLBACK_PCT;
  const lots = await prisma.rmReceiptLot.findMany({
    orderBy: { id: 'asc' },
    select: { id: true, sectionKey: true, sectionLabel: true, measuredLengthMm: true, nos: true, wtKg: true, decision: true, receipt: { select: { id: true, receiptNo: true, receiptDate: true, createdAt: true, supplier: true, vendorId: true, invoiceNo: true, indent: { select: { indentNo: true, status: true } } } } },
  });
  const master = (await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true, kgPerM: true } })).map((s) => ({ sectionKey: s.sectionKey, sectionType: s.sectionType, kgPerM: Number(s.kgPerM) }));
  const kgmOf = currentKeyKgm(master);
  const wrong: { lotId: number; receiptId: number; row: Record<string, unknown>; oldKg: number; newKg: number }[] = [];
  const noKgm: Record<string, unknown>[] = [];
  const perLot = new Map<number, { before: number; after: number }>();
  for (const l of lots) {
    const k = kgmOf(l.sectionKey, l.sectionLabel);
    const typed = l.wtKg === null ? null : Number(l.wtKg);
    const v = receiptWtCheck({ actualKg: typed, lengthMm: l.measuredLengthMm, nos: l.nos, kgPerM: k, limitPct: limit });
    perLot.set(l.id, { before: typed && typed > 0 ? typed : (v.stdKg ?? 0), after: typed && typed > 0 && v.ok ? typed : (v.stdKg ?? typed ?? 0) });
    if (k === null) noKgm.push({ Receipt: l.receipt.receiptNo, 'Received on': ymd(l.receipt.receiptDate), Supplier: l.receipt.supplier ?? '', Section: l.sectionLabel ?? l.sectionKey, 'Stored key': l.sectionKey, Nos: l.nos, 'Length mm': l.measuredLengthMm, 'Typed kg': typed, Note: 'No kg/m in the section master – weight not checked; add the section with its standard kg/m, then run again' });
    if (!v.ok && v.stdKg !== null) {
      wrong.push({
        lotId: l.id,
        receiptId: l.receipt.id,
        oldKg: typed!,
        newKg: v.stdKg,
        row: { Receipt: l.receipt.receiptNo, 'Received on': ymd(l.receipt.receiptDate), 'Entered on': ist(l.receipt.createdAt), Supplier: l.receipt.supplier ?? '', Section: l.sectionLabel ?? l.sectionKey, Nos: l.nos, 'Length mm': l.measuredLengthMm, 'kg/m': k, 'Typed kg': typed, 'Standard kg': v.stdKg, 'Diff %': v.devPct, 'Looks like MT': v.likelyMt ? 'yes' : '', 'New kg': v.stdKg },
      });
    }
  }
  let lotsFixed = 0;
  let receiptsRechecked = 0;
  if (ctx.apply && user) {
    // The typed figure is kept as the weighbridge kg (information) once migration 20261211170000 is applied.
    const { hasWeighedKgColumn } = await import('@/modules/rm/server/receiptWeight');
    const keepTyped = await hasWeighedKgColumn();
    for (const w of wrong) {
      if (keepTyped) await prisma.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = coalesce(weighed_kg, ${w.oldKg}) WHERE id = ${w.lotId}`;
      await prisma.$transaction([
        prisma.rmReceiptLot.update({ where: { id: w.lotId }, data: { wtKg: w.newKg } }),
        prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: w.lotId, fieldName: 'actual weight (kg) – corrected to the standard weight (Fix 16)', oldValue: String(w.oldKg), newValue: String(w.newKg), userId: user.id, userName: user.name } }),
      ]);
      lotsFixed++;
    }
    const { checkReceiptAndNotify } = await import('@/modules/vendor/server/notices');
    const { queueReceiptNote } = await import('@/modules/stores/server/inward');
    for (const rid of [...new Set(wrong.map((w) => w.receiptId))]) {
      await checkReceiptAndNotify(rid, user.name, { notify: false }).catch((e) => console.error('[rm-fix] checks', rid, e));
      await queueReceiptNote(rid, user.name, { refreshUnsent: true }).catch((e) => console.error('[rm-fix] note', rid, e));
      receiptsRechecked++;
    }
  }
  return { limit, lots, wrong, noKgm, perLot, lotsFixed, receiptsRechecked, kgmOf };
}

export async function runRmFix(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { Prisma } = await import('@prisma/client');

  // ---------------------------------------------------------------- 1. receipt weights
  const perfBefore = await import('@/modules/vendor/server/master').then((m) => m.vendorPerformance()).catch(() => new Map());
  const { limit, lots, wrong, noKgm, perLot, lotsFixed, receiptsRechecked, kgmOf } = await lotWeightStep(ctx);
  const byRecDate = new Map<string, { before: number; after: number; lots: number }>();
  const byEntryDate = new Map<string, { before: number; after: number; lots: number }>();
  for (const l of lots) {
    if (l.decision === 'REJECTED') continue;
    const p = perLot.get(l.id)!;
    for (const [m, d] of [[byRecDate, ymd(l.receipt.receiptDate)!], [byEntryDate, ist(l.receipt.createdAt)]] as const) {
      const c = m.get(d) ?? { before: 0, after: 0, lots: 0 };
      c.before += p.before;
      c.after += p.after;
      c.lots++;
      m.set(d, c);
    }
  }

  // Same invoice entered more than once (same supplier + invoice no. + section): counted twice as received.
  const dupKey = new Map<string, typeof lots>();
  for (const l of lots) {
    const inv = normNo(l.receipt.invoiceNo);
    if (!inv) continue;
    const key = `${l.receipt.vendorId ?? l.receipt.supplier ?? ''}|${inv}|${l.sectionKey}`;
    dupKey.set(key, [...(dupKey.get(key) ?? []), l]);
  }
  const dups = [...dupKey.values()].filter((ls) => new Set(ls.map((l) => l.receipt.id)).size > 1);

  // Receipts on Draft indents (Fix 18) – listed, never deleted.
  const onDraft = [...new Map(lots.filter((l) => l.receipt.indent?.status === 'DRAFT').map((l) => [l.receipt.id, l])).values()];

  const perfAfter = ctx.apply ? await import('@/modules/vendor/server/master').then((m) => m.vendorPerformance()).catch(() => new Map()) : perfBefore;
  const vendors = await prisma.partyMaster.findMany({ where: { id: { in: [...perfBefore.keys()] } }, select: { id: true, name: true } });

  // ---------------------------------------------------------------- 2. legacy indent bars
  const ps = await getPlanSettings();
  const hasLink = ((await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'register_lines' AND column_name = 'app_indent_line_id'`).catch(() => []))[0]?.n ?? 0) > 0;
  const legacy = await prisma.rmIndentLine.findMany({ where: { indent: { status: LEGACY_INDENT_STATUS } }, select: { id: true, indentId: true, bars: true, barLengthMm: true, kgPerM: true, wtKg: true, sectionKey: true, forMark: true, indent: { select: { indentNo: true, totalBars: true, totalWtKg: true } } } });
  const regLen = new Map<number, { reg: number | null; piece: number | null }>();
  if (hasLink && legacy.length) {
    const rows = await prisma.$queryRaw<{ line_id: number; rm_order_length_mm: number | null; length_mm: number | null }[]>(Prisma.sql`SELECT app_indent_line_id AS line_id, rm_order_length_mm::float AS rm_order_length_mm, length_mm::float AS length_mm FROM register_lines WHERE app_indent_line_id IN (${Prisma.join(legacy.map((l) => l.id))})`).catch(() => []);
    for (const r of rows) regLen.set(r.line_id, { reg: r.rm_order_length_mm, piece: r.length_mm });
  }
  const barFix: { id: number; indentId: number; indentNo: string; oldBars: number; newBars: number; oldLen: number; newLen: number; row: Record<string, unknown> }[] = [];
  for (const l of legacy) {
    const r = regLen.get(l.id);
    const k = l.kgPerM === null ? kgmOf(l.sectionKey) : Number(l.kgPerM);
    const b = legacyBars({ kg: l.wtKg === null ? null : Number(l.wtKg), kgPerM: k, registerLenMm: r ? r.reg : l.barLengthMm, pieceLenMm: r?.piece ?? null, stdBarMm: ps.stdBarMm });
    if (b.bars === l.bars && b.barLengthMm === l.barLengthMm) continue;
    barFix.push({ id: l.id, indentId: l.indentId, indentNo: l.indent.indentNo, oldBars: l.bars, newBars: b.bars, oldLen: l.barLengthMm, newLen: b.barLengthMm, row: { Indent: l.indent.indentNo, Mark: l.forMark ?? '', Section: l.sectionKey, Kg: l.wtKg === null ? null : Number(l.wtKg), 'kg/m': k, 'Bar mm (old)': l.barLengthMm, 'Bar mm (new)': b.barLengthMm, 'Bars (old)': l.bars, 'Bars (new)': b.bars === 0 ? '– (not known)' : b.bars, Basis: b.basis } });
  }
  let barsFixed = 0;
  if (ctx.apply && user) {
    for (const f of barFix) {
      await prisma.$transaction([
        prisma.rmIndentLine.update({ where: { id: f.id }, data: { bars: f.newBars, barLengthMm: f.newLen } }),
        prisma.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: f.id, fieldName: 'bars / bar length (legacy indent, Fix 17)', oldValue: `${f.oldBars} bars × ${f.oldLen} mm`, newValue: `${f.newBars} bars × ${f.newLen} mm`, userId: user.id, userName: user.name } }),
      ]);
      barsFixed++;
    }
    for (const indentId of [...new Set(barFix.map((f) => f.indentId))]) {
      const before = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { totalBars: true } });
      const tot = await prisma.rmIndentLine.aggregate({ where: { indentId }, _sum: { bars: true } });
      const next = tot._sum.bars ?? 0;
      if (before && before.totalBars !== next) {
        await prisma.$transaction([
          prisma.rmIndent.update({ where: { id: indentId }, data: { totalBars: next } }),
          prisma.editLog.create({ data: { tableName: 'rm_indents', recordId: indentId, fieldName: 'total_bars (legacy indent, Fix 17)', oldValue: String(before.totalBars), newValue: String(next), userId: user.id, userName: user.name } }),
        ]);
      }
    }
  }
  const legacyByIndent = new Map<string, { kg: number; old: number; nw: number }>();
  for (const l of legacy) {
    const f = barFix.find((x) => x.id === l.id);
    const c = legacyByIndent.get(l.indent.indentNo) ?? { kg: 0, old: 0, nw: 0 };
    c.kg += l.wtKg === null ? 0 : Number(l.wtKg);
    c.old += l.bars;
    c.nw += f ? f.newBars : l.bars;
    legacyByIndent.set(l.indent.indentNo, c);
  }

  const dates = (m: Map<string, { before: number; after: number; lots: number }>) =>
    [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 60).map(([d, c]) => ({ Date: d, Lots: c.lots, 'MT as stored': mt(c.before), 'MT after weight fix': mt(c.after) }));
  return {
    Summary: [
      { Item: 'Mode', Value: ctx.apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Receipt weight limit (BOM_CHECK RECEIPT_WT_PCT, ±%)', Value: limit },
      { Item: ctx.apply ? 'Receipt lots set to the standard weight' : 'Receipt lots with a wrong typed weight', Value: ctx.apply ? lotsFixed : wrong.length },
      { Item: '… of these typed in MT (× 1000 fits)', Value: wrong.filter((w) => w.row['Looks like MT']).length },
      { Item: 'Receipt lots without a kg/m in the section master (weight not checked – see sheet)', Value: noKgm.length },
      { Item: 'Receipts re-checked (vendor checks re-run, no vendor message; unsent notes rebuilt)', Value: ctx.apply ? receiptsRechecked : new Set(wrong.map((w) => w.receiptId)).size },
      { Item: 'Same invoice entered more than once (supplier + invoice + section)', Value: dups.length },
      { Item: 'Receipts on Draft indents (Fix 18 – listed, not deleted)', Value: onDraft.length },
      { Item: ctx.apply ? 'Legacy indent lines with bars corrected' : 'Legacy indent lines whose bars change', Value: ctx.apply ? barsFixed : barFix.length },
      { Item: 'Register link column (piece length) on the server', Value: hasLink ? 'yes' : 'no – register bar length kept' },
    ],
    'Wrong receipt weights': wrong.map((w) => w.row),
    'Lots without kg-m': noKgm,
    'Received MT by receipt date': dates(byRecDate),
    'Received MT by entry date': dates(byEntryDate),
    'Same invoice twice': dups.flatMap((ls) => ls.map((l) => ({ Supplier: l.receipt.supplier ?? '', Invoice: l.receipt.invoiceNo, Section: l.sectionLabel ?? l.sectionKey, Receipt: l.receipt.receiptNo, 'Received on': ymd(l.receipt.receiptDate), 'Entered on': ist(l.receipt.createdAt), Nos: l.nos, 'Length mm': l.measuredLengthMm, Kg: l.wtKg === null ? null : Number(l.wtKg) }))),
    'Receipts on Draft indents': onDraft.map((l) => ({ Receipt: l.receipt.receiptNo, Indent: l.receipt.indent?.indentNo ?? '', 'Received on': ymd(l.receipt.receiptDate), Supplier: l.receipt.supplier ?? '' })),
    'Vendor score': vendors.map((v) => ({ Vendor: v.name, 'Discrepancy % before': perfBefore.get(v.id)?.discrepancyPct ?? null, 'Score before': perfBefore.get(v.id)?.score ?? null, 'Discrepancy % after': perfAfter.get(v.id)?.discrepancyPct ?? null, 'Score after': perfAfter.get(v.id)?.score ?? null })),
    'Legacy bars': barFix.map((f) => f.row),
    'Legacy indents': [...legacyByIndent.entries()].map(([no, c]) => ({ Indent: no, MT: mt(c.kg), 'Bars (old)': c.old, 'Bars (new)': c.nw })),
  };
}
