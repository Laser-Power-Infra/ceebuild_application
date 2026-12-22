import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { getPlanSettings } from '@/modules/settings/server';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { reservationOrderId } from '@/lib/stores/stockReservation';
import { MADE_OK_TAG, MADE_TAG } from '@/lib/factory/readyParts';
import { BENT_SHAPES, MADE_STAGES, matchMarks, offcutMarkOf, offcutMarkTag, parseWorkLine, planOffcuts, SHAPES, workText, type DrawingMark, type MarkMatch, type OffcutNeed, type OffcutPlan, type WorkItem } from '@/lib/factory/madeStock';

// Old stock with work done + assigned offcuts (rule 301, Puja 22-12-2026) – rules in src/lib/factory/madeStock.ts.
// Pieces live in cut_piece_stock (tag [MADE] / [MADE OK] in the note), the measured sizes in made_stock_details.

const sql = Prisma.sql;
const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

async function tableReady(): Promise<boolean> {
  return (await prisma.$queryRaw<{ ok: boolean }[]>(sql`SELECT to_regclass('public.made_stock_details') IS NOT NULL AS ok`))[0]?.ok ?? false;
}

async function lengthTolMm(): Promise<number> {
  const date = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const v = pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', date, false)?.value;
  if (v == null) throw new UserError('Length tolerance missing – add BOM_CHECK LEN_TOL_MM in the Costing Master.');
  return Number(v);
}

export interface MadeRow {
  id: number;
  section: string;
  sectionKey: string;
  shape: string;
  stage: string;
  cutLengthMm: number | null;
  finalLengthMm: number | null;
  insideBendMm: number | null;
  heightMm: number | null;
  workLine: string;
  pcs: number;
  typedMark: string | null;
  settledMark: string | null;
  settledOrderId: number | null;
  settledHow: string | null;
  location: string | null;
  byName: string;
  createdAt: string;
}

type Raw = { id: number; section: string; section_key: string; shape: string; stage: string; cut_length_mm: number | null; final_length_mm: unknown; inside_bend_mm: unknown; height_mm: unknown; work_line: string; pcs: number; typed_mark: string | null; settled_mark: string | null; settled_order_id: number | null; settled_how: string | null; location: string | null; created_by_name: string; created_at: Date };
const n = (v: unknown) => (v == null ? null : Number(v));
const view = (r: Raw): MadeRow => ({ id: r.id, section: r.section, sectionKey: r.section_key, shape: r.shape, stage: r.stage, cutLengthMm: r.cut_length_mm, finalLengthMm: n(r.final_length_mm), insideBendMm: n(r.inside_bend_mm), heightMm: n(r.height_mm), workLine: r.work_line, pcs: r.pcs, typedMark: r.typed_mark, settledMark: r.settled_mark, settledOrderId: r.settled_order_id, settledHow: r.settled_how, location: r.location, byName: r.created_by_name, createdAt: r.created_at.toISOString() });

/** Pieces still in stock (pieces given to an order have left the row). */
export async function listMadeStock(id?: number): Promise<{ ready: boolean; rows: MadeRow[] }> {
  if (!(await tableReady())) return { ready: false, rows: [] };
  const rows = await prisma.$queryRaw<Raw[]>(sql`
    SELECT c.id, coalesce(c.section_label, c.section_key) AS section, c.section_key, d.shape, d.stage, d.cut_length_mm, d.final_length_mm, d.inside_bend_mm, d.height_mm,
           d.work_line, c.pcs, d.typed_mark, d.settled_mark, d.settled_order_id, d.settled_how, c.location, d.created_by_name, d.created_at
      FROM made_stock_details d JOIN cut_piece_stock c ON c.id = d.cut_piece_id
     WHERE c.active AND c.pcs > 0 ${id ? sql`AND c.id = ${id}` : sql``}
     ORDER BY d.shape, c.section_key, d.cut_length_mm NULLS LAST, c.id`);
  return { ready: true, rows: rows.map(view) };
}

export async function madeSections(): Promise<{ key: string; label: string }[]> {
  return (await prisma.sectionMaster.findMany({ orderBy: { label: 'asc' }, select: { sectionKey: true, label: true } })).map((s) => ({ key: s.sectionKey, label: s.label }));
}

/** A size box: blank = open (not measured), else a number above 0. */
function size(v: unknown, label: string, whole = false): number | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const x = Number(t);
  if (!(x > 0 && x < 100_000) || (whole && !Number.isInteger(x))) throw new UserError(`${label}: write a ${whole ? 'whole ' : ''}number in mm, or leave it blank.`);
  return x;
}

