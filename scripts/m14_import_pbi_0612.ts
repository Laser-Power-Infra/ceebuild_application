// Power BI export files of 06-12-2026 (Puja: "same jo humne legacy data ka kia iska bhi krna h, ensure koi data agr
// already legacy data m tha to overlook krna, duplicate ni"; "jo entries app m entry krne se complete hota h app ka data
// usko entry krk complete kro lekin remark m legacy mark krdena"; "job card phle ni tha … jo scrap hua ho gya").
//
//   powerbi_po_details.xlsx       -> legacy reference only (S11 "Power BI PO details"); "erp ni h only tally": purchases,
//                                    GRN and stock come from Tally; never written to erp_*. Rows already in the app
//                                    (25-11 seed) skipped; the same PO line with other GRN figures listed, not loaded
//   powerbi_indent_details.xlsx   -> legacy reference only (S11 "Power BI indent details"), same rules
//   powerbi_progress_report.xlsx  -> job-card lines already in the migrated register (planning no + BOM sl no + mark):
//                                    not loaded again; the register line only gets what it lacks (blank / TBC), flag
//                                    LEGACY_PBI_0612, old values kept in register_lines.correction + edit_logs
//                                 -> lines not in the register: legacy store S11 "Progress Report" (as-is, by key) and
//                                    new register lines (source PBI_0612, flag LEGACY_PBI_0612), so the app's planning
//                                    register / backfill read them. A line with no job issue date = before job cards
//                                    ("random process"): flag NO_JOB_CARD, no job / scrap figures are made up.
//   old work (Puja 06-12-2026)    -> production entries by backward mapping (register process nos − app nos per order +
//                                    mark): job card = its return date; before job cards = the order's first dispatch
//                                    date with labour LEGACY (no contractor labour cost). No scrap is declared: RM − pieces
//                                    made stays as accumulated stock in the Tally book stock.
//
// DRY RUN (default) – writes NOTHING, makes reports/pbi-0612-reconciliation-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/m14_import_pbi_0612.ts [dir]
// APPLY – only after Puja approves the report, after the DB backup:
//   ... [dir] --apply --by <admin username>
// Default dir: legacy_import (gitignored). A re-run adds nothing.
export {};
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {
  PBI_LABEL,
  PBI_SOURCE,
  PBI_TAG,
  erpLineKey,
  erpRunning,
  fillPlan,
  isPbiFooter,
  pbiCellText,
  planErpOverlap,
  planProgressOverlap,
  progressKey,
  progressPoKeys,
  progressValues,
  type RegisterNow,
} from '../src/lib/legacy/pbiOverlap';

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes('--apply');
const DIR = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--by') ?? 'legacy_import';
const FILES = { PO: 'powerbi_po_details.xlsx', INDENT: 'powerbi_indent_details.xlsx', PROGRESS: 'powerbi_progress_report.xlsx' } as const;
const PROGRESS_TABLE = 'Progress Report';
const PROGRESS_KEY = ['PLANING NO', 'PARTY PO NO', 'BOM SLNO', 'Drg Mark No'];
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dec = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function readSheet(file: string) {
  const p = path.join(DIR, file);
  if (!fs.existsSync(p)) throw new Error(`File not found: ${p}`);
  const wb = XLSX.readFile(p, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const objs = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { raw: true, defval: null });
  const header = (XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null })[0] ?? []).map((h) => String(h ?? '').trim());
  return { header, rows: objs.filter((r) => !isPbiFooter(r[header[0]])) };
}

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { prepareErpRows } = await import('../src/modules/erp/server/import');
  const { Prisma } = await import('@prisma/client');
  const sql = Prisma.sql;
  const { entriesToBackfill } = await import('../src/lib/legacy/supplyBackfill');
  const { LABOUR_LEGACY, LABOUR_LEGACY_LABEL } = await import('../src/lib/planning/entryDetails');
  const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const bfCandidates: { orderId: number; markNo: string; sectionKey: string | null; processDone: Record<string, { nos: number | null | 'TBC'; kg: number | null | 'TBC' }> | null; jobAllocatedDate: string | null; jobActualReturnDate: string | null; ref: string }[] = [];
  const { appendPbiFile } = await import('../src/modules/powerbi/server/run');
  const { classifyIndent, markKey, poKey, poRefNotPo, splitPoCell } = await import('../src/lib/register/transform');
  const { sectionKey } = await import('../src/lib/bom/parse');

  let user: { id: number; name: string } | null = null;
  if (apply) {
    const by = arg('--by');
    const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
    if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
    user = { id: u.id, name: `system:pbi-0612 (${u.name})` };
  }
  const report: Record<string, Record<string, unknown>[]> = { Summary: [] };
  const sum = (what: string, n: number | string, note = '') => report.Summary.push({ what, count: n, note });

  // ------------------------------------------------------------------ PO + Indent -> legacy store (reference only)
  // Puja 06-12-2026: "erp ni h only tally" – purchases / GRN / stock come from Tally only. The Power BI PO / indent
  // lines are kept as legacy reference (S11 "Power BI PO details" / "Power BI indent details"), never written to the
  // erp_* tables; rows already in the app (same row of the 25-11 seed) are skipped, the same line with other running
  // figures is listed, not loaded.
  const ERP_TABLE = { PO: 'Power BI PO details', INDENT: 'Power BI indent details' } as const;
  const ERP_KEY = { PO: ['PO NO', 'ITEM NAME', 'UM', 'Rate', 'PO QTY', 'Ord. Dt.'], INDENT: ['indent_no', 'item_name', 'uom', 'indent_qty', 'require_date', 'Delivery Sch'] } as const;
  for (const source of ['PO', 'INDENT'] as const) {
    const { header: h, rows: raw } = readSheet(FILES[source]);
    const prep = prepareErpRows(source, raw);
    const existing =
      source === 'PO'
        ? (await prisma.erpPoLine.findMany({ select: { rowHash: true, poNo: true, itemName: true, uom: true, rate: true, poQty: true, orderDate: true, grnQty: true, balToGrn: true }, orderBy: { id: 'asc' } }).catch(() => [])).map((x) => ({ ...x, rate: dec(x.rate), poQty: dec(x.poQty), grnQty: dec(x.grnQty), balToGrn: dec(x.balToGrn) }))
        : (await prisma.erpIndentLine.findMany({ select: { rowHash: true, indentNo: true, itemName: true, uom: true, indentQty: true, requireDate: true, deliverySch: true, poQty: true, balToPo: true }, orderBy: { id: 'asc' } }).catch(() => [])).map((x) => ({ ...x, indentQty: dec(x.indentQty), poQty: dec(x.poQty), balToPo: dec(x.balToPo) }));
    const hashes = new Set(existing.map((x) => x.rowHash));
    const lines = new Map<string, string[]>();
    for (const x of existing) {
      const k = erpLineKey(source, x);
      lines.set(k, [...(lines.get(k) ?? []), erpRunning(source, x)]);
    }
    const plan = planErpOverlap(source, prep.rows, hashes, lines);
    sum(`${source}: rows in file`, prep.rows.length);
    sum(`${source}: already in the app (25-11 seed, same row) – skipped`, plan.same);
    sum(`${source}: same line already in the app with other running figures – NOT loaded (no double count)`, plan.changed.length, source === 'PO' ? 'GRN qty / balance differ' : 'PO qty / balance differ');
    report[`${source}_changed_not_loaded`] = plan.changed.map((c) => ({ fileRow: c.row + 1, line: c.line, inApp: c.was, inFile: c.now }));
    if (prep.exceptions.length) report[`${source}_cell_problems`] = prep.exceptions.map((e) => ({ fileRow: e.row + 1, problem: e.problem, value: e.value }));
    const keep = plan.load.map((r) => raw[r.row - 1]);
    const res = await appendPbiFile({ table: ERP_TABLE[source], header: h, rows: keep.map((r) => h.map((c) => pbiCellText(r[c]))), key: [...ERP_KEY[source]], triggeredBy: user?.name ?? 'dry run', dry: !apply });
    sum(`${source}: legacy reference store – new rows (not ERP; purchases from Tally)`, res.newRows, res.legacyTable ?? `new legacy table "${ERP_TABLE[source]}"`);
    sum(`${source}: legacy reference store – already there`, res.unchanged);
    report[`${source}_reference_new`] = keep.map((r, i) => ({ fileRow: plan.load[i].row + 1, ...Object.fromEntries(h.map((c) => [c, pbiCellText(r[c])])) }));
  }

  // ------------------------------------------------------------------ Progress Report -> register + legacy store
  const { header, rows } = readSheet(FILES.PROGRESS);
  const regLines = await prisma.registerLine.findMany({
    where: { duplicateOfId: null },
    select: { id: true, orderId: true, sectionKey: true, source: true, poNumber: true, bomSlNo: true, markNo: true, rmOrderQty: true, rmOrderLengthMm: true, rmReceivedQty: true, jobAllocatedDate: true, jobActualReturnDate: true, drawingUrl: true, indentKind: true, processDone: true, jobWork: true, flags: true, correction: true, lot: { select: { planningNo: true } } },
  });
  const regBy = new Map<string, typeof regLines>();
  const regPos = new Map<string, Set<string>>();
  for (const l of regLines) {
    const k = progressKey(l.lot.planningNo, l.bomSlNo, l.markNo);
    regBy.set(k, [...(regBy.get(k) ?? []), l]);
    const s = regPos.get(k) ?? new Set<string>();
    s.add(poKey(l.poNumber));
    regPos.set(k, s);
  }
  const vals = rows.map((r) => progressValues(r));
  const plan = planProgressOverlap(vals.map((v) => ({ planning: v.planningNo, po: v.poCell, bomSl: v.bomSlNo, mark: v.markNo })), regPos);
  sum('Progress: job-card lines in file', rows.length);
  sum('Progress: already in the migrated register – not loaded again', plan.inRegister.length, `${plan.inRegister.filter((x) => !x.poMatches).length} with the PO written differently`);
  sum('Progress: not in the register – to load', plan.load.length);

  // (a) register lines completed where blank / TBC
  const filledRows: Record<string, unknown>[] = [];
  const differRows: Record<string, unknown>[] = [];
  let filledLines = 0;
  for (const hit of plan.inRegister) {
    const v = vals[hit.row - 1];
    for (const l of regBy.get(hit.key) ?? []) {
      const now: RegisterNow = {
        rmOrderQty: dec(l.rmOrderQty), rmOrderLengthMm: dec(l.rmOrderLengthMm), rmReceivedQty: dec(l.rmReceivedQty),
        jobAllocatedDate: ymd(l.jobAllocatedDate), jobActualReturnDate: ymd(l.jobActualReturnDate), drawingUrl: l.drawingUrl, indentKind: l.indentKind,
        processDone: (l.processDone ?? null) as RegisterNow['processDone'], jobWork: (l.jobWork ?? null) as RegisterNow['jobWork'],
      };
      const f = fillPlan(now, v);
      if (l.orderId && l.markNo) bfCandidates.push({ orderId: l.orderId, markNo: l.markNo, sectionKey: l.sectionKey, processDone: (f.set.processDone ?? now.processDone) as never, jobAllocatedDate: (f.set.jobAllocatedDate as string | undefined) ?? now.jobAllocatedDate, jobActualReturnDate: (f.set.jobActualReturnDate as string | undefined) ?? now.jobActualReturnDate, ref: `register#${l.id}` });
      for (const d of f.differs) differRows.push({ registerLine: l.id, planning: v.planningNo, mark: v.markNo, field: d.field, register: JSON.stringify(d.register), powerBi: JSON.stringify(d.powerBi) });
      if (!Object.keys(f.set).length) continue;
      filledLines++;
      filledRows.push({ registerLine: l.id, planning: v.planningNo, po: l.poNumber, mark: v.markNo, filled: Object.keys(f.set).join(', '), was: JSON.stringify(f.was).slice(0, 500), now: JSON.stringify(f.set).slice(0, 500) });
      if (!apply) continue;
      const { indentRaw, processDone, jobWork, jobAllocatedDate, jobActualReturnDate, ...scalars } = f.set;
      const ind = indentRaw ? classifyIndent(indentRaw) : null;
      const prevCorr = (l.correction ?? {}) as Record<string, unknown>;
      await prisma.registerLine.update({
        where: { id: l.id },
        data: {
          ...scalars,
          ...(jobAllocatedDate ? { jobAllocatedDate: new Date(`${jobAllocatedDate}T00:00:00Z`) } : {}),
          ...(jobActualReturnDate ? { jobActualReturnDate: new Date(`${jobActualReturnDate}T00:00:00Z`) } : {}),
          ...(ind ? { indentKind: ind.kind, indentNo: ind.indentNo, indentNote: ind.note } : {}),
          ...(processDone ? { processDone } : {}),
          ...(jobWork ? { jobWork } : {}),
          flags: [...new Set([...l.flags, PBI_TAG, ...((jobAllocatedDate ?? now.jobAllocatedDate) ? [] : ['NO_JOB_CARD'])])],
          correctedAt: new Date(),
          correction: { ...prevCorr, [PBI_TAG]: { label: PBI_LABEL, at: new Date().toISOString(), by: user!.name, was: f.was, set: f.set } } as never,
        } as never,
      });
      await prisma.editLog.create({ data: { tableName: 'register_lines', recordId: l.id, fieldName: PBI_TAG, oldValue: JSON.stringify(f.was).slice(0, 4000), newValue: JSON.stringify({ remark: PBI_LABEL, set: f.set }).slice(0, 4000), userId: user!.id, userName: user!.name } });
    }
  }
  sum('Progress: register lines completed (blank / TBC filled, flag LEGACY_PBI_0612)', filledLines);
  sum('Progress: register value differs from Power BI – kept, listed', differRows.length);
  report.Progress_filled = filledRows;
  report.Progress_differs_kept = differRows;
  report.Progress_in_register = plan.inRegister.map((x) => ({ fileRow: x.row + 1, key: x.key, poSame: x.poMatches ? 'yes' : 'no – PO written differently' }));

  // (b) lines not in the register: legacy store S11 (as-is) + new register lines
  const newRows = plan.load.map((i) => rows[i]);
  const text = newRows.map((r) => header.map((h) => pbiCellText(r[h])));
  const s11 = await appendPbiFile({ table: PROGRESS_TABLE, header, rows: text, key: PROGRESS_KEY, triggeredBy: user?.name ?? 'dry run', dry: !apply });
  sum('Progress: legacy store S11 "Progress Report" – new rows', s11.newRows, s11.legacyTable ?? 'new legacy table');
  sum('Progress: legacy store – already there (same key + content)', s11.unchanged);

  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
  const orderOf = new Map(orders.map((o) => [poKey(o.poNumber), o.id]));
  const newLineRows: Record<string, unknown>[] = [];
  let created = 0;
  for (const i of plan.load) {
    const r = rows[i];
    const v = vals[i];
    const cells = splitPoCell(v.poCell);
    const pos = cells.length ? cells : ['(no PO)'];
    const noJobCard = !v.jobAllocatedDate;
    for (const [si, po] of pos.entries()) {
      const orderId = orderOf.get(poKey(po)) ?? null;
      const flags = [PBI_TAG, ...(noJobCard ? ['NO_JOB_CARD'] : []), ...(orderId ? [] : ['NO_APP_ORDER']), ...(poRefNotPo(po) ? ['PO_REF_NOT_PO'] : []), ...(pos.length > 1 ? ['QTY_SPLIT_UNCLEAR'] : [])];
      if (orderId && pos.length === 1 && v.markNo) bfCandidates.push({ orderId, markNo: v.markNo, sectionKey: sectionKey(v.rmType && v.section && /^\d/.test(v.section) ? `${v.rmType} ${v.section}` : v.section), processDone: v.processDone as never, jobAllocatedDate: v.jobAllocatedDate, jobActualReturnDate: v.jobActualReturnDate, ref: `pbi-row${i + 2}` });
      newLineRows.push({ fileRow: i + 2, planning: v.planningNo, po, mark: v.markNo, bomSl: v.bomSlNo, section: v.section, reqNos: v.reqNos, reqKg: v.reqKg, jobIssue: v.jobAllocatedDate ?? '–', order: orderId ?? '–', flags: flags.join(' ') });
      if (!apply) continue;
      const lot = await prisma.registerPlanningLot.upsert({
        where: { source_planningNo_poNumber: { source: PBI_SOURCE, planningNo: v.planningNo, poNumber: po } },
        create: { source: PBI_SOURCE, planningNo: v.planningNo, poNumber: po, orderId, project: v.project, splitUnclear: pos.length > 1 },
        update: {},
      });
      const ind = classifyIndent(v.indentRaw);
      const rowKey = [v.planningNo, poKey(po), v.bomSlNo ?? '', markKey(v.markNo ?? '')].join('|');
      const res = await prisma.registerLine.createMany({
        skipDuplicates: true,
        data: [{
          source: PBI_SOURCE, rowKey, sheetRow: i + 2, lotId: lot.id, orderId, poNumber: po, poNumberRaw: v.poCell, splitIndex: si, splitCount: pos.length,
          project: v.project, bomSlNo: v.bomSlNo, itemDescription: v.itemDescription, memberDescription: v.memberDescription, markNo: v.markNo, rmType: v.rmType, section: v.section,
          sectionKey: sectionKey(v.rmType && v.section && /^\d/.test(v.section) ? `${v.rmType} ${v.section}` : v.section),
          lengthMm: v.lengthMm, unitWtKg: v.unitWtKg,
          reqNos: pos.length > 1 ? null : v.reqNos, reqKg: pos.length > 1 ? null : v.reqKg, combinedReqNos: pos.length > 1 ? v.reqNos : null, combinedReqKg: pos.length > 1 ? v.reqKg : null,
          indentKind: ind.kind, indentNo: ind.indentNo, indentNote: ind.note,
          rmOrderQty: v.rmOrderQty, rmOrderLengthMm: v.rmOrderLengthMm, rmReceivedQty: v.rmReceivedQty,
          jobAllocatedDate: v.jobAllocatedDate ? new Date(`${v.jobAllocatedDate}T00:00:00Z`) : null,
          jobActualReturnDate: v.jobActualReturnDate ? new Date(`${v.jobActualReturnDate}T00:00:00Z`) : null,
          processDone: v.processDone, jobWork: v.jobWork, drawingUrl: v.drawingUrl, flags,
          raw: { remark: PBI_LABEL, ...Object.fromEntries(header.map((h) => [h, pbiCellText(r[h])])) },
        }] as never,
      });
      if (res.count) {
        created++;
        await prisma.registerPlanningLot.update({ where: { id: lot.id }, data: { lineCount: { increment: 1 } } });
      }
    }
  }
  if (apply && created) await prisma.editLog.create({ data: { tableName: 'register_lines', recordId: 0, fieldName: PBI_TAG, oldValue: 'NONE (New Record)', newValue: JSON.stringify({ remark: PBI_LABEL, created, source: PBI_SOURCE }), userId: user!.id, userName: user!.name } });
  sum('Progress: new register lines (source PBI_0612, legacy flag)', apply ? created : newLineRows.length, `${newLineRows.filter((x) => String(x.flags).includes('NO_JOB_CARD')).length} without a job card (before job cards – no job / scrap figures made up)`);
  report.Progress_new_lines = newLineRows;

  // ------------------------------------------------------------------ old work -> production entries (backward mapping)
  // Puja 06-12-2026: "purane kaam ki entry bnani h just backward mapping logic se, scrap declare ni krenge, just wo stock
  // m accumulated dikhega". Per order + mark the register's process figures (all Power BI lines of the mark, "TBC" never
  // taken) minus what the app already has = production entries (OP_OF operations only), locked, remark legacy.
  //  - job card with an actual return date: entry on that date (as scripts/backfill_supplied.ts);
  //  - before job cards (NO_JOB_CARD, "random process"): entry on the order's first dispatch date, labour LEGACY (no
  //    contractor labour cost); no dispatch = not dated, listed only;
  //  - job card without a return date: not dated, listed only.
  // No scrap is booked and no cut length is written: RM received − pieces made is NOT scrap; it stays in the Tally book
  // stock (purchase − sales − scrap sales) as accumulated stock.
  type Q = { nos: number | null | 'TBC'; kg: number | null | 'TBC' };
  const markAgg = new Map<string, { orderId: number; markNo: string; sectionKey: string | null; pd: Record<string, Q>; noJobCard: boolean; ret: string | null; noReturn: boolean; lines: string[] }>();
  for (const c of bfCandidates) {
    const k = `${c.orderId}|${up(c.markNo)}`;
    const a = markAgg.get(k) ?? { orderId: c.orderId, markNo: c.markNo.trim().toUpperCase(), sectionKey: c.sectionKey, pd: {}, noJobCard: false, ret: null, noReturn: false, lines: [] };
    for (const [p, q] of Object.entries(c.processDone ?? {})) {
      if (!q) continue;
      const cur = a.pd[p];
      if (q.nos === 'TBC' || cur?.nos === 'TBC') a.pd[p] = { nos: 'TBC', kg: 'TBC' };
      else a.pd[p] = { nos: (typeof cur?.nos === 'number' ? cur.nos : 0) + (typeof q.nos === 'number' ? q.nos : 0), kg: null };
    }
    if (!c.jobAllocatedDate) a.noJobCard = true;
    else if (c.jobActualReturnDate) a.ret = !a.ret || c.jobActualReturnDate > a.ret ? c.jobActualReturnDate : a.ret;
    else a.noReturn = true;
    a.lines.push(c.ref);
    markAgg.set(k, a);
  }
  const bfOrders = [...new Set([...markAgg.values()].map((a) => a.orderId))];
  const doneRows = bfOrders.length
    ? await prisma.$queryRaw<{ order_id: number; mark: string; op: string; pcs: number }[]>(sql`SELECT order_id, upper(regexp_replace(mark_no, '\\s+', '', 'g')) AS mark, operation AS op, coalesce(sum(pieces),0)::int AS pcs FROM production_entries WHERE order_id IN (${Prisma.join(bfOrders)}) GROUP BY 1, 2, 3`)
    : [];
  const appDone = new Map<string, Map<string, number>>();
  for (const r of doneRows) appDone.set(`${r.order_id}|${r.mark}`, (appDone.get(`${r.order_id}|${r.mark}`) ?? new Map<string, number>()).set(r.op, r.pcs));
  const firstDispatch = new Map<number, string>();
  if (bfOrders.length) {
    const appD = await prisma.dispatch.groupBy({ by: ['orderId'], where: { orderId: { in: bfOrders } }, _min: { dispatchDate: true } }).catch(() => []);
    for (const d of appD) if (d._min.dispatchDate) firstDispatch.set(d.orderId, ymd(d._min.dispatchDate)!);
    const lgD = await prisma.$queryRaw<{ order_id: number; d: Date }[]>(sql`SELECT eff_order_id AS order_id, min(dispatch_date) AS d FROM lg_v_dispatch WHERE eff_order_id IN (${Prisma.join(bfOrders)}) AND lg_row_active(lg_row_id) GROUP BY 1`).catch(() => []);
    for (const d of lgD) {
      const s = ymd(d.d);
      if (s && (!firstDispatch.has(d.order_id) || s < firstDispatch.get(d.order_id)!)) firstDispatch.set(d.order_id, s);
    }
  }
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, operation: true } });
  const machineFor = (op: string) => machines.find((m) => m.operation === op) ?? (op === 'CROPPING' ? machines.find((m) => m.operation === 'SHEARING') : undefined);
  const bfRows: Record<string, unknown>[] = [];
  let bfMade = 0;
  let bfPcs = 0;
  let bfHeld = 0;
  for (const a of markAgg.values()) {
    const b = entriesToBackfill(a.pd, appDone.get(`${a.orderId}|${up(a.markNo)}`) ?? new Map<string, number>());
    if (!b.entries.length && !b.tbc.length) continue;
    const legacy = a.noJobCard;
    const date = legacy ? (firstDispatch.get(a.orderId) ?? null) : a.noReturn ? null : a.ret;
    const basis = legacy ? (date ? 'Before job cards – first dispatch date of the order, no labour cost' : 'Before job cards – order not dispatched, not dated') : date ? 'Job card actual return date' : 'Job card without a return date – not dated';
    for (const e of b.entries) {
      const mc = machineFor(e.operation);
      const ok = !!date && !!mc;
      bfRows.push({ order: a.orderId, mark: a.markNo, operation: e.operation, registerNos: e.registerNos, appNos: e.appNos, pcs: e.pcs, date: date ?? '–', labour: legacy ? LABOUR_LEGACY_LABEL : 'not stated (job card)', machine: mc?.code ?? 'NO MACHINE – skipped', basis, booked: ok ? (apply ? 'yes' : 'on apply') : 'no', lines: a.lines.join(' ') });
      if (!ok) {
        bfHeld++;
        continue;
      }
      bfPcs += e.pcs;
      if (!apply) continue;
      const pe = await prisma.productionEntry.create({
        data: { orderId: a.orderId, entryDate: new Date(`${date}T00:00:00Z`), shift: 'A', machineId: mc!.id, operation: e.operation, markNo: a.markNo, pieces: e.pcs, labourBy: legacy ? LABOUR_LEGACY : null, remarks: `${PBI_LABEL} – backward entry (${basis}); register ${e.registerNos} vs app ${e.appNos}; no scrap booked – locked, never re-mapped`, createdById: user!.id, createdByName: user!.name, sectionKey: a.sectionKey, autoMapped: true },
      });
      await prisma.editLog.create({ data: { tableName: 'production_entries', recordId: pe.id, fieldName: PBI_TAG, oldValue: 'NONE (New Record)', newValue: JSON.stringify({ remark: PBI_LABEL, op: e.operation, pcs: e.pcs, date, labourBy: legacy ? LABOUR_LEGACY : null, lines: a.lines }), userId: user!.id, userName: user!.name } });
      bfMade++;
    }
    for (const p of b.tbc) bfRows.push({ order: a.orderId, mark: a.markNo, operation: p, pcs: '–', basis: '#N/A / TBC in the register – never taken as zero or booked', booked: 'no', lines: a.lines.join(' ') });
  }
  sum('Old work: production entries by backward mapping (pieces made, no scrap)', apply ? bfMade : bfRows.filter((r) => r.booked === 'on apply').length, `${bfPcs} pcs; ${bfHeld} not dated / no machine – listed only`);
  report.Old_work_entries = bfRows;

  // ------------------------------------------------------------------ report
  const out = arg('--out') ?? path.join('reports', `pbi-0612-reconciliation-${today}${apply ? '-applied' : ''}.xlsx`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const wb = XLSX.utils.book_new();
  for (const [name, data] of Object.entries(report)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.length ? data : [{ note: 'none' }]), name.slice(0, 31));
  XLSX.writeFile(wb, out);
  for (const s of report.Summary) console.log(`${String(s.count).padStart(7)}  ${s.what}${s.note ? `  (${s.note})` : ''}`);
  console.log(`\n${apply ? 'APPLIED' : 'DRY RUN – nothing written'}. Report: ${out}`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
