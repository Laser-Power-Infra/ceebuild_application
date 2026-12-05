// Legacy load steps 8–13 (Puja 30-11 "past data – COMPLETE mapping"): build the history tables from the
// as-is legacy rows (lg_planning_bom = S4, lg_movement = S1, lg_derived_* = Puja's derived workbook) and link
// them to the app (orders by PO no, party master, item master, register lots). Legacy rows are never changed.
//
//   8  Orders, MC, planning   -> lg_order (app order LINKED by PO, never duplicated), lg_order_mc, lg_planning,
//                                lg_planning_orders, lg_planning_line
//   9  Indent / PO / receipt  -> lg_indent, lg_indent_line (S4 CIND no, RM order / received kg now; S5 when loaded)
//   10 Job cards              -> lg_job_card (S4 job columns + Print Button link); lg_job_order waits for S5
//   11 Movements              -> lg_movement_link (S1)
//   12 Production progress    -> lg_production_progress (S4 CUTTING … PACKING, DRILLING, HIT BENDING)
//   13 Inspection / dispatch  -> lg_inspection_flag (S4), lg_dispatch (S1 SALE + derived tab 6); PI / freight
//                                wait for S6 / S7
//   JW opening balance        -> lg_jw_opening_balance (derived tab 17, Provisional; negative balances not loaded)
//
// Idempotent: every table is keyed on the legacy row id (or PO / planning / indent no), a re-run updates the
// computed columns only (review fields such as an opening balance's confirmation are kept). Nothing is deleted.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_history.ts [--apply] [--out=<report.json>]

import fs from 'node:fs';
import { PrismaClient } from './db';
import {
  dispatchStatus,
  flagCell,
  indentRef,
  isPoNumber,
  jobCardStatus,
  linkStatus,
  moveType,
  openingBalanceDecision,
  orderLabel,
  poKey,
  PROCESS_KG,
  PROCESS_STEPS,
  processLabel,
  qtyCell,
  splitPoRefs,
  stdKg,
} from '../src/lib/legacy/history';
import { parseLegacyDate } from '../src/lib/legacy/diffRules';
import { BLACK_OUTPUT, challanKey, challanSerial, classifyIn, classifyOut, legacyAmount, mapChallan, sectionsInText, type S1Line } from '../src/lib/legacy/s6Map';
import { sectionSig } from '../src/lib/finance/reconcile';
import { sectionBucket } from '../src/lib/finance/readyStock';
import { legacyNum } from '../src/lib/legacy/sectionWeights';
import { legacySection } from '../src/lib/legacy/sectionWeights';
import { normMark, planningMark } from '../src/lib/legacy/masters';
import { deriveState, normaliseParty } from '../src/lib/register/transform';
import { finishOf } from '../src/lib/legacy/diffRules';

const args = process.argv.slice(2);
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const apply = args.includes('--apply');
const prisma = new PrismaClient();

type Row = Record<string, string | null> & { lg_row_id: bigint | number; source_row: number };
const s = (r: Row, k: string) => String(r[k] ?? '').trim();
const id = (r: Row) => Number(r.lg_row_id);

async function view(table: string): Promise<Row[]> {
  const src = await prisma.lgSource.findUnique({ where: { legacyTable: table }, select: { id: true } });
  if (!src) return [];
  return prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM "${table}" ORDER BY source_row`);
}

interface StepReport {
  step: string;
  target: string;
  source: string;
  rowsInSource: number;
  loaded: number;
  exceptions: { reason: string; count: number; examples: string[] }[];
  notes?: string[];
}
const reports: StepReport[] = [];
function report(step: string, target: string, source: string, rowsInSource: number, loaded: number, exc: Map<string, string[]>, notes?: string[]) {
  reports.push({ step, target, source, rowsInSource, loaded, exceptions: [...exc.entries()].map(([reason, ex]) => ({ reason, count: ex.length, examples: ex.slice(0, 8) })), notes });
}
const addExc = (m: Map<string, string[]>, reason: string, ex: string) => m.set(reason, [...(m.get(reason) ?? []), ex]);

/** State: from the project / address / customer spelling ("… (ASSAM)", "… - (WB)"), else null (flagged). */
function stateOf(...texts: (string | null | undefined)[]) {
  const st = deriveState(...texts);
  if (st) return st;
  for (const t of texts) if (t && /\(\s*WB\s*\)|\bWEST BENGAL\b/i.test(t)) return 'West Bengal';
  return null;
}

/** Bulk upsert through jsonb_to_recordset. `cols` = [name, pg type]; `conflict` = conflict target; `update` = columns refreshed. */
async function upsert(table: string, cols: [string, string][], rows: Record<string, unknown>[], conflict: string, update: string[]) {
  let n = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const part = rows.slice(i, i + 1000);
    const names = cols.map(([c]) => `"${c}"`).join(', ');
    const def = cols.map(([c, t]) => `"${c}" ${t}`).join(', ');
    const set = update.length ? `DO UPDATE SET ${update.map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')}${cols.some(([c]) => c === 'updated_at') || ['lg_order', 'lg_planning', 'lg_planning_line', 'lg_indent', 'lg_indent_line', 'lg_job_card', 'lg_movement_link', 'lg_dispatch', 'lg_jw_opening_balance'].includes(table) ? ', "updated_at" = now()' : ''}` : 'DO NOTHING';
    n += await prisma.$executeRawUnsafe(
      `INSERT INTO "${table}" (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS x(${def}) ON CONFLICT ${conflict} ${set}`,
      JSON.stringify(part),
    );
  }
  return n;
}

async function log(table: string, payload: unknown) {
  await prisma.editLog.create({ data: { tableName: table, recordId: 0, fieldName: 'LEGACY_HISTORY_LOAD', oldValue: null, newValue: JSON.stringify(payload).slice(0, 4000), userName: 'legacy_history script' } });
}