export async function addMadeStock(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  if (!(await tableReady())) throw new UserError('Table made_stock_details is missing – migration 20261231130000 is not applied yet.');
  const shape = SHAPES.find((s) => s.key === i.shape);
  if (!shape) throw new UserError('Choose the shape.');
  const stage = MADE_STAGES.find((s) => s.key === i.stage);
  if (!stage) throw new UserError('Choose the work done so far.');
  const sec = await prisma.sectionMaster.findUnique({ where: { sectionKey: String(i.sectionKey ?? '') }, select: { sectionKey: true, label: true, grade: true } });
  if (!sec) throw new UserError('Choose the section.');
  const pcs = Number(i.pcs);
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  const cutLen = size(i.cutLengthMm, 'Cut length', true);
  const finalLen = size(i.finalLengthMm, 'Final length');
  const bent = BENT_SHAPES.includes(shape.key);
  const inside = bent ? size(i.insideBendMm, 'Inside bend') : null;
  const height = bent ? size(i.heightMm, 'Height') : null;
  if (cutLen === null && finalLen === null) throw new UserError('Give the cut length, or the final length end to end.');
  const work = parseWorkLine(String(i.workLine ?? ''), cutLen);
  if (work.errors.length) throw new UserError(work.errors.join(' · '));
  const line = workText(work.items);
  const typed = norm(String(i.typedMark ?? '')).slice(0, 100) || null;
  if (!line && stage.key === 'PUNCHING') throw new UserError('Punched pieces need the holes / slots (H18 @ 50, S18/36 @ 65).');
  if (!line && !typed && !bent) throw new UserError('No hole, slot, notch, bend or mark = a plain offcut: add it under Offcuts, not here.');

  // The same pieces may already be in the book: said on save, never changed silently.
  const same = cutLen === null ? [] : await prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 }, sectionKey: sec.sectionKey, lengthMm: cutLen }, select: { id: true, pcs: true, markNo: true } });

  const id = await prisma.$transaction(async (tx) => {
    const text = [shape.en, line, inside && `inside ${inside}`, height && `height ${height}`, finalLen && `final ${finalLen}`].filter(Boolean).join(' · ');
    const c = await tx.cutPieceStock.create({ data: { sectionKey: sec.sectionKey, sectionLabel: sec.label, grade: sec.grade, lengthMm: cutLen ?? 0, pcs, markNo: typed, physicalVerificationPending: false, location: String(i.location ?? '').trim().slice(0, 100) || null, note: `${MADE_TAG} ${text}`.slice(0, 500), createdByName: user.name } });
    await tx.$executeRaw(sql`INSERT INTO made_stock_details (cut_piece_id, shape, stage, cut_length_mm, final_length_mm, inside_bend_mm, height_mm, work_line, typed_mark, created_by_name)
      VALUES (${c.id}, ${shape.key}, ${stage.key}, ${cutLen}, ${finalLen}, ${inside}, ${height}, ${line}, ${typed}, ${user.name})`);
    await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ stockTake: 'work done (rule 301)', shape: shape.key, stage: stage.key, section: sec.sectionKey, cutLen, finalLen, inside, height, line, pcs, typed }), ...auditUser(user) } });
    return c.id;
  });
  const warn = same.length ? ` Check: the book already has ${same.map((s) => `#${s.id} ${s.pcs} pcs${s.markNo ? ` ${s.markNo}` : ''}`).join(', ')} of this section and length – if these are the same pieces, remove one entry.` : '';
  return `Saved #${id}: ${shape.en} ${sec.label} × ${pcs} pcs${line ? ` · ${line}` : ''}.${warn}`;
}

