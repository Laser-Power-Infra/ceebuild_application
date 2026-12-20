// Mark corrections from the cutting check of 20-12-2026 (Puja, chat "Mark master" / cutting plan check).
//  1. KESCo DTR fencing (PO N926Y-00023): card PC-261205-002 was planned on the old BOM Rev 1, so the first-off sample
//     pieces were cut at 2000 mm ("1-FCH-2") and 900 mm ("1-FCH-3"). The approved drawing (04-12-2026) made the Type A
//     lengths 1940 / 1000, while Type B 3-FCH-2 = 2000 and 3-FCH-3 = 900. Puja 20-12-2026: no trim – the two pieces are
//     marked against Type B. The two card lines (and the order bookings of their entries) move to 3-FCH-2 / 3-FCH-3;
//     1-FCH-2 / 1-FCH-3 are then cut fresh at 1940 / 1000 from the current BOM.
//  2. LCC Chheligada (PO 42008150) 4P-45: the part drawing and the BOM need 6 nos; the cutting entry (card
//     PC-261202-001, 10-12-2026) is 6, but the order shows 12 made. A booking of 6 for 4P-45 that no cutting entry stands
//     behind is taken off (only when exactly that is found – anything else is reported, not changed).
// Run once at app start (onceFixes once_20261220_kesco_sample_lcc_4p45); every change is written to edit_logs.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

type Row = Record<string, unknown>;
const up = (v: unknown) => String(v ?? '').trim().toUpperCase();
const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);

export const KESCO_PO = 'N926Y-00023';
export const KESCO_CARD = 'PC-261205-002';
/** old card mark + cut length → Type B mark of the same length */
export const KESCO_MOVES: { from: string; len: number; to: string; card: string }[] = [
  { from: '1-FCH-2', len: 2000, to: '3-FCH-2', card: KESCO_CARD },
  // the 900 mm sample is on card PC-261205-006 (traceability 20-12-2026), not -002
  { from: '1-FCH-3', len: 900, to: '3-FCH-3', card: 'PC-261205-006' },
];
export const LCC_PO = '42008150';
export const LCC_MARK = '4P-45';
export const LCC_NEED = 6;

