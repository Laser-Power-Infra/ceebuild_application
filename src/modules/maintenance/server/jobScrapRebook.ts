// SCRAP_REBOOK_0912 (Puja 09-12-2026 "OK"): scrap for the stage entries saved BEFORE the auto-scrap went live. Every card
// entry without a scrap row gets its STAGE_AUTO row through exactly the live entry path (stageScrapCalc / writeStageScrap,
// cuttingSplitForCard for a save of several marks) – no second calculation: cutting = bars in − pieces out split per bar
// card save over its order · marks, holing / notching from the approved drawing features ("size missing" never guessed),
// rejected pcs only when the entry recorded them (one mark per save – a save total is never spread over marks).
// Never two scrap rows for one entry: an entry with any scrap row already (its own row, a manual / Admin row naming it, or
// the card's "Book scrap from older cuts" row for cutting) is reported and skipped – and with it the rest of its save.
// Dry run = report per entry + totals by stage / order. Apply writes the rows (edit_logs) with created_by_name = the run
// user; Undo deletes them. Afterwards BAR_SPLIT_CHECK_0912 shows the re-booked cutting saves as OK.
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { coveredBy, groupOldSaves, scrapCover, type ExistingScrap, type OldEntry } from '@/lib/production/scrapRebook';
import { scrapStageLabel, scrapStageOf, scrapTotalsBy, type ScrapRowLite } from '@/lib/production/stageScrap';

