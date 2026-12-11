// Legacy cycle (BOM_BACKFILL_0612 step 3) as one reusable server function (rule 243, Puja 11-12-2026: "update the
// legacy data in the app by backward mapping"). Called by the Maintenance job BOM_BACKFILL_0612 and by the Tally
// mapping run after every Tally load (src/modules/finance/server/tallyMapping.ts), so new Tally purchases / sales
// extend the cycles that are still open. Rules in src/lib/legacy/legacyCycle.ts (+ mapOrderCycle parts in
// src/lib/legacy/bomBackfill.ts). Written to legacy_cycle_entries only (migration 20261211210000) – never live stock,
// open indent MT, RM pending, cockpit or cash flow. A complete entry is never touched; an extended entry keeps its id
// (old -> new values in edit_logs, field EXTENDED; the Maintenance Undo restores it from the run's copy).
// No 'server-only' import and prisma loaded lazily, like the Maintenance jobs (command-line wrappers import them).
import { billedKg, type CyclePurchase } from '@/lib/legacy/bomBackfill';
import { cycleEntryComplete, planLegacyCycle, type CycleEntry, type CycleOrderLine, type CyclePlanLine, type CycleSale } from '@/lib/legacy/legacyCycle';
import { LEGACY_INDENT_STATUS } from '@/lib/legacy/legacyIndent';

export const CYCLE_TABLE_MIGRATION = '20261211210000_legacy_cycle_entries';
export const CYCLE_PO_BY = 'Legacy cycle (Tally purchase)';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export interface LegacyCycleRun {
  /** legacy_cycle_entries exists (migration applied). */
  cycleTable: boolean;
  /** Every line looked at, per order (NEW / EXTEND / SAME). */
  byOrder: Map<number, CyclePlanLine[]>;
  inserted: number;
  extended: number;
  unchanged: number;
  /** Complete entries (PO mapped + sold) left alone. */
  kept: number;
  /** Indent lines that got their PO from one clear Tally purchase. */
  poSet: number;
  recon: { qtyTolPct: number; poWaitDays: number };
}

/**
 * One cycle run. apply = write (needs the user and the table); dry run = the plan only. extra = lines a Maintenance dry
 * run would make (indentLineId 0). tag = job name in the edit_logs.
 */
