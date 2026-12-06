// Backward record of everything already supplied (user 05-12-2026): last 2 years by default.
// For every supplied order (app dispatches + legacy dispatches lg_v_dispatch with an app order) and each of its register
// marks (register_lines, repeated lines ignored): BOM line, indent (ERP CIND → app indent / old stock), purchase in
// (ERP PO / GRN lines of the indent, Tally purchase by PO no.), production per process – app entries are backfilled
// where the register shows more done (never where it says #N/A), so the order's progress and cost read from the app.
//
// DRY RUN (default) – writes NOTHING, makes reports/supplied-backfill-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/backfill_supplied.ts [--from 2024-12-05] [--out x.xlsx]
// APPLY – only after Puja approves the report, after the DB backup:
//   ... --apply --by <admin username>
// Writes: production_entries (remark "Backfill – supplied (legacy register) … locked, never re-mapped"), supplied_trace
// (one row per register line, updated on re-run), edit_logs. Never deletes or changes legacy rows; a re-run adds nothing.
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { BACKFILL_BASIS_LABEL, BACKFILL_TAG, backfillDateOf, entriesToBackfill, markStatus, purchaseFor, sanityCorrect, type Correction, type ErpPoRow } from '../src/lib/legacy/supplyBackfill';

const sql = Prisma.sql;
const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes('--apply');
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const from = arg('--from') ?? new Date(Date.now() - 2 * 365 * 86400_000).toISOString().slice(0, 10);
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/\s+/g, '');

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  let user: { id: number; name: string } | null = null;
  if (apply) {
    const by = arg('--by');
    const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
    if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
    user = { id: u.id, name: `system:supplied-backfill (${u.name})` };
  }

  // ---- supplied orders in the window
  const appD = await prisma.dispatch.findMany({ where: { dispatchDate: { gte: new Date(`${from}T00:00:00Z`) } }, select: { orderId: true, dispatchDate: true } });
  const lgD = await prisma
    .$queryRaw<{ order_id: number | null; po: string | null; d: Date | null; pcs: number | null; kg: number | null }[]>(sql`SELECT eff_order_id AS order_id, eff_po AS po, dispatch_date AS d, pcs::float AS pcs, coalesce(kg_std, kg_legacy)::float AS kg FROM lg_v_dispatch WHERE dispatch_date >= ${from}::date AND lg_row_active(lg_row_id)`)
    .catch(() => [] as { order_id: number | null; po: string | null; d: Date | null; pcs: number | null; kg: number | null }[]);
  const firstDispatch = new Map<number, string>();
  for (const d of [...appD.map((x) => ({ id: x.orderId, d: ymd(x.dispatchDate) })), ...lgD.filter((x) => x.order_id).map((x) => ({ id: x.order_id!, d: ymd(x.d) }))]) {
    if (d.d && (!firstDispatch.has(d.id) || d.d < firstDispatch.get(d.id)!)) firstDispatch.set(d.id, d.d);
  }
  const orderIds = [...firstDispatch.keys()];
  const noOrder = new Map<string, { rows: number; kg: number }>();
  for (const x of lgD.filter((x) => !x.order_id)) {
    const k = x.po ?? '(no PO)';
    const c = noOrder.get(k) ?? { rows: 0, kg: 0 };
    c.rows++;
    c.kg += x.kg ?? 0;
    noOrder.set(k, c);
  }
  const orders = await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true, client: true } });
  const O = new Map(orders.map((o) => [o.id, o]));

  // ---- register marks of those orders (repeated lines ignored)
  const lines = await prisma.registerLine.findMany({
    where: { orderId: { in: orderIds }, duplicateOfId: null },
    select: { id: true, orderId: true, poNumber: true, sheetRow: true, markNo: true, section: true, sectionKey: true, bomPieceId: true, indentKind: true, indentNo: true, processDone: true, jobAllocatedDate: true, jobActualReturnDate: true, reqNos: true, reqKg: true, unitWtKg: true, lot: { select: { planningDate: true } } },
  });
  const done = await prisma.$queryRaw<{ order_id: number; mark: string; op: string; pcs: number }[]>(sql`SELECT order_id, upper(regexp_replace(mark_no, '\\s+', '', 'g')) AS mark, operation AS op, coalesce(sum(pieces),0)::int AS pcs FROM production_entries WHERE order_id IN (${Prisma.join(orderIds.length ? orderIds : [0])}) GROUP BY 1, 2, 3`);
  const D = new Map<string, Map<string, number>>();
  for (const r of done) {
    const k = `${r.order_id}|${r.mark}`;
    D.set(k, (D.get(k) ?? new Map()).set(r.op, r.pcs));
  }
  const cinds = [...new Set(lines.map((l) => l.indentNo).filter((x): x is string => !!x))];
  const [appIndents, erpPo, machines] = await Promise.all([
    prisma.rmIndent.findMany({ where: { erpIndentNo: { in: cinds } }, select: { id: true, indentNo: true, erpIndentNo: true } }),
    prisma.erpPoLine.findMany({ where: { indentNo: { in: cinds } }, select: { poNo: true, indentNo: true, party: true, itemName: true, rate: true, poQty: true, grnQty: true, orderDate: true } }).catch(() => []),
    prisma.machine.findMany({ where: { active: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, operation: true } }),
  ]);
  const AI = new Map(appIndents.map((i) => [up(i.erpIndentNo), i]));
  const po: ErpPoRow[] = erpPo.map((p) => ({ poNo: p.poNo, indentNo: p.indentNo, party: p.party, itemName: p.itemName, rate: dec(p.rate), poQty: dec(p.poQty), grnQty: dec(p.grnQty), orderDate: ymd(p.orderDate) }));
  const poNos = [...new Set(po.map((p) => p.poNo).filter((x): x is string => !!x))];
  const tl = poNos.length ? await prisma.tlPurchase.findMany({ where: { orderRef: { in: poNos } }, select: { id: true, voucherNo: true, voucherDate: true, orderRef: true } }).catch(() => []) : [];
  const machineFor = (op: string) => machines.find((m) => m.operation === op) ?? (op === 'CROPPING' ? machines.find((m) => m.operation === 'SHEARING') : undefined);

  // Absurd figures (user 05-12-2026): checked by rules with the Costing Master weight tolerance; the rule figure is used.
  const tolRow = await prisma.costRate.findFirst({ where: { kind: 'BOM_CHECK', subject: 'WT_TOL_PCT', withdrawnAt: null }, orderBy: { effectiveFrom: 'desc' }, select: { value: true } });
  const tolPct = tolRow ? tolRow.value.toNumber() : 0;
  const bomUnit = new Map<number, number>();
  const bp = await prisma.bomPiece.findMany({ where: { id: { in: lines.map((l) => l.bomPieceId).filter((x): x is number => !!x) } }, select: { id: true, totalWtKg: true, totalQty: true } });
  for (const p of bp) if (p.totalQty && p.totalWtKg && p.totalQty.toNumber() > 0) bomUnit.set(p.id, p.totalWtKg.toNumber() / p.totalQty.toNumber());
  type Mark = { line: (typeof lines)[number]; corrections: Correction[]; flags: string[]; status: string[]; backfill: ReturnType<typeof entriesToBackfill>; purchase: ReturnType<typeof purchaseFor>; appIndent: (typeof appIndents)[number] | undefined; supplied: { nos: number | null; kg: number | null } };
  const marks: Mark[] = [];
  for (const l of lines) {
    const raw = (l.processDone ?? {}) as Record<string, { nos: number | null | 'TBC'; kg: number | null | 'TBC' }>;
    const unitKg = (l.bomPieceId ? bomUnit.get(l.bomPieceId) : undefined) ?? dec(l.unitWtKg);
    const sc = sanityCorrect(raw, dec(l.reqNos), unitKg ?? null, tolPct);
    // TBC (#N/A) stays TBC; every other figure is the rule-checked one.
    const pd: typeof raw = Object.fromEntries(Object.entries(raw).map(([k, q]) => [k, q && (q.nos === 'TBC' || q.kg === 'TBC') ? q : (sc.fixed[k] ?? q)]));
    const sale = pd.SALE;
    const supplied = { nos: typeof sale?.nos === 'number' ? sale.nos : null, kg: typeof sale?.kg === 'number' ? sale.kg : null };
    if (!supplied.nos && !Object.keys(pd).length) continue; // nothing done on this mark
    const backfill = entriesToBackfill(pd, D.get(`${l.orderId}|${up(l.markNo)}`) ?? new Map());
    const purchase = l.indentKind === 'INDENT' ? purchaseFor(l.indentNo, l.sectionKey, po) : { lines: [], note: l.indentKind === 'FROM_STOCK' ? 'From old stock' : null };
    const appIndent = l.indentNo ? AI.get(up(l.indentNo)) : undefined;
    const status = markStatus({ hasOrder: !!l.orderId, bomPieceId: l.bomPieceId, indentKind: l.indentKind, indentNo: l.indentNo, appIndent: !!appIndent, purchaseLines: purchase.lines.length, backfill: backfill.entries.length });
    marks.push({ line: l, corrections: sc.corrections, flags: sc.flags, status: sc.corrections.length ? [...status, `${sc.corrections.length} absurd figure(s) replaced by the rule figure`] : status, backfill, purchase, appIndent, supplied });
  }

  // Date + labour of the backward entries of a mark (Puja 06-12-2026, backfillDateOf).
  const dateOf = (m: Mark) => backfillDateOf({ jobAllocatedDate: ymd(m.line.jobAllocatedDate), jobActualReturnDate: ymd(m.line.jobActualReturnDate), firstDispatch: firstDispatch.get(m.line.orderId!) ?? null });

  // ---- report
  const sheets: Record<string, Record<string, unknown>[]> = {
    'Orders supplied': orderIds.map((id) => {
      const m = marks.filter((x) => x.line.orderId === id);
      return { Order: O.get(id)?.poNumber ?? id, Client: O.get(id)?.client ?? '', 'First dispatch': firstDispatch.get(id) ?? '', Marks: m.length, 'Marks with gaps': m.filter((x) => x.status.some((s) => !s.includes('to backfill'))).length, 'Entries to backfill': m.reduce((a, x) => a + x.backfill.entries.length, 0) };
    }),
    'Marks – backward record': marks.map((m) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? m.line.poNumber, 'Register row': m.line.sheetRow, Mark: m.line.markNo, Section: m.line.section, 'Supplied nos': m.supplied.nos ?? '', 'Supplied kg': m.supplied.kg ?? '', 'BOM line': m.line.bomPieceId ?? 'MISSING', Indent: `${m.line.indentKind}${m.line.indentNo ? ` ${m.line.indentNo}` : ''}`, 'App indent': m.appIndent?.indentNo ?? '', 'Purchase in': m.purchase.lines.map((p) => `${p.poNo ?? '–'} ${p.supplier ?? ''} GRN ${p.grnQty ?? '–'}`).join(' | '), 'Purchase note': m.purchase.note ?? '', Gaps: m.status.join('; ') || 'OK' })),
    'Production to backfill': marks.flatMap((m) => m.backfill.entries.map((e) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', Mark: m.line.markNo, Operation: e.operation, 'Register nos': e.registerNos, 'App nos': e.appNos, 'Backfill pcs': e.pcs, Machine: machineFor(e.operation)?.code ?? 'NO MACHINE – skipped', Date: dateOf(m).date ?? '–', Basis: BACKFILL_BASIS_LABEL[dateOf(m).basis], Labour: dateOf(m).labourBy === 'LEGACY' ? 'Legacy – no labour cost' : 'as job card' }))),
    // Puja 06-12-2026: before job cards = backward entry on the first dispatch date, labour LEGACY (no labour cost), no scrap.
    'Before job cards – no labour': marks.filter((m) => m.backfill.entries.length && dateOf(m).basis === 'BEFORE_JOB_CARDS').map((m) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', 'Register row': m.line.sheetRow, Mark: m.line.markNo, Entries: m.backfill.entries.length, Pieces: m.backfill.entries.reduce((a, e) => a + e.pcs, 0), 'Entry date (first dispatch)': dateOf(m).date ?? '', Status: BACKFILL_BASIS_LABEL.BEFORE_JOB_CARDS })),
    'Not dated – nothing booked': marks.filter((m) => m.backfill.entries.length && !dateOf(m).date).map((m) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', 'Register row': m.line.sheetRow, Mark: m.line.markNo, 'Entries not booked': m.backfill.entries.length, 'Job issue': ymd(m.line.jobAllocatedDate) ?? '', Status: BACKFILL_BASIS_LABEL.NOT_DATED })),
    'Corrected figures (highlight)': marks.flatMap((m) => m.corrections.map((c) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', 'Register row': m.line.sheetRow, Mark: m.line.markNo, Field: c.field, 'Legacy figure': c.legacy, 'Rule figure (used)': c.corrected, Rule: c.rule }))),
    'Flags (not corrected)': marks.flatMap((m) => m.flags.map((f) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', Mark: m.line.markNo, Flag: f }))),
    'Not backfilled (#N/A in sheet)': marks.filter((m) => m.backfill.tbc.length).map((m) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', Mark: m.line.markNo, Processes: m.backfill.tbc.join(', '), Note: 'To be confirmed – never taken as zero or backfilled' })),
    'Purchase in (ERP PO / GRN)': marks.flatMap((m) => m.purchase.lines.map((p) => ({ Order: O.get(m.line.orderId!)?.poNumber ?? '', Mark: m.line.markNo, Indent: m.line.indentNo, PO: p.poNo, Supplier: p.supplier, Item: p.item, Rate: p.rate ?? '', 'PO qty': p.poQty ?? '', 'GRN qty': p.grnQty ?? '', Date: p.date ?? '', 'Tally vouchers': tl.filter((t) => t.orderRef === p.poNo).map((t) => `${t.voucherNo ?? '–'} ${ymd(t.voucherDate) ?? ''}`).join(', '), Basis: p.basis }))),
    'Dispatches without app order': [...noOrder].map(([po2, c]) => ({ 'PO (legacy)': po2, 'Dispatch rows': c.rows, kg: Math.round(c.kg), Action: 'Confirm the PO (Orders → dispatches without PO) – then re-run' })),
  };
  const write = (suffix: string) => {
    const wb = XLSX.utils.book_new();
    const summary = [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Window from', Value: from },
      { Item: 'Supplied orders (app order)', Value: orderIds.length },
      { Item: 'Legacy dispatch rows without app order', Value: lgD.filter((x) => !x.order_id).length },
      { Item: 'Register marks traced', Value: marks.length },
      { Item: 'Marks fully traced (no gap)', Value: marks.filter((m) => !m.status.length).length },
      { Item: 'Production entries to backfill', Value: marks.reduce((a, m) => a + m.backfill.entries.length, 0) },
      { Item: 'Pieces to backfill', Value: marks.reduce((a, m) => a + m.backfill.entries.reduce((b, e) => b + e.pcs, 0), 0) },
      { Item: 'Marks before job cards – entries on the first dispatch date, no labour cost, no scrap', Value: marks.filter((m) => m.backfill.entries.length && dateOf(m).basis === 'BEFORE_JOB_CARDS').length },
      { Item: 'Marks not dated (job card without return date) – nothing booked', Value: marks.filter((m) => m.backfill.entries.length && !dateOf(m).date).length },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
    for (const [k, v] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(v.length ? v : [{ '': 'none' }]), k.slice(0, 31));
    const f = arg('--out') ?? `reports/supplied-backfill-${today}${suffix}.xlsx`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    XLSX.writeFile(wb, f);
    return f;
  };
  if (!apply) {
    console.log(`DRY RUN – nothing written. ${orderIds.length} supplied orders, ${marks.length} marks, ${marks.reduce((a, m) => a + m.backfill.entries.length, 0)} production entries to backfill. Report: ${write('')}`);
    return;
  }

  // ---- APPLY
  let made = 0;
  let skipped = 0;
  let held = 0;
  for (const m of marks) {
    // Job card = its actual return date; before job cards = first dispatch date, labour LEGACY (Puja 06-12-2026); else not dated.
    const dt = dateOf(m);
    const date = dt.date;
    if (!date && m.backfill.entries.length) {
      held += m.backfill.entries.length;
      m.status.push(BACKFILL_BASIS_LABEL.NOT_DATED);
    }
    const backfilled: { op: string; pcs: number; id: number }[] = [];
    for (const e of m.backfill.entries) {
      const mc = machineFor(e.operation);
      if (!date) break; // not dated: nothing booked
      if (!mc || !m.line.markNo) {
        skipped++;
        continue;
      }
      const pe = await prisma.productionEntry.create({
        data: { orderId: m.line.orderId!, entryDate: new Date(`${date}T00:00:00Z`), shift: 'A', machineId: mc.id, operation: e.operation, markNo: m.line.markNo.trim().toUpperCase(), pieces: e.pcs, labourBy: dt.labourBy, remarks: `${BACKFILL_TAG}: register line #${m.line.id} (sheet row ${m.line.sheetRow}), register ${e.registerNos} vs app ${e.appNos}; ${BACKFILL_BASIS_LABEL[dt.basis]}; no scrap booked – locked, never re-mapped`, createdById: user!.id, createdByName: user!.name, sectionKey: m.line.sectionKey, autoMapped: true },
      });
      await prisma.editLog.create({ data: { tableName: 'production_entries', recordId: pe.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ backfill: 'supplied', registerLine: m.line.id, op: e.operation, pcs: e.pcs }), userId: user!.id, userName: user!.name } });
      backfilled.push({ op: e.operation, pcs: e.pcs, id: pe.id });
      made++;
    }
    for (const c of m.corrections) {
      await prisma.$executeRaw(sql`INSERT INTO legacy_corrections (source_table, source_id, field, legacy_value, corrected, rule, order_id, created_by_name)
        VALUES ('register_lines', ${String(m.line.id)}, ${c.field}, ${c.legacy}, ${c.corrected}, ${c.rule}, ${m.line.orderId}, ${user!.name})
        ON CONFLICT (source_table, source_id, field) DO UPDATE SET legacy_value = EXCLUDED.legacy_value, corrected = EXCLUDED.corrected, rule = EXCLUDED.rule`);
    }
    await prisma.$executeRaw(sql`
      INSERT INTO supplied_trace (register_line_id, order_id, po_number, mark_no, section_key, bom_piece_id, indent_kind, indent_no, app_indent_id, purchase, supplied_pcs, supplied_kg, backfilled, gaps, corrections, created_by_name)
      VALUES (${m.line.id}, ${m.line.orderId}, ${O.get(m.line.orderId!)?.poNumber ?? m.line.poNumber}, ${m.line.markNo}, ${m.line.sectionKey}, ${m.line.bomPieceId}, ${m.line.indentKind}, ${m.line.indentNo}, ${m.appIndent?.id ?? null},
        ${JSON.stringify(m.purchase)}::jsonb, ${m.supplied.nos}, ${m.supplied.kg}, ${JSON.stringify(backfilled)}::jsonb, ${m.status.filter((s) => !s.includes('to backfill'))}, ${JSON.stringify(m.corrections)}::jsonb, ${user!.name})
      ON CONFLICT (register_line_id) DO UPDATE SET purchase = EXCLUDED.purchase, supplied_pcs = EXCLUDED.supplied_pcs, supplied_kg = EXCLUDED.supplied_kg, app_indent_id = EXCLUDED.app_indent_id, bom_piece_id = EXCLUDED.bom_piece_id,
        backfilled = supplied_trace.backfilled || EXCLUDED.backfilled, gaps = EXCLUDED.gaps, corrections = EXCLUDED.corrections, updated_at = now()`);
  }
  console.log(`APPLIED. ${made} production entries backfilled, ${skipped} skipped (no machine / no mark), ${held} not booked (not dated – job card without a return date), ${marks.length} marks in supplied_trace. Report: ${write('-apply')}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
