// STAGE_REBOOK_1012 – order-wise proportional booking of the cutting entries already made on combined bar cards
// (backlog 3.4, Puja 08-12-2026 point 9: "Re-run this booking for existing entries so current order summaries are corrected;
// show me before/after Cut MT per order"). Same rule as the live entry (src/lib/factory/stageFlow.ts rebookGroup): on a
// card, the cutting pieces of one cut length shared by marks of SEVERAL orders are split by the card plan (planned pcs per
// mark), never more than planned per mark; pieces the next stage of a line already took stay on it; pieces above the
// group's plan stay where they are. Pieces of different lengths are different pieces – never moved.
// Dry run = report: "Bar card → orders split" per card and order (booked vs plan), old → new per line, Cut MT per order
// before / after. Apply = one correction entry per changed line (− on the line that had too many, + on the line that had
// too few; entries are never overwritten), its order / mark booking (production_entries), the line / card status and
// OVERRUN flags, and a scrap re-split row per correction (bars, input kg, offcut, kerf / end loss of the changed lines
// re-split by the new pieces – the group adds up to 0, so the card totals stay). Everything in edit_logs with the run user;
// Undo deletes the rows and puts line / card status and flags back from the run's copy. A re-run finds the cards already
// by the split and changes nothing.
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { cardSplitCheck, rebookGroup, REBOOK_TAG } from '@/lib/factory/stageFlow';
import { splitExact } from '@/lib/production/barSplit';

export const STAGE_REBOOK_LABEL =
  'Stage entry – re-book older cutting entries of combined bar cards order-wise (backlog 3.4, Puja 08-12-2026): on every card the cutting pieces of one cut length shared by marks of several orders are split by the card plan (never more than planned per mark; pieces the next stage already took stay; surplus over the plan stays where it is); dry run = "Bar card → orders split" per card / order, old → new per line, Cut MT per order before / after; apply = correction entries (− / +) with their order · mark booking, line / card status, OVERRUN flags and a scrap re-split row each (edit_logs); Undo deletes them and restores status / flags; a re-run changes nothing';

const sql = Prisma.sql;
type Row = Record<string, unknown>;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const CUT = ['CROPPING', 'SHEARING'];

interface LineRow {
  id: number;
  cardId: number;
  cardNo: string;
  orderId: number;
  poNumber: string;
  markNo: string;
  len: number;
  planned: number;
  route: string[];
  status: string;
  sectionKey: string;
  sectionLabel: string | null;
  barMm: number;
  cardBars: number;
  cardStatus: string;
}

