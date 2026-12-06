// Old indents of closed contracts (Puja 06-12-2026: "old jitne closed contracts h unka bhi indent auto create krk uska
// bhi mapping k sath link krdo" – "only if sale affected against them"). Rules in src/lib/legacy/legacyIndent.ts.
//
// Scope: orders with a sale effected (Tally sale linked in tl_order_links, app invoice / dispatch, legacy dispatch)
// and register marks (repeated lines ignored) not yet linked to an indent line. Per order: one indent per old indent
// no. (LG-<order>-<CIND…>) and one "from old stock" indent (LG-<order>-STOCK), status LEGACY (record only – never
// pending, no receipt / stock created), one line per mark, register_lines.app_indent_line_id = the line. Purchase =
// Power BI PO lines of the indent (legacy reference); the PO no. on the line links the Tally purchase (T05 recon).
//
// DRY RUN (default) – writes NOTHING, makes reports/legacy-indents-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/legacy_indents_closed.ts
// APPLY – after Puja approves the report, after the DB backup and migration 20261208190000_legacy_indent_link:
//   ... --apply --by <admin username>
// A re-run adds nothing (linked marks are skipped, an existing LG- indent is reused).
import { LEGACY_INDENT_LABEL, LEGACY_INDENT_STATUS, planLegacyIndents, type LegacyIndentPlan, type LegacyRegLine } from '@/lib/legacy/legacyIndent';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Old indents of closed contracts with a sale (rules above). */
export async function runLegacyIndents(ctx: JobCtx): Promise<JobReport> {
  const apply = ctx.apply;
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  const col = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'register_lines' AND column_name = 'app_indent_line_id'`);
  const linkCol = (col[0]?.n ?? 0) > 0;
  if (apply && !linkCol) throw new Error('Migration 20261208190000_legacy_indent_link is not applied – apply it first.');

  // ---- orders with a sale effected
  const sold = await loadSoldOrders();
  const orderIds = [...sold.keys()];

  const regRows = orderIds.length
    ? await prisma.$queryRaw<Record<string, unknown>[]>(sql`
        SELECT id, order_id, mark_no, section, section_key, indent_kind, indent_no, rm_order_length_mm, rm_kg_per_m, rm_order_qty, rm_indent_wt_kg, req_kg, req_nos, length_mm
        FROM register_lines WHERE duplicate_of_id IS NULL AND order_id IN (${Prisma.join(orderIds)}) ${linkCol ? sql`AND app_indent_line_id IS NULL` : sql``}
        ORDER BY order_id, id`)
    : [];
  const lines: LegacyRegLine[] = regRows.map((r) => ({
    id: Number(r.id), orderId: Number(r.order_id), markNo: (r.mark_no as string) ?? null, section: (r.section as string) ?? null, sectionKey: (r.section_key as string) ?? null,
    indentKind: String(r.indent_kind ?? 'NONE'), indentNo: (r.indent_no as string) ?? null, rmOrderLengthMm: num(r.rm_order_length_mm), rmKgPerM: num(r.rm_kg_per_m),
    rmOrderQty: num(r.rm_order_qty), rmIndentWtKg: num(r.rm_indent_wt_kg), reqKg: num(r.req_kg), reqNos: num(r.req_nos), lengthMm: num(r.length_mm),
  }));
  const cinds = [...new Set(lines.map((l) => l.indentNo).filter((x): x is string => !!x))];
  const [poRaw, sm, orders] = await Promise.all([
    cinds.length ? prisma.erpPoLine.findMany({ select: { poNo: true, indentNo: true, party: true, itemName: true, rate: true, poQty: true, grnQty: true, orderDate: true } }).catch(() => []) : Promise.resolve([]),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true, client: true } }),
  ]);
  const po = poRaw.map((p) => ({ poNo: p.poNo, indentNo: p.indentNo, party: p.party, itemName: p.itemName, rate: num(p.rate), poQty: num(p.poQty), grnQty: num(p.grnQty), orderDate: ymd(p.orderDate) }));
  const kgm = new Map(sm.map((s) => [s.sectionKey.toUpperCase(), Number(s.kgPerM)]));
  const O = new Map(orders.map((o) => [o.id, o]));
  const stdBar = (await import('@/modules/settings/server').then((m) => m.getPlanSettings()).catch(() => null))?.stdBarMm ?? undefined;
  const plan = planLegacyIndents(lines, po, (k) => kgm.get(k.toUpperCase()) ?? null, stdBar);
  const poNos = [...new Set(plan.indents.flatMap((i) => i.lines.map((l) => l.orderRef)).filter((x): x is string => !!x))];
  const tl = poNos.length ? await prisma.tlPurchase.findMany({ where: { orderRef: { in: poNos } }, select: { voucherNo: true, voucherDate: true, orderRef: true } }).catch(() => []) : [];
  const tallyOf = (ref: string | null) => (ref ? tl.filter((t) => t.orderRef === ref).map((t) => `${t.voucherNo ?? '–'} ${ymd(t.voucherDate) ?? ''}`).join(', ') : '');

  // ---- apply
  let indentsMade = 0;
  let linesMade = 0;
  if (apply) {
    const w = await writeLegacyIndents(plan.indents, user!);
    indentsMade = w.indentsMade;
    linesMade = w.linesMade;
  }

  // ---- report
  const sheets: Record<string, Record<string, unknown>[]> = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Orders with a sale effected', Value: orderIds.length },
      { Item: 'Register marks not yet linked', Value: lines.length },
      { Item: 'Old indents (LEGACY)', Value: apply ? `${indentsMade} created` : plan.indents.length },
      { Item: 'Indent lines (one per mark, linked)', Value: apply ? linesMade : plan.indents.reduce((a, i) => a + i.lines.length, 0) },
      { Item: 'Lines with the purchase traced (PO no.)', Value: plan.indents.reduce((a, i) => a + i.lines.filter((l) => l.orderRef).length, 0) },
      { Item: 'Marks not indented (no indent / section) – listed', Value: plan.skipped.length },
      { Item: 'Link column on the server', Value: linkCol ? 'yes' : 'NO – apply migration 20261208190000_legacy_indent_link before --apply' },
    ],
    Indents: plan.indents.map((i) => ({ Order: O.get(i.orderId)?.poNumber ?? i.orderId, Client: O.get(i.orderId)?.client ?? '', 'Sale effected': [...(sold.get(i.orderId) ?? [])].join(', '), 'App indent': i.indentNo, 'Old indent': i.oldIndentNo ?? 'from old stock', Lines: i.lines.length, Kg: Math.round(i.lines.reduce((a, l) => a + (l.wtKg ?? 0), 0)) })),
    'Lines (mark mapping)': plan.indents.flatMap((i) => i.lines.map((l) => ({ Order: O.get(i.orderId)?.poNumber ?? i.orderId, 'App indent': i.indentNo, 'Register line': l.registerLineId, Mark: l.forMark, Section: l.sectionLabel ?? l.sectionKey, 'Bar mm': l.barLengthMm, Bars: l.bars, Kg: l.wtKg, 'Ordered to': l.orderedToKind, Supplier: l.orderedToName ?? '', 'PO no.': l.orderRef ?? '', Rate: l.orderRate ?? '', 'PO date': l.orderDate ?? '', 'Tally purchase': tallyOf(l.orderRef), Note: l.note }))),
    'Not indented': plan.skipped.map((s) => ({ Order: O.get(s.orderId)?.poNumber ?? s.orderId, 'Register line': s.registerLineId, Mark: s.mark, Reason: s.reason })),
  };
  return sheets;
}

/** Orders with a sale effected (Tally sale linked, app invoice / dispatch, legacy dispatch) and how. Shared with BOM_BACKFILL_0612. */
export async function loadSoldOrders(): Promise<Map<number, Set<string>>> {
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  const sold = new Map<number, Set<string>>();
  const add = (rows: { order_id: number | null }[], how: string) => {
    for (const r of rows) if (r.order_id) sold.set(r.order_id, (sold.get(r.order_id) ?? new Set()).add(how));
  };
  add(await prisma.$queryRaw<{ order_id: number }[]>(sql`SELECT DISTINCT order_id FROM tl_order_links WHERE tl_table = 'tl_sales'`).catch(() => []), 'Tally sale');
  add(await prisma.$queryRaw<{ order_id: number }[]>(sql`SELECT DISTINCT order_id FROM invoices`).catch(() => []), 'app invoice');
  add(await prisma.$queryRaw<{ order_id: number }[]>(sql`SELECT DISTINCT order_id FROM dispatches`).catch(() => []), 'app dispatch');
  add(await prisma.$queryRaw<{ order_id: number | null }[]>(sql`SELECT DISTINCT eff_order_id AS order_id FROM lg_v_dispatch WHERE lg_row_active(lg_row_id)`).catch(() => []), 'legacy dispatch');
  return sold;
}

/**
 * Writes LEGACY indents planned by planLegacyIndents (an existing LG- indent is reused), one line per register mark,
 * register_lines.app_indent_line_id linked, edit_logs per indent / line. created_by_name = the run user (Undo).
 * Shared with BOM_BACKFILL_0612.
 */
export async function writeLegacyIndents(indents: LegacyIndentPlan[], user: { id: number; name: string }): Promise<{ indentsMade: number; linesMade: number }> {
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  let indentsMade = 0;
  let linesMade = 0;
  for (const ip of indents) {
    await prisma.$transaction(async (tx) => {
      let ind = await tx.rmIndent.findUnique({ where: { indentNo: ip.indentNo }, select: { id: true } });
      if (!ind) {
        ind = await tx.rmIndent.create({
          data: { orderId: ip.orderId, indentNo: ip.indentNo, kind: 'PRIMARY', strategy: 'MIXED', status: LEGACY_INDENT_STATUS, settings: { legacy: true, source: 'register', remark: LEGACY_INDENT_LABEL }, totalBars: 0, totalWtKg: 0, remarks: `${LEGACY_INDENT_LABEL}${ip.oldIndentNo ? ` – old indent ${ip.oldIndentNo}` : ' – from old stock'}`, createdById: user.id, createdByName: user.name, erpIndentNo: ip.oldIndentNo },
          select: { id: true },
        });
        await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ remark: LEGACY_INDENT_LABEL, orderId: ip.orderId, indentNo: ip.indentNo, oldIndentNo: ip.oldIndentNo }), userId: user.id, userName: user.name } });
        indentsMade++;
      }
      for (const l of ip.lines) {
        const line = await tx.rmIndentLine.create({
          data: { indentId: ind.id, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, bars: l.bars, kgPerM: l.kgPerM, wtKg: l.wtKg, orderedToKind: l.orderedToKind, orderedToName: l.orderedToName, orderRef: l.orderRef, orderRate: l.orderRate, orderDate: l.orderDate ? new Date(`${l.orderDate}T00:00:00Z`) : null, orderNote: `${l.note} – register line #${l.registerLineId}`, orderedByName: 'Legacy (register)' },
          select: { id: true },
        });
        await tx.$executeRaw(sql`UPDATE register_lines SET app_indent_line_id = ${line.id} WHERE id = ${l.registerLineId} AND app_indent_line_id IS NULL`);
        await tx.editLog.create({ data: { tableName: 'register_lines', recordId: l.registerLineId, fieldName: 'app_indent_line_id', oldValue: null, newValue: JSON.stringify({ remark: LEGACY_INDENT_LABEL, indentNo: ip.indentNo, indentLineId: line.id }), userId: user.id, userName: user.name } });
        linesMade++;
      }
      const tot = await tx.rmIndentLine.aggregate({ where: { indentId: ind.id }, _sum: { bars: true, wtKg: true } });
      await tx.rmIndent.update({ where: { id: ind.id }, data: { totalBars: tot._sum.bars ?? 0, totalWtKg: tot._sum.wtKg ?? 0 } });
    }, { timeout: 60_000 });
  }
  return { indentsMade, linesMade };
}
