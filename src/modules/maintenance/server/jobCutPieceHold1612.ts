// CUT_PIECE_HOLD_1612 (Puja 16-12-2026 "recheck list m dalo tab tak assign krk rkho"): loose cut pieces that may be entered
// twice are put on the physical count list and held for one order until counted: section put on its master key, count
// pending, note "[RECHECK] held for <PO>". Held pieces are never taken by the stock rule (Puja decides). pcs never changed.
//  Box: section=<as on the Stock page>; length=<mm>; order=WO-<id>; to=<master section, when the stock one is not in it>
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const CUT_PIECE_HOLD_LABEL = 'Cut pieces in stock: recheck list + held for one order until counted (Puja 16-12-2026, 15 pcs 100x50 2200 mm → NC26Y-00016). Dry run lists the rows; apply writes the note, the master section and "count pending" – pieces are never changed. Undo = rows back.';
export const CUT_PIECE_HOLD_INPUT_HELP = 'section=100X50X6; length=2200; order=WO-10; to=ISMC 100x50';

type Row = Record<string, unknown>;

export async function runCutPieceHold1612(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const s = (k: string) => String(ctx.input?.[k] ?? '').trim();
  const summary: Row[] = [{ Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written' }, { Item: 'Box', Value: ctx.inputText ?? '' }];
  const stop = (why: string): JobReport => ({ Summary: [...summary, { Item: 'Result', Value: `Nothing done – ${why}` }] });
  const wo = /^WO-(\d+)$/i.exec(s('order'));
  const length = Number(s('length'));
  if (!wo || !s('section') || !(length > 0)) return stop('give section, length and order (WO-<id>) in the box');
  const { prisma } = await import('@/lib/prisma');
  const { isRecheckHeld, recheckNote } = await import('@/lib/rm/metFromStock');
  const { keyWithMaster } = await import('@/modules/sections/server/keys');
  const order = await prisma.order.findUnique({ where: { id: Number(wo[1]) }, select: { id: true, poNumber: true, cancelStatus: true } });
  if (!order || order.cancelStatus) return stop(`no live order ${s('order')}`);
  const want = s('section').toUpperCase().replace(/\s+/g, '');
  const rows = (await prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 }, lengthMm: length }, orderBy: { id: 'asc' } })).filter((r) => [r.sectionKey, r.sectionLabel ?? ''].some((x) => x.toUpperCase().replace(/\s+/g, '') === want) && !isRecheckHeld(r.note));
  if (!rows.length) return stop('no such free cut pieces (or already held)');
  const asked = new Set((await prisma.stockAllocation.findMany({ where: { sourceKind: 'CUT_PIECE', sourceId: { in: rows.map((r) => r.id) }, status: 'PENDING' }, select: { sourceId: true } })).map((a) => a.sourceId));
  const toKey = s('to') ? await keyWithMaster(s('to')) : null;
  const master = toKey ? await prisma.sectionMaster.findUnique({ where: { sectionKey: toKey }, select: { sectionKey: true, label: true } }) : null;
  const target = master ? { key: master.sectionKey, label: master.label } : null;
  if (s('to') && !target) return stop(`section ${s('to')} is not in the section master`);
  const take = rows.filter((r) => !asked.has(r.id));
  const sheet = rows.map((r) => ({ Row: r.id, Section: r.sectionLabel ?? r.sectionKey, 'Length mm': r.lengthMm, Pcs: r.pcs, Note: r.note, 'Section after': target?.label ?? r.sectionLabel ?? r.sectionKey, State: asked.has(r.id) ? 'already asked / assigned – left' : 'held + count pending' }));
  const pcs = take.reduce((t, r) => t + r.pcs, 0);
  if (apply) {
    await prisma.$transaction(async (tx) => {
      for (const r of take) {
        const data = { note: recheckNote(order.poNumber, r.note), physicalVerificationPending: true, ...(target ? { sectionKey: target.key, sectionLabel: target.label } : {}), updatedAt: new Date() };
        await tx.cutPieceStock.update({ where: { id: r.id }, data });
        await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: r.id, fieldName: 'recheck hold', oldValue: JSON.stringify({ section: r.sectionKey, note: r.note, countPending: r.physicalVerificationPending }), newValue: JSON.stringify({ section: target?.key ?? r.sectionKey, note: data.note, countPending: true }), userName: user!.name } });
      }
    });
  }
  summary.push({ Item: 'Result', Value: `${pcs} pcs in ${take.length} row(s) ${apply ? 'held' : 'to be held'} for ${order.poNumber} and on the count list` });
  return { Summary: summary, Rows: sheet };
}

/** Undo: section, note and count state of the run's rows as in its copy. */
export async function undoCutPieceHold(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const b = bk('cut_piece_stock');
  const ids = (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'cut_piece_stock' AND field_name = 'recheck hold' AND user_name = $1`, [runUser])).rows.map((x) => Number(x.id));
  if (!b || !ids.length) return 'no cut piece was held';
  const n = (await c.query(`UPDATE cut_piece_stock x SET section_key = b.section_key, section_label = b.section_label, note = b.note, physical_verification_pending = b.physical_verification_pending, updated_at = now() FROM ${b} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids])).rowCount;
  return `${n} cut piece row(s) back as before`;
}