/** Marks of live orders in this section, compared with the piece (drawing record of each mark). */
export async function madeMatches(row: MadeRow): Promise<{ tolMm: number; matches: MarkMatch[] }> {
  const { openNeeds } = await import('@/modules/production/server/openNeed');
  const { markCaptured } = await import('@/modules/drawingValidation/server/service');
  const [tolMm, { lines }] = await Promise.all([lengthTolMm(), openNeeds({ sectionKey: row.sectionKey })]);
  const marks: DrawingMark[] = [];
  for (const orderId of [...new Set(lines.map((l) => l.orderId))]) {
    const cap = await markCaptured(orderId);
    for (const l of lines.filter((x) => x.orderId === orderId)) {
      const c = cap.get(norm(l.markNo));
      const holes = c?.captured.holes ?? null;
      const slots = (c?.features ?? []).filter((f) => f.kind === 'SLOT');
      const work: WorkItem[] | null =
        (holes === null && !slots.length) || slots.some((x) => x.positionMm == null) // a slot without its place = not read fully
          ? null
          : [
              ...(holes ?? []).map((h) => ({ kind: 'HOLE' as const, a: h.diaMm, b: null, pos: h.positionMm })),
              // Slot length: its own field, else the size written in the note ("18x36 slot").
              ...slots.map((s) => ({ kind: 'SLOT' as const, a: s.sizeMm ?? null, b: s.lengthMm ?? (Number(/\d+(?:\.\d+)?\s*[x×*/]\s*(\d+(?:\.\d+)?)\s*slot/i.exec(s.note ?? '')?.[1]) || null), pos: s.positionMm! })),
            ];
      marks.push({ orderId, mark: l.markNo, sectionKey: l.sectionKey, lengthMm: l.lengthMm || null, work, notches: (c?.features ?? []).filter((f) => f.kind === 'NOTCH').length, bends: c?.captured.bends?.length ?? 0, openPcs: l.need.open });
    }
  }
  const piece = { sectionKey: row.sectionKey, shape: row.shape, cutLengthMm: row.cutLengthMm, insideBendMm: row.insideBendMm, heightMm: row.heightMm, work: parseWorkLine(row.workLine, null).items, typedMark: row.typedMark };
  return { tolMm, matches: matchMarks(piece, marks, tolMm) };
}

/**
 * Settle the mark: everything agrees = at once; something cannot be checked = only with a remark of what was checked by
 * hand; a difference = refused (the piece stays in stock with its reason). A settled row is used for that mark only.
 */
export async function settleMadeMark(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const row = (await listMadeStock(Number(i.id) || -1)).rows[0];
  if (!row) throw new UserError('Stock row not found.');
  if (row.settledMark) throw new UserError(`Mark ${row.settledMark} is already set on this row.`);
  const orderId = Number(i.orderId);
  const m = (await madeMatches(row)).matches.find((x) => x.orderId === orderId && norm(x.mark) === norm(String(i.mark ?? '')) && x.drawingLengthMm === (Number(i.lengthMm) || null));
  if (!m) throw new UserError('This mark is no longer on a live order in this section.');
  const remark = String(i.remark ?? '').trim();
  if (m.result === 'DIFFERENT') throw new UserError(`Not as per drawing: ${m.differences.join('; ')}.`);
  if (m.result === 'CHECK' && remark.length < 3) throw new UserError(`Write what was checked by hand: ${m.notChecked.join('; ')}.`);
  const len = m.drawingLengthMm ?? row.cutLengthMm;
  if (!len) throw new UserError('No length on the mark – fix the BOM line first.');
  const how = m.result === 'SAME' ? 'Same as drawing' : `Checked by hand: ${remark}`.slice(0, 400);
  await prisma.$transaction(async (tx) => {
    const c = await tx.cutPieceStock.findUnique({ where: { id: row.id } });
    if (!c?.active || !String(c.note ?? '').includes(MADE_TAG)) throw new UserError('The row changed – open it again.');
    await tx.cutPieceStock.update({ where: { id: row.id }, data: { markNo: m.mark, lengthMm: len, note: String(c.note).replace(MADE_TAG, MADE_OK_TAG), updatedAt: new Date() } });
    await tx.$executeRaw(sql`UPDATE made_stock_details SET settled_mark = ${m.mark}, settled_order_id = ${orderId}, settled_how = ${how}, settled_by_name = ${user.name}, settled_at = now() WHERE cut_piece_id = ${row.id}`);
    await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: row.id, fieldName: 'mark_no (matched with drawing)', oldValue: `${c.markNo ?? '–'} · ${c.lengthMm || 'open'} mm`, newValue: `${m.mark} · ${len} mm · ${worksOrderNo(orderId)} · ${how}`, ...auditUser(user) } });
  });
  return `#${row.id}: mark ${m.mark} set (${how}).`;
}

