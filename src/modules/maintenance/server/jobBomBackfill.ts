// BOM backfill (Puja 06-12-2026: "there should not be any order without a bom if an old order exists without a bom
// please update bom on the backend along with its indent same will be useful for backward mapping"; "but i want
// respective purchase order mapped to it and stock assigned entries to be processed mapped to sales only then the old
// cycle will close"; "non validated bom and indent is ok for backward mapping"). Rules in src/lib/legacy/bomBackfill.ts.
//
// 1. BOM: every order without a bom_uploads row (Cancelled skipped, listed) gets a DRAFT BOM from the first source with
//    pieces: planning register lines (order_id, else PO key / saved Tally ref; order_id set on those lines) > the
//    docket's confirmed quotation item BOMs (copyQuotationBomToOrder) > Tally sales lines mapped to the order (one piece
//    per Tally item, no marks / lengths). No source = "No BOM source – BOM needed".
// 2. Indent (order without rm_indents): sale effected / closed / supply history = LEGACY (register: LG-<order>-<old
//    indent> / -STOCK; else LG-<order>-BOM one line per section); live = DRAFT IND-<order>-n from the draft pieces,
//    never issued.
// 3. Legacy cycle: every LEGACY indent line (new and existing LG-*) without a cycle entry: PO (line PO no. confirmed by
//    the Tally purchase, else one Tally purchase of the section before the first sale) -> received -> assigned to the
//    order + mark -> sold (Tally sales of the order, FIFO). Written to legacy_cycle_entries only (migration
//    20261211210000) – never live stock, open indent MT, RM pending, cockpit or cash flow.
// Every row made is tagged with the run user (system:maint#<run>); Undo removes them and restores register lines /
// indent lines from the run's copy.
import type { AuthUser } from '@/lib/auth/server';
import type { SectionStd } from '@/lib/bom/checks';
import type { RegisterLineForBom } from '@/lib/register/draftBomDb';
import {
  BOM_SOURCE_LABEL,
  DRAFT_BOM_STATUS,
  NO_SOURCE_NOTE,
  PO_STATUS_LABEL,
  TALLY_BOM_FILE,
  TALLY_BOM_SOURCE,
  bomIndentLines,
  bomIndentNo,
  cycleStatus,
  draftIndentLines,
  indentPlanKind,
  mapOrderCycle,
  orderKind,
  pickBomSource,
  poKeyIndex,
  tallyPieces,
  billedKg,
  type BackfillPiece,
  type BomSource,
  type CycleLineIn,
  type CycleLineOut,
  type CyclePurchase,
  type IndentPlanKind,
  type TallySaleLine,
} from '@/lib/legacy/bomBackfill';
import { LEGACY_INDENT_STATUS, planLegacyIndents, type LegacyIndentPlan, type LegacyRegLine } from '@/lib/legacy/legacyIndent';
import { loadSoldOrders, writeLegacyIndents } from './jobLegacyIndents';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const CYCLE_TABLE_MIGRATION = '20261211210000_legacy_cycle_entries';
const CYCLE_PO_BY = 'Legacy cycle (Tally purchase)';

type RegLine = RegisterLineForBom & {
  orderId: number | null;
  poNumber: string;
  sectionKey: string | null;
  indentKind: string;
  indentNo: string | null;
  rmOrderLengthMm: unknown;
  rmOrderQty: unknown;
  rmIndentWtKg: unknown;
};

interface OrderPlan {
  id: number;
  po: string;
  client: string | null;
  state: string | null;
  kind: ReturnType<typeof orderKind>;
  sold: boolean;
  hasIndent: boolean;
  source: BomSource | null;
  regLines: RegLine[];
  regNew: number;
  itemIds: number[];
  tally: TallySaleLine[];
  pieces: number;
  kg: number | null;
  indent: IndentPlanKind;
  legacyPlan: LegacyIndentPlan[];
  note: string[];
  made: { uploadId: number | null; indentNos: string[] };
}