(async () => {
  // ---------------------------------------------------------------- inputs
  const [s4all, s1, t6, t17, t21, t30] = await Promise.all([
    view('lg_planning_bom'),
    view('lg_movement'),
    view('lg_derived_6_dispatch_register'),
    view('lg_derived_17_balance_mark_wise'),
    view('lg_derived_21_customer_po_dispatched'),
    view('lg_derived_30_planning_wise_status_kg'),
  ]);
  const s4 = s4all.filter((r) => s(r, 'PLANING NO'));
  const s4Src = await prisma.lgSource.findUnique({ where: { legacyTable: 'lg_planning_bom' } });
  const s4AsOf = parseLegacyDate(s4Src?.snapshotDate?.slice(0, 10) ?? '') ?? '2026-11-28';

  const appOrders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
  const appByKey = new Map(appOrders.map((o) => [poKey(o.poNumber), o.id]));
  const aliases = await prisma.partyAlias.findMany({ include: { party: { select: { id: true, name: true } } } });
  const aliasMap = new Map(aliases.map((a) => [a.alias.replace(/\s+/g, ' ').trim().toUpperCase(), a.party]));
  const partyOf = (name: string) => (name && name !== '0' ? aliasMap.get(name.replace(/\s+/g, ' ').trim().toUpperCase()) ?? null : null);
  const links = await prisma.$queryRawUnsafe<{ lg_row_id: bigint; item_id: number; std: string | null }[]>(
    `SELECT l.lg_row_id, l.item_id, i.std_unit_wt_kg::text AS std FROM item_legacy_links l JOIN item_master_std i ON i.id = l.item_id WHERE l.role IN ('MOVEMENT', 'PLANNING')`,
  );
  const itemOf = new Map(links.map((l) => [Number(l.lg_row_id), { itemId: l.item_id, std: l.std === null ? null : Number(l.std) }]));
  const lots = await prisma.registerPlanningLot.findMany({ select: { id: true, planningNo: true, poNumber: true } });
  const lotOf = new Map(lots.map((l) => [`${l.planningNo}|${poKey(l.poNumber)}`, l.id]));

  // ---------------------------------------------------------------- step 8: orders (PO refs)
  interface Ord {
    key: string;
    po: string;
    spellings: Set<string>;
    sources: Set<string>;
    plannings: Set<string>;
    multi: boolean;
    poDateRaw: string | null;
    partyId: number | null;
    client: string | null;
    clientRaw: string | null;
    project: string | null;
    delAddress: string | null;
    workType: string | null;
    tallySo: string | null;
    stateHints: string[];
    lgRowId: number | null;
    planningLines: number;
  }
  const orders = new Map<string, Ord>();
  const touch = (po: string, source: string, multi: boolean, lgRowId: number) => {
    const k = poKey(po);
    let o = orders.get(k);
    if (!o) {
      o = { key: k, po, spellings: new Set(), sources: new Set(), plannings: new Set(), multi: false, poDateRaw: null, partyId: null, client: null, clientRaw: null, project: null, delAddress: null, workType: null, tallySo: null, stateHints: [], lgRowId, planningLines: 0 };
      orders.set(k, o);
    }
    o.spellings.add(po);
    o.sources.add(source);
    if (multi) o.multi = true;
    return o;
  };
  const setParty = (o: Ord, raw: string) => {
    if (o.partyId || !raw) return;
    const p = partyOf(raw);
    o.partyId = p?.id ?? null;
    o.client = p?.name ?? normaliseParty(raw);
    o.clientRaw = raw;
  };
  const orderExc = new Map<string, string[]>();
  for (const r of s4) {
    const refs = splitPoRefs(s(r, 'PARTY PO NO'));
    if (!refs.length) addExc(orderExc, 'S4 planning line without PARTY PO NO (planning line kept, no order)', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`);
    for (const po of refs) {
      const o = touch(po, 'S4', refs.length > 1, id(r));
      o.plannings.add(s(r, 'PLANING NO'));
      o.planningLines++;
      o.poDateRaw ??= s(r, 'PARTY PO DATE') || null;
      setParty(o, s(r, 'PARTY NAME'));
      o.project ??= s(r, 'PROJECT_DETAILS') || null;
      o.delAddress ??= s(r, 'DEL ADDRESS') || null;
      o.workType ??= s(r, 'WORK TYPE') || null;
      o.tallySo ??= s(r, 'TALY ORDER NO') || null;
      o.stateHints.push(s(r, 'PROJECT_DETAILS'), s(r, 'DEL ADDRESS'));
    }
  }
  for (const r of s1) {
    const refs = splitPoRefs(s(r, 'PARTY PO NO'));
    for (const po of refs) {
      const o = touch(po, 'S1', refs.length > 1, id(r));
      if (s(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose').toUpperCase() === 'SALE') {
        setParty(o, s(r, 'Party Name'));
        o.stateHints.push(s(r, 'Party Name'), s(r, 'CONSIGNEE'), s(r, 'STORE'));
      }
      if (s(r, 'PLANNING NO')) o.plannings.add(s(r, 'PLANNING NO'));
    }
  }
  for (const r of t21) {
    const refs = splitPoRefs(s(r, 'Customer PO no'));
    for (const po of refs) {
      const o = touch(po, 'DERIVED_21', refs.length > 1, id(r));
      setParty(o, s(r, 'Customer'));
      o.stateHints.push(s(r, 'Customer'), s(r, 'Consignees'));
    }
  }
  for (const r of t30) {
    const refs = splitPoRefs(s(r, 'PARTY PO NO'));
    for (const po of refs) {
      const o = touch(po, 'DERIVED_30', refs.length > 1, id(r));
      o.plannings.add(s(r, 'PLANNING NO'));
    }
  }

  // ---------------------------------------------------------------- dispatch (S1 SALE + tab 6) – computed before orders are saved (totals)
  const t6Key = (date: string | null, challan: string, mark: string, pcs: string) => `${date}|${challan.toUpperCase()}|${/^(NA|0|-)$/.test(normMark(mark)) ? '' : normMark(mark)}|${legacyNum(pcs)}`;
  const t6Map = new Map<string, number[]>();
  for (const r of t6) {
    const k = t6Key(parseLegacyDate(s(r, 'Date').slice(0, 10)) ?? parseLegacyDate(s(r, 'Date')), s(r, 'Challan / entry no'), s(r, 'Mark no'), s(r, 'Pcs'));
    t6Map.set(k, [...(t6Map.get(k) ?? []), id(r)]);
  }
  const planRowOf = new Map(s4.map((r) => [`${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`, r]));

  // ---------------------------------------------------------------- save orders
  const orderRows = [...orders.values()].map((o) => {
    const state = stateOf(o.project, o.delAddress, ...o.stateHints, o.clientRaw);
    const appId = appByKey.get(o.key) ?? null;
    const flags: string[] = [];
    if (!isPoNumber(o.po)) flags.push('PO_REF_NOT_PO_NUMBER');
    if (o.multi) flags.push('MULTI_PO_CELL');
    if (!state) flags.push('STATE_MISSING');
    if (!o.partyId) flags.push('CLIENT_NOT_IN_PARTY_MASTER');
    return {
      po_key: o.key,
      po_no: o.po,
      po_spellings: [...o.spellings],
      is_po_number: isPoNumber(o.po),
      po_date: parseLegacyDate(o.poDateRaw),
      po_date_raw: o.poDateRaw,
      party_id: o.partyId,
      client: o.client,
      state,
      project: o.project,
      label: orderLabel(o.po, o.client, state, o.project),
      work_type: o.workType,
      del_address: o.delAddress,
      tally_so_no: o.tallySo,
      order_id: appId,
      link_status: linkStatus(appId),
      sources: [...o.sources].sort(),
      planning_nos: [...o.plannings].filter(Boolean).sort(),
      multi_po_cell: o.multi,
      planning_lines: o.planningLines,
      flags,
      lg_row_id: o.lgRowId,
    };
  });
  const linked = orderRows.filter((o) => o.order_id).length;
  report('8', 'lg_order', 'S4 PARTY PO NO + S1 PARTY PO NO + derived 21 / 30 (multi-PO cells split)', orders.size, orderRows.length, orderExc, [
    `${linked} POs already in the app -> linked to orders.id (no second order); ${orderRows.length - linked} legacy-only past orders created`,
    `${orderRows.filter((o) => !o.is_po_number).length} refs are not PO numbers (mail / LOA refs) – kept, flagged PO_REF_NOT_PO_NUMBER`,
    `${orderRows.filter((o) => o.flags.includes('STATE_MISSING')).length} without state (flagged): ${orderRows.filter((o) => o.flags.includes('STATE_MISSING')).map((o) => `${o.po_no} [${o.client ?? '?'}]`).join(', ')}`,
    `Not PO numbers: ${orderRows.filter((o) => !o.is_po_number).map((o) => o.po_no).join(' | ')}`,
    `App orders not seen in legacy: ${appOrders.filter((a) => !orders.has(poKey(a.poNumber))).map((a) => a.poNumber).join(', ') || 'none'}`,
  ]);
  if (apply) {
    await upsert(
      'lg_order',
      [['po_key', 'text'], ['po_no', 'text'], ['po_spellings', 'text[]'], ['is_po_number', 'boolean'], ['po_date', 'date'], ['po_date_raw', 'text'], ['party_id', 'int'], ['client', 'text'], ['state', 'text'], ['project', 'text'], ['label', 'text'], ['work_type', 'text'], ['del_address', 'text'], ['tally_so_no', 'text'], ['order_id', 'int'], ['link_status', 'text'], ['sources', 'text[]'], ['planning_nos', 'text[]'], ['multi_po_cell', 'boolean'], ['planning_lines', 'int'], ['flags', 'text[]'], ['lg_row_id', 'bigint']],
      orderRows,
      '(po_key)',
      ['po_no', 'po_spellings', 'is_po_number', 'po_date', 'po_date_raw', 'party_id', 'client', 'state', 'project', 'label', 'work_type', 'del_address', 'tally_so_no', 'order_id', 'link_status', 'sources', 'planning_nos', 'multi_po_cell', 'planning_lines', 'flags', 'lg_row_id'],
    );
    await log('lg_order', { orders: orderRows.length, linkedAppOrders: linked, legacyOnly: orderRows.length - linked });
  }
  const lgOrderIds = new Map<string, number>(apply ? (await prisma.$queryRawUnsafe<{ id: number; po_key: string }[]>(`SELECT id, po_key FROM lg_order`)).map((o) => [o.po_key, o.id]) : orderRows.map((o, i) => [o.po_key, -(i + 1)]));
  const firstOrder = (raw: string) => {
    const refs = splitPoRefs(raw);
    return { refs, lgOrderId: refs.length ? lgOrderIds.get(poKey(refs[0])) ?? null : null, appOrderId: refs.length ? appByKey.get(poKey(refs[0])) ?? null : null };
  };

  // MC
  const mcRows = new Map<string, Record<string, unknown>>();
  const mcExc = new Map<string, string[]>();
  let mcCells = 0;
  for (const r of s4) {
    const mc = s(r, 'PARTY_MC NO');
    if (!mc) continue;
    mcCells++;
    for (const po of splitPoRefs(s(r, 'PARTY PO NO'))) {
      const k = `${poKey(po)}|${s(r, 'PLANING NO')}|${mc}`;
      if (mcRows.has(k)) continue;
      if (/^Y+$/i.test(mc)) addExc(mcExc, 'MC no is a placeholder ("YYYY") – loaded as written, MC to be confirmed', `${po} ${s(r, 'PLANING NO')}`);
      mcRows.set(k, { lg_order_id: lgOrderIds.get(poKey(po)), planning_no: s(r, 'PLANING NO'), mc_no: mc, mc_date: parseLegacyDate(s(r, 'MC_DATE')), mc_date_raw: s(r, 'MC_DATE') || null, mc_qty: legacyNum(s(r, 'MC_QTY')), mc_qty_raw: s(r, 'MC_QTY') || null, lg_row_id: id(r) });
    }
  }
  report('8', 'lg_order_mc', 'S4 PARTY_MC NO / MC_DATE / MC_QTY (one per PO + planning + MC)', mcCells, mcRows.size, mcExc, [`${mcCells} S4 lines carry an MC no; ${mcRows.size} distinct PO + planning + MC records`]);
  if (apply && mcRows.size) {
    await upsert('lg_order_mc', [['lg_order_id', 'int'], ['planning_no', 'text'], ['mc_no', 'text'], ['mc_date', 'date'], ['mc_date_raw', 'text'], ['mc_qty', 'numeric'], ['mc_qty_raw', 'text'], ['lg_row_id', 'bigint']], [...mcRows.values()], '(lg_order_id, planning_no, mc_no)', ['mc_date', 'mc_date_raw', 'mc_qty', 'mc_qty_raw', 'lg_row_id']);
    await log('lg_order_mc', { rows: mcRows.size });
  }

  // Planning nos (+ tab 30 status kg) and planning <-> order
  const plan = new Map<string, { first: Row; lines: number; orders: Set<string>; status: Row | null }>();
  for (const r of s4) {
    const p = plan.get(s(r, 'PLANING NO')) ?? { first: r, lines: 0, orders: new Set<string>(), status: null };
    p.lines++;
    for (const po of splitPoRefs(s(r, 'PARTY PO NO'))) p.orders.add(poKey(po));
    plan.set(s(r, 'PLANING NO'), p);
  }
  const planExc = new Map<string, string[]>();
  for (const r of t30) {
    const p = plan.get(s(r, 'PLANNING NO'));
    if (!p) {
      addExc(planExc, 'Tab 30 planning no not in S4 planning register – status kg not loaded', s(r, 'PLANNING NO'));
      continue;
    }
    p.status = r;
    for (const po of splitPoRefs(s(r, 'PARTY PO NO'))) p.orders.add(poKey(po));
  }
  const STATUS_COLS = ['ANIL IN', 'ANIL OUT', 'GAL IN', 'GAL OUT', 'JOB IN', 'JOB OUT', 'RE-GI IN', 'RE-GI OUT', 'SALE', 'SEGREGATION'];
  const planRows = [...plan.entries()].map(([no, p]) => ({
    planning_no: no,
    planning_date: parseLegacyDate(s(p.first, 'PLANNING DATE')),
    planning_qty: legacyNum(s(p.first, 'PLANNING QTY')),
    planning_qty_raw: s(p.first, 'PLANNING QTY') || null,
    lines: p.lines,
    status_kg: p.status ? Object.fromEntries(STATUS_COLS.map((c) => [c, legacyNum(s(p.status!, c))])) : null,
    kg_at_galvaniser_now: p.status ? legacyNum(s(p.status, 'Kg at galvaniser now')) : null,
    wip_status: p.status ? 'PROVISIONAL' : null,
    status_lg_row_id: p.status ? id(p.status) : null,
    lg_row_id: id(p.first),
  }));
  report('8', 'lg_planning', 'S4 PLANING NO (+ derived tab 30 planning-wise status kg, "kg at galvaniser now" = provisional WIP)', plan.size, planRows.length, planExc, [
    `${plan.size} planning nos in S4; ${planRows.filter((p) => p.status_kg).length} of ${t30.length} tab 30 rows attached`,
    `Kg at galvaniser now (provisional WIP): ${Math.round(planRows.reduce((a, p) => a + (p.kg_at_galvaniser_now ?? 0), 0)).toLocaleString('en-IN')} kg`,
  ]);
  let planIds = new Map<string, number>();
  if (apply) {
    await upsert('lg_planning', [['planning_no', 'text'], ['planning_date', 'date'], ['planning_qty', 'numeric'], ['planning_qty_raw', 'text'], ['lines', 'int'], ['status_kg', 'jsonb'], ['kg_at_galvaniser_now', 'numeric'], ['wip_status', 'text'], ['status_lg_row_id', 'bigint'], ['lg_row_id', 'bigint']], planRows, '(planning_no)', ['planning_date', 'planning_qty', 'planning_qty_raw', 'lines', 'status_kg', 'kg_at_galvaniser_now', 'wip_status', 'status_lg_row_id', 'lg_row_id']);
    planIds = new Map((await prisma.$queryRawUnsafe<{ id: number; planning_no: string }[]>(`SELECT id, planning_no FROM lg_planning`)).map((p) => [p.planning_no, p.id]));
    const po = [...plan.entries()].flatMap(([no, p]) => [...p.orders].map((k) => ({ planning_id: planIds.get(no), lg_order_id: lgOrderIds.get(k), register_lot_id: lotOf.get(`${no}|${k}`) ?? null, source: p.status ? 'S4+DERIVED_30' : 'S4' }))).filter((x) => x.lg_order_id);
    await upsert('lg_planning_orders', [['planning_id', 'int'], ['lg_order_id', 'int'], ['register_lot_id', 'int'], ['source', 'text']], po, '(planning_id, lg_order_id)', ['register_lot_id', 'source']);
    await log('lg_planning', { planning: planRows.length, planningOrders: po.length, withRegisterLot: po.filter((x) => x.register_lot_id).length });
  }

  // Planning lines
  const lineExc = new Map<string, string[]>();
  const lineRows = s4.map((r) => {
    const it = itemOf.get(id(r));
    const req = legacyNum(s(r, 'PRODUCTION REQUIREMENT_QTY_NOS'));
    const fo = firstOrder(s(r, 'PARTY PO NO'));
    if (!it) addExc(lineExc, 'No item master link (loaded, item blank)', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`);
    else if (it.std === null) addExc(lineExc, 'Item has no standard weight – std kg blank', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`);
    if (fo.refs.length > 1) addExc(lineExc, 'Several POs in one planning line – linked to the first PO, all POs on the planning no', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}: ${fo.refs.join(' / ')}`);
    return {
      lg_row_id: id(r),
      planning_key: `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`,
      planning_id: planIds.get(s(r, 'PLANING NO')) ?? null,
      bom_sl_no: s(r, 'BOM SLNO') || null,
      lg_order_id: apply ? fo.lgOrderId : null,
      po_raw: s(r, 'PARTY PO NO') || null,
      po_count: fo.refs.length,
      item_id: it?.itemId ?? null,
      mark_no: planningMark(s(r, 'Drg Mark No')) || null,
      section_key: legacySection(s(r, 'RM TYPE'), s(r, 'Section'))?.key ?? null,
      length_mm: legacyNum(s(r, 'Length mm')),
      finish: finishOf(s(r, 'GI TYPE')) ?? (s(r, 'GI TYPE') || null),
      req_pcs: req,
      std_unit_wt_kg: it?.std ?? null,
      req_kg_std: stdKg(req, it?.std ?? null),
      required_date: parseLegacyDate(s(r, 'REQUIRE DATE')),
    };
  });
  report('8', 'lg_planning_line', 'S4 rows with a PLANING NO', s4.length, lineRows.length, lineExc);
  if (apply) {
    await upsert(
      'lg_planning_line',
      [['lg_row_id', 'bigint'], ['planning_key', 'text'], ['planning_id', 'int'], ['bom_sl_no', 'text'], ['lg_order_id', 'int'], ['po_raw', 'text'], ['po_count', 'int'], ['item_id', 'int'], ['mark_no', 'text'], ['section_key', 'text'], ['length_mm', 'numeric'], ['finish', 'text'], ['req_pcs', 'numeric'], ['std_unit_wt_kg', 'numeric'], ['req_kg_std', 'numeric'], ['required_date', 'date']],
      lineRows,
      '(lg_row_id)',
      ['planning_key', 'planning_id', 'bom_sl_no', 'lg_order_id', 'po_raw', 'po_count', 'item_id', 'mark_no', 'section_key', 'length_mm', 'finish', 'req_pcs', 'std_unit_wt_kg', 'req_kg_std', 'required_date'],
    );
    await log('lg_planning_line', { rows: lineRows.length });
  }

  // ---------------------------------------------------------------- step 9: indent (S4 part; S5 pending)
  const indExc = new Map<string, string[]>();
  const indentNos = new Set<string>();
  const indLines = s4.map((r) => {
    const ref = indentRef(s(r, 'INDENT NO'));
    if (ref.indentNo) indentNos.add(ref.indentNo);
    if (ref.category === 'NONE') addExc(indExc, 'No INDENT NO on the planning line (loaded, category NONE)', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`);
    if (ref.category === 'OTHER') addExc(indExc, 'INDENT NO not a CIND no / stock note (loaded, category OTHER)', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}: ${ref.note}`);
    return {
      source: 'S4',
      indent_no: ref.indentNo,
      stock_category: ref.category,
      indent_raw: s(r, 'INDENT NO') || null,
      planning_lg_row_id: id(r),
      section_key: legacySection(s(r, 'RM TYPE'), s(r, 'Section'))?.key ?? null,
      rm_order_length_mm: legacyNum(s(r, 'RM ORDER LENGTH')),
      rm_order_kg: legacyNum(s(r, 'RM ORDER QTY')),
      rm_received_length_mm: legacyNum(s(r, 'RM RECEIVED LENGTH')),
      rm_received_kg: legacyNum(s(r, 'RM RECEIVED QTY')),
    };
  });
  const s5 = await view('lg_indent_domestic');
  const cat = (c: string) => indLines.filter((l) => l.stock_category === c).length;
  report('9', 'lg_indent / lg_indent_line', 'S4 INDENT NO, RM ORDER LENGTH / QTY, RM RECEIVED LENGTH / QTY (S5 indent, S7 PO_DETAILS, S10 purchase: pending source)', s4.length, indLines.length, indExc, [
    `${indentNos.size} CIND indents; lines: INDENT ${cat('INDENT')}, OLD STOCK ${cat('OLD STOCK')}, OLD RM ${cat('OLD RM')}, HOLD ${cat('HOLD')}, OTHER ${cat('OTHER')}, NONE ${cat('NONE')}`,
    s5.length ? `S5 lg_indent_domestic loaded: ${s5.length} rows (mapped below)` : 'S5 RM indent sheet not loaded yet – indents stay PENDING_S5 (order pcs, supplier, PO, rate, receipt date, debit to come)',
  ]);
  if (apply) {
    await upsert('lg_indent', [['indent_no', 'text'], ['status', 'text']], [...indentNos].map((n) => ({ indent_no: n, status: 'PENDING_S5' })), '(indent_no)', []);
    const indIds = new Map((await prisma.$queryRawUnsafe<{ id: number; indent_no: string }[]>(`SELECT id, indent_no FROM lg_indent`)).map((x) => [x.indent_no, x.id]));
    await upsert(
      'lg_indent_line',
      [['source', 'text'], ['indent_id', 'int'], ['stock_category', 'text'], ['indent_raw', 'text'], ['planning_lg_row_id', 'bigint'], ['section_key', 'text'], ['rm_order_length_mm', 'numeric'], ['rm_order_kg', 'numeric'], ['rm_received_length_mm', 'numeric'], ['rm_received_kg', 'numeric']],
      indLines.map((l) => ({ ...l, indent_id: l.indent_no ? indIds.get(l.indent_no) ?? null : null })),
      '(planning_lg_row_id)',
      ['indent_id', 'stock_category', 'indent_raw', 'section_key', 'rm_order_length_mm', 'rm_order_kg', 'rm_received_length_mm', 'rm_received_kg'],
    );
    // S5 domestic indent (when loaded): same tables, one line per S5 row, PO / debit columns per Puja tab 2.
    if (s5.length) {
      const s5Lines = s5.map((r) => {
        const ref = indentRef(s(r, 'INDENT NO'));
        const p = partyOf(s(r, 'PARTY'));
        return {
          source: 'S5',
          indent_id: ref.indentNo ? indIds.get(ref.indentNo) ?? null : null,
          stock_category: ref.category,
          indent_raw: s(r, 'INDENT NO') || null,
          s5_lg_row_id: id(r),
          section_key: legacySection(s(r, 'RM TYPE'), s(r, 'SECTION'))?.key ?? null,
          rm_order_length_mm: legacyNum(s(r, 'RM ORDER LENGTH_MM')),
          order_pcs: legacyNum(s(r, 'RM ORDER QTY(NOS)')),
          rm_order_kg: legacyNum(s(r, 'RM ORDER QTY(KG)')),
          supplier_party_id: p?.id ?? null,
          supplier_raw: s(r, 'PARTY') || null,
          po_no: s(r, 'PO NO') || null,
          po_rate: legacyNum(s(r, 'RATE(EX_WORKS)')),
          del_schedule: s(r, 'DEL SCHEDULE') || null,
          supplier_length_mm: legacyNum(s(r, 'PARTY PROPOSE LENGTH')),
          debit_diff_kg: legacyNum(s(r, 'DIFF (KG)')),
          debit_scrap_rate: legacyNum(s(r, 'SCRAP RATE')),
          debit_rate_diff: legacyNum(s(r, 'RATE DIFF')),
          debit_value_legacy: legacyNum(s(r, 'DEBIT VALUE')),
        };
      });
      for (const l of s5Lines) if (l.indent_raw && !l.indent_id && /^CIND/i.test(l.indent_raw)) await upsert('lg_indent', [['indent_no', 'text'], ['status', 'text']], [{ indent_no: indentRef(l.indent_raw).indentNo, status: 'LOADED' }], '(indent_no)', []);
      await upsert(
        'lg_indent_line',
        [['source', 'text'], ['indent_id', 'int'], ['stock_category', 'text'], ['indent_raw', 'text'], ['s5_lg_row_id', 'bigint'], ['section_key', 'text'], ['rm_order_length_mm', 'numeric'], ['order_pcs', 'numeric'], ['rm_order_kg', 'numeric'], ['supplier_party_id', 'int'], ['supplier_raw', 'text'], ['po_no', 'text'], ['po_rate', 'numeric'], ['del_schedule', 'text'], ['supplier_length_mm', 'numeric'], ['debit_diff_kg', 'numeric'], ['debit_scrap_rate', 'numeric'], ['debit_rate_diff', 'numeric'], ['debit_value_legacy', 'numeric']],
        s5Lines,
        '(s5_lg_row_id)',
        ['indent_id', 'stock_category', 'indent_raw', 'section_key', 'rm_order_length_mm', 'order_pcs', 'rm_order_kg', 'supplier_party_id', 'supplier_raw', 'po_no', 'po_rate', 'del_schedule', 'supplier_length_mm', 'debit_diff_kg', 'debit_scrap_rate', 'debit_rate_diff', 'debit_value_legacy'],
      );
      await prisma.$executeRawUnsafe(`UPDATE lg_indent SET status = 'LOADED', updated_at = now() WHERE id IN (SELECT indent_id FROM lg_indent_line WHERE source = 'S5' AND indent_id IS NOT NULL)`);
    }
    await log('lg_indent_line', { indents: indentNos.size, s4Lines: indLines.length, s5Lines: s5.length });
  }

  // ---------------------------------------------------------------- step 10: job cards
  const jobExc = new Map<string, string[]>();
  const jobRows = s4
    .filter((r) => s(r, 'JOB ALLOCATED TO') || s(r, 'JOB ALLOCATED DATE') || s(r, 'JOB RETURN TARGETE DATE') || s(r, 'ACTUAL JOB RETURN DATE') || s(r, 'Print Button'))
    .map((r) => {
      const key = `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`;
      const party = s(r, 'JOB ALLOCATED TO');
      const p = partyOf(party);
      if (!party) addExc(jobExc, 'Job card without JOB ALLOCATED TO (loaded, party blank)', key);
      else if (!p) addExc(jobExc, 'Job party not in party master (loaded, party_raw kept)', `${key}: ${party}`);
      const issue = parseLegacyDate(s(r, 'JOB ALLOCATED DATE'));
      const target = parseLegacyDate(s(r, 'JOB RETURN TARGETE DATE'));
      const ret = parseLegacyDate(s(r, 'ACTUAL JOB RETURN DATE'));
      if (ret && issue && ret < issue) addExc(jobExc, 'Return date before allocation date (loaded as written)', key);
      const st = jobCardStatus(issue, target, ret, s4AsOf);
      return { planning_lg_row_id: id(r), planning_key: key, party_id: p?.id ?? null, party_raw: party || null, issue_date: issue, target_date: target, return_date: ret, card_link: s(r, 'Print Button') || null, status: st.status, turnaround_days: st.turnaroundDays, late_days: st.lateDays, as_of: s4AsOf };
    });
  const jc = (st: string) => jobRows.filter((j) => j.status === st).length;
  report('10', 'lg_job_card', 'S4 JOB ALLOCATED DATE / TO, JOB RETURN TARGETE DATE, ACTUAL JOB RETURN DATE, Print Button', jobRows.length, jobRows.length, jobExc, [
    `Status as of ${s4AsOf}: returned ${jc('RETURNED')}, returned late ${jc('RETURNED_LATE')}, open ${jc('OPEN')}, open past target ${jc('OPEN_PAST_TARGET')}, not dated ${jc('NOT_DATED')}; ${jobRows.filter((j) => j.card_link).length} job card PDF links`,
    'lg_job_order (job PO, process, rate per stage) waits for S5 export + trading tab – pending source',
  ]);
  if (apply) {
    await upsert('lg_job_card', [['planning_lg_row_id', 'bigint'], ['planning_key', 'text'], ['party_id', 'int'], ['party_raw', 'text'], ['issue_date', 'date'], ['target_date', 'date'], ['return_date', 'date'], ['card_link', 'text'], ['status', 'text'], ['turnaround_days', 'int'], ['late_days', 'int'], ['as_of', 'date']], jobRows, '(planning_lg_row_id)', ['planning_key', 'party_id', 'party_raw', 'issue_date', 'target_date', 'return_date', 'card_link', 'status', 'turnaround_days', 'late_days', 'as_of']);
    await log('lg_job_card', { rows: jobRows.length });
  }

  // ---------------------------------------------------------------- step 11: movements
  const mvExc = new Map<string, string[]>();
  const mvRows = s1.map((r) => {
    const mt = moveType(s(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose'));
    const planKey = s(r, 'PLANNING_BOM SLNO');
    const plan = planKey ? planRowOf.get(planKey) : undefined;
    const it = itemOf.get(id(r));
    const party = s(r, 'Party Name');
    const p = partyOf(party);
    const fo = firstOrder(s(r, 'PARTY PO NO'));
    const pcs = legacyNum(s(r, 'QTY'));
    const ex = `S1 ID ${s(r, 'ID')}`;
    if (mt.type === 'OTHER') addExc(mvExc, `Movement purpose not recognised ("${s(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose') || 'blank'}") – loaded as OTHER`, ex);
    if (!planKey) addExc(mvExc, 'No PLANNING_BOM SLNO – not linked to a planning line', ex);
    else if (!plan) addExc(mvExc, 'PLANNING_BOM SLNO not in S4 planning – not linked to a planning line', `${ex} ${planKey}`);
    if (!it) addExc(mvExc, 'No item master link', ex);
    if (party && party !== '0' && !p) addExc(mvExc, 'Party spelling not in party master (party_raw kept)', `${ex}: ${party}`);
    if ((!party || party === '0') && mt.process) addExc(mvExc, 'Job work / galvanising movement without party', ex);
    return {
      lg_row_id: id(r),
      source: 'S1',
      legacy_id: s(r, 'ID') || null,
      move_date: parseLegacyDate(s(r, 'OUT DATE')),
      challan_no: s(r, 'DOCKET NO') || null,
      move_type: mt.type,
      process: mt.process,
      direction: mt.direction,
      planning_key: planKey || null,
      planning_lg_row_id: plan ? id(plan) : null,
      item_id: it?.itemId ?? null,
      party_id: p?.id ?? null,
      party_raw: party || null,
      po_raw: s(r, 'PARTY PO NO') || null,
      lg_order_id: apply ? fo.lgOrderId : null,
      pcs,
      kg_legacy: legacyNum(s(r, 'OUT WEIGHT')),
      kg_std: stdKg(pcs, it?.std ?? null),
    };
  });
  report('11', 'lg_movement_link', 'S1 every movement row (S6 IN-OUT / OUT: step 11b)', s1.length, mvRows.length, mvExc, ['All rows loaded; exceptions are loaded with the link left blank']);
  if (apply) {
    await upsert(
      'lg_movement_link',
      [['lg_row_id', 'bigint'], ['source', 'text'], ['legacy_id', 'text'], ['move_date', 'date'], ['challan_no', 'text'], ['move_type', 'text'], ['process', 'text'], ['direction', 'text'], ['planning_key', 'text'], ['planning_lg_row_id', 'bigint'], ['item_id', 'int'], ['party_id', 'int'], ['party_raw', 'text'], ['po_raw', 'text'], ['lg_order_id', 'int'], ['pcs', 'numeric'], ['kg_legacy', 'numeric'], ['kg_std', 'numeric']],
      mvRows,
      '(lg_row_id)',
      ['legacy_id', 'move_date', 'challan_no', 'move_type', 'process', 'direction', 'planning_key', 'planning_lg_row_id', 'item_id', 'party_id', 'party_raw', 'po_raw', 'lg_order_id', 'pcs', 'kg_legacy', 'kg_std'],
    );
    await log('lg_movement_link', { rows: mvRows.length });
  }

  // ---------------------------------------------------------------- step 11b: S6 AD report backward mapping
  // Puja 05-12-2026: every weighed S6 challan (OUT: GI-out / job / dispatch / scrap / zinc; IN-OUT: purchases, GI-in)
  // tied back to the S1 movement lines of the same challan (marks, orders, sections) and split by section, so the
  // mass balance (contractor bill check 9, ready stock) sees the difference section by section.
  const [s6out, s6in, s6cons] = await Promise.all([view('lg_ad_out'), view('lg_ad_inout'), view('lg_ad_consumption')]);
  if (s6out.length || s6in.length) {
    const kinds = new Map((await prisma.partyMaster.findMany({ select: { id: true, partyTypes: true, vendorTypes: true } })).map((p) => [p.id, { types: p.partyTypes, vendorTypes: p.vendorTypes }]));
    const items = new Map(
      (await prisma.$queryRawUnsafe<{ id: number; mark_no: string; section_key: string | null }[]>(`SELECT id, mark_no, section_key FROM item_master`)).map((i) => [i.id, i]),
    );
    const s1Lines: S1Line[] = mvRows
      .filter((m) => m.challan_no)
      .map((m) => {
        const it = m.item_id ? items.get(m.item_id) : undefined;
        return { challanKey: challanKey(m.challan_no), serial: challanSerial(m.challan_no), date: m.move_date, markNo: it?.mark_no ?? null, sectionKey: it?.section_key ?? null, kgStd: m.kg_std, kgLegacy: m.kg_legacy, lgOrderId: m.lg_order_id };
      });
    const bucketOf = (k: string | null) => (k ? sectionBucket(sectionSig(k)) : null);
    const consOf = new Map(s6cons.map((r) => [challanKey(s(r, 'OUR CHALLAN NO')), { rm: legacyAmount(s(r, 'RAW MATERIAL WEIGHT')), scrap: legacyAmount(s(r, 'SCRAP')) }]));
    const s6Exc = new Map<string, string[]>();
    const s6Rows: Record<string, unknown>[] = [];
    const one = (r: Row, tab: 'OUT' | 'IN-OUT') => {
      const out = tab === 'OUT';
      const party = s(r, 'PARTY NAME');
      const p = partyOf(party);
      const desc = out ? s(r, 'MATERIALS DESCRIPTION') : s(r, 'DESCRIPTION OF GOODS');
      const challan = out ? s(r, 'OUR CHALLAN NO') : s(r, 'GRN /JOB IN NO') || s(r, 'INVOICE NO');
      const date = parseLegacyDate(out ? s(r, 'DATE') : s(r, 'RECEIVED DATE'));
      const unit = s(r, 'UNIT').toUpperCase();
      // OUT "WT. (MT)" holds kg (unit KG); IN-OUT RECEIVE QTY in its unit – kg only for KG / MT.
      const kg = out ? legacyAmount(s(r, 'WT. (MT)')) ?? legacyAmount(s(r, 'SELL WT.(MT)')) : /^(KG|KGS|MT|MTS|TON|TONNE)$/.test(unit) ? (legacyAmount(s(r, 'RECEIVE QTY')) ?? 0) * (/^(MT|MTS|TON|TONNE)$/.test(unit) ? 1000 : 1) : null;
      if (!desc && !challan && !party) return;
      const cls = (out ? classifyOut : classifyIn)(party, desc, p ? kinds.get(p.id) ?? null : null);
      const ex = `${tab} row ${s(r, 'source_row')} ${challan}`;
      if (!date) addExc(s6Exc, 'Date not readable', ex);
      if (kg === null) addExc(s6Exc, out ? 'No weight on the challan' : 'Quantity not in kg / MT (sets, nos) – no kg', ex);
      if (cls.type === 'OTHER') addExc(s6Exc, `Type not known (${cls.why}) – set the party type in the party master and re-run`, `${ex}: ${party}`);
      const m = kg !== null && BLACK_OUTPUT.includes(cls.type) ? mapChallan({ challanNo: challan, date, kg, desc }, s1Lines, bucketOf) : null;
      if (m && (m.status === 'MIXED_TEXT' || m.status === 'UNMAPPED' || m.status === 'PARTLY_S1')) addExc(s6Exc, `Output ${m.status}`, `${ex}: ${m.note ?? desc}`);
      const cons = out ? consOf.get(challanKey(challan)) : undefined;
      const text = sectionsInText(desc);
      s6Rows.push({
        lg_row_id: id(r),
        tab,
        move_date: date,
        challan_no: challan || null,
        challan_key: challanKey(challan) || null,
        party_id: p?.id ?? null,
        party_raw: party || null,
        description: desc || null,
        move_type: cls.type,
        type_why: cls.why,
        kg,
        amount: legacyAmount(s(r, 'AMOUNT')),
        rm_kg_sheet: cons?.rm ?? null,
        scrap_kg_sheet: cons?.scrap ?? null,
        s1_rows: m?.s1Rows ?? 0,
        s1_kg: m?.s1Kg ?? null,
        marks: m?.marks.join(', ') || null,
        lg_order_ids: m?.lgOrderIds.join(',') || null,
        by_section: JSON.stringify(m ? m.bySection : kg !== null && text.length === 1 ? { [text[0]]: kg } : kg !== null && text.length > 1 ? Object.fromEntries(text.map((t) => [t, Math.round((kg / text.length) * 10) / 10])) : {}),
        map_status: m ? m.status : text.length ? 'SECTION_FROM_TEXT' : 'NOT_OUTPUT',
        note: m?.note ?? null,
      });
    };
    for (const r of s6out) one(r, 'OUT');
    for (const r of s6in) one(r, 'IN-OUT');
    const count = (st: string) => s6Rows.filter((x) => x.map_status === st).length;
    const kgOf = (t: string) => Math.round(s6Rows.filter((x) => x.move_type === t).reduce((a, x) => a + Number(x.kg ?? 0), 0));
    report('11b', 'lg_s6_movement', 'S6 AD report OUT + IN-OUT (+ Consumption RM / scrap per challan)', s6out.length + s6in.length, s6Rows.length, s6Exc, [
      `Output (GI-out + black dispatch): mapped to S1 ${count('MAPPED_S1')}, partly ${count('PARTLY_S1')}, section from text ${count('SECTION_FROM_TEXT')}, mixed ${count('MIXED_TEXT')}, unmapped ${count('UNMAPPED')}`,
      `kg: GI-out ${kgOf('GI_OUT')}, job out ${kgOf('JOB_OUT')}, dispatch black ${kgOf('DISPATCH_BLACK')}, dispatch GI ${kgOf('DISPATCH_GI')}, scrap sold ${kgOf('SCRAP_SALE')}, purchases ${kgOf('PURCHASE')}, GI in ${kgOf('GI_IN')}`,
      `${s6cons.length} Consumption rows (RM weight / scrap per challan) joined by challan no.`,
    ]);
    if (apply) {
      await upsert(
        'lg_s6_movement',
        [['lg_row_id', 'bigint'], ['tab', 'text'], ['move_date', 'date'], ['challan_no', 'text'], ['challan_key', 'text'], ['party_id', 'int'], ['party_raw', 'text'], ['description', 'text'], ['move_type', 'text'], ['type_why', 'text'], ['kg', 'numeric'], ['amount', 'numeric'], ['rm_kg_sheet', 'numeric'], ['scrap_kg_sheet', 'numeric'], ['s1_rows', 'int'], ['s1_kg', 'numeric'], ['marks', 'text'], ['lg_order_ids', 'text'], ['by_section', 'jsonb'], ['map_status', 'text'], ['note', 'text'], ['updated_at', 'timestamptz']],
        s6Rows.map((x) => ({ ...x, updated_at: new Date().toISOString() })),
        '(lg_row_id)',
        ['tab', 'move_date', 'challan_no', 'challan_key', 'party_id', 'party_raw', 'description', 'move_type', 'type_why', 'kg', 'amount', 'rm_kg_sheet', 'scrap_kg_sheet', 's1_rows', 's1_kg', 'marks', 'lg_order_ids', 'by_section', 'map_status', 'note', 'updated_at'],
      );
      await log('lg_s6_movement', { rows: s6Rows.length });
    }
  } else report('11b', 'lg_s6_movement', 'S6 AD report OUT + IN-OUT', 0, 0, new Map(), ['S6 not loaded yet (lg_ad_out / lg_ad_inout) – load S6 with the legacy loader, then re-run']);

  // ---------------------------------------------------------------- step 12: production progress
  const prodExc = new Map<string, string[]>();
  const prodRows: Record<string, unknown>[] = [];
  let tbc = 0;
  let zeroCells = 0;
  for (const r of s4) {
    const req = legacyNum(s(r, 'PRODUCTION REQUIREMENT_QTY_NOS'));
    PROCESS_STEPS.forEach((p, i) => {
      const pcsRaw = s(r, p);
      const kgRaw = PROCESS_KG.has(p) ? s(r, `${p} (2)`) : '';
      if (!pcsRaw && !kgRaw) return;
      const pcs = qtyCell(pcsRaw);
      const kg = qtyCell(kgRaw);
      const isTbc = pcs === 'TBC' || kg === 'TBC';
      zeroCells++;
      if (!isTbc && !pcs && !kg) return;
      zeroCells--;
      if (isTbc) tbc++;
      if (typeof pcs === 'number' && req !== null && pcs > req) addExc(prodExc, 'Done pcs above requirement (loaded as written, see D21)', `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')} ${processLabel(p)} ${pcs} > ${req}`);
      prodRows.push({ planning_lg_row_id: id(r), process: processLabel(p), done_pcs: typeof pcs === 'number' ? pcs : null, done_kg: typeof kg === 'number' ? kg : null, pcs_raw: pcsRaw || null, kg_raw: kgRaw || null, tbc: isTbc, req_pcs: req, seq: i + 1 });
    });
  }
  report('12', 'lg_production_progress', 'S4 CUTTING … PACKING, DRILLING, HIT BENDING (pcs) + kg block – one row per line and process with done qty > 0 (zero cells not loaded)', prodRows.length + zeroCells, prodRows.length, prodExc, [
    `${zeroCells} process cells are 0 (nothing done) – not loaded as progress rows`,
    `${new Set(prodRows.map((x) => x.planning_lg_row_id)).size} planning lines have process values; ${tbc} values were sheet errors (#N/A / #REF!) – kept as TBC, never zero`,
    'New production only through Daily Production Entry (/production/daily) – unchanged',
  ]);
  if (apply) {
    await upsert('lg_production_progress', [['planning_lg_row_id', 'bigint'], ['process', 'text'], ['done_pcs', 'numeric'], ['done_kg', 'numeric'], ['pcs_raw', 'text'], ['kg_raw', 'text'], ['tbc', 'boolean'], ['req_pcs', 'numeric'], ['seq', 'int']], prodRows, '(planning_lg_row_id, process)', ['done_pcs', 'done_kg', 'pcs_raw', 'kg_raw', 'tbc', 'req_pcs', 'seq']);
    await log('lg_production_progress', { rows: prodRows.length });
  }

  // ---------------------------------------------------------------- step 13: inspection flags, dispatch
  const salePcs = new Map<string, number>();
  for (const m of mvRows) if (m.move_type === 'SALE' && m.planning_key) salePcs.set(m.planning_key, (salePcs.get(m.planning_key) ?? 0) + (m.pcs ?? 0));
  const inspExc = new Map<string, string[]>();
  const inspRows = s4
    .filter((r) => s(r, 'INSPECTION OFFER') || s(r, 'INSPECTION DONE') || s(r, 'DI RECEIVED') || salePcs.get(`${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`))
    .map((r) => {
      const key = `${s(r, 'PLANING NO')}@${s(r, 'BOM SLNO')}`;
      const offer = flagCell(s(r, 'INSPECTION OFFER'));
      const done = flagCell(s(r, 'INSPECTION DONE'));
      const di = flagCell(s(r, 'DI RECEIVED'));
      const sold = salePcs.get(key) ?? 0;
      const flags: string[] = [];
      if ([offer, done, di].includes('TBC')) flags.push('VALUE_TBC');
      if (sold > 0 && di !== 'YES' && offer !== 'NOT_REQUIRED') flags.push('DISPATCH_WITHOUT_DI');
      if (done === 'YES' && offer !== 'YES') flags.push('DONE_WITHOUT_OFFER');
      for (const f of flags) addExc(inspExc, `Flag ${f} (loaded, see D23)`, key);
      return { planning_lg_row_id: id(r), offer, done, di, offer_raw: s(r, 'INSPECTION OFFER') || null, done_raw: s(r, 'INSPECTION DONE') || null, di_raw: s(r, 'DI RECEIVED') || null, dispatched_pcs: sold, flags };
    });
  report('13', 'lg_inspection_flag', 'S4 INSPECTION OFFER / DONE / DI RECEIVED (+ lines dispatched in S1)', inspRows.length, inspRows.length, inspExc);
  if (apply) {
    await upsert('lg_inspection_flag', [['planning_lg_row_id', 'bigint'], ['offer', 'text'], ['done', 'text'], ['di', 'text'], ['offer_raw', 'text'], ['done_raw', 'text'], ['di_raw', 'text'], ['dispatched_pcs', 'numeric'], ['flags', 'text[]']], inspRows, '(planning_lg_row_id)', ['offer', 'done', 'di', 'offer_raw', 'done_raw', 'di_raw', 'dispatched_pcs', 'flags']);
    await log('lg_inspection_flag', { rows: inspRows.length });
  }

  const dExc = new Map<string, string[]>();
  const usedT6 = new Set<number>();
  const sale = s1.filter((r) => moveType(s(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose')).type === 'SALE');
  const mvById = new Map(mvRows.map((m) => [m.lg_row_id, m]));
  const dRows = sale.map((r) => {
    const mv = mvById.get(id(r))!;
    const fo = firstOrder(s(r, 'PARTY PO NO'));
    const st = dispatchStatus(fo.refs, fo.appOrderId, fo.lgOrderId);
    const plan = mv.planning_key ? planRowOf.get(mv.planning_key) : undefined;
    const suggested = st === 'PO_TO_BE_UPDATED' && plan ? s(plan, 'PARTY PO NO') || null : null;
    const k = t6Key(mv.move_date, s(r, 'DOCKET NO'), s(r, 'MARK NO'), s(r, 'QTY'));
    const cand = (t6Map.get(k) ?? []).find((x) => !usedT6.has(x)) ?? null;
    if (cand) usedT6.add(cand);
    else addExc(dExc, 'No matching derived tab 6 line (date + challan + mark + pcs)', `S1 ID ${s(r, 'ID')}`);
    if (st === 'PO_TO_BE_UPDATED') addExc(dExc, `PO to be updated – no PO on the dispatch line${suggested ? ' (planning PO shown as suggestion)' : ''}`, `S1 ID ${s(r, 'ID')} ${s(r, 'DOCKET NO')}`);
    if (fo.refs.length > 1) addExc(dExc, 'Several POs on one dispatch line – matched to the first', `S1 ID ${s(r, 'ID')}`);
    const p = partyOf(s(r, 'Party Name'));
    return {
      lg_row_id: id(r),
      derived_lg_row_id: cand,
      dispatch_date: mv.move_date,
      challan_no: mv.challan_no,
      customer_party_id: p?.id ?? null,
      customer_raw: s(r, 'Party Name') || null,
      po_raw: s(r, 'PARTY PO NO') || null,
      lg_order_id: apply ? fo.lgOrderId : null,
      order_id: fo.appOrderId,
      status: st,
      suggested_po: suggested,
      planning_key: mv.planning_key,
      planning_lg_row_id: mv.planning_lg_row_id,
      item_id: mv.item_id,
      store: s(r, 'STORE') || null,
      consignee: s(r, 'CONSIGNEE') || null,
      pcs: mv.pcs,
      kg_legacy: mv.kg_legacy,
      kg_std: mv.kg_std,
    };
  });
  const dSt = (st: string) => dRows.filter((d) => d.status === st);
  const kgOf = (xs: typeof dRows) => Math.round(xs.reduce((a, d) => a + (d.kg_legacy ?? 0), 0) / 10) / 100;
  const challans = new Set(dRows.map((d) => d.challan_no)).size;
  report('13', 'lg_dispatch', 'S1 SALE rows (+ derived tab 6 dispatch register)', sale.length, dRows.length, dExc, [
    `${dRows.length} lines, ${kgOf(dRows).toLocaleString('en-IN')} MT, ${challans} challans; derived tab 6 rows ${t6.length}, matched ${usedT6.size}`,
    `Matched to app order: ${dSt('MATCHED_APP_ORDER').length} lines / ${kgOf(dSt('MATCHED_APP_ORDER'))} MT; to legacy past order: ${dSt('MATCHED_PAST_ORDER').length} / ${kgOf(dSt('MATCHED_PAST_ORDER'))} MT; PO to be updated: ${dSt('PO_TO_BE_UPDATED').length} / ${kgOf(dSt('PO_TO_BE_UPDATED'))} MT (${dSt('PO_TO_BE_UPDATED').filter((d) => d.suggested_po).length} with a planning PO suggestion)`,
    'PI value (S6 PI tab) and freight (S7 FREIGHT_HISTORY) pending source – lg_proforma_invoice / lg_freight are empty; the live freight lane master is not touched',
  ]);
  if (apply) {
    await upsert(
      'lg_dispatch',
      [['lg_row_id', 'bigint'], ['derived_lg_row_id', 'bigint'], ['dispatch_date', 'date'], ['challan_no', 'text'], ['customer_party_id', 'int'], ['customer_raw', 'text'], ['po_raw', 'text'], ['lg_order_id', 'int'], ['order_id', 'int'], ['status', 'text'], ['suggested_po', 'text'], ['planning_key', 'text'], ['planning_lg_row_id', 'bigint'], ['item_id', 'int'], ['store', 'text'], ['consignee', 'text'], ['pcs', 'numeric'], ['kg_legacy', 'numeric'], ['kg_std', 'numeric']],
      dRows,
      '(lg_row_id)',
      ['derived_lg_row_id', 'dispatch_date', 'challan_no', 'customer_party_id', 'customer_raw', 'po_raw', 'lg_order_id', 'order_id', 'status', 'suggested_po', 'planning_key', 'planning_lg_row_id', 'item_id', 'store', 'consignee', 'pcs', 'kg_legacy', 'kg_std'],
    );
    // Order dispatch totals (from the matched dispatch lines).
    await prisma.$executeRawUnsafe(`
      UPDATE lg_order o SET dispatch_lines = coalesce(d.n, 0), dispatch_kg = d.kg, first_dispatch = d.first, last_dispatch = d.last, updated_at = now()
      FROM (SELECT o2.id, x.n, x.kg, x.first, x.last FROM lg_order o2 LEFT JOIN (
        SELECT lg_order_id, count(*)::int n, sum(kg_legacy) kg, min(dispatch_date) first, max(dispatch_date) last FROM lg_dispatch WHERE lg_order_id IS NOT NULL GROUP BY 1) x ON x.lg_order_id = o2.id) d
      WHERE d.id = o.id`);
    await log('lg_dispatch', { rows: dRows.length, matchedApp: dSt('MATCHED_APP_ORDER').length, matchedPast: dSt('MATCHED_PAST_ORDER').length, poToBeUpdated: dSt('PO_TO_BE_UPDATED').length });
  }

  // ---------------------------------------------------------------- job-work opening balance (tab 17)
  const obExc = new Map<string, string[]>();
  const obRows: Record<string, unknown>[] = [];
  for (const r of t17) {
    const pcs = legacyNum(s(r, 'Balance pcs'));
    const kg = legacyNum(s(r, 'Balance kg'));
    const ex = `${s(r, 'Process')} ${s(r, 'Party')} ${s(r, 'Planning no')} ${s(r, 'Mark no')} ${pcs} pcs / ${kg === null ? '' : Math.round(kg * 100) / 100} kg`;
    const d = openingBalanceDecision(pcs, kg);
    if (!d.load) {
      addExc(obExc, d.reason, ex);
      continue;
    }
    const p = partyOf(s(r, 'Party'));
    if (!p) addExc(obExc, 'Party not in party master (loaded, party_raw kept)', ex);
    const fo = firstOrder(s(r, 'Party PO no'));
    const ls = legacySection('', s(r, 'Section'));
    obRows.push({
      lg_row_id: id(r),
      as_on: '2026-11-20',
      process: s(r, 'Process'),
      party_id: p?.id ?? null,
      party_raw: s(r, 'Party') || null,
      planning_no: s(r, 'Planning no') || null,
      po_raw: s(r, 'Party PO no') || null,
      lg_order_id: apply ? fo.lgOrderId : null,
      mark_no: normMark(s(r, 'Mark no')) || null,
      section: s(r, 'Section') || ls?.key || null,
      length_mm: legacyNum(s(r, 'Length (mm)')),
      balance_pcs: pcs,
      balance_kg: kg === null ? null : Math.round(kg * 1000) / 1000,
      status: d.status,
    });
  }
  const neg = obExc.get('Negative balance – more received back than sent (not loaded, to check physically)')?.length ?? 0;
  report('JW', 'lg_jw_opening_balance', 'Derived tab 17 balance mark-wise as on 20-11-2026', t17.length, obRows.length, obExc, [
    `${obRows.length} loaded "Provisional" (until physical confirmation), ${neg} negative balances not loaded (exceptions)`,
    `Provisional balance: ${Math.round(obRows.reduce((a, o) => a + Number(o.balance_kg ?? 0), 0)).toLocaleString('en-IN')} kg`,
  ]);
  if (apply) {
    // Item link: mark + section + length on the item master (best effort, blank when not unique).
    await upsert(
      'lg_jw_opening_balance',
      [['lg_row_id', 'bigint'], ['as_on', 'date'], ['process', 'text'], ['party_id', 'int'], ['party_raw', 'text'], ['planning_no', 'text'], ['po_raw', 'text'], ['lg_order_id', 'int'], ['mark_no', 'text'], ['section', 'text'], ['length_mm', 'numeric'], ['balance_pcs', 'numeric'], ['balance_kg', 'numeric'], ['status', 'text']],
      obRows,
      '(lg_row_id)',
      ['as_on', 'process', 'party_id', 'party_raw', 'planning_no', 'po_raw', 'lg_order_id', 'mark_no', 'section', 'length_mm', 'balance_pcs', 'balance_kg'],
    );
    await prisma.$executeRawUnsafe(`
      UPDATE lg_jw_opening_balance b SET item_id = x.item_id FROM (
        SELECT b2.id, min(pl.item_id) item_id FROM lg_jw_opening_balance b2
        JOIN lg_planning_line pl ON pl.planning_key LIKE b2.planning_no || '@%' AND pl.mark_no = b2.mark_no AND pl.length_mm = b2.length_mm
        GROUP BY b2.id HAVING count(DISTINCT pl.item_id) = 1) x
      WHERE x.id = b.id AND b.item_id IS DISTINCT FROM x.item_id`);
    await log('lg_jw_opening_balance', { loaded: obRows.length, negativeNotLoaded: neg });
  }

  // ---------------------------------------------------------------- pending sources
  const pending: [string, string, string][] = [
    ['9', 'S5 RM indent sheet (DOMESTIC RM INDENT FORMAT) -> lg_indent_line (order pcs, supplier, PO, rate, debit)', 'lg_indent_domestic'],
    ['9', 'S7 Power BI PO_DETAILS / S10 purchase register / Tally -> PO and receipt history (D15, D25)', 'lg_s7_po_details'],
    ['10', 'S5 export + trading tab (job stages, job PO, rate) -> lg_job_order', 'lg_indent_export_trading'],
    ['11', 'S6 AD report IN-OUT / OUT -> lg_movement_link (source S6)', 'lg_ad_in_out'],
    ['13', 'S6 AD report PI -> lg_proforma_invoice (D28)', 'lg_ad_pi'],
    ['13', 'S7 FREIGHT_HISTORY -> lg_freight (D27 only, never the live freight lane master)', 'lg_s7_freight_history'],
  ];
  const loadedTables = new Set((await prisma.lgSource.findMany({ select: { legacyTable: true } })).map((x) => x.legacyTable));
  const pendingOut = pending.map(([step, what, table]) => ({ step, what, table, state: loadedTables.has(table) ? 'source loaded' : 'pending source' }));

  console.log(`${apply ? 'APPLIED' : 'DRY RUN (nothing written; add --apply)'} – legacy history steps 8-13`);
  for (const r of reports) {
    console.log(`[${r.step}] ${r.target}: source ${r.rowsInSource}, ${apply ? 'loaded' : 'to load'} ${r.loaded}, exceptions ${r.exceptions.reduce((a, e) => a + e.count, 0)}  (${r.source})`);
    for (const e of r.exceptions) console.log(`     - ${e.reason}: ${e.count}${e.examples.length ? ` (e.g. ${e.examples.slice(0, 3).join('; ')})` : ''}`);
    for (const n of r.notes ?? []) console.log(`     * ${n}`);
  }
  for (const p of pendingOut) console.log(`[${p.step}] ${p.state}: ${p.what}`);
  const out = opt('out');
  if (out) fs.writeFileSync(out, JSON.stringify({ apply, at: new Date().toISOString(), s4AsOf, reports, pending: pendingOut }, null, 2));
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