/** Wrong entry: the person who made it on the same day, or Admin; only while no mark is settled. */
export async function removeMadeStock(idIn: unknown, user: AuthUser): Promise<string> {
  const row = (await listMadeStock(Number(idIn) || -1)).rows[0];
  if (!row) throw new UserError('Stock row not found.');
  const day = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const own = row.byName === user.name && day(new Date(row.createdAt)) === day(new Date()) && !row.settledMark;
  if (!own && !isAdminRole(user.role)) throw new UserError('Only your own entry of today can be removed – ask Admin.');
  await prisma.$transaction([
    prisma.cutPieceStock.update({ where: { id: row.id }, data: { active: false, updatedAt: new Date() } }),
    prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: row.id, fieldName: 'active', oldValue: 'true', newValue: 'false (wrong stock-take entry removed)', ...auditUser(user) } }),
  ]);
  return `#${row.id} removed.`;
}

// ------------------------------------------------------------------ assigned offcuts

export interface AssignedOffcutRow {
  id: number;
  section: string;
  lengthMm: number;
  qty: number;
  orderId: number | null;
  indentNo: string;
  location: string | null;
  /** Marks on record (allocation, cutting job or fixed here). */
  marks: string[];
  /** Worked out now for a row without a mark. */
  plan: OffcutPlan | null;
}

/** Offcuts kept for an order with their mark; without a mark = the cutting plan worked out live from the order's open marks. */
export async function assignedOffcuts(): Promise<AssignedOffcutRow[]> {
  const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, kind: 'OFFCUT', notToCut: null, reservedIndentNo: { not: null } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }, { id: 'asc' }] });
  if (!rows.length) return [];
  const { stockRowRefs } = await import('@/modules/production/server/stockPlanReduce');
  const refs = await stockRowRefs(rows.map((r) => r.id), []);
  const marksOf = (r: (typeof rows)[number]) => {
    const fixed = offcutMarkOf(r.note);
    return [...(fixed ? [`${fixed.mark} × ${fixed.pcs}`] : []), ...(refs.get(`STORE|${r.id}`) ?? [])];
  };
  const bare = rows.filter((r) => !marksOf(r).length && reservationOrderId(r.reservedIndentNo));
  let plans = new Map<number, OffcutPlan>();
  if (bare.length) {
    const { openNeeds } = await import('@/modules/production/server/openNeed');
    const [ps, { lines }] = await Promise.all([getPlanSettings(), openNeeds({ orderIds: [...new Set(bare.map((r) => reservationOrderId(r.reservedIndentNo)!))], excludeStockIds: bare.map((r) => r.id) })]);
    // Pieces already fixed on other offcuts of the order are not planned again.
    const needs: OffcutNeed[] = lines.map((l) => ({ orderId: l.orderId, mark: l.markNo, sectionKey: l.sectionKey, cutLengthMm: l.lengthMm, openPcs: l.need.open }));
    plans = planOffcuts(bare.map((r) => ({ id: r.id, orderId: reservationOrderId(r.reservedIndentNo)!, sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty: r.qty, forLengthMm: r.forPieceLengthMm })), needs, ps.kerfMm);
  }
  return rows.map((r) => ({ id: r.id, section: r.section, lengthMm: r.lengthMm, qty: r.qty, orderId: reservationOrderId(r.reservedIndentNo), indentNo: r.reservedIndentNo!, location: r.location, marks: marksOf(r), plan: plans.get(r.id) ?? null }));
}

/** Put the planned mark on the offcut(s) – one row, or every row that has a plan. */
export async function fixOffcutMarks(idIn: unknown, user: AuthUser): Promise<string> {
  const one = Number(idIn) || null;
  const todo = (await assignedOffcuts()).filter((r) => !r.marks.length && r.plan && (!one || r.id === one));
  if (!todo.length) throw new UserError('No offcut is waiting for a mark with a plan.');
  for (const r of todo) {
    const p = r.plan!;
    await prisma.$transaction(async (tx) => {
      const s = await tx.rmStoreStock.findUnique({ where: { id: r.id } });
      if (!s?.active || s.qty !== r.qty || s.reservedIndentNo !== r.indentNo || offcutMarkOf(s.note)) return;
      const tag = offcutMarkTag(p.mark, p.pcs);
      await tx.rmStoreStock.update({ where: { id: r.id }, data: { forPieceLengthMm: p.cutLengthMm, note: `${tag} ${s.note ?? ''}`.trim().slice(0, 500), updatedByName: user.name } });
      await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.id, fieldName: 'mark fixed on assigned offcut', oldValue: '–', newValue: `${worksOrderNo(r.orderId)} ${p.mark} × ${p.pcs} pcs, cut ${p.cutLengthMm} mm`, ...auditUser(user) } });
    });
  }
  return `Mark put on ${todo.length} offcut row(s).`;
}