type Row = Record<string, unknown>;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const istDate = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function runScrapRebook(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { stageScrapColumns, stageScrapCalc, writeStageScrap, cuttingSplitForCard } = await import('@/modules/production/server/stageScrap');
  const cols = await stageScrapColumns();
  if (apply && !cols) throw new Error('Apply migration 20261214130000_scrap_from_stage_entries first (Pending migrations above) – without its columns a re-booked row cannot be tied to its entry.');

  // When the auto-scrap went live = the first STAGE_AUTO row ever written (none yet = every entry is older).
  const live = (await prisma.$queryRaw<{ t: Date | null }[]>(Prisma.sql`SELECT min(created_at) AS t FROM scrap_entries WHERE source = 'STAGE_AUTO'`))[0]?.t ?? null;

  const entries = await prisma.cardEntry.findMany({
    where: { cardLineId: { not: null }, qtyMade: { gt: 0 } },
    select: { id: true, cardNo: true, cardLineId: true, operation: true, machineId: true, machineCode: true, qtyMade: true, remark: true, enteredById: true, enteredAt: true, entryDate: true, labourBy: true, operatorName: true, contractorPartyId: true, splitGroup: true },
    orderBy: { id: 'asc' },
  });
  const lines = new Map(
    (entries.length ? await prisma.planCardLine.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.cardLineId!))] } }, select: { id: true, cardId: true, orderId: true, markNo: true } }) : []).map((l) => [l.id, l]),
  );
  const before = entries.filter((e) => lines.has(e.cardLineId!) && (!live || e.enteredAt < live));
  const after = entries.filter((e) => lines.has(e.cardLineId!) && live && e.enteredAt >= live);
  const noLine = entries.length - before.length - after.length;

  const existing: ExistingScrap[] = cols
    ? await prisma.$queryRaw<ExistingScrap[]>(Prisma.sql`SELECT id, source, production_entry_id AS "productionEntryId", card_id AS "cardId", ref, remarks, kg::float AS kg FROM scrap_entries WHERE deleted_at IS NULL`)
    : (await prisma.scrapEntry.findMany({ where: { deletedAt: null }, select: { id: true, source: true, cardId: true, ref: true, remarks: true, kg: true } })).map((r) => ({ ...r, productionEntryId: null, kg: Number(r.kg) }));
  const cover = scrapCover(existing);

  const orders = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set([...lines.values()].map((l) => l.orderId))] } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
  const byId = new Map(before.map((e) => [e.id, e]));
  const dateOf = (e: (typeof entries)[number]) => (e.entryDate ? e.entryDate.toISOString().slice(0, 10) : istDate(e.enteredAt));
  const old: OldEntry[] = before.map((e) => ({ id: e.id, cardId: lines.get(e.cardLineId!)!.cardId, operation: e.operation, machineId: e.machineId, enteredById: e.enteredById, date: dateOf(e), enteredAtMs: e.enteredAt.getTime(), splitGroup: e.splitGroup, remark: e.remark }));
  const saves = groupOldSaves(old);

  const detail: Row[] = [];
  const lite: ScrapRowLite[] = [];
  const skipped = new Map<string, number>();
  let written = 0;
  let kgTotal = 0;
  let missingN = 0;
  let nothing = 0;
  const base = (e: (typeof entries)[number]) => {
    const l = lines.get(e.cardLineId!)!;
    return { Entry: e.id, Date: dateOf(e), Card: e.cardNo ?? `#${l.cardId}`, 'Order · mark': `${orders.get(l.orderId) ?? `#${l.orderId}`} · ${l.markNo}`, Stage: scrapStageLabel(scrapStageOf(e.operation)), Operation: e.operation, Machine: e.machineCode, Pcs: e.qtyMade };
  };
  const skip = (e: (typeof entries)[number], save: string, why: string, kind: string) => {
    detail.push({ ...base(e), Save: save, Status: 'SKIPPED', Why: why });
    skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
  };

  for (const s of saves) {
    const es = s.ids.map((id) => byId.get(id)!);
    const saveLabel = s.group ? `${s.group} (${es.length} entries)` : 'entry alone';
    // Never two rows for one entry; a save is booked whole or not at all (its split must add up to the card).
    const covered = es.map((e) => ({ e, why: coveredBy({ id: e.id, cardId: lines.get(e.cardLineId!)!.cardId, cutting: scrapStageOf(e.operation) === 'CUTTING' }, cover) }));
    const first = covered.find((x) => x.why);
    if (first) {
      for (const x of covered) x.why ? skip(x.e, saveLabel, x.why, x.why.includes('older cuts') ? 'card already in "Book scrap from older cuts"' : 'entry already has / is named in a scrap row') : skip(x.e, saveLabel, `another entry of the same save (#${first.e.id}) is already covered – the save is skipped whole`, 'rest of a covered save');
      continue;
    }
    const cutting = scrapStageOf(es[0].operation) === 'CUTTING';
    const multi = es.length > 1;
    const sameLineTwice = new Set(es.map((e) => e.cardLineId)).size < es.length;
    const notes: string[] = [];
    // Rejected pcs: only as recorded. A save total over several marks is not split (no guessing which mark had them).
    const rej = multi ? 0 : s.extras.rejectedPcs;
    if (multi && s.extras.rejectedPcs > 0) notes.push(`rejected ${s.extras.rejectedPcs} pcs recorded for the whole save (${es.length} marks) – not per mark, not booked`);
    let groupExtra: Map<number, Record<string, unknown>> | null = null;
    if (cutting && multi && !sameLineTwice) {
      const cut = await cuttingSplitForCard(lines.get(es[0].cardLineId!)!.cardId, es.map((e) => ({ cardLineId: e.cardLineId!, pcs: e.qtyMade, rejectedPcs: 0 })), s.extras.barsUsed).catch(() => null);
      groupExtra = new Map(es.map((e) => [e.id, cut ? { share: cut.shares.get(e.cardLineId!) ?? null, group: s.group, groupBars: cut.totals.bars, groupBasis: cut.basis } : { group: s.group }]));
    } else if (cutting && multi) notes.push(`bars used recorded for several entries of the same mark – bars estimated per entry from the card`);
    for (const e of es) {
      const extra = groupExtra?.get(e.id) ?? (multi && !sameLineTwice ? { group: s.group } : multi ? {} : { barsUsed: s.extras.barsUsed });
      const a = { entryId: e.id, cardLineId: e.cardLineId!, operation: e.operation, qty: e.qtyMade, machineId: e.machineId, date: dateOf(e), labourBy: e.labourBy, operatorName: e.operatorName, contractorPartyId: e.contractorPartyId, rejectedPcs: rej, rejectReason: rej > 0 ? s.extras.rejectReason : null, ...extra };
      const calc = await stageScrapCalc(a);
      if ('note' in calc) {
        nothing++;
        detail.push({ ...base(e), Save: saveLabel, Status: 'NOTHING TO BOOK', Why: calc.note || 'no scrap at this stage (no rejected pcs recorded)' });
        continue;
      }
      let rowId: number | string = '';
      if (apply) rowId = (await writeStageScrap(a, calc, { name: user!.name })).id;
      written++;
      kgTotal += calc.kg;
      if (calc.missing) missingN++;
      const po = orders.get(calc.l.orderId) ?? `#${calc.l.orderId}`;
      lite.push({ date: a.date, source: 'STAGE_AUTO', stage: calc.stage === 'OTHER' ? e.operation.toUpperCase() : calc.stage, section: calc.c.sectionLabel ?? calc.c.sectionKey, order: po, machine: e.machineCode, kg: calc.kg, inputKg: calc.inputKg });
      detail.push({
        ...base(e),
        Section: calc.c.sectionLabel ?? calc.c.sectionKey,
        Bars: calc.bars ?? '',
        'Input kg': calc.inputKg ?? '',
        'Pieces kg': calc.outputKg ?? '',
        'Offcut kg (to stock)': calc.offcutKg ?? '',
        'Kerf / end loss kg': calc.endLossKg ?? '',
        'Rejected pcs': calc.rej || '',
        'Rejected kg': calc.rejKg ?? '',
        'Scrap kg': calc.kg,
        Basis: calc.basis,
        'Size missing': calc.missing ?? '',
        Save: saveLabel,
        Status: apply ? 'BOOKED' : 'WOULD BOOK',
        'Scrap row': rowId,
        Why: notes.join(' · '),
      });
    }
  }
  for (const e of after) {
    if (cover.byEntry.has(e.id)) continue;
    skip(e, '', `saved after the auto-scrap went live (${live!.toISOString()}) – left to the live entry path`, 'saved after the auto-scrap went live (no row)');
  }

  const totals = (dim: 'stage' | 'order') => scrapTotalsBy(lite, dim).map((t) => ({ [dim === 'stage' ? 'Stage' : 'Order']: t.key, Rows: t.rows, 'Scrap kg': t.kg, 'Input kg (cutting)': t.inputKg, 'Scrap % of input': t.pct ?? '' }));
  return {
    Summary: [
      { item: apply ? 'APPLY – scrap rows written (edit_logs); Undo deletes them' : 'DRY RUN – nothing written', value: '' },
      { item: 'Auto-scrap went live (first STAGE_AUTO row)', value: live ? live.toISOString() : 'no STAGE_AUTO row yet – every entry is older' },
      { item: 'Scrap columns (migration 20261214130000_scrap_from_stage_entries)', value: cols ? 'applied' : 'NOT applied – apply is refused' },
      { item: 'Card entries checked (pcs > 0, on a card line)', value: entries.length - noLine },
      { item: 'Entries saved before the auto-scrap', value: before.length },
      { item: `Scrap rows ${apply ? 'written' : 'to write'}`, value: written },
      { item: 'Scrap kg', value: r3(kgTotal) },
      { item: 'Rows with "size missing" (kg/m or drawing features not on file – 0 kg, never guessed)', value: missingN },
      { item: 'Entries with nothing to book (square bar → keyway bin, other stage without rejected pcs)', value: nothing },
      ...[...skipped.entries()].map(([k, n]) => ({ item: `Skipped – ${k}`, value: n })),
      { item: 'Entries not on a card line (manual / unmapped – no scrap path)', value: noLine },
      { item: 'Check after apply', value: 'Run BAR_SPLIT_CHECK_0912 (Dry run): the re-booked cutting saves show OK; skipped ones stay NOT BOOKED' },
    ],
    'By stage': totals('stage'),
    'By order': totals('order'),
    'Per entry': detail,
  };
}