export async function runStageRebook(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { stageScrapColumns } = await import('@/modules/production/server/stageScrap');

  // Cards with a cut length shared by marks of at least two orders (combined bar cards).
  const cardIds = (
    await prisma.$queryRaw<{ id: number }[]>(sql`SELECT DISTINCT card_id AS id FROM production_card_line GROUP BY card_id, cut_length_mm HAVING count(DISTINCT order_id) >= 2`)
  ).map((r) => Number(r.id));
  const empty: JobReport = { Summary: [{ item: apply ? 'APPLY' : 'DRY RUN', value: 'no combined bar card (one cut length over marks of several orders) – nothing to re-book' }] };
  if (!cardIds.length) return empty;

  const raw = await prisma.planCardLine.findMany({
    where: { cardId: { in: cardIds } },
    select: { id: true, cardId: true, cardNo: true, orderId: true, poNumber: true, markNo: true, cutLengthMm: true, plannedPcs: true, processRoute: true, status: true, card: { select: { sectionKey: true, sectionLabel: true, barLengthMm: true, barsUsed: true, status: true } } },
    orderBy: { id: 'asc' },
  });
  const lines: LineRow[] = raw.map((l) => ({
    id: l.id,
    cardId: l.cardId,
    cardNo: l.cardNo,
    orderId: l.orderId,
    poNumber: l.poNumber,
    markNo: l.markNo,
    len: l.cutLengthMm,
    planned: l.plannedPcs,
    route: ((l.processRoute as { op: string }[]) ?? []).map((r) => String(r.op)),
    status: l.status,
    sectionKey: l.card.sectionKey,
    sectionLabel: l.card.sectionLabel,
    barMm: l.card.barLengthMm,
    cardBars: l.card.barsUsed,
    cardStatus: l.card.status,
  }));
  const made = await prisma.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: lines.map((l) => l.id) } }, _sum: { qtyMade: true } });
  const madeOf = (id: number, op: string | undefined) => (op ? (made.find((m) => m.cardLineId === id && m.operation === op)?._sum.qtyMade ?? 0) : 0);
  const cutOp = (l: LineRow) => l.route.find((o) => CUT.includes(o)) ?? 'CROPPING';
  const nextOp = (l: LineRow) => l.route[l.route.indexOf(cutOp(l)) + 1];
  const kgm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(lines.map((l) => l.sectionKey))] } }, select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const mt = (l: LineRow, pcs: number) => ((kgm.get(l.sectionKey) ?? 0) * l.len * pcs) / 1e6;

  const splitRows: Row[] = [];
  const lineRows: Row[] = [];
  const orderMt = new Map<string, { before: number; after: number }>();
  type Change = { l: LineRow; old: number; next: number; delta: number; group: string };
  const changes: Change[] = [];
  let groupsN = 0;
  let groupsMoved = 0;
  let movedPcs = 0;
  for (const cardId of cardIds) {
    const cl = lines.filter((l) => l.cardId === cardId);
    if (!cl.length) continue;
    // "Bar card → orders split" (pieces) of the card as it stands.
    const chk = cardSplitCheck(cl.map((l) => ({ key: String(l.id), orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, lengthMm: l.len, planned: l.planned, booked: madeOf(l.id, cutOp(l)) })));
    for (const o of chk.orders) splitRows.push({ Card: cl[0].cardNo, 'Section × bar': `${cl[0].sectionLabel ?? cl[0].sectionKey} × ${cl[0].barMm} × ${cl[0].cardBars}`, 'PO no.': o.poNumber, 'Planned pcs': o.planned, 'Booked pcs (now)': o.booked, 'By the card split': o.bySplit, 'Over plan': o.overPlan, Status: chk.status, Flags: chk.flags.join('; ').slice(0, 500) });
    const byLen = new Map<number, LineRow[]>();
    for (const l of cl) byLen.set(l.len, [...(byLen.get(l.len) ?? []), l]);
    for (const [len, g] of byLen) {
      const multi = g.length >= 2 && new Set(g.map((l) => l.orderId)).size >= 2;
      const r = multi ? rebookGroup(g.map((l) => ({ key: String(l.id), planned: l.planned, cut: madeOf(l.id, cutOp(l)), taken: madeOf(l.id, nextOp(l)) }))) : null;
      if (multi) groupsN++;
      if (r && r.moved > 0) {
        groupsMoved++;
        movedPcs += r.moved;
      }
      for (const l of g) {
        const x = r?.lines.find((y) => y.key === String(l.id));
        const old = madeOf(l.id, cutOp(l));
        const next = x ? x.new : old;
        const k = l.poNumber;
        const m = orderMt.get(k) ?? { before: 0, after: 0 };
        m.before += mt(l, old);
        m.after += mt(l, next);
        orderMt.set(k, m);
        if (!multi) continue;
        lineRows.push({
          Card: l.cardNo,
          'Cut length': len,
          'PO no.': l.poNumber,
          Mark: l.markNo,
          Planned: l.planned,
          'Cut booked (old)': old,
          'Cut booked (new)': next,
          Change: next - old,
          'Next stage took': madeOf(l.id, nextOp(l)),
          Status: r!.status === 'OK' ? 'OK – already by the card split' : next !== old ? 'RE-BOOK' : 'unchanged',
          Note: x?.note ?? '',
        });
        if (x && x.delta !== 0) changes.push({ l, old, next, delta: x.delta, group: `${cardId}-${len}` });
      }
    }
  }
  const mtRows = [...orderMt.entries()]
    .map(([po, v]) => ({ 'PO no.': po, 'Cut MT before': r3(v.before), 'Cut MT after': r3(v.after), Change: r3(v.after - v.before) }))
    .sort((a, b) => Math.abs(b.Change) - Math.abs(a.Change) || String(a['PO no.']).localeCompare(String(b['PO no.'])));

  const done: Row[] = [];
  if (apply && changes.length) {
    const by = user!.name;
    const run = /#(\d+)/.exec(by)?.[1] ?? 'x';
    const cols = await stageScrapColumns();
    const log = (tx: typeof prisma, table: string, id: number, field: string, from: unknown, to: unknown) =>
      tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user!.id, userName: by } });
    const groups = new Map<string, Change[]>();
    for (const c of changes) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
    for (const [gk, cs] of groups) {
      const cardId = cs[0].l.cardId;
      const entryGroup = `RB${run}-${gk}`;
      // Machine / date / shift of the group's last cutting entry (the correction is dated as the cutting, never today).
      const lastCut = await prisma.cardEntry.findFirst({ where: { cardLineId: { in: lines.filter((l) => l.cardId === cardId && l.len === cs[0].l.len).map((l) => l.id) }, operation: { in: CUT }, qtyMade: { gt: 0 } }, orderBy: { id: 'desc' }, select: { id: true, machineId: true, machineCode: true, entryDate: true, enteredAt: true, shift: true } });
      if (!lastCut) continue;
      const entryDate = lastCut.entryDate ?? new Date(`${new Date(lastCut.enteredAt.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`);
      // Scrap of the changed lines (their live STAGE_AUTO cutting rows), re-split by the new pieces.
      type S = { line: number; bars: number; input: number; offcut: number; loss: number };
      const old: S[] = cols
        ? await prisma.$queryRaw<S[]>(sql`SELECT e.card_line_id AS line, coalesce(sum(s.bars_used), 0)::float AS bars, coalesce(sum(s.input_kg), 0)::float AS input, coalesce(sum(s.offcut_kg), 0)::float AS offcut, coalesce(sum(s.end_loss_kg), 0)::float AS loss
            FROM scrap_entries s JOIN production_entry e ON e.entry_id = s.production_entry_id
            WHERE s.deleted_at IS NULL AND s.source = 'STAGE_AUTO' AND s.stage = 'CUTTING' AND e.card_line_id IN (${Prisma.join(cs.map((c) => c.l.id))}) GROUP BY 1`)
        : [];
      const sumOf = (f: keyof Omit<S, 'line'>) => r3(old.reduce((t, s) => t + Number(s[f] ?? 0), 0));
      const w = cs.map((c) => c.next);
      const re = { bars: splitExact(sumOf('bars'), w), input: splitExact(sumOf('input'), w), offcut: splitExact(sumOf('offcut'), w), loss: splitExact(sumOf('loss'), w) };
      const oldOf = (id: number, f: keyof Omit<S, 'line'>) => Number(old.find((s) => Number(s.line) === id)?.[f] ?? 0);
      await prisma.$transaction(
        async (tx) => {
          const t = tx as unknown as typeof prisma;
          for (const [i, c] of cs.entries()) {
            const l = c.l;
            const op = cutOp(l);
            const remark = `${REBOOK_TAG}: ${c.old} → ${c.next} pcs (card split of ${l.len} mm over the orders; run #${run})`;
            const pe = await tx.productionEntry.create({
              data: { orderId: l.orderId, entryDate, shift: lastCut.shift ?? 'A', machineId: lastCut.machineId, operation: op, markNo: l.markNo.trim().toUpperCase(), pieces: c.delta, remarks: `Card ${l.cardNo} – ${remark}`, createdById: user!.id, createdByName: by, sectionKey: l.sectionKey, lengthMm: l.len, autoMapped: true },
            });
            await log(t, 'production_entries', pe.id, 'CREATED (STAGE_REBOOK_1012)', null, JSON.stringify({ card: l.cardNo, mark: l.markNo, op, pieces: c.delta }));
            const e = await tx.cardEntry.create({
              data: { cardId: l.cardId, cardNo: l.cardNo, cardLineId: l.id, orderId: l.orderId, operation: op, machineId: lastCut.machineId, machineCode: lastCut.machineCode, qtyMade: c.delta, remark, sectionKey: l.sectionKey, lengthMm: l.len, productionEntriesId: pe.id, enteredBy: by, enteredById: user!.id, entryDate, shift: lastCut.shift, splitGroup: entryGroup },
            });
            await log(t, 'production_entry', e.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ card: l.cardNo, line: l.id, po: l.poNumber, mark: l.markNo, op, qty: c.delta, old: c.old, new: c.next, group: entryGroup }));
            if (cols) {
              const d = { bars: r3(re.bars[i] - oldOf(l.id, 'bars')), input: r3(re.input[i] - oldOf(l.id, 'input')), offcut: r3(re.offcut[i] - oldOf(l.id, 'offcut')), loss: r3(re.loss[i] - oldOf(l.id, 'loss')) };
              const out = r3(((kgm.get(l.sectionKey) ?? 0) * l.len * c.delta) / 1000);
              const basis = `${REBOOK_TAG}: ${c.old} → ${c.next} pcs; bars / input / offcut / kerf of the re-booked lines re-split by the new pieces (group adds up to 0)`;
              const [s] = await tx.$queryRaw<{ id: number }[]>(sql`INSERT INTO scrap_entries (entry_date, source, section_key, section_label, card_id, ref, kg, remarks, created_by_name,
                  production_entry_id, stage, operation, order_id, mark_no, machine_id, input_kg, output_kg, bars_used, offcut_kg, end_loss_kg, entry_group, group_bars_used, basis, size_missing)
                VALUES (${entryDate}::date, 'STAGE_AUTO', ${l.sectionKey}, ${l.sectionLabel}, ${l.cardId}, ${`Card ${l.cardNo} · entry #${e.id}`}, ${d.loss}, ${`${op} ${l.markNo}: ${basis}`.slice(0, 1000)}, ${by},
                  ${e.id}, 'CUTTING', ${op}, ${l.orderId}, ${l.markNo.toUpperCase()}, ${lastCut.machineId}, ${d.input}, ${out}, ${d.bars}, ${d.offcut}, ${d.loss}, ${entryGroup}, 0, ${basis}, false)
                RETURNING id`);
              await log(t, 'scrap_entries', s.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ entry: e.id, ...d, output: out, group: entryGroup }));
            }
            // Line status (a cut-only route closes on its cutting), OVERRUN flag of the line.
            const last = l.route[l.route.length - 1] ?? op;
            if (last === op) {
              const st = c.next >= l.planned ? 'CLOSED' : 'OPEN';
              const cur = await tx.planCardLine.findUnique({ where: { id: l.id }, select: { status: true } });
              if (cur && cur.status !== st) {
                await tx.planCardLine.update({ where: { id: l.id }, data: { status: st, closedAt: st === 'CLOSED' ? new Date() : null } });
                await log(t, 'production_card_line', l.id, 'status', cur.status, `${st} (${REBOOK_TAG})`);
              }
            }
            if (c.next <= l.planned) {
              const ex = await tx.dailyException.findMany({ where: { kind: 'OVERRUN', cardLineId: l.id, operation: op, status: 'OPEN' }, select: { id: true } });
              for (const x of ex) {
                await tx.dailyException.update({ where: { id: x.id }, data: { status: 'CLEARED', pieces: 0, clearedByName: by, clearedAt: new Date(), clearNote: `${REBOOK_TAG}: ${c.next} of ${l.planned} planned after the card split` } });
                await log(t, 'daily_exceptions', x.id, 'status', 'OPEN', 'CLEARED (re-booked)');
              }
            }
            done.push({ Card: l.cardNo, 'PO no.': l.poNumber, Mark: l.markNo, 'Old pcs': c.old, 'New pcs': c.next, 'Correction entry': e.id, 'Order booking': pe.id, Scrap: cols ? 're-split row' : 'scrap columns not applied – no scrap row' });
          }
          const openLines = await tx.planCardLine.count({ where: { cardId, status: 'OPEN' } });
          const card = await tx.planCard.findUnique({ where: { id: cardId }, select: { status: true } });
          const cst = openLines === 0 ? 'CLOSED' : 'IN_PROGRESS';
          if (card && card.status !== cst) {
            await tx.planCard.update({ where: { id: cardId }, data: { status: cst, closedAt: cst === 'CLOSED' ? new Date() : null } });
            await log(t, 'production_card', cardId, 'status', card.status, `${cst} (${REBOOK_TAG})`);
          }
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
    }
    const { fillEntryKg } = await import('@/modules/production/server/dailyPlan');
    await fillEntryKg().catch(() => 0);
  }

  return {
    Summary: [
      { item: apply ? 'APPLY' : 'DRY RUN – nothing written', value: `${cardIds.length} combined bar card(s), ${groupsN} cut length(s) shared by several orders` },
      { item: 'Cut lengths to re-book (not by the card split)', value: groupsMoved },
      { item: 'Pieces moved between orders / marks', value: movedPcs },
      { item: 'Lines changed', value: changes.length },
      { item: apply ? 'Correction entries written' : 'Correction entries an apply would write', value: apply ? done.length : changes.length },
      { item: 'Rule', value: 'split by the card plan (planned pcs per mark), never more than planned per mark; pieces at the next stage stay; surplus over the plan stays; different lengths never moved' },
      { item: 'Check after apply', value: 'Stage entry › Cutting: "Bar card → orders split" OK on these cards; BAR_SPLIT_CHECK_0912 shows the re-split groups OK' },
    ],
    'Bar card → orders split': splitRows,
    'Old → new per line': lineRows,
    'Cut MT per order': mtRows,
    ...(apply ? { Applied: done } : {}),
  };
}