export async function runLegacyCycle(opts: { apply: boolean; user: { id: number | null; name: string } | null; extra?: CycleOrderLine[]; tag?: string }): Promise<LegacyCycleRun> {
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { sectionFromItem, isSteelItem } = await import('@/lib/stores/tallyIncoming');
  const { reconSettings } = await import('@/modules/finance/server/reconcile');
  const { DEFAULT_RECON } = await import('@/lib/finance/reconcile');
  const tag = opts.tag ?? 'LEGACY_CYCLE';
  const user = opts.user;

  const has = async (q: ReturnType<typeof sql>) => ((await prisma.$queryRaw<{ n: number }[]>(q).catch(() => [{ n: 0 }]))[0]?.n ?? 0) > 0;
  const linkCol = await has(sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'register_lines' AND column_name = 'app_indent_line_id'`);
  const cycleTable = await has(sql`SELECT count(*)::int AS n FROM pg_class WHERE relname = 'legacy_cycle_entries' AND relkind = 'r'`);
  const rs = await reconSettings().catch(() => DEFAULT_RECON);
  const recon = { qtyTolPct: rs.qtyTolPct, poWaitDays: rs.poWaitDays };
  const empty: LegacyCycleRun = { cycleTable, byOrder: new Map(), inserted: 0, extended: 0, unchanged: 0, kept: 0, poSet: 0, recon };

  // Stored entries (a complete one is never looked at again; an open one is extended).
  const entryRows = cycleTable
    ? await prisma
        .$queryRaw<{ id: number; order_id: number; indent_line_id: number | null; po_ref: string | null; supplier: string | null; purchase_ids: string[] | null; received_kg: number; assigned_kg: number; sold_kg: number; sales_ids: string[] | null; po_status: string; status: string; candidates: unknown; note: string | null }[]>(sql`
          SELECT id, order_id, indent_line_id, po_ref, supplier, tl_purchase_ids::text[] AS purchase_ids, received_kg::float AS received_kg, assigned_kg::float AS assigned_kg,
                 sold_kg::float AS sold_kg, tl_sales_ids::text[] AS sales_ids, po_status, status, candidates, note
          FROM legacy_cycle_entries ORDER BY id`)
        .catch(() => [])
    : [];
  const entries: CycleEntry[] = entryRows.map((e) => ({
    id: e.id, orderId: e.order_id, indentLineId: e.indent_line_id, poRef: e.po_ref, supplier: e.supplier, purchaseIds: e.purchase_ids ?? [], receivedKg: Number(e.received_kg) || 0,
    assignedKg: Number(e.assigned_kg) || 0, soldKg: Number(e.sold_kg) || 0, salesIds: e.sales_ids ?? [], poStatus: e.po_status as CycleEntry['poStatus'], status: e.status as CycleEntry['status'],
    candidates: Array.isArray(e.candidates) ? (e.candidates as CycleEntry['candidates']) : null, note: e.note,
  }));

  // Every LEGACY indent line (oldest first).
  const legLines = await prisma.rmIndentLine.findMany({
    where: { indent: { status: LEGACY_INDENT_STATUS } },
    select: { id: true, indentId: true, sectionKey: true, forMark: true, wtKg: true, orderRef: true, orderedToName: true, indent: { select: { orderId: true } } },
    orderBy: { id: 'asc' },
  });
  const regOfLine = linkCol
    ? new Map((await prisma.$queryRaw<{ id: number; app_indent_line_id: number }[]>(sql`SELECT id, app_indent_line_id FROM register_lines WHERE app_indent_line_id IS NOT NULL`).catch(() => [])).map((r) => [r.app_indent_line_id, r.id]))
    : new Map<number, number>();
  const lines: CycleOrderLine[] = legLines.map((l) => ({
    orderId: l.indent.orderId, indentLineId: l.id, indentId: l.indentId, registerLineId: regOfLine.get(l.id) ?? null, mark: l.forMark, sectionKey: l.sectionKey,
    kg: l.wtKg === null || l.wtKg === undefined ? 0 : Number(l.wtKg), poRef: l.orderRef, supplier: l.orderedToName,
  }));
  const extra = opts.extra ?? [];
  // Nothing open (every line has a complete entry): no Tally data needed.
  const complete = new Set(entries.filter((e) => e.indentLineId && cycleEntryComplete(e, recon.qtyTolPct)).map((e) => e.indentLineId));
  if (!extra.length && lines.every((l) => complete.has(l.indentLineId))) return { ...empty, kept: lines.length };

  // Tally sales of the orders (credit notes out), kg = billed kg × share.
  const salesRows = await prisma
    .$queryRaw<{ id: bigint; order_id: number; share: number; qty: number | null; uom: string | null; voucher_date: Date }[]>(sql`
      SELECT s.id, l.order_id, l.share::float AS share, s.qty::float AS qty, s.uom, s.voucher_date
      FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
      WHERE l.tl_table = 'tl_sales' AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%'`)
    .catch(() => []);
  const salesByOrder = new Map<number, CycleSale[]>();
  for (const s of salesRows) salesByOrder.set(s.order_id, [...(salesByOrder.get(s.order_id) ?? []), { id: String(s.id), date: ymd(s.voucher_date)!, kg: (billedKg(s.qty, s.uom) ?? 0) * s.share }]);

  // Tally purchases (steel, kg units) with their sections: item name, else the per-voucher size (generic items).
  const purRows = await prisma
    .$queryRaw<{ id: bigint; voucher_no: string | null; voucher_date: Date; party_name: string | null; order_ref: string | null; item_name: string | null; qty: number | null; uom: string | null; rate: number | null }[]>(sql`
      SELECT id, voucher_no, voucher_date, party_name, order_ref, item_name, qty::float AS qty, uom, rate::float AS rate FROM tl_purchase`)
    .catch(() => []);
  const sizeRows = await prisma.$queryRaw<{ tl_purchase_id: bigint; section_key: string }[]>(sql`SELECT tl_purchase_id, section_key FROM tally_voucher_size`).catch(() => []);
  const sizeOf = new Map<string, string[]>();
  for (const s of sizeRows) sizeOf.set(String(s.tl_purchase_id), [...(sizeOf.get(String(s.tl_purchase_id)) ?? []), s.section_key]);
  const purchases: CyclePurchase[] = [];
  for (const r of purRows) {
    if (!r.item_name || !isSteelItem(r.item_name)) continue;
    const kg = billedKg(r.qty, r.uom);
    if (kg === null || kg <= 0) continue;
    const k = sectionFromItem(r.item_name);
    const keys = k ? [k] : (sizeOf.get(String(r.id)) ?? []);
    if (!keys.length) continue;
    purchases.push({ id: String(r.id), voucherNo: r.voucher_no, date: ymd(r.voucher_date)!, party: r.party_name, orderRef: r.order_ref, rate: r.rate, kg, sectionKeys: keys });
  }

  const plan = planLegacyCycle({ lines, entries, extra, purchases, salesByOrder }, { poWaitDays: recon.poWaitDays, qtyTolPct: recon.qtyTolPct, poKey: poNoKey });
  const all = [...plan.byOrder.values()].flat();
  const out: LegacyCycleRun = { ...empty, byOrder: plan.byOrder, kept: plan.kept, unchanged: all.filter((l) => l.action === 'SAME').length };
  if (!(opts.apply && user && cycleTable)) return out;

  for (const [orderId, ls] of plan.byOrder) {
    const todo = ls.filter((l) => l.action !== 'SAME' && (l.action === 'EXTEND' || l.indentLineId));
    if (!todo.length) continue;
    await prisma.$transaction(
      async (tx) => {
        for (const l of todo) {
          if (l.newPo && l.indentLineId) {
            await tx.rmIndentLine.update({
              where: { id: l.indentLineId },
              data: { orderedToKind: 'SUPPLIER', orderedToName: l.newPo.supplier, orderRef: l.newPo.ref.slice(0, 100), orderRate: l.newPo.rate, orderDate: new Date(`${l.newPo.date}T00:00:00Z`), orderNote: `${l.note}`.slice(0, 500), orderedByName: CYCLE_PO_BY },
            });
            await tx.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: l.indentLineId, fieldName: 'order_ref', oldValue: l.poRef, newValue: JSON.stringify({ ...l.newPo, tallyPurchase: l.purchaseIds, job: tag }), userId: user.id || null, userName: user.name } });
            out.poSet++;
          }
          const poRef = l.newPo?.ref ?? l.poRef;
          const supplier = l.newPo?.supplier ?? l.supplier;
          const purchaseIds = l.purchaseIds.map((x) => BigInt(x));
          const salesIds = l.salesIds.map((x) => BigInt(x));
          const candidates = l.candidates.length ? JSON.stringify(l.candidates) : null;
          if (l.action === 'NEW') {
            await tx.$executeRaw(sql`
              INSERT INTO legacy_cycle_entries (order_id, indent_id, indent_line_id, register_line_id, mark_no, section_key, po_ref, supplier, tl_purchase_ids, received_kg, assigned_kg, sold_kg, tl_sales_ids, po_status, status, candidates, note, source, created_by_name)
              VALUES (${orderId}, ${l.indentId || null}, ${l.indentLineId || null}, ${l.registerLineId}, ${l.mark}, ${l.sectionKey}, ${poRef}, ${supplier},
                ${purchaseIds}::bigint[], ${l.receivedKg}, ${r3(l.kg)}, ${l.soldKg}, ${salesIds}::bigint[], ${l.poStatus}, ${l.status},
                ${candidates}::jsonb, ${l.note.slice(0, 1000)}, 'LEGACY_CYCLE', ${user.name})`);
            out.inserted++;
          } else {
            const b = l.before!;
            await tx.$executeRaw(sql`
              UPDATE legacy_cycle_entries SET po_ref = ${poRef}, supplier = ${supplier}, tl_purchase_ids = ${purchaseIds}::bigint[], received_kg = ${l.receivedKg}, assigned_kg = ${r3(l.kg)},
                sold_kg = ${l.soldKg}, tl_sales_ids = ${salesIds}::bigint[], po_status = ${l.poStatus}, status = ${l.status}, candidates = ${candidates}::jsonb, note = ${l.note.slice(0, 1000)}
              WHERE id = ${l.entryId}`);
            await tx.editLog.create({
              data: {
                tableName: 'legacy_cycle_entries', recordId: l.entryId!, fieldName: 'EXTENDED',
                oldValue: JSON.stringify({ poStatus: b.poStatus, status: b.status, poRef: b.poRef, receivedKg: b.receivedKg, assignedKg: b.assignedKg, soldKg: b.soldKg, purchaseIds: b.purchaseIds, salesIds: b.salesIds }).slice(0, 4000),
                newValue: JSON.stringify({ poStatus: l.poStatus, status: l.status, poRef, receivedKg: l.receivedKg, assignedKg: r3(l.kg), soldKg: l.soldKg, purchaseIds: l.purchaseIds, salesIds: l.salesIds, note: l.note, job: tag }).slice(0, 4000),
                userId: user.id || null, userName: user.name,
              },
            });
            out.extended++;
          }
        }
        const fresh = todo.filter((l) => l.action === 'NEW');
        if (fresh.length) {
          const t = fresh.reduce((a, l) => ({ p: a.p + l.receivedKg, a: a.a + l.kg, s: a.s + l.soldKg }), { p: 0, a: 0, s: 0 });
          await tx.editLog.create({ data: { tableName: 'legacy_cycle_entries', recordId: orderId, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, lines: fresh.length, purchasedKg: r3(t.p), assignedKg: r3(t.a), soldKg: r3(t.s), job: tag }), userId: user.id || null, userName: user.name } });
        }
      },
      { timeout: 120_000 },
    );
  }
  return out;
}
