// CUT_PIECE_KEYS_2112 (rule 290, Puja 21-12-2026 "check if its updated in stock main source sheet"): cut-piece stock rows
// stored under a bare size key ("50X6", "100X50X6") are put on their section master key (FLAT50X6, ISMC100X50) with the
// master label, so the Stock page, reports and every match show one section. Only rows whose key changes; pcs, length,
// note never touched. Dry run lists them; Undo = key + label back from the run's copy.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const CUT_PIECE_KEYS_LABEL = 'Cut-piece stock on the section master key (rule 290, Puja 21-12-2026): rows stored under a bare size ("50X6", "100X50X6") move to the master section (FLAT50X6, ISMC100X50 …) with its label. Pieces, length and notes are never changed. Dry run lists the rows; Undo = keys back.';

type Row = Record<string, unknown>;

export async function runCutPieceKeys2112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { canonicalStockKey } = await import('@/lib/stores/cutPieceKey');
  const master = await prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true } });
  const keys = new Set(master.map((m) => m.sectionKey.toUpperCase()));
  const labelOf = new Map(master.map((m) => [m.sectionKey.toUpperCase(), m.label]));
  const rows = await prisma.cutPieceStock.findMany({ orderBy: { id: 'asc' }, select: { id: true, sectionKey: true, sectionLabel: true, lengthMm: true, pcs: true, active: true, markNo: true } });
  const change = rows
    .map((r) => ({ r, to: canonicalStockKey(r.sectionKey, keys) }))
    .filter((x) => x.to !== x.r.sectionKey.toUpperCase().replace(/\s+/g, ''));
  const sheet: Row[] = change.map(({ r, to }) => ({ Row: r.id, Active: r.active ? 'yes' : 'no', Mark: r.markNo ?? '–', 'Length mm': r.lengthMm, Pcs: r.pcs, 'Key now': r.sectionKey, 'Label now': r.sectionLabel ?? '–', 'Key after': to, 'Label after': labelOf.get(to) ?? r.sectionLabel ?? '–' }));
  const bare = rows.filter((r) => /^\d/.test(r.sectionKey) && !change.some((x) => x.r.id === r.id));
  if (apply && change.length) {
    await prisma.$transaction(async (tx) => {
      for (const { r, to } of change) {
        const label = labelOf.get(to) ?? r.sectionLabel;
        await tx.cutPieceStock.update({ where: { id: r.id }, data: { sectionKey: to, sectionLabel: label, updatedAt: new Date() } });
        await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: r.id, fieldName: 'section key (rule 290)', oldValue: JSON.stringify({ key: r.sectionKey, label: r.sectionLabel }), newValue: JSON.stringify({ key: to, label }), userName: user!.name } });
      }
    });
  }
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written' },
    { Item: 'Cut-piece rows checked', Value: rows.length },
    { Item: apply ? 'Rows moved to the master key' : 'Rows to move to the master key', Value: change.length },
    { Item: 'Active pcs among them', Value: change.filter((x) => x.r.active).reduce((t, x) => t + x.r.pcs, 0) },
    { Item: 'Bare keys left (no master section fits – check the section master)', Value: bare.length ? [...new Set(bare.map((r) => r.sectionKey))].join(', ') : 'none' },
  ];
  return { Summary: summary, Rows: sheet };
}

/** Undo: key + label of the run's rows as in its copy. */
export async function undoCutPieceKeys(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const b = bk('cut_piece_stock');
  const ids = (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'cut_piece_stock' AND field_name = 'section key (rule 290)' AND user_name = $1`, [runUser])).rows.map((x) => Number(x.id));
  if (!b || !ids.length) return 'no cut-piece key was changed';
  const n = (await c.query(`UPDATE cut_piece_stock x SET section_key = b.section_key, section_label = b.section_label, updated_at = now() FROM ${b} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids])).rowCount;
  return `${n} cut-piece row(s) back on their old key`;
}