export async function runBomBackfill(ctx: JobCtx): Promise<JobReport> {
  const apply = ctx.apply;
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { normalizeDocketNo } = await import('@/lib/dockets');
  const { sectionFromItem, cleanItem, isSteelItem } = await import('@/lib/stores/tallyIncoming');
  const { draftPieces } = await import('@/lib/register/transform');
  const { writeRegisterDraftBom } = await import('@/lib/register/draftBomDb');
  const { checkPieces } = await import('@/lib/bom/checks');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { reconSettings } = await import('@/modules/finance/server/reconcile');
  const { DEFAULT_RECON } = await import('@/lib/finance/reconcile');

  const has = async (q: ReturnType<typeof sql>) => ((await prisma.$queryRaw<{ n: number }[]>(q).catch(() => [{ n: 0 }]))[0]?.n ?? 0) > 0;
  const linkCol = await has(sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'register_lines' AND column_name = 'app_indent_line_id'`);
  const cycleTable = await has(sql`SELECT count(*)::int AS n FROM pg_class WHERE relname = 'legacy_cycle_entries' AND relkind = 'r'`);
  const ps = await getPlanSettings().catch(() => null);
  const stdBar = ps?.stdBarMm ?? 6000;
  const recon = await reconSettings().catch(() => DEFAULT_RECON);

  // ------------------------------------------------------------ orders without a BOM
  const orders = await prisma.order.findMany({
    where: { bomUploads: { none: {} } },
    select: { id: true, poNumber: true, client: true, state: true, cancelStatus: true, docketNo: true },
    orderBy: { id: 'asc' },
  });
  const allOrders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
  const sold = await loadSoldOrders();
  const withIndent = new Set((await prisma.rmIndent.findMany({ distinct: ['orderId'], select: { orderId: true } })).map((r) => r.orderId));
  const ids = orders.map((o) => o.id);

  // Section master
  const sm = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } });
  const master = new Map<string, SectionStd>(sm.map((s) => [s.sectionKey, { kgPerM: Number(s.kgPerM), approved: s.approved }]));
  const kgm = new Map(sm.map((s) => [s.sectionKey.toUpperCase(), Number(s.kgPerM)]));
  const kgPerMOf = (k: string) => kgm.get(k.toUpperCase()) ?? null;

  // Register lines: on the orders, and without an order but with a matching PO key / saved Tally ref.
  const regSelect = { include: { lot: { select: { planningNo: true } } } } as const;
  const onOrders = ids.length ? await prisma.registerLine.findMany({ where: { duplicateOfId: null, orderId: { in: ids } }, ...regSelect, orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }] }) : [];
  const noOrder = await prisma.registerLine.findMany({ where: { duplicateOfId: null, orderId: null }, ...regSelect, orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }] });
  const aliases = await prisma.$queryRaw<{ order_id: number; alias: string }[]>(sql`SELECT order_id, alias FROM order_ref_aliases`).catch(() => []);
  const { index: poIdx, ambiguous } = poKeyIndex(allOrders.map((o) => ({ id: o.id, poKey: poNoKey(o.poNumber) })), aliases.map((a) => ({ orderId: a.order_id, key: poNoKey(a.alias) })));
  const linkedRegIds = linkCol ? new Set((await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM register_lines WHERE app_indent_line_id IS NOT NULL`).catch(() => [])).map((r) => r.id)) : new Set<number>();
  const regBy = new Map<number, { lines: RegLine[]; fresh: number }>();
  const idSet = new Set(ids);
  for (const l of onOrders) {
    const g = regBy.get(l.orderId!) ?? { lines: [], fresh: 0 };
    g.lines.push(l as unknown as RegLine);
    regBy.set(l.orderId!, g);
  }
  const ambiguousRows: Record<string, unknown>[] = [];
  for (const l of noOrder) {
    const k = poNoKey(l.poNumber);
    if (ambiguous.has(k)) {
      ambiguousRows.push({ 'Register line': l.id, PO: l.poNumber, Mark: l.markNo, Note: 'PO key fits more than one order – left without an order' });
      continue;
    }
    const oid = poIdx.get(k);
    if (!oid || !idSet.has(oid)) continue;
    const g = regBy.get(oid) ?? { lines: [], fresh: 0 };
    g.lines.push(l as unknown as RegLine);
    g.fresh++;
    regBy.set(oid, g);
  }

  // Tally sales lines mapped to the orders (credit notes out). Also the "sold" side of the legacy cycle.
  const salesRows = await prisma
    .$queryRaw<{ id: bigint; order_id: number; share: number; item_name: string | null; qty: number | null; uom: string | null; voucher_no: string | null; voucher_date: Date }[]>(sql`
      SELECT s.id, l.order_id, l.share::float AS share, s.item_name, s.qty::float AS qty, s.uom, s.voucher_no, s.voucher_date
      FROM tl_order_links l JOIN tl_sales s ON s.id = l.tl_row_id
      WHERE l.tl_table = 'tl_sales' AND coalesce(s.voucher_type, '') NOT ILIKE '%credit%'`)
    .catch(() => []);
  const salesBy = new Map<number, typeof salesRows>();
  for (const s of salesRows) salesBy.set(s.order_id, [...(salesBy.get(s.order_id) ?? []), s]);

  // Quotation item BOMs of the docket (confirmed, with in-scope structure lines).
  const quoteItems = new Map<number, number[]>();
  const docketItems = new Map<string, number[]>();
  for (const o of orders) {
    if (!o.docketNo) continue;
    const dk = normalizeDocketNo(o.docketNo).toUpperCase();
    if (!docketItems.has(dk)) {
      const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: normalizeDocketNo(o.docketNo), mode: 'insensitive' } }, select: { id: true } });
      const itemIds = items.map((i) => i.id);
      const boms = itemIds.length ? await prisma.itemBom.findMany({ where: { itemId: { in: itemIds } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, status: true, lines: { where: { category: 'STRUCTURE', scope: 'IN_SCOPE' }, select: { id: true } } } }) : [];
      const latest = new Map<number, (typeof boms)[number]>();
      for (const b of boms) if (!latest.has(b.itemId)) latest.set(b.itemId, b);
      docketItems.set(dk, [...latest.values()].some((b) => b.status === 'CONFIRMED' && b.lines.length > 0) ? itemIds : []);
    }
    const its = docketItems.get(dk)!;
    if (its.length) quoteItems.set(o.id, its);
  }

  const sectionOf = (item: string) => {
    const k = sectionFromItem(item);
    return k ? { section: cleanItem(item), sectionKey: k } : null;
  };

  // ------------------------------------------------------------ plan per order
  const plans: OrderPlan[] = [];
  const skipped: Record<string, unknown>[] = [];
  for (const o of orders) {
    const kind = orderKind(o.cancelStatus);
    if (kind === 'CANCELLED') {
      skipped.push({ Order: o.poNumber, Party: o.client ?? '', State: o.state ?? '', Note: 'Cancelled – skipped' });
      continue;
    }
    const reg = regBy.get(o.id) ?? { lines: [], fresh: 0 };
    const tally: TallySaleLine[] = (salesBy.get(o.id) ?? []).map((s) => ({ itemName: s.item_name, qty: s.qty, uom: s.uom, share: s.share, voucherNo: s.voucher_no, voucherDate: ymd(s.voucher_date) }));
    const tPieces = tallyPieces(tally, sectionOf, kgPerMOf);
    const source = pickBomSource({ REGISTER: reg.lines.length > 0, QUOTATION: quoteItems.has(o.id), TALLY_SALES: tPieces.length > 0 });
    const p: OrderPlan = {
      id: o.id, po: o.poNumber, client: o.client, state: o.state, kind, sold: sold.has(o.id), hasIndent: withIndent.has(o.id), source, regLines: reg.lines, regNew: reg.fresh,
      itemIds: quoteItems.get(o.id) ?? [], tally, pieces: 0, kg: null, indent: 'NONE', legacyPlan: [], note: [], made: { uploadId: null, indentNos: [] },
    };
    if (source === 'REGISTER') {
      const dp = draftPieces(reg.lines.map((l) => ({ rowKey: l.rowKey, markNo: l.markNo, memberDescription: l.memberDescription, itemDescription: l.itemDescription, rmType: l.rmType, section: l.section, lengthMm: num(l.lengthMm), qtyPerSet: num(l.qtyPerSet), setsRequired: num(l.setsRequired), reqNos: num(l.reqNos), reqKg: num(l.reqKg), rmKgPerM: num(l.rmKgPerM), unitWtKg: num(l.unitWtKg), flags: l.flags, planningNo: l.lot.planningNo })));
      p.pieces = dp.length;
      p.kg = r3(dp.reduce((a, x) => a + (x.totalWtKg ?? 0), 0));
      if (reg.fresh) p.note.push(`${reg.fresh} register lines without an order linked by PO key`);
    } else if (source === 'TALLY_SALES') {
      p.pieces = tPieces.length;
      p.kg = r3(tPieces.reduce((a, x) => a + (x.totalWtKg ?? 0), 0));
    } else if (source === 'QUOTATION') p.note.push('Pieces = in-scope structure lines × sets of the confirmed item BOMs');
    // Register LEGACY plan (needs the link column)
    const regLegacyLines: LegacyRegLine[] = reg.lines
      .filter((l) => !linkedRegIds.has(l.id))
      .map((l) => ({ id: l.id, orderId: o.id, markNo: l.markNo, section: l.section, sectionKey: l.sectionKey, indentKind: String(l.indentKind ?? 'NONE'), indentNo: l.indentNo, rmOrderLengthMm: num(l.rmOrderLengthMm), rmKgPerM: num(l.rmKgPerM), rmOrderQty: num(l.rmOrderQty), rmIndentWtKg: num(l.rmIndentWtKg), reqKg: num(l.reqKg), reqNos: num(l.reqNos), lengthMm: num(l.lengthMm) }));
    if (source === 'REGISTER' && linkCol) p.legacyPlan = planLegacyIndents(regLegacyLines, [], kgPerMOf, stdBar).indents;
    p.indent = indentPlanKind({ hasIndent: p.hasIndent, kind, sold: p.sold, source, registerIndentable: p.legacyPlan.length > 0 });
    if (!source) p.note.push(NO_SOURCE_NOTE);
    if (p.indent === 'LEGACY_BOM' && source === 'REGISTER') p.note.push(linkCol ? 'No indent no. on the register lines – LEGACY indent from the BOM' : 'Register link column missing (migration 20261208190000) – LEGACY indent from the BOM');
    plans.push(p);
  }

  // ------------------------------------------------------------ apply: BOM + indent
  const authUser = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  if (apply && user) {
    const { copyQuotationBomToOrder } = await import('@/modules/costing/server/orderLink');
    const { nextIndentNo } = await import('@/modules/rm/server/common');
    for (const p of plans) {
      if (!p.source) continue;
      // BOM (first source that gives pieces; the quotation copy may give none -> Tally)
      let src: BomSource | null = p.source;
      if (src === 'REGISTER') {
        const r = await prisma.$transaction(
          async (tx) => {
            const fresh = p.regLines.filter((l) => l.orderId === null).map((l) => l.id);
            const w = await writeRegisterDraftBom(tx, {
              orderId: p.id, lines: p.regLines, master, setOrderId: true,
              fileName: 'Planning register (BOM backfill 06-12-2026)', sheetName: 'BOM AGAINST PLANING',
              columnMap: { source: 'REGISTER_2811', note: 'One piece per mark; planning lots added up', job: 'BOM_BACKFILL_0612' },
              uploadedById: user.id, uploadedByName: user.name,
              log: { userId: user.id, userName: user.name, extra: { poNumber: p.po, job: 'BOM_BACKFILL_0612', status: DRAFT_BOM_STATUS } },
            });
            if (fresh.length)
              await tx.editLog.create({ data: { tableName: 'register_lines', recordId: p.id, fieldName: 'order_id', oldValue: null, newValue: JSON.stringify({ orderId: p.id, poNumber: p.po, registerLines: fresh.slice(0, 400), rule: 'PO key / saved Tally ref', job: 'BOM_BACKFILL_0612' }).slice(0, 4000), userId: user.id, userName: user.name } });
            return w;
          },
          { timeout: 120_000 },
        );
        p.made.uploadId = r.uploadId;
        p.pieces = r.pieces;
        p.kg = r.kg;
      }
      if (src === 'QUOTATION') {
        const r = await prisma.$transaction((tx) => copyQuotationBomToOrder(tx, p.id, p.itemIds, authUser!), { timeout: 120_000 });
        if (r) {
          p.made.uploadId = r.uploadId;
          p.pieces = r.rows;
          const agg = await prisma.bomPiece.aggregate({ where: { uploadId: r.uploadId }, _sum: { totalWtKg: true } });
          p.kg = r3(Number(agg._sum.totalWtKg ?? 0));
        } else {
          const tp = tallyPieces(p.tally, sectionOf, kgPerMOf);
          src = tp.length ? 'TALLY_SALES' : null;
          p.note.push(`Quotation BOM gave no pieces (no sets)${src ? ' – Tally sales used' : ''}`);
          if (!src) p.note.push(NO_SOURCE_NOTE);
          p.source = src;
        }
      }
      if (src === 'TALLY_SALES') {
        const tp = tallyPieces(p.tally, sectionOf, kgPerMOf);
        const up = await prisma.$transaction(async (tx) => writeTallyBom(tx, p, tp, master, user, checkPieces), { timeout: 120_000 });
        p.made.uploadId = up;
        p.pieces = tp.length;
        p.kg = r3(tp.reduce((a, x) => a + (x.totalWtKg ?? 0), 0));
      }
      if (!p.made.uploadId) {
        p.indent = 'NONE';
        continue;
      }
      // Indent
      p.indent = indentPlanKind({ hasIndent: p.hasIndent, kind: p.kind, sold: p.sold, source: p.source, registerIndentable: p.legacyPlan.length > 0 });
      if (p.indent === 'LEGACY_REGISTER') {
        await writeLegacyIndents(p.legacyPlan, user);
        p.made.indentNos = p.legacyPlan.map((i) => i.indentNo);
      } else if (p.indent === 'LEGACY_BOM' || p.indent === 'DRAFT_FROM_BOM') {
        const pieces = await prisma.bomPiece.findMany({ where: { uploadId: p.made.uploadId }, select: { markNo: true, section: true, sectionKey: true, lengthMm: true, totalQty: true, totalWtKg: true, kgPerM: true } });
        const pcs = pieces.map((x) => ({ markNo: x.markNo, section: x.section, sectionKey: x.sectionKey, lengthMm: x.lengthMm, totalQty: num(x.totalQty), totalWtKg: num(x.totalWtKg), kgPerM: num(x.kgPerM) }));
        const no = await prisma.$transaction(
          async (tx) => {
            if (p.indent === 'LEGACY_BOM') {
              const indentNo = bomIndentNo(p.id);
              if (await tx.rmIndent.findUnique({ where: { indentNo }, select: { id: true } })) return null;
              const lines = bomIndentLines(pcs, kgPerMOf, stdBar);
              const ind = await tx.rmIndent.create({
                data: {
                  orderId: p.id, indentNo, kind: 'PRIMARY', strategy: 'MIXED', status: LEGACY_INDENT_STATUS, bomUploadId: p.made.uploadId,
                  settings: { legacy: true, source: 'bom', remark: 'Backward record from BOM', job: 'BOM_BACKFILL_0612' },
                  totalBars: lines.reduce((a, l) => a + l.bars, 0), totalWtKg: r3(lines.reduce((a, l) => a + (l.kg ?? 0), 0)),
                  remarks: `Backward record from BOM (${BOM_SOURCE_LABEL[p.source!]}) – BOM backfill 06-12-2026`, createdById: user.id, createdByName: user.name,
                  lines: { create: lines.map((l) => ({ sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: 'STANDARD', bars: l.bars, kgPerM: l.kgPerM, wtKg: l.kg, orderNote: l.note, orderedByName: 'Legacy (BOM backfill)' })) },
                },
                select: { id: true },
              });
              await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: p.id, indentNo, status: LEGACY_INDENT_STATUS, lines: lines.length, source: p.source, job: 'BOM_BACKFILL_0612' }), userId: user.id, userName: user.name } });
              return indentNo;
            }
            const d = draftIndentLines(pcs, kgPerMOf, { stepMm: ps?.supplierStepMm ?? 10, maxBarMm: ps?.supplierMaxBarMm ?? 7000 });
            if (!d.lines.length) return null;
            const indentNo = await nextIndentNo(tx, p.id);
            const ind = await tx.rmIndent.create({
              data: {
                orderId: p.id, indentNo, kind: 'PRIMARY', strategy: 'MIXED', status: 'DRAFT', bomUploadId: p.made.uploadId,
                settings: { backfill: true, job: 'BOM_BACKFILL_0612', bomStatus: DRAFT_BOM_STATUS, stepMm: ps?.supplierStepMm ?? 10 },
                totalBars: d.lines.reduce((a, l) => a + l.bars, 0), totalWtKg: r3(d.lines.reduce((a, l) => a + (l.wtKg ?? 0), 0)),
                remarks: `Draft from the draft BOM (not validated – backward mapping), BOM backfill 06-12-2026${d.skipped.length ? `; ${d.skipped.length} piece(s) left out (no section / length / qty)` : ''}`.slice(0, 1000),
                createdById: user.id, createdByName: user.name,
                lines: { create: d.lines.map((l) => ({ sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, piecesPerBar: 1, bars: l.bars, kgPerM: l.kgPerM, wtKg: l.wtKg })) },
              },
              select: { id: true },
            });
            await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: p.id, indentNo, status: 'DRAFT', lines: d.lines.length, skipped: d.skipped.length, job: 'BOM_BACKFILL_0612' }), userId: user.id, userName: user.name } });
            return indentNo;
          },
          { timeout: 120_000 },
        );
        if (no) p.made.indentNos = [no];
        else p.note.push(p.indent === 'LEGACY_BOM' ? `${bomIndentNo(p.id)} exists already` : 'No piece with section + length + qty – no draft indent');
      }
    }
  }

  // ------------------------------------------------------------ legacy cycle (all LEGACY indent lines)
  const doneLines = cycleTable ? new Set((await prisma.$queryRaw<{ id: number }[]>(sql`SELECT DISTINCT indent_line_id AS id FROM legacy_cycle_entries WHERE indent_line_id IS NOT NULL`).catch(() => [])).map((r) => r.id)) : new Set<number>();
  const legLines = await prisma.rmIndentLine.findMany({
    where: { indent: { status: LEGACY_INDENT_STATUS } },
    select: { id: true, indentId: true, sectionKey: true, forMark: true, wtKg: true, orderRef: true, orderedToName: true, orderNote: true, indent: { select: { orderId: true, indentNo: true } } },
    orderBy: { id: 'asc' },
  });
  const regOfLine = linkCol ? new Map((await prisma.$queryRaw<{ id: number; app_indent_line_id: number }[]>(sql`SELECT id, app_indent_line_id FROM register_lines WHERE app_indent_line_id IS NOT NULL`).catch(() => [])).map((r) => [r.app_indent_line_id, r.id])) : new Map<number, number>();
  const cycleIn = new Map<number, CycleLineIn[]>();
  for (const l of legLines) {
    if (doneLines.has(l.id)) continue;
    const arr = cycleIn.get(l.indent.orderId) ?? [];
    arr.push({ indentLineId: l.id, indentId: l.indentId, registerLineId: regOfLine.get(l.id) ?? null, mark: l.forMark, sectionKey: l.sectionKey, kg: num(l.wtKg) ?? 0, poRef: l.orderRef, supplier: l.orderedToName });
    cycleIn.set(l.indent.orderId, arr);
  }
  // Dry run: the LEGACY indents this run would make are in the cycle too (line ids 0).
  if (!apply)
    for (const p of plans) {
      if (p.indent === 'LEGACY_REGISTER')
        for (const ip of p.legacyPlan) for (const l of ip.lines) cycleIn.set(p.id, [...(cycleIn.get(p.id) ?? []), { indentLineId: 0, indentId: 0, registerLineId: l.registerLineId, mark: l.forMark, sectionKey: l.sectionKey, kg: l.wtKg ?? 0, poRef: l.orderRef, supplier: l.orderedToName }]);
      if (p.indent === 'LEGACY_BOM' && p.source === 'TALLY_SALES')
        for (const l of bomIndentLines(tallyPieces(p.tally, sectionOf, kgPerMOf).map((x) => ({ ...x })), kgPerMOf, stdBar)) cycleIn.set(p.id, [...(cycleIn.get(p.id) ?? []), { indentLineId: 0, indentId: 0, registerLineId: null, mark: null, sectionKey: l.sectionKey, kg: l.kg ?? 0, poRef: null, supplier: null }]);
    }

  // Tally purchases (steel, kg units) with their sections: item name, else the per-voucher size (generic items).
  const purRows = cycleIn.size
    ? await prisma.$queryRaw<{ id: bigint; voucher_no: string | null; voucher_date: Date; party_name: string | null; order_ref: string | null; item_name: string | null; qty: number | null; uom: string | null; rate: number | null }[]>(sql`
        SELECT id, voucher_no, voucher_date, party_name, order_ref, item_name, qty::float AS qty, uom, rate::float AS rate FROM tl_purchase`).catch(() => [])
    : [];
  const sizeRows = cycleIn.size ? await prisma.$queryRaw<{ tl_purchase_id: bigint; section_key: string }[]>(sql`SELECT tl_purchase_id, section_key FROM tally_voucher_size`).catch(() => []) : [];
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
  // Sales kg already given out by earlier cycle entries of the order (a re-run never sells the same kg twice).
  const soldBefore = new Map(
    cycleTable ? (await prisma.$queryRaw<{ order_id: number; kg: number }[]>(sql`SELECT order_id, sum(sold_kg)::float AS kg FROM legacy_cycle_entries GROUP BY order_id`).catch(() => [])).map((r) => [r.order_id, r.kg]) : [],
  );
  const cycleOut = new Map<number, CycleLineOut[]>();
  for (const [orderId, ls] of cycleIn) {
    const all = (salesBy.get(orderId) ?? []).map((s) => ({ id: String(s.id), date: ymd(s.voucher_date)!, kg: (billedKg(s.qty, s.uom) ?? 0) * s.share })).filter((s) => s.kg > 0);
    const first = all.length ? all.map((s) => s.date).sort()[0] : null;
    let used = soldBefore.get(orderId) ?? 0;
    const sales = all
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      .map((s) => {
        const take = Math.min(used, s.kg);
        used -= take;
        return { ...s, kg: s.kg - take };
      })
      .filter((s) => s.kg > 1e-6);
    cycleOut.set(orderId, mapOrderCycle(ls, purchases, sales, { firstSaleDate: first, poWaitDays: recon.poWaitDays, qtyTolPct: recon.qtyTolPct, poKey: poNoKey }));
  }
  let cycleWritten = 0;
  let poSet = 0;
  if (apply && user && cycleTable) {
    for (const [orderId, out] of cycleOut) {
      await prisma.$transaction(
        async (tx) => {
          for (const l of out) {
            if (l.newPo && l.indentLineId) {
              await tx.rmIndentLine.update({
                where: { id: l.indentLineId },
                data: { orderedToKind: 'SUPPLIER', orderedToName: l.newPo.supplier, orderRef: l.newPo.ref.slice(0, 100), orderRate: l.newPo.rate, orderDate: new Date(`${l.newPo.date}T00:00:00Z`), orderNote: `${l.note}`.slice(0, 500), orderedByName: CYCLE_PO_BY },
              });
              await tx.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: l.indentLineId, fieldName: 'order_ref', oldValue: l.poRef, newValue: JSON.stringify({ ...l.newPo, tallyPurchase: l.purchaseIds, job: 'BOM_BACKFILL_0612' }), userId: user.id, userName: user.name } });
              poSet++;
            }
            await tx.$executeRaw(sql`
              INSERT INTO legacy_cycle_entries (order_id, indent_id, indent_line_id, register_line_id, mark_no, section_key, po_ref, supplier, tl_purchase_ids, received_kg, assigned_kg, sold_kg, tl_sales_ids, po_status, status, candidates, note, source, created_by_name)
              VALUES (${orderId}, ${l.indentId || null}, ${l.indentLineId || null}, ${l.registerLineId}, ${l.mark}, ${l.sectionKey}, ${l.newPo?.ref ?? l.poRef}, ${l.newPo?.supplier ?? l.supplier},
                ${l.purchaseIds.map((x) => BigInt(x))}::bigint[], ${l.receivedKg}, ${r3(l.kg)}, ${l.soldKg}, ${l.salesIds.map((x) => BigInt(x))}::bigint[], ${l.poStatus}, ${l.status},
                ${l.candidates.length ? JSON.stringify(l.candidates) : null}::jsonb, ${l.note.slice(0, 1000)}, 'LEGACY_CYCLE', ${user.name})`);
            cycleWritten++;
          }
          const t = out.reduce((a, l) => ({ p: a.p + l.receivedKg, a: a.a + l.kg, s: a.s + l.soldKg }), { p: 0, a: 0, s: 0 });
          await tx.editLog.create({ data: { tableName: 'legacy_cycle_entries', recordId: orderId, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, lines: out.length, purchasedKg: r3(t.p), assignedKg: r3(t.a), soldKg: r3(t.s), job: 'BOM_BACKFILL_0612' }), userId: user.id, userName: user.name } });
        },
        { timeout: 120_000 },
      );
    }
  }

  // ------------------------------------------------------------ report
  const O = new Map(allOrders.map((o) => [o.id, o.poNumber]));
  const orderInfo = new Map(orders.map((o) => [o.id, o]));
  const indentText = (p: OrderPlan) =>
    ({
      LEGACY_REGISTER: apply ? `LEGACY ${p.made.indentNos.join(', ')}` : `LEGACY from the register (${p.legacyPlan.map((i) => i.indentNo).join(', ')})`,
      LEGACY_BOM: apply ? (p.made.indentNos.length ? `LEGACY ${p.made.indentNos.join(', ')}` : 'none') : `LEGACY ${bomIndentNo(p.id)}`,
      DRAFT_FROM_BOM: apply ? (p.made.indentNos.length ? `DRAFT ${p.made.indentNos.join(', ')} (not issued)` : 'none') : 'DRAFT from the draft BOM (not issued)',
      HAS_INDENT: 'has an indent already',
      NONE: '–',
    })[p.indent];
  const withBom = plans.filter((p) => p.source);
  const noSource = plans.filter((p) => !p.source);
  const cnt = (f: (p: OrderPlan) => boolean) => plans.filter(f).length;
  const cycleRows: Record<string, unknown>[] = [];
  const toConfirm: Record<string, unknown>[] = [];
  let cyClosed = 0;
  for (const [orderId, out] of cycleOut) {
    const t = out.reduce((a, l) => ({ p: a.p + l.receivedKg, a: a.a + l.kg, s: a.s + l.soldKg }), { p: 0, a: 0, s: 0 });
    const st = cycleStatus({ purchasedKg: t.p, assignedKg: t.a, soldKg: t.s }, recon.qtyTolPct);
    if (st.status === 'CLOSED') cyClosed++;
    const by = (s: string) => out.filter((l) => l.poStatus === s).length;
    cycleRows.push({ Order: O.get(orderId) ?? orderId, 'Indent lines': out.length, 'PO mapped': by('PO_MAPPED'), 'PO from register (no Tally)': by('PO_FROM_REGISTER'), 'PO to confirm': by('PO_TO_CONFIRM'), 'Old stock / PO not found': by('OLD_STOCK'), 'Purchased kg': r3(t.p), 'Assigned kg': r3(t.a), 'Sold kg': r3(t.s), Cycle: st.status, Gap: st.gap });
    for (const l of out)
      if (l.poStatus === 'PO_TO_CONFIRM')
        toConfirm.push({ Order: O.get(orderId) ?? orderId, 'Indent line': l.indentLineId || '(new)', Mark: l.mark ?? '', Section: l.sectionKey, Kg: r3(l.kg), Candidates: l.candidates.map((c) => `${c.voucherNo ?? c.id} ${c.date} ${c.party ?? ''} ${r3(c.kg)} kg${c.orderRef ? ` PO ${c.orderRef}` : ''}`).join(' | ') });
  }
  const allCycle = [...cycleOut.values()].flat();
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Orders without a BOM', Value: orders.length },
      { Item: 'Cancelled – skipped', Value: skipped.length },
      { Item: 'BOM from the planning register', Value: cnt((p) => p.source === 'REGISTER') },
      { Item: 'BOM from the quotation item BOMs', Value: cnt((p) => p.source === 'QUOTATION') },
      { Item: 'BOM from Tally sales (no marks)', Value: cnt((p) => p.source === 'TALLY_SALES') },
      { Item: 'Orders left without a BOM (no source – BOM needed)', Value: noSource.length },
      { Item: 'BOM status', Value: DRAFT_BOM_STATUS },
      { Item: 'Indent: LEGACY from the register', Value: cnt((p) => p.indent === 'LEGACY_REGISTER') },
      { Item: 'Indent: LEGACY LG-<order>-BOM', Value: cnt((p) => p.indent === 'LEGACY_BOM') },
      { Item: 'Indent: DRAFT from the draft BOM (live, never issued)', Value: cnt((p) => p.indent === 'DRAFT_FROM_BOM') },
      { Item: 'Indent: order has one already', Value: cnt((p) => p.indent === 'HAS_INDENT') },
      { Item: 'Register lines without an order linked by PO key', Value: plans.reduce((a, p) => a + p.regNew, 0) },
      { Item: 'Register lines with an ambiguous PO key (left alone)', Value: ambiguousRows.length },
      { Item: 'Legacy cycle: orders / indent lines', Value: `${cycleOut.size} / ${allCycle.length}` },
      { Item: 'Legacy cycle: PO mapped / from register / to confirm / old stock', Value: (['PO_MAPPED', 'PO_FROM_REGISTER', 'PO_TO_CONFIRM', 'OLD_STOCK'] as const).map((s) => allCycle.filter((l) => l.poStatus === s).length).join(' / ') },
      { Item: 'Legacy cycle: orders CLOSED (purchased ≈ assigned ≈ sold)', Value: cyClosed },
      { Item: 'Legacy cycle written', Value: apply ? (cycleTable ? `${cycleWritten} entries, ${poSet} indent lines got their PO` : `NOT written – apply migration ${CYCLE_TABLE_MIGRATION} first`) : cycleTable ? 'dry run' : `migration ${CYCLE_TABLE_MIGRATION} not applied – apply it before the run` },
      { Item: 'Tolerance / PO wait days (recon settings)', Value: `${recon.qtyTolPct} % / ${recon.poWaitDays} days` },
      { Item: 'Register link column', Value: linkCol ? 'yes' : 'NO – migration 20261208190000_legacy_indent_link: register LEGACY indents fall back to LG-<order>-BOM' },
    ],
    Orders: [...withBom, ...noSource].map((p) => ({
      Order: p.po, Party: p.client ?? '', PO: p.po, State: p.state ?? '', Status: p.kind === 'LIVE' ? (p.sold ? 'Live – sale effected' : 'Live') : p.kind === 'SUPPLY_HISTORY' ? 'Supply history' : `Closed (${orderInfo.get(p.id)?.cancelStatus ?? ''})`,
      'BOM source': p.source ? BOM_SOURCE_LABEL[p.source] : 'none', 'BOM status': p.source ? DRAFT_BOM_STATUS : '', Pieces: p.pieces || (p.source === 'QUOTATION' && !apply ? '(from item BOMs)' : 0), 'BOM kg': p.kg ?? '–',
      'Indent made': indentText(p), Note: p.note.join('; '),
    })),
    'No source': noSource.map((p) => ({ Order: p.po, Party: p.client ?? '', PO: p.po, State: p.state ?? '', Note: NO_SOURCE_NOTE })),
    'Cycle per order': cycleRows,
    'PO to confirm': toConfirm,
    'Cycle lines': [...cycleOut.entries()].flatMap(([orderId, out]) => out.map((l) => ({ Order: O.get(orderId) ?? orderId, 'Indent line': l.indentLineId || '(new)', Mark: l.mark ?? '', Section: l.sectionKey, 'PO': l.newPo?.ref ?? l.poRef ?? '', PO_status: PO_STATUS_LABEL[l.poStatus], 'Received kg': l.receivedKg, 'Assigned kg': r3(l.kg), 'Sold kg': l.soldKg, Status: l.status, Note: l.note }))),
    Cancelled: skipped,
    'Ambiguous PO key': ambiguousRows,
  };
}

