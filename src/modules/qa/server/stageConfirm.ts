import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { addQaRecord } from './service';
import type { AuthUser } from '@/lib/auth/server';

// Puja 23-12-2026: "Dekh kar napa hua hai, bas entry nahi hui … koi difference nahi tha, jo tha exact aya".
// Production entries (cutting; punching / drilling / notching / bending) without an F-02 stage record are listed on
// the QC page; the QC person (or Admin) who checked them ticks "measured – matched the drawing" and confirms. One
// F-02 record per order · mark · stage · day is saved IN THAT PERSON'S NAME (actual = drawing, pieces made = checked,
// OK). Nothing is recorded without that confirmation; a mark with a deviation is left out and entered with its real
// readings on the order's QA tab.
const STAGE_OF: Record<string, 'CUTTING' | 'DRILLING'> = { CUTTING: 'CUTTING', PUNCHING: 'DRILLING', DRILLING: 'DRILLING', NOTCHING: 'DRILLING', BENDING: 'DRILLING' };
export interface PendingStageCheck { key: string; orderId: number; poNumber: string; markNo: string; stage: 'CUTTING' | 'DRILLING'; day: string; pcs: number; len: number | null; drg: string | null; machine: string | null }

export async function pendingStageChecks(): Promise<PendingStageCheck[]> {
  const rows = await prisma.$queryRaw<{ orderId: number; poNumber: string; markNo: string; op: string; day: string; pcs: number; len: number | null; drg: string | null; machine: string | null }[]>(Prisma.sql`
    SELECT l.order_id AS "orderId", max(l.po_number) AS "poNumber", l.mark_no AS "markNo", upper(e.operation) AS op,
      to_char(coalesce(e.entry_date, (e.entered_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM-DD') AS day,
      sum(e.qty_made)::int AS pcs, max(l.cut_length_mm) AS len, max(l.approved_drawing_no) AS drg, string_agg(DISTINCT e.machine_code, ', ') AS machine
    FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id
    WHERE e.qty_made > 0 AND upper(e.operation) = ANY(${Object.keys(STAGE_OF)})
    GROUP BY l.order_id, l.mark_no, upper(e.operation), 5 ORDER BY 5 DESC, 1, 3`);
  const groups = new Map<string, PendingStageCheck>();
  for (const r of rows) {
    const stage = STAGE_OF[r.op];
    const key = `${r.orderId}|${r.markNo}|${stage}|${r.day}`;
    const g = groups.get(key);
    if (g) g.pcs = stage === 'DRILLING' ? Math.max(g.pcs, r.pcs) : g.pcs + r.pcs;
    else groups.set(key, { key, orderId: r.orderId, poNumber: r.poNumber, markNo: r.markNo, stage, day: r.day, pcs: r.pcs, len: r.len, drg: r.drg, machine: r.machine });
  }
  const have = await prisma.$queryRaw<{ k: string }[]>(Prisma.sql`
    SELECT order_id || '|' || coalesce(mark_no, '') || '|' || stage || '|' || to_char(record_date, 'YYYY-MM-DD') AS k
    FROM qa_records WHERE form = 'STAGE' AND stage IN ('CUTTING', 'DRILLING') AND voided_at IS NULL`);
  const done = new Set(have.map((h) => h.k));
  return [...groups.values()].filter((g) => !done.has(g.key));
}

export async function confirmStageChecks(input: { keys?: unknown; confirmed?: unknown }, user: AuthUser): Promise<{ created: number; failed: string[] }> {
  if (input.confirmed !== true) throw new UserError('Tick "measured at the shop – matched the drawing" to confirm.');
  const keys = Array.isArray(input.keys) ? input.keys.map(String) : [];
  if (!keys.length) throw new UserError('Pick the lines that were checked.');
  const pending = new Map((await pendingStageChecks()).map((p) => [p.key, p]));
  const remark = `Measured at the shop, no deviation (actual = drawing) – confirmed by ${user.name} on ${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}.`;
  let created = 0;
  const failed: string[] = [];
  for (const k of keys) {
    const g = pending.get(k);
    if (!g) continue;
    const row = g.stage === 'CUTTING'
      ? { markNo: g.markNo, drgLength: g.len ?? '', actLength: g.len ?? '', squareness: 'OK', pcs: g.pcs, result: 'OK' }
      : { markNo: g.markNo, holeDia: 'As drawing / OK', pitch: 'As drawing / OK', edgeDist: 'As drawing / OK', notchBend: 'As drawing / OK', pcs: g.pcs, result: 'OK' };
    try {
      await addQaRecord(g.orderId, { form: 'STAGE', lotType: 'ORDER', stage: g.stage, markNo: g.markNo, recordDate: g.day, header: { drawingNo: g.drg ?? '', machine: g.machine ?? '' }, rows: [row], result: 'PASS', remarks: remark }, user);
      created++;
    } catch (e) {
      failed.push(`${g.poNumber} ${g.markNo} ${g.day}: ${e instanceof Error ? e.message.slice(0, 100) : 'failed'}`);
    }
  }
  return { created, failed };
}
