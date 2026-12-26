import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { textSetting } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';
import { skipMove, type OldMove, type SkipWhy } from '@/lib/finance/oldMaterial';

// Moves of stock to another order (rule 311): approved stock allocations (cut pieces, offcuts, bars) and store bars
// assigned to an order (edit_logs of rm_store_stock, written by every assignment, asked or automatic). Where the
// material was bought / cut for = stock_origin (rule 299). Weight = source length × pieces × standard kg/m.

const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const indOrder = (s: string | null | undefined) => {
  const m = /IND-(\d+)-/i.exec(String(s ?? ''));
  return m ? Number(m[1]) : null;
};

export interface OldMaterialRead {
  moves: OldMove[];
  skipped: (OldMove & { why: SkipWhy })[];
  from: string;
}

async function read(): Promise<OldMaterialRead> {
  const from = textSetting(await execSettings(), 'OLD_MATERIAL_SCRAP_FROM');
  const [allocs, assigns, started, sections] = await Promise.all([
    prisma.$queryRaw<{ id: number; order_id: number; source_kind: string; section_key: string; source_length_mm: number; bars: number; mark_no: string; at: Date; from_order: number | null; how: string | null }[]>(Prisma.sql`
      SELECT a.id, a.order_id, a.source_kind, a.section_key, a.source_length_mm, a.bars, a.mark_no, coalesce(a.decided_at, a.created_at) AS at, s.order_id AS from_order, s.how
        FROM stock_allocations a
        LEFT JOIN stock_origin s ON s.source_kind = CASE WHEN a.source_kind = 'CUT_PIECE' THEN 'CUT_PIECE' ELSE 'STORE' END AND s.source_id = a.source_id
       WHERE a.status = 'APPROVED' AND a.bars > 0`),
    prisma.$queryRaw<{ id: number; stock_id: number; old_value: string | null; new_value: string; at: Date; section_key: string; length_mm: number; from_order: number | null; how: string | null }[]>(Prisma.sql`
      SELECT e.id, e.record_id AS stock_id, e.old_value, e.new_value, e.created_at AS at, r.section_key, r.length_mm, s.order_id AS from_order, s.how
        FROM "edit-logs" e JOIN rm_store_stock r ON r.id = e.record_id
        LEFT JOIN stock_origin s ON s.source_kind = 'STORE' AND s.source_id = r.id
       WHERE e.table_name = 'rm_store_stock' AND e.field_name = 'reserved_indent_no' AND e.new_value ~ '^[0-9]+ bar\\(s\\) to IND-[0-9]+-' ORDER BY e.id`),
    prisma.$queryRaw<{ order_id: number; d: string }[]>(Prisma.sql`SELECT order_id, to_char(min(entry_date), 'YYYY-MM-DD') AS d FROM production_entries GROUP BY 1`),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, label: true } }),
  ]);
  const kgm = new Map(sections.map((s) => [s.sectionKey.toUpperCase(), { k: Number(s.kgPerM), label: s.label }]));
  const wt = (key: string, len: number, n: number) => {
    const k = kgm.get(key.toUpperCase())?.k;
    return k && k > 0 ? Math.round(((len * n * k) / 1000) * 1000) / 1000 : null;
  };
  const label = (key: string) => kgm.get(key.toUpperCase())?.label ?? key;
  const all: OldMove[] = allocs.map((a) => ({
    ref: `ALLOC:${a.id}`, date: ymd(a.at), toOrderId: a.order_id, fromOrderId: a.from_order, section: a.section_key, kg: wt(a.section_key, a.source_length_mm, a.bars),
    kind: a.source_kind === 'CUT_PIECE' ? 'CUT_PIECE' : a.source_kind === 'OFFCUT' ? 'OFFCUT' : 'BAR',
    what: `${a.bars} ${a.source_kind === 'CUT_PIECE' ? 'cut piece(s)' : a.source_kind === 'OFFCUT' ? 'offcut(s)' : 'bar(s)'} ${label(a.section_key)} × ${a.source_length_mm} mm for ${a.mark_no}`, how: a.how,
  }));
  // The last assignment of the same bars counts: bars moved on from one order to another leave the first one.
  const open = new Map<string, { m: OldMove; bars: number; key: string; len: number }>();
  for (const e of assigns) {
    const n = Number(/^(\d+)/.exec(e.new_value)?.[1] ?? 0);
    const to = indOrder(e.new_value);
    if (!n || !to) continue;
    const before = indOrder(e.old_value);
    if (before) {
      const p = open.get(`${e.stock_id}|${before}`);
      if (p) {
        p.bars -= n;
        if (p.bars <= 0) open.delete(`${e.stock_id}|${before}`);
      }
    }
    const k = `${e.stock_id}|${to}`;
    const cur = open.get(k);
    const bars = (cur?.bars ?? 0) + n;
    open.set(k, { bars, key: e.section_key, len: e.length_mm, m: { ref: `ASSIGN:${e.id}`, date: ymd(e.at), toOrderId: to, fromOrderId: e.from_order, section: e.section_key, kg: null, what: '', how: e.how } });
  }
  for (const x of open.values()) all.push({ ...x.m, kind: 'BAR', kg: wt(x.key, x.len, x.bars), what: `${x.bars} bar(s) ${label(x.key)} × ${x.len} mm` });
  const startOf = new Map(started.map((s) => [s.order_id, s.d]));
  const out: OldMaterialRead = { moves: [], skipped: [], from };
  for (const m of all) {
    const why = skipMove(m, startOf.get(m.toOrderId) ?? null, from);
    if (why) out.skipped.push({ ...m, why });
    else out.moves.push(m);
  }
  return out;
}

/** One read per page. A missing table (stock_origin) = no moves, never a broken page. */
export const oldMaterial = cache(async (): Promise<OldMaterialRead> =>
  read().catch((e: Error) => {
    console.error('[old-material]', e.message);
    return { moves: [], skipped: [], from: '' };
  }),
);
export const oldMaterialFresh = read;