/** DRAFT upload from Tally sales (no marks), pieces checked; issues always carry the "No mark / drawing" text. */
async function writeTallyBom(
  tx: import('@prisma/client').Prisma.TransactionClient,
  p: { id: number; po: string },
  pieces: BackfillPiece[],
  master: Map<string, SectionStd>,
  user: { id: number; name: string },
  checkPieces: typeof import('@/lib/bom/checks').checkPieces,
): Promise<number> {
  const flags = checkPieces(pieces.map((x) => ({ markNo: x.markNo, sectionKey: x.sectionKey, lengthMm: x.lengthMm, qtyPerSet: x.qtyPerSet, sets: x.sets, totalQty: x.totalQty, kgPerM: x.kgPerM, unitWtKg: x.unitWtKg })), master);
  const up = await tx.bomUpload.create({
    data: { orderId: p.id, fileName: TALLY_BOM_FILE, columnMap: { source: TALLY_BOM_SOURCE, note: 'One piece per Tally item of the invoices mapped to the order; no marks / lengths', job: 'BOM_BACKFILL_0612' }, rowCount: pieces.length, status: 'DRAFT', source: TALLY_BOM_SOURCE, uploadedById: user.id, uploadedByName: user.name },
  });
  await tx.bomPiece.createMany({
    data: pieces.map((x, i) => ({
      uploadId: up.id, orderId: p.id, rowNo: x.rowNo, markNo: null, description: x.description.slice(0, 500), section: x.section, sectionKey: x.sectionKey, lengthMm: null,
      qtyPerSet: null, sets: null, totalQty: x.totalQty, kgPerM: x.kgPerM, unitWtKg: null, totalWtKg: x.totalWtKg, raw: x.raw as object,
      ...flags[i], issues: [x.issues, flags[i].issues].filter(Boolean).join('; '),
    })),
  });
  // Rule 228: decisions of the previous BOM carried over + scope check against the PO's BOQ (amber, never a block).
  await (await import('@/lib/bom/scopeDb')).afterBomRead(tx, up.id, user);
  await tx.editLog.create({ data: { tableName: 'bom_uploads', recordId: up.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: p.id, poNumber: p.po, source: TALLY_BOM_SOURCE, pieces: pieces.length, status: DRAFT_BOM_STATUS, job: 'BOM_BACKFILL_0612' }), userId: user.id, userName: user.name } });
  return up.id;
}