const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function runKescoSampleRemap2012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const by = user?.name ?? 'dry run';
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const summary: Row[] = [];
  const changes: Row[] = [];
  const add = (area: string, record: string, from: unknown, to: unknown, status: string) => {
    const c: Row = { area, record, from: String(from ?? '–'), to: String(to ?? '–'), status };
    changes.push(c);
    return c;
  };

  const orderOf = async (po: string) =>
    (await q(`SELECT id, po_number FROM orders WHERE upper(regexp_replace(po_number, '[^A-Za-z0-9]', '', 'g')) = $1 AND coalesce(cancel_status, '') = '' ORDER BY id DESC LIMIT 1`, key(po)))[0];

  // ------------------------------------------------------------------ 1. KESCo
  const ko = await orderOf(KESCO_PO);
  type Plan = { lineId: number; card: string; from: string; to: string; len: number; pieceId: number | null; drawingFileId: number | null; peIds: number[]; pcs: number; ok: boolean; why: string };
  const plans: Plan[] = [];
  if (!ko) summary.push({ item: `KESCo ${KESCO_PO}`, value: 'order not found – nothing done' });
  else {
    const oid = Number(ko.id);
    const [upl] = await q(`SELECT id FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, oid);
    const pieces = upl ? await q(`SELECT id, mark_no, length_mm FROM bom_pieces WHERE upload_id = $1`, upl.id) : [];
    for (const m of KESCO_MOVES) {
      const lines = await q(`SELECT card_line_id, mark_no, cut_length_mm, planned_pcs, status FROM production_card_line WHERE order_id = $1 AND card_no = $2 AND upper(trim(mark_no)) = $3`, oid, m.card, m.from);
      const piece = pieces.find((p) => up(p.mark_no) === m.to && n(p.length_mm) === m.len);
      const [dr] = await q(`SELECT part_drawing_file_id FROM production_card_line WHERE order_id = $1 AND upper(trim(mark_no)) = $2 AND part_drawing_file_id IS NOT NULL ORDER BY card_line_id DESC LIMIT 1`, oid, m.to);
      if (!lines.length) {
        plans.push({ lineId: 0, card: m.card, from: m.from, to: m.to, len: m.len, pieceId: null, drawingFileId: null, peIds: [], pcs: 0, ok: false, why: `no ${m.from} line on ${m.card} (already moved?)` });
        continue;
      }
      for (const l of lines) {
        const ents = await q(`SELECT entry_id, qty_made, production_entries_id FROM production_entry WHERE card_line_id = $1`, l.card_line_id);
        const why =
          n(l.cut_length_mm) !== m.len ? `cut length on the card is ${l.cut_length_mm}, not ${m.len}` : !piece ? `BOM has no ${m.to} at ${m.len} mm` : '';
        plans.push({
          lineId: Number(l.card_line_id),
          card: m.card,
          from: m.from,
          to: m.to,
          len: m.len,
          pieceId: piece ? Number(piece.id) : null,
          drawingFileId: dr?.part_drawing_file_id != null ? Number(dr.part_drawing_file_id) : null,
          peIds: ents.map((e) => Number(e.production_entries_id)).filter((x) => x > 0),
          pcs: ents.reduce((s, e) => s + n(e.qty_made), 0),
          ok: !why,
          why,
        });
      }
    }
    for (const p of plans)
      add('KESCo card line', `${p.card} line #${p.lineId || '–'} · ${p.len} mm · ${p.pcs} pc(s) cut`, p.from, p.to, p.ok ? (ctx.apply ? 'moved' : 'will move') : `NOT moved – ${p.why}`);
  }

  // ------------------------------------------------------------------ 2. LCC 4P-45
  const lo = await orderOf(LCC_PO);
  let lccDrop: Row | null = null;
  let lccNote = '';
  if (!lo) lccNote = 'order not found – nothing done';
  else {
    const rows = await q(
      `SELECT pe.id, pe.entry_date, pe.pieces, pe.operation, pe.remarks, pe.created_by_name,
              EXISTS (SELECT 1 FROM production_entry c WHERE c.production_entries_id = pe.id) AS has_card_entry
         FROM production_entries pe WHERE pe.order_id = $1 AND upper(trim(pe.mark_no)) = $2 ORDER BY pe.entry_date, pe.id`,
      Number(lo.id),
      LCC_MARK,
    );
    const total = rows.reduce((s, r) => s + n(r.pieces), 0);
    const seen = new Map<unknown, Row>();
    for (const r of rows) seen.set(r.id, add('LCC 4P-45 booking', `#${r.id} · ${String(r.entry_date).slice(0, 10)} · ${r.operation}`, `${r.pieces} pcs${r.has_card_entry ? ' (cutting entry)' : ' (no cutting entry)'}`, '', 'kept'));
    const loose = rows.filter((r) => !r.has_card_entry);
    const backed = rows.filter((r) => r.has_card_entry).reduce((s, r) => s + n(r.pieces), 0);
    if (total > LCC_NEED && backed === LCC_NEED && loose.length === 1 && n(loose[0].pieces) === total - LCC_NEED) {
      lccDrop = loose[0];
      lccNote = `booking #${lccDrop.id} (${lccDrop.pieces} pcs, no cutting entry) ${ctx.apply ? 'taken off' : 'will be taken off'} – made becomes ${LCC_NEED}`;
      const c = seen.get(lccDrop.id);
      if (c) c.status = ctx.apply ? 'taken off' : 'will be taken off';
    } else lccNote = `not changed – bookings total ${total}, backed by cutting entries ${backed}; pattern not clear, check by hand`;
  }

  // ------------------------------------------------------------------ apply
  if (ctx.apply && user) {
    const stamp = 'Puja 20-12-2026';
    await prisma.$transaction(async (tx) => {
      const log = (table: string, id: number, field: string, from: unknown, to: unknown) =>
        tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? ''), newValue: String(to ?? ''), userId: user.id || null, userName: by } });
      for (const p of plans.filter((x) => x.ok)) {
        await tx.$executeRawUnsafe(
          `UPDATE production_card_line SET mark_no = $2, bom_line_id = $3, part_drawing_file_id = coalesce($4, part_drawing_file_id),
                  priority_note = concat_ws(' | ', priority_note, $5::text) WHERE card_line_id = $1`,
          p.lineId,
          p.to,
          p.pieceId,
          p.drawingFileId,
          `Sample cut ${p.len} mm on old BOM Rev 1 – marked against ${p.to} (Type B), no trim; ${p.from} to be cut fresh – ${stamp}`,
        );
        await log('production_card_line', p.lineId, 'mark_no', p.from, `${p.to} (bom line #${p.pieceId})`);
        for (const id of p.peIds) {
          await tx.$executeRawUnsafe(`UPDATE production_entries SET mark_no = $2, remarks = concat_ws(' | ', remarks, $3::text) WHERE id = $1`, id, p.to, `Moved from ${p.from} (sample ${p.len} mm) – ${stamp}`);
          await log('production_entries', id, 'mark_no', p.from, p.to);
        }
      }
      if (lccDrop) {
        const id = Number(lccDrop.id);
        await log('production_entries', id, 'DELETED (4P-45 double booking)', `${lccDrop.pieces} pcs · ${String(lccDrop.entry_date).slice(0, 10)} · ${lccDrop.remarks ?? ''}`, `made = ${LCC_NEED} (cutting entry PC-261202-001) – ${stamp}`);
        await tx.$executeRawUnsafe(`DELETE FROM production_entries WHERE id = $1`, id);
      }
    });
  }

  summary.push(
    { item: 'KESCo sample pieces', value: plans.length ? plans.map((p) => `${p.from} → ${p.to}: ${p.ok ? (ctx.apply ? 'moved' : 'ready') : p.why}`).join('; ') : '–' },
    { item: 'LCC 4P-45', value: lccNote },
    { item: 'Mode', value: ctx.apply ? 'applied' : 'dry run – nothing written' },
  );
  return { Summary: summary, Changes: changes };
}
