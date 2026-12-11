// GALV_REUSE_1112 (Puja 11-12-2026, "Ceebuild app – load GALV ready stock + apply the 11-12-2026 reuse plan (orders 26
// and 29)"). Input file: Ceebuild_GALV_Ready_Unassigned_Stock_11-12-2026.csv (Admin › Maintenance upload). Pure rules
// in src/lib/factory/galvReuse1112.ts (tests/galvReuse1112.test.ts).
//  Step 1 – import: one cut-piece stock row per sheet row, READY – UNASSIGNED, tagged [GALVANISED] (Stock page "Offcuts
//           (cut, no order)" = Cut not assigned, stage "Finished part (galvanised)"), key GALV-SrNo-<n> (a re-run never
//           loads a row twice); a piece already in the cut-piece register (ABS_PARTS_REUSE_0912 or any earlier load: same
//           mark + section + length) is not loaded again. UPCL rows (NC26Y-00008 / NC26Y-00016 in "CAN BE MAPPED
//           AGAINST") carry [KEEP FOR …] – the open-stock match never gives them to another order.
//  Step 2 – reuse allocations from Puja's brief, checked against the data (source row, free pcs, BOM length, open qty,
//           pieces per source with kerf, offcut ≤ 2 % unless override=…): one STOCK_ALLOCATION request per order through
//           raiseAllocationRequest (no auto rule – Puja decides on Approvals) + a rework item per line + mark (Factory ›
//           Rework, Reassign · modify) with the re-cut / trim, hole check and paint note. On approval the pieces are a
//           From-stock cutting entry: the order's plan is reduced (stock first) and the indent nets them (Met from stock).
//  Step 3 – cutting order Rev 1 dated 11-12-2026: one DRAFT daily plan (Factory › Production plan & machines, date
//           11-12-2026) with a card per bar source; bars must be the order's (reserved store rows, lot allocations) –
//           a pending stock assign = PROVISIONAL line, none = shortfall (never invented); G-1 only when the old
//           OZ26826-003 G-1 work on 6000 bars is complete. An earlier same-date DRAFT of these orders is superseded
//           (closed, kept for the record); released plans, issued indents and mapped stock are never touched.
//  Dry run #106 fixes: the sheet's bare sizes are read by the section master (galvSection – "bare size 50X6 → FLAT50X6",
//  else SECTION TO VERIFY with the reason); every plan-mark lookup goes through planLines / matchPlanMark (KESCo FH-1 =
//  type lines 1-FH-1 + 3-FH-1, split in BOM order up to each line's open qty, full mark + BOM piece on every row).
//  Undo (maintenance.ts → undoGalvReuse): pending requests, allocations, plan log, rework items, stock rows no allocation
//  uses and the run's plans (nothing entered) go; superseded drafts / rework items come back from the run's copy.
import type { Client as PgClient } from 'pg';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  BRIEF_ORDERS,
  CUT_BRIEF,
  GALV_FILE,
  GALV_JOB_TAG,
  GALV_SOURCE,
  MEASURE_FLAG,
  OFFCUT_MAX_PCT,
  REUSE_BRIEF,
  REV1_DATE,
  REV1_TEXT,
  UPCL_FLAG,
  SECTION_FLAG,
  barPatterns,
  galvRef,
  galvRefToken,
  galvSection,
  keptOut,
  matchPlanMark,
  openOverLines,
  overrideHit,
  parseGalvCsv,
  parseOverride,
  planReuseLine,
  rowFlags,
  rowRemarks,
  rowWeight,
  sectionMatch,
  skipReason,
  splitOverLines,
  stockNote,
  upclPosOf,
  type BriefOrder,
  type CutBrief,
  type GalvRow,
  type PlanMarkMatch,
  type ReuseBrief,
  type ReuseLineOut,
} from '@/lib/factory/galvReuse1112';
import { isGalvanisedPiece, markKey } from '@/lib/factory/readyParts';
import { bomLineQty } from '@/lib/factory/absPartsReuse';
import { standardKgm } from '@/lib/bom/revisionAdd';
import { poNoKeySql } from '@/lib/orders/poNumber';
import { reservationOrderId } from '@/lib/stores/stockReservation';
import type { BarPatternOut, CutPlanOut, CutTag } from '@/lib/planning/dailyPlan';

export const GALV_REUSE_FILES = [GALV_FILE];
export const GALV_REUSE_LABEL = `GALV ready stock + reuse plan for KESCo N926Y-00023 (order 26) and Assam OZ26D08-001 (order 29) – Puja 11-12-2026. Input: ${GALV_FILE}. (1) Every sheet row = one cut-piece stock row READY – UNASSIGNED, galvanised (Stock › Offcuts (cut, no order), "Finished part (galvanised)"), key GALV-SrNo-<n> (re-run never duplicates; pieces ABS_PARTS_REUSE_0912 / an earlier load already put in the register are not loaded again), weight = sheet WEIGHT else standard kg/m × length × qty, no length = MEASURE & WEIGH (on hold), section not in the master = SECTION TO VERIFY, UPCL rows (NC26Y-00008 / 16) kept for UPCL only, Grade C – physical verification pending. (2) Puja's reuse lines checked against the data (free pcs, BOM length, open qty, pieces per piece with kerf, offcut per piece ≤ ${OFFCUT_MAX_PCT} % else blocked unless override) → one STOCK_ALLOCATION request per order for Puja (never auto-approved) + rework items (re-cut / trim, hole check on old clamps, paint over galvanising for order 26); 108A3 / 65A1 2324 = HOLD (16 mm short). (3) Cutting order Rev 1 dated 11-12-2026 = DRAFT daily plan (Factory › Production plan & machines, date 11-12-2026) – bars only from what is the order's (reserved store rows, lot allocations; pending stock assign = PROVISIONAL), shortfalls reported, G-1 only if the old OZ26826-003 G-1 jobs are complete; an earlier same-date draft of these orders superseded (released never touched). Undo reverses the run.`;
export const GALV_REUSE_INPUT_HELP = `override=GALV-SrNo-346 APP-FCH-2 (line refs from the Allocations sheet, separated by spaces – no commas); reason=<why> – lets a reuse line with offcut above ${OFFCUT_MAX_PCT} % through. steps=import / alloc / cut (only those steps, e.g. steps=import alloc; default all three). Empty = all steps, 2 % rule enforced.`;

type Row = Record<string, unknown>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
/** "a: 3 · b: 1" – texts with their row count, most first. */
const countText = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, n]) => `${t}: ${n}`).join(' · ');
};

interface CpRow {
  id: number;
  section_key: string;
  section_label: string | null;
  grade: string | null;
  length_mm: number;
  pcs: number;
  mark_no: string | null;
  note: string | null;
  active: boolean;
  created_by_name: string | null;
  location: string | null;
}

interface ImportRow {
  r: GalvRow;
  action: 'INSERT' | 'LOADED' | 'IN_REGISTER' | 'SKIPPED';
  reason: string;
  flags: string[];
  key: string | null;
  /** Key of the sheet text without the bare-size rule ("50X6") – short-form matches (register rows, BOM angle). */
  rawKey: string | null;
  /** How the section was read ("bare size 50X6 → FLAT50X6 by the section master") / why it stays to verify. */
  sectionNote: string | null;
  kg: number | null;
  kgBasis: string;
  upcl: string[];
  rowId: number | null;
  kept: string | null;
}

interface SrcPick {
  /** Rows the pieces come from (null id = a sheet row loaded on apply). */
  rows: { id: number | null; free: number; lengthMm: number; label: string; galv: boolean; grade: string | null }[];
  sectionKey: string | null;
  problem: string | null;
  sectionNote: string | null;
  kept: string | null;
  label: string;
}

interface OrderRec {
  id: number;
  po: string;
}

interface BomLine {
  id: number;
  mark: string;
  sectionKey: string | null;
  section: string | null;
  lengthMm: number;
  qty: number | null;
  hold: boolean;
}

export async function runGalvReuse1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  const stepsRaw = String(ctx.input?.steps ?? ctx.input?.step ?? '').toLowerCase();
  const steps = { import: !stepsRaw || stepsRaw.includes('import'), alloc: !stepsRaw || stepsRaw.includes('alloc'), cut: !stepsRaw || stepsRaw.includes('cut') };
  const ov = parseOverride(ctx.input);
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const { getPlanSettings } = await import('@/modules/settings/server');
  const st = await getPlanSettings();
  const kerf = st.kerfMm;
  const endAllow = st.endAllowanceMm;
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const idx = await loadSectionMasterIndex();
  const keyOf = (t: string | null | undefined) => (t && t.trim() ? (sectionKeyWithMaster(t, idx, { storedKey: true }) ?? up(t).replace(/\s+/g, '')) : null);
  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true, grade: true, kgPerM: true } });
  const master = new Map<string, (typeof masterRows)[number]>();
  for (const m of masterRows) {
    const k = keyOf(m.sectionKey);
    if (k && !master.has(k)) master.set(k, m);
  }
  const kgpmOf = (key: string | null) => (key ? standardKgm(key, master.get(key)?.kgPerM?.toNumber() ?? null).kgPerM : null);
  const notDone: Row[] = [];
  const nd = (step: string, what: string, why: string) => notDone.push({ Step: step, What: what, Why: why });
  const log = (tx: Prisma.TransactionClient | typeof prisma, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field.slice(0, 100), oldValue: oldValue === null || oldValue === undefined ? null : String(oldValue).slice(0, 4000), newValue: newValue === null || newValue === undefined ? null : String(newValue).slice(0, 4000), userId: user!.id, userName: user!.name } });

  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
    { Item: 'Steps', Value: `${steps.import ? 'import ' : ''}${steps.alloc ? 'alloc ' : ''}${steps.cut ? 'cut' : ''}`.trim() },
    { Item: 'Box', Value: ctx.inputText ?? '' },
    { Item: 'Kerf / end allowance (plan settings)', Value: `${kerf} mm / ${endAllow} mm` },
  ];
  if (ov.error) summary.push({ Item: 'Override', Value: ov.error });
  else if (ov.refs.size) summary.push({ Item: 'Override (offcut above 2 %)', Value: `${[...ov.refs].join(', ')} – ${ov.reason}` });

  // ================================================================ STEP 1 – the GALV sheet
  const buf = ctx.files[GALV_FILE];
  if (!buf) return { Summary: [...summary, { Item: 'Result', Value: `Upload ${GALV_FILE} first (Admin › Maintenance, the box next to the file)` }], Schema: schemaSheet() };
  const parsed = parseGalvCsv(buf.toString('utf8'));
  if (!parsed.columns) return { Summary: [...summary, { Item: 'Result', Value: 'Header row not found (Sr No, Mark No, Section, Qty …) in the first 15 rows – nothing done' }], Schema: schemaSheet() };

  // ================================================================ orders, BOM (read first: the reuse plan's BOM section checks the sheet's bare sizes)
  const orderSummary: Row[] = [];
  const orderRows = await q<{ id: number; po_number: string; cancel_status: string | null; k: string }>(
    `SELECT id, po_number, cancel_status, ${poNoKeySql('po_number')} AS k FROM orders WHERE ${poNoKeySql('po_number')} = ANY($1::text[]) ORDER BY id`,
    [BRIEF_ORDERS.KESCO.key, BRIEF_ORDERS.ASSAM.key, 'OZ26826003'],
  );
  const orders = new Map<BriefOrder, OrderRec>();
  for (const k of ['KESCO', 'ASSAM'] as BriefOrder[]) {
    const b = BRIEF_ORDERS[k];
    const live = orderRows.filter((o) => o.k === b.key && !o.cancel_status);
    const o = live.find((x) => x.id === b.id) ?? live[0];
    if (!o) {
      orderSummary.push({ Item: `Order ${b.id} (${b.po})`, Value: 'NOT FOUND (or cancelled) – its steps are not done' });
      nd('2 / 3', `${b.label} ${b.po}`, 'order not found / cancelled');
      continue;
    }
    if (o.id !== b.id) orderSummary.push({ Item: `Order ${b.po}`, Value: `found as order ${o.id} (brief: order ${b.id}) – order ${o.id} used` });
    orders.set(k, { id: o.id, po: o.po_number });
  }
  const oz = orderRows.find((o) => o.k === 'OZ26826003' && !o.cancel_status) ?? null;
  const orderIds = [...orders.values()].map((o) => o.id);
  const { orderPriorities } = await import('@/modules/production/server/priority');
  const prio: Awaited<ReturnType<typeof orderPriorities>> = await orderPriorities(orderIds).catch(() => new Map());
  const uploads = orderIds.length ? await q<{ order_id: number; id: number; status: string; file_name: string | null }>(`SELECT DISTINCT ON (order_id) order_id, id, status, file_name FROM bom_uploads WHERE order_id = ANY($1::int[]) ORDER BY order_id, id DESC`, orderIds) : [];
  const uploadOf = new Map(uploads.map((u) => [Number(u.order_id), u]));
  const pieces = uploads.length
    ? await prisma.bomPiece.findMany({ where: { uploadId: { in: uploads.map((u) => Number(u.id)) }, scopeRemoved: false, clientSupply: false }, select: { id: true, uploadId: true, markNo: true, section: true, sectionKey: true, lengthMm: true, totalQty: true, qtyPerSet: true, sets: true, supplyHold: true }, orderBy: [{ rowNo: 'asc' }, { id: 'asc' }] })
    : [];
  const bomOf = new Map<number, BomLine[]>();
  for (const u of uploads) {
    bomOf.set(
      Number(u.order_id),
      pieces
        .filter((p) => p.uploadId === Number(u.id) && p.markNo?.trim() && (p.lengthMm ?? 0) > 0)
        .map((p) => ({ id: p.id, mark: p.markNo!.trim(), sectionKey: keyOf(p.sectionKey ?? p.section), section: p.section, lengthMm: Number(p.lengthMm), qty: bomLineQty(p.totalQty?.toString() ?? null, p.qtyPerSet?.toString() ?? null, p.sets?.toString() ?? null), hold: !!p.supplyHold })),
    );
  }
  for (const [k, o] of orders) {
    const u = uploadOf.get(o.id);
    orderSummary.push({ Item: `BOM of ${BRIEF_ORDERS[k].label} ${o.po} (order ${o.id})`, Value: u ? `${u.file_name ?? `upload ${u.id}`} – ${u.status === 'CORRECT' ? '✓ Correct (validated)' : `${u.status} – not validated: allocations checked against it, no cutting card until it is validated`}` : 'NO BOM – nothing can be allocated or carded' });
  }
  const NO_MATCH: PlanMarkMatch<BomLine> = { how: 'NONE', lines: [], differ: null };
  /**
   * BOM lines a plan mark names – the one lookup for every plan mark of the job (Step 2 allocations, Balance, Step 3 card):
   * the exact mark first, else the KESCo type lines "<digits>-<mark>" (1-FH-1 / 3-FH-1 for FH-1). Supply-hold lines are left
   * out unless `withHold` (Balance shows the BOM qty as before).
   */
  const planLines = (orderId: number | null | undefined, mark: string, withHold = false): PlanMarkMatch<BomLine> =>
    orderId ? matchPlanMark(mark, (bomOf.get(orderId) ?? []).filter((l) => withHold || !l.hold)) : NO_MATCH;
  // Section the reuse plan takes a GALV sheet row as (BOM section of its first mark): a bare size the master reads otherwise
  // (75X6 → FLAT75X6 while A3 is the angle 75x75x6) stays SECTION TO VERIFY.
  const expectOf = new Map<string, { key: string; why: string }>();
  for (const b of REUSE_BRIEF) {
    if (b.kind !== 'GALV' || !b.srNo) continue;
    const l = planLines(orders.get(b.order)?.id, b.cuts[0].mark).lines[0];
    if (l?.sectionKey) expectOf.set(String(b.srNo), { key: l.sectionKey, why: `Puja's reuse plan takes Sr No ${b.srNo} for ${b.cuts[0].mark} (BOM ${l.mark}, section ${l.sectionKey})` });
  }

  const loadCp = () =>
    q<CpRow>(`SELECT id, section_key, section_label, grade, length_mm, pcs, mark_no, note, active, created_by_name, location FROM cut_piece_stock ORDER BY id`);
  let cps = await loadCp();
  const approvedBars = new Map(
    (await q<{ source_id: number; bars: number }>(`SELECT source_id, coalesce(sum(bars), 0)::int AS bars FROM stock_allocations WHERE source_kind = 'CUT_PIECE' AND status = 'APPROVED' GROUP BY 1`)).map((r) => [Number(r.source_id), Number(r.bars)]),
  );
  const importRows: ImportRow[] = [];
  const seenSr = new Map<string, number>();
  const dupLoaded = new Map<number, number>();
  let blank = 0;
  for (const r of parsed.rows) {
    if (r.blank) {
      blank++;
      continue;
    }
    // Bare sizes (50X6, 75X40, 100X50X6) read by the section master; anything else not in the master = SECTION TO VERIFY.
    const sec = galvSection(r.section, idx, { inMaster: (k) => master.has(k), lengthMm: r.lengthMm, expect: r.srNo ? expectOf.get(r.srNo) : null });
    const key = sec.key;
    const known = sec.known && !!key && master.has(key);
    const upcl = upclPosOf(r.mappedAgainst);
    const w = rowWeight(r, kgpmOf(key));
    const kept = keptOut(key, r.lengthMm) ?? (sec.rawKey && sec.rawKey !== key ? keptOut(sec.rawKey, r.lengthMm) : null);
    // Kept out of reuse (Puja 11-12-2026) is written on the row too, so the Stock page shows it.
    const base: Omit<ImportRow, 'action' | 'reason' | 'rowId'> = { r, flags: [...rowFlags(r, { sectionKnown: known }), ...(kept ? [kept] : [])], key, rawKey: sec.rawKey, sectionNote: sec.note, kg: w.kg, kgBasis: w.basis, upcl, kept };
    const skip = skipReason(r) ?? (r.srNo && seenSr.has(r.srNo) ? `Sr No ${r.srNo} repeated (first on line ${seenSr.get(r.srNo)}) – this row not loaded` : null);
    if (r.srNo && !seenSr.has(r.srNo)) seenSr.set(r.srNo, r.line);
    if (skip) {
      importRows.push({ ...base, action: 'SKIPPED', reason: skip, rowId: null });
      continue;
    }
    const own = cps.find((c) => String(c.note ?? '').includes(galvRefToken(r.srNo!)));
    if (own) {
      importRows.push({ ...base, action: 'LOADED', reason: `already loaded by this job – row #${own.id} (${own.pcs} pcs now${own.active ? '' : ', inactive'})`, rowId: own.id });
      continue;
    }
    const dup =
      r.mark && r.lengthMm
        ? cps.find((c) => !String(c.note ?? '').includes(GALV_JOB_TAG) && markKey(c.mark_no) === markKey(r.mark) && Number(c.length_mm) === r.lengthMm && !!(sectionMatch(keyOf(c.section_key), key) || sectionMatch(keyOf(c.section_key), sec.rawKey)))
        : undefined;
    if (dup) {
      const loaded = Number(dup.pcs) + (approvedBars.get(dup.id) ?? 0);
      const sofar = (dupLoaded.get(dup.id) ?? 0) + (r.qty ?? 0);
      dupLoaded.set(dup.id, sofar);
      const who = String(dup.note ?? '').includes('ABS_PARTS_REUSE_0912') ? 'ABS_PARTS_REUSE_0912' : (dup.created_by_name ?? '–');
      const more = sofar > loaded ? `; the sheet shows ${sofar} pcs, ${loaded} loaded there – extra NOT loaded (verify at count)` : '';
      if (more) base.flags.push('MORE ON THE SHEET THAN LOADED – verify at count');
      importRows.push({ ...base, action: 'IN_REGISTER', reason: `already in the cut-piece register: row #${dup.id} (${who}; ${dup.pcs} pcs now, ${approvedBars.get(dup.id) ?? 0} allocated)${more}`, rowId: dup.id });
      continue;
    }
    importRows.push({ ...base, action: 'INSERT', reason: apply && steps.import ? 'loaded' : 'to load', rowId: null });
  }

  // apply: the new rows
  if (apply && steps.import) {
    const ins = importRows.filter((x) => x.action === 'INSERT');
    if (ins.length)
      await prisma.$transaction(
        async (tx) => {
          for (const x of ins) {
            const r = x.r;
            const note = stockNote(r, { flags: x.flags, kg: x.kg, kgBasis: x.kgBasis, upcl: x.upcl, sectionNote: x.sectionNote });
            const c = await tx.cutPieceStock.create({
              data: { sectionKey: x.key ?? up(r.section).replace(/\s+/g, ''), sectionLabel: r.section, grade: (x.key ? master.get(x.key)?.grade : null) ?? null, lengthMm: r.lengthMm && r.lengthMm > 0 ? Math.round(r.lengthMm) : 0, pcs: r.qty!, markNo: r.mark, physicalVerificationPending: true, location: r.location, note, createdByName: user!.name },
            });
            x.rowId = c.id;
            await log(tx, 'cut_piece_stock', c.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ source: GALV_SOURCE, sourceRef: galvRef(r.srNo!), mark: r.mark, section: r.section, sectionKey: x.key, sectionRead: x.sectionNote, lengthMm: r.lengthMm, pcs: r.qty, location: r.location, kg: x.kg, kgBasis: x.kgBasis, finish: 'Galvanised', flags: x.flags, job: GALV_JOB_TAG }));
          }
        },
        { timeout: 180_000, maxWait: 10_000 },
      );
    cps = await loadCp();
  }
  for (const x of importRows) {
    if (x.action === 'SKIPPED') nd('1 Import', `line ${x.r.line} Sr No ${x.r.srNo ?? '–'} ${x.r.mark ?? ''}`, x.reason);
    if (x.kept && x.action !== 'SKIPPED') nd('1 Import (kept out of reuse)', `${galvRef(x.r.srNo ?? '')} ${x.r.mark ?? ''} ${x.r.section} × ${x.r.lengthMm ?? '–'}`, x.kept);
  }
  const importSheet: Row[] = importRows.map((x) => ({
    Line: x.r.line, 'Sr No': x.r.srNo, 'Source ref': x.r.srNo ? galvRef(x.r.srNo) : '–', Action: x.action === 'INSERT' ? (apply && steps.import ? 'inserted' : 'insert') : x.action === 'SKIPPED' ? 'skipped' : 'already loaded', Reason: x.reason,
    'Mark no.': x.r.mark ?? '', Section: x.r.section, 'Section key': x.key ?? '–', 'Section read': x.sectionNote ?? '', 'Length mm': x.r.lengthMm ?? (x.r.lengthText ? `"${x.r.lengthText}"` : ''), Qty: x.r.qty ?? '', Location: x.r.location ?? '', 'Weight kg': x.kg ?? '', 'Weight basis': x.kgBasis,
    Flags: x.flags.join(', '), 'Kept out of reuse': x.kept ?? '', 'Stock row': x.rowId ? `#${x.rowId}` : '', Remarks: rowRemarks(x.r),
  }));
  const loadedNow = importRows.filter((x) => x.action === 'INSERT');
  summary.push(
    { Item: '1 Import – sheet rows', Value: `${parsed.rows.length - blank} rows (+ ${blank} blank) under the header on line ${parsed.headerLine}; columns: ${parsed.columns.notes.length} "(Claude)" note column(s)${parsed.columns.mapped < 0 ? ' – "CAN BE MAPPED AGAINST" not found' : ''}` },
    { Item: `1 Import – ${apply && steps.import ? 'imported' : 'to import'}`, Value: `${loadedNow.length} row(s), ${loadedNow.reduce((a, x) => a + (x.r.qty ?? 0), 0)} pcs, ${r3(loadedNow.reduce((a, x) => a + (x.kg ?? 0), 0))} kg (rows without a weight: ${loadedNow.filter((x) => x.kg === null).length})` },
    { Item: '1 Import – already loaded', Value: `${importRows.filter((x) => x.action === 'LOADED').length} by this job, ${importRows.filter((x) => x.action === 'IN_REGISTER').length} already in the cut-piece register (ABS_PARTS_REUSE_0912 / earlier loads)` },
    { Item: '1 Import – skipped', Value: `${importRows.filter((x) => x.action === 'SKIPPED').length} (sheet "Import", reasons)` },
    {
      Item: '1 Import – flagged',
      Value: [MEASURE_FLAG, SECTION_FLAG, UPCL_FLAG, 'NO MARK – identify at count', 'MORE ON THE SHEET THAN LOADED – verify at count'].map((f) => `${f}: ${importRows.filter((x) => x.action !== 'SKIPPED' && x.flags.includes(f)).length}`).join(' · '),
    },
    { Item: '1 Import – bare sizes read by the section master', Value: countText(importRows.filter((x) => x.action !== 'SKIPPED' && x.flags.every((f) => f !== SECTION_FLAG) && x.rawKey !== x.key).map((x) => `${x.rawKey} → ${x.key}`)) || 'none' },
    { Item: `1 Import – ${SECTION_FLAG} (why)`, Value: countText(importRows.filter((x) => x.action !== 'SKIPPED' && x.flags.includes(SECTION_FLAG)).map((x) => x.sectionNote ?? `${x.r.section} not in the section master`)) || 'none' },
  );
  if (!steps.import) summary.push({ Item: '1 Import', Value: 'not in steps= – nothing loaded (allocations use only rows already loaded)' });

  summary.push(...orderSummary);

  // ================================================================ open qty
  // Earlier same-date drafts of these orders (Step 3) – their card pieces count as open again once superseded.
  const sameDate = orderIds.length
    ? await q<{ plan_id: number; plan_no: string; status: string; note: string | null; created_by: string | null; mine: boolean; other_orders: number; entries: number; lines: number }>(
        `SELECT p.plan_id, p.plan_no, p.status, p.note, p.created_by, strpos(coalesce(p.note, ''), $3) > 0 AS mine,
                (SELECT count(*) FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id WHERE c.plan_id = p.plan_id AND l.order_id <> ALL($2::int[]))::int AS other_orders,
                (SELECT count(*) FROM production_entry e JOIN production_card c ON c.card_id = e.card_id WHERE c.plan_id = p.plan_id)::int AS entries,
                (SELECT count(*) FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id WHERE c.plan_id = p.plan_id AND l.order_id = ANY($2::int[]))::int AS lines
           FROM daily_plan p WHERE p.plan_date = $1::date
            AND EXISTS (SELECT 1 FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id WHERE c.plan_id = p.plan_id AND l.order_id = ANY($2::int[]))
          ORDER BY p.plan_id`,
        REV1_DATE,
        orderIds,
        GALV_JOB_TAG,
      )
    : [];
  const ownRev1 = (await q<{ plan_id: number; plan_no: string; status: string; created_by: string | null }>(`SELECT plan_id, plan_no, status, created_by FROM daily_plan WHERE strpos(coalesce(note, ''), $1) > 0 AND strpos(coalesce(note, ''), $2) > 0 ORDER BY plan_id`, GALV_JOB_TAG, REV1_TEXT))[0] ?? null;
  const superseding = sameDate.filter((p) => !p.mine && p.status === 'DRAFT' && Number(p.entries) === 0);
  const excludePlan = superseding.length === 1 && Number(superseding[0].other_orders) === 0 ? Number(superseding[0].plan_id) : null;

  const { openDemand } = await import('@/modules/production/server/dailyPlan');
  /** Open qty per order + mark key (ungated): BOM − cut − on open cards (an earlier draft being superseded not counted) − stock allocations. */
  const openOf = new Map<number, Map<string, number | null>>();
  const allocRows = orderIds.length
    ? await q<{ order_id: number; mark: string; pcs: number }>(
        `SELECT order_id, mark_no AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = ANY($1::int[]) AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1, 2`,
        orderIds,
      )
    : [];
  for (const o of orders.values()) {
    const dem = (await openDemand(prisma, null, null, excludePlan, prio, { orderIds: [o.id], includeDraft: true, ungated: true })).lines;
    const m = new Map<string, number | null>();
    for (const b of bomOf.get(o.id) ?? []) {
      const k = markKey(b.mark);
      if (!m.has(k)) m.set(k, null);
      if (b.qty !== null && m.get(k) === null) m.set(k, 0);
    }
    for (const d of dem) m.set(markKey(d.markNo), (m.get(markKey(d.markNo)) ?? 0) + d.open);
    for (const a of allocRows.filter((x) => Number(x.order_id) === o.id)) {
      const k = markKey(a.mark);
      const cur = m.get(k);
      if (cur !== null && cur !== undefined) m.set(k, cur - Number(a.pcs));
    }
    openOf.set(o.id, m);
  }
  /**
   * BOM lengths + open qty a reuse line sees per mark key: the order's own marks, plus every plan mark that only has type
   * lines (FH-1 → 1-FH-1 + 3-FH-1): their common BOM length and the open qty summed over the lines.
   */
  const lineView = (orderId: number, marks: string[]) => {
    const bomMm = new Map<string, number[]>();
    for (const b of bomOf.get(orderId) ?? []) {
      if (b.hold) continue;
      const k = markKey(b.mark);
      bomMm.set(k, [...(bomMm.get(k) ?? []), b.lengthMm]);
    }
    const own = openOf.get(orderId) ?? new Map<string, number | null>();
    const open = new Map(own);
    for (const mk of marks) {
      const mt = planLines(orderId, mk);
      if (mt.how !== 'TYPE') continue;
      bomMm.set(markKey(mk), [...new Set(mt.lines.map((l) => l.lengthMm))]);
      open.set(markKey(mk), openOverLines(mt.lines.map((l) => own.get(markKey(l.mark)))));
    }
    return { bomMm, open };
  };
  /** "1-FH-1 262 + 3-FH-1 40" – the BOM lines a plan mark's pieces go to. */
  const splitText = (ts: { line: BomLine; pcs: number }[]) => ts.map((t) => `${t.line.mark} ${t.pcs}`).join(' + ');

  // ================================================================ STEP 2 – reuse allocations
  const heldOf = new Map(
    (
      await q<{ source_id: number; bars: number; reqs: string | null }>(
        `SELECT a.source_id, coalesce(sum(a.bars), 0)::int AS bars, string_agg(DISTINCT concat('#', coalesce(a.approval_request_id::text, '–'), ' ', o.po_number), ', ') AS reqs
           FROM stock_allocations a LEFT JOIN approval_requests r ON r.id = a.approval_request_id LEFT JOIN orders o ON o.id = a.order_id
          WHERE a.source_kind = 'CUT_PIECE' AND a.status = 'PENDING' AND (r.id IS NULL OR r.status IN ('PENDING', 'APPLYING')) GROUP BY 1`,
      )
    ).map((h) => [Number(h.source_id), { bars: Number(h.bars), reqs: h.reqs ?? '' }]),
  );
  const prior = await q<{ id: number; status: string; order_id: number | null; payload: Row; remark: string | null; decided_by_name: string | null }>(
    `SELECT id, status, order_id, payload, remark, decided_by_name FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND payload->>'job' = $1 ORDER BY id`,
    GALV_JOB_TAG,
  );
  const priorLine = new Map<string, { id: number; status: string; remark: string | null }>();
  for (const p of prior)
    for (const l of Array.isArray(p.payload?.lines) ? (p.payload.lines as Row[]) : []) {
      const ref = String(l.ref ?? '');
      const cur = priorLine.get(ref);
      if (!cur || ['PENDING', 'APPLYING', 'APPROVED'].includes(p.status)) priorLine.set(ref, { id: p.id, status: p.status, remark: p.remark });
    }
  const freeLeft = new Map<number, number>();
  const freeOfRow = (c: CpRow) => (freeLeft.has(c.id) ? freeLeft.get(c.id)! : c.active ? Math.max(0, Number(c.pcs) - (heldOf.get(c.id)?.bars ?? 0)) : 0);

  function sourceOf(b: ReuseBrief, bomKey: string | null): SrcPick {
    const label = `${b.oldMarks.join(' / ') || b.section} ${b.section} × ${b.sourceMm}`;
    const pick: SrcPick = { rows: [], sectionKey: null, problem: null, sectionNote: null, kept: null, label };
    if (b.kind === 'BARS') return pick;
    if (b.kind === 'GALV') {
      const imp = importRows.find((x) => x.r.srNo === String(b.srNo));
      if (!imp) return { ...pick, problem: `Sr No ${b.srNo} is not in the GALV sheet` };
      if (imp.action === 'SKIPPED') return { ...pick, problem: `sheet row skipped on import: ${imp.reason}` };
      pick.label = `${galvRef(b.srNo!)} ${imp.r.mark ?? ''} ${imp.r.section} × ${imp.r.lengthMm ?? '–'}${imp.r.location ? ` @ ${imp.r.location}` : ''}`;
      const oldOk = !b.oldMarks.length || b.oldMarks.some((m) => markKey(m) === markKey(imp.r.mark));
      if (!oldOk) pick.problem = `sheet Sr No ${b.srNo} is mark ${imp.r.mark ?? '–'}, brief says ${b.oldMarks.join(' / ')} – not allocated (check the row)`;
      pick.kept = imp.upcl.length ? `${UPCL_FLAG} (sheet: ${imp.r.mappedAgainst})` : imp.kept;
      const sk = imp.key;
      pick.sectionKey = sk;
      const sm = sectionMatch(sk, bomKey);
      if (bomKey && sk && !sm) pick.problem = pick.problem ?? `section ${imp.r.section} (${sk}) is not the BOM section ${bomKey}`;
      if (sm === 'SHORT') pick.sectionNote = `section written "${imp.r.section}" on the sheet – taken as ${bomKey} (BOM); verify at count`;
      if (!imp.r.lengthMm) return { ...pick, problem: pick.problem ?? `${MEASURE_FLAG} – no length on the sheet` };
      if (imp.rowId) {
        const c = cps.find((x) => x.id === imp.rowId);
        if (!c) return { ...pick, problem: `stock row #${imp.rowId} not found` };
        const free = freeOfRow(c);
        const held = heldOf.get(c.id);
        if (free <= 0) return { ...pick, problem: pick.problem ?? `stock row #${c.id}: no free piece (${c.pcs} pcs${held ? `, ${held.bars} held by request ${held.reqs}` : ''}${(approvedBars.get(c.id) ?? 0) ? `, ${approvedBars.get(c.id)} allocated before` : ''})` };
        pick.rows.push({ id: c.id, free, lengthMm: Number(c.length_mm), label: `row #${c.id}`, galv: isGalvanisedPiece(c.note), grade: c.grade });
        if (held) pick.sectionNote = [pick.sectionNote, `${held.bars} pc(s) of row #${c.id} held by request ${held.reqs}`].filter(Boolean).join('; ');
      } else pick.rows.push({ id: null, free: imp.r.qty ?? 0, lengthMm: Number(imp.r.lengthMm), label: 'loaded on apply', galv: true, grade: imp.key ? (master.get(imp.key)?.grade ?? null) : null });
      return pick;
    }
    // APP: the app's own cut-piece stock (section + length + old marks).
    const sk = keyOf(b.section);
    pick.sectionKey = sk;
    const rows = cps.filter((c) => c.active && Number(c.pcs) > 0 && Number(c.length_mm) === b.sourceMm && !!sectionMatch(keyOf(c.section_key), sk) && b.oldMarks.some((m) => markKey(m) === markKey(c.mark_no)));
    if (!rows.length) {
      const near = cps.filter((c) => c.active && Number(c.pcs) > 0 && b.oldMarks.some((m) => markKey(m) === markKey(c.mark_no)));
      return { ...pick, problem: `no cut-piece stock row ${b.oldMarks.join(' / ')} ${b.section} × ${b.sourceMm} found${near.length ? ` (same mark at other lengths: ${near.map((c) => `#${c.id} ${c.section_label ?? c.section_key} × ${c.length_mm} × ${c.pcs}`).join(', ')})` : ''} – if the pieces are READY on another order use Stock › Reassign` };
    }
    for (const c of rows) {
      const free = freeOfRow(c);
      if (free > 0) pick.rows.push({ id: c.id, free, lengthMm: Number(c.length_mm), label: `row #${c.id} ${c.mark_no ?? ''}`, galv: isGalvanisedPiece(c.note), grade: c.grade });
    }
    if (!pick.rows.length) pick.problem = `rows ${rows.map((c) => `#${c.id}`).join(', ')} have no free piece (held by pending requests)`;
    pick.label = `${rows.map((c) => `#${c.id} ${c.mark_no ?? ''}`).join(', ')} ${b.section} × ${b.sourceMm}`;
    return pick;
  }

  interface PlannedLine {
    b: ReuseBrief;
    order: OrderRec | null;
    src: SrcPick;
    out: ReuseLineOut;
    status: string;
    /** Plan mark key → its BOM lines: the one chosen line (exact mark) or the type lines (1-FH-1, 3-FH-1 …). */
    bomPieceOf: Map<string, { how: PlanMarkMatch<BomLine>['how']; lines: BomLine[] }>;
    /** PROPOSED: plan mark key → pieces per BOM line (type lines split in BOM order up to each line's open qty). */
    split: Map<string, { line: BomLine; pcs: number }[]>;
  }
  const planned: PlannedLine[] = [];
  for (const b of REUSE_BRIEF) {
    const o = orders.get(b.order) ?? null;
    const bomPieceOf: PlannedLine['bomPieceOf'] = new Map();
    const markProblems: string[] = [];
    for (const c of b.cuts) {
      const mt = planLines(o?.id, c.mark);
      if (mt.how === 'EXACT') bomPieceOf.set(markKey(c.mark), { how: 'EXACT', lines: [mt.lines.find((x) => c.cutMm !== null && x.lengthMm === c.cutMm) ?? mt.lines[0]] });
      else if (mt.how === 'TYPE') {
        bomPieceOf.set(markKey(c.mark), { how: 'TYPE', lines: mt.lines });
        if (mt.differ) markProblems.push(`${c.mark}: ${mt.differ} – blocked, never guessed`);
      }
    }
    const bomKey = bomPieceOf.get(markKey(b.cuts[0].mark))?.lines[0]?.sectionKey ?? null;
    const src = sourceOf(b, bomKey);
    const prev = priorLine.get(b.ref);
    const avail = src.rows.reduce((a, r) => a + r.free, 0);
    const sourceMm = b.kind === 'BARS' ? b.sourceMm : src.rows.length ? src.rows[0].lengthMm : null;
    const view = o ? lineView(o.id, b.cuts.map((c) => c.mark)) : { bomMm: new Map<string, number[]>(), open: new Map<string, number | null>() };
    const out = planReuseLine({
      brief: b,
      sourceMm,
      available: src.rows.length ? avail : null,
      sourceProblem: !o ? 'order not found' : prev && ['PENDING', 'APPLYING', 'APPROVED'].includes(prev.status) ? `already requested by this job – request #${prev.id} ${prev.status.toLowerCase()}` : prev && ['REJECTED', 'WITHDRAWN'].includes(prev.status) ? `Puja ${prev.status.toLowerCase()} request #${prev.id}${prev.remark ? ` (${prev.remark})` : ''} – not proposed again` : src.problem,
      bomMm: view.bomMm,
      open: view.open,
      markProblem: markProblems.length ? markProblems.join('; ') : null,
      kerfMm: kerf,
      override: overrideHit(ov.refs, [b.ref, ...b.cuts.map((c) => c.mark)]) ? ov.reason : null,
      keptOut: src.kept ?? (src.sectionKey ? keptOut(src.sectionKey, sourceMm) : null),
      sectionNote: src.sectionNote,
      galvanised: b.kind === 'GALV' || src.rows.some((r) => r.galv),
      orderNote: BRIEF_ORDERS[b.order].galvanisedNote,
    });
    // Sequential: the open qty / free pieces this line takes are gone for the next lines.
    const split: PlannedLine['split'] = new Map();
    if (out.status === 'PROPOSED' && o) {
      const m = openOf.get(o.id)!;
      for (const x of out.marks) {
        const bp = bomPieceOf.get(markKey(x.mark));
        if (!bp?.lines.length) continue;
        let ts: { line: BomLine; pcs: number }[];
        if (bp.how === 'TYPE') {
          const sp = splitOverLines(x.pcs, bp.lines.map((l) => m.get(markKey(l.mark))));
          ts = bp.lines.map((line, j) => ({ line, pcs: sp.parts[j] })).filter((t) => t.pcs > 0);
          if (sp.left > 0) out.mismatches.push(`${x.mark}: ${sp.left} pcs over the open qty of ${bp.lines.map((l) => l.mark).join(' / ')} – not allocated`);
        } else ts = [{ line: bp.lines[0], pcs: x.pcs }];
        split.set(markKey(x.mark), ts);
        for (const t of ts) m.set(markKey(t.line.mark), (m.get(markKey(t.line.mark)) ?? 0) - t.pcs);
      }
      let left = out.sourcePcs;
      for (const r of src.rows) {
        const t = Math.min(left, r.free);
        left -= t;
        if (r.id) freeLeft.set(r.id, r.free - t);
      }
    }
    const status = out.status === 'PROPOSED' ? 'Proposed – awaiting Puja approval' : out.status === 'ASSIGNED' ? 'Already assigned – no request (cut on Rev 1)' : out.status === 'HOLD' ? 'HOLD' : 'Blocked';
    planned.push({ b, order: o, src, out, status, bomPieceOf, split });
    if (out.status === 'BLOCKED' || out.status === 'HOLD') nd('2 Allocation', `${b.ref} → ${BRIEF_ORDERS[b.order].po} ${b.cuts.map((c) => c.mark).join(' + ')}`, `${out.status === 'HOLD' ? 'HOLD' : 'blocked'}: ${out.why}`);
  }
  const allocSheet: Row[] = planned.map((p) => ({
    Ref: p.b.ref, Order: `${BRIEF_ORDERS[p.b.order].label} ${p.order?.po ?? BRIEF_ORDERS[p.b.order].po}`, Source: p.src.label || p.b.section, 'Source rows': p.src.rows.map((r) => `${r.label}: ${r.free} free`).join('; ') || '–',
    'Source mm': p.src.rows[0]?.lengthMm ?? p.b.sourceMm, 'Source pcs (brief)': p.b.sourcePcs, 'Source pcs used': p.out.sourcePcs,
    'Per source piece': p.out.marks.map((m) => `${m.per} × ${m.mark} ${m.cutMm}`).join(' + ') || p.b.cuts.map((c) => `${c.per} × ${c.mark} ${c.cutMm ?? 'BOM'}`).join(' + '),
    'Pieces → new mark': p.out.marks.map((m) => `${m.mark} ${m.pcs}`).join(', '),
    'BOM lines': p.b.cuts
      .map((c) => {
        const bp = p.bomPieceOf.get(markKey(c.mark));
        const ts = p.split.get(markKey(c.mark));
        if (ts?.length) return `${c.mark} → ${splitText(ts)}`;
        return bp ? `${c.mark} → ${bp.lines.map((l) => l.mark).join(' + ')}${bp.how === 'TYPE' ? ' (type lines)' : ''}` : `${c.mark} → not on the BOM`;
      })
      .join('; '),
    'Offcut per piece mm': p.out.offcutMm, 'Offcut %': p.out.offcutPct, 'As is': p.out.asIs ? 'yes' : '',
    Status: p.status, Why: p.out.why ?? '', Checks: p.out.checks.join(' · '), 'Mismatch vs brief': p.out.mismatches.join(' · '),
  }));

  // Balance per mark (open before → reuse now).
  const balSheet: Row[] = [];
  for (const [k, o] of orders) {
    const m = openOf.get(o.id)!;
    const marks = [...new Set([...REUSE_BRIEF.filter((b) => b.order === k).flatMap((b) => b.cuts.map((c) => c.mark)), ...CUT_BRIEF.filter((c) => c.order === k).flatMap((c) => c.marks.map((x) => x.mark))])];
    for (const mk of marks) {
      // One row per BOM line the plan mark names (exact mark, or each type line 1-FH-1 / 3-FH-1).
      const mt = planLines(o.id, mk, true);
      const rows = mt.how === 'TYPE' ? mt.lines.map((l) => ({ label: `${mk} → ${l.mark}`, key: markKey(l.mark) })) : [{ label: mk, key: markKey(mk) }];
      for (const row of rows) {
        const reuse = planned
          .filter((p) => p.order?.id === o.id && p.out.status === 'PROPOSED')
          .flatMap((p) => [...p.split.values()].flat())
          .filter((t) => markKey(t.line.mark) === row.key)
          .reduce((a, t) => a + t.pcs, 0);
        const after = m.get(row.key);
        const bq = (bomOf.get(o.id) ?? []).filter((l) => markKey(l.mark) === row.key);
        balSheet.push({
          Order: `${BRIEF_ORDERS[k].label} ${o.po}`, Mark: row.label, 'BOM qty': bq.length ? (bq.every((l) => l.qty === null) ? 'not set' : bq.reduce((a, l) => a + (l.qty ?? 0), 0)) : 'not on the BOM', 'BOM length': [...new Set(bq.map((l) => l.lengthMm))].join(' / '),
          'Open before (cut, cards, allocations off)': after === null || after === undefined ? '–' : after + reuse, 'Reuse proposed now': reuse, 'Open after reuse': after ?? '–', Note: mt.differ ?? (mt.how === 'TYPE' ? `type line of ${mk} (pieces split in BOM order up to each line's open qty)` : ''),
        });
      }
    }
  }

  // apply: one request per order (raiseAllocationRequest) + rework items
  const applied: Row[] = [];
  const reqOf = new Map<BriefOrder, number>();
  if (apply && steps.alloc) {
    const { raiseAllocationRequest } = await import('@/modules/satya/server/openStock');
    for (const [k, o] of orders) {
      const lines = planned.filter((p) => p.order?.id === o.id && p.out.status === 'PROPOSED');
      if (!lines.length) continue;
      type Mine = Parameters<typeof raiseAllocationRequest>[1][number];
      const mine: Mine[] = [];
      const payloadLines: Row[] = [];
      for (const p of lines) {
        let left = p.out.sourcePcs;
        // Pieces still to place per plan mark + BOM line (type lines: the split of the plan, in BOM order).
        const rem = new Map(p.out.marks.map((m) => [markKey(m.mark), (p.split.get(markKey(m.mark)) ?? []).map((t) => t.pcs)] as const));
        for (const r of p.src.rows) {
          if (left <= 0) break;
          if (!r.id) continue;
          const take = Math.min(left, r.free);
          left -= take;
          // Source pieces taken by the first row; the other rows of the same pieces (other marks / type lines) take none (bars 0).
          let barsGiven = false;
          for (const m of p.out.marks) {
            const ts = p.split.get(markKey(m.mark)) ?? [];
            const rs = rem.get(markKey(m.mark)) ?? [];
            let want = m.per * take;
            for (let j = 0; j < ts.length && want > 0; j++) {
              const give = Math.min(want, rs[j]);
              if (give <= 0) continue;
              rs[j] -= give;
              want -= give;
              const bl = ts[j].line;
              const sk = bl.sectionKey ?? p.src.sectionKey ?? up(p.b.section).replace(/\s+/g, '');
              const kgpm = kgpmOf(sk);
              mine.push({
                orderId: o.id, poNumber: o.po, bomPieceId: bl.id, markNo: bl.mark, partCode: null, cutLengthMm: m.cutMm, sourceKind: 'CUT_PIECE', sourceId: r.id!, sourceLengthMm: r.lengthMm, sectionKey: sk,
                bars: barsGiven ? 0 : take, pcs: give, kg: kgpm ? r3((kgpm * m.cutMm * give) / 1000) : null, leftoverMm: p.out.offcutMm, grade: r.grade, heatNo: null, nablOpen: false, verificationPending: true,
                sourceLabel: `${p.b.ref} ${r.label} ${p.b.section} × ${r.lengthMm}${bl.mark !== m.mark ? ` (plan mark ${m.mark})` : ''}`,
              });
              barsGiven = true;
            }
            if (want > 0) applied.push({ Step: '2 Request', Ref: p.b.ref, Result: `${want} pcs of ${m.mark} from ${r.label} found no BOM line with open qty – not allocated` });
          }
        }
        if (left > 0) applied.push({ Step: '2 Request', Ref: p.b.ref, Result: `${left} source pc(s) not on a stock row (sheet row not loaded?) – not allocated` });
        payloadLines.push({ ref: p.b.ref, source: p.src.label, sourcePcs: p.out.sourcePcs, marks: p.out.marks, bomLines: p.out.marks.map((m) => ({ mark: m.mark, lines: (p.split.get(markKey(m.mark)) ?? []).map((t) => ({ mark: t.line.mark, bomPieceId: t.line.id, pcs: t.pcs })) })), offcutMm: p.out.offcutMm, offcutPct: p.out.offcutPct, checks: p.out.checks, mismatches: p.out.mismatches });
      }
      if (!mine.length) continue;
      const pcs = mine.reduce((a, x) => a + x.pcs, 0);
      const reason = `Reuse plan 11-12-2026 (Puja, ${GALV_JOB_TAG}) for ${o.po}: ${lines.map((p) => `${p.b.ref} ${p.out.sourcePcs} pc(s) → ${p.out.marks.map((m) => `${m.mark} ${m.pcs}${p.bomPieceOf.get(markKey(m.mark))?.how === 'TYPE' ? ` (${splitText(p.split.get(markKey(m.mark)) ?? [])})` : ''}`).join(' + ')} (offcut ${p.out.offcutMm} mm / ${p.out.offcutPct} %${p.out.checks.length ? `; ${p.out.checks.join('; ')}` : ''})`).join(' · ')}. Puja decides – on approval the pieces count as cut (From stock) and come off the indent; re-cut / trim / checks on the rework items.`.slice(0, 1000);
      try {
        const r = await raiseAllocationRequest(o.id, mine, reason, au!, { job: GALV_JOB_TAG, pujaDecides: `Puja decides – galvanised / stock pieces reuse plan 11-12-2026 (${BRIEF_ORDERS[k].label})`, lines: payloadLines });
        reqOf.set(k, r.requestId);
        applied.push({ Step: '2 Request', Ref: lines.map((p) => p.b.ref).join(', '), Result: `stock allocation request #${r.requestId} pending Puja – ${r.lines} line(s), ${pcs} pcs / ${r.kg} kg` });
      } catch (e) {
        applied.push({ Step: '2 Request', Ref: lines.map((p) => p.b.ref).join(', '), Result: `NOT raised: ${(e as Error).message}` });
        continue;
      }
      // Rework items (Factory › Rework, Reassign · modify): one per line + mark (type lines: one per BOM line, full mark
      // 1-FH-1 / 3-FH-1) – starts when Puja approves.
      const reqId = reqOf.get(k)!;
      for (const p of lines)
        for (const m0 of p.out.marks)
          for (const t of p.split.get(markKey(m0.mark)) ?? []) {
            const typed = p.bomPieceOf.get(markKey(m0.mark))?.how === 'TYPE';
            const m = { mark: typed ? t.line.mark : m0.mark, pcs: t.pcs, cutMm: m0.cutMm };
            const sk = t.line.sectionKey;
            const n = Number((await q<{ n: number | null }>(`SELECT max(substring(item_no from '[0-9]+$')::int) AS n FROM rework_items WHERE item_no ~ '^RWK-[0-9]+$'`))[0]?.n ?? 0) + 1;
            const stepsTxt = [
              p.out.asIs ? 'use as is' : `re-cut ${p.src.rows[0]?.lengthMm ?? p.b.sourceMm} mm → ${p.out.marks.map((x) => `${x.per} × ${x.cutMm} (${x.mark})`).join(' + ')} (kerf ${kerf} mm, offcut ${p.out.offcutMm} mm per piece)`,
              ...p.out.checks,
              'QC hole pattern vs the order drawing → drill / re-drill if needed',
              p.b.order === 'KESCO' ? 'paint over galvanising' : 'zinc-rich touch-up on cut ends / new holes',
              'marking by metal tag / paint (no punching on a galvanised surface)',
            ];
            const w = await prisma.reworkItem.create({
              data: { itemNo: `RWK-${String(n).padStart(4, '0')}`, kind: 'REASSIGN_MODIFY', orderId: o.id, markNo: up(m.mark).slice(0, 40), pieces: m.pcs, weightKg: kgpmOf(sk) ? r3(((kgpmOf(sk) ?? 0) * m.cutMm * m.pcs) / 1000) : null, description: `Reuse plan 11-12-2026 (Puja): ${m.pcs} pcs ${m.mark}${typed ? ` (plan mark ${m0.mark})` : ''} from ${p.src.label} (${p.b.ref}). ${stepsTxt.map((s, i) => `${i + 1}. ${s}`).join(' → ')}. Stock allocation request #${reqId}. [${GALV_JOB_TAG}]`.slice(0, 1000), createdByName: user!.name },
            });
            await log(prisma, 'rework_items', w.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ itemNo: w.itemNo, kind: 'REASSIGN_MODIFY', po: o.po, mark: m.mark, pieces: m.pcs, request: reqId, ref: p.b.ref }));
            applied.push({ Step: '2 Rework item', Ref: p.b.ref, Result: `${w.itemNo} OPEN – ${o.po} ${m.mark} ${m.pcs} pcs (starts when Puja approves request #${reqId})` });
          }
    }
  }
  // Rework items of earlier runs: approved request → approved by the decider; rejected / withdrawn → cancelled.
  const rwRows = await q<{ id: number; item_no: string; status: string; approved_by_name: string | null; description: string }>(`SELECT id, item_no, status, approved_by_name, description FROM rework_items WHERE deleted_at IS NULL AND strpos(description, $1) > 0 ORDER BY id`, `[${GALV_JOB_TAG}]`);
  const rwSheet: Row[] = [];
  for (const w of rwRows) {
    const p = prior.find((x) => w.description.includes(`request #${x.id}.`));
    if (!p) continue;
    if (p.status === 'APPROVED' && !w.approved_by_name) {
      rwSheet.push({ Item: w.item_no, Request: `#${p.id}`, Old: `${w.status}, not approved`, New: `approved by ${p.decided_by_name ?? 'Puja'}` });
      if (apply) {
        await prisma.reworkItem.update({ where: { id: w.id }, data: { approvedByName: p.decided_by_name ?? 'Puja', updatedAt: new Date() } });
        await log(prisma, 'rework_items', w.id, 'approved_by_name', null, `${p.decided_by_name ?? 'Puja'} (${GALV_JOB_TAG})`);
      }
    } else if (['REJECTED', 'WITHDRAWN', 'FAILED'].includes(p.status) && w.status === 'OPEN') {
      rwSheet.push({ Item: w.item_no, Request: `#${p.id}`, Old: 'OPEN', New: `CANCELLED (request ${p.status.toLowerCase()})` });
      if (apply) {
        await prisma.reworkItem.update({ where: { id: w.id }, data: { status: 'CANCELLED', updatedAt: new Date() } });
        await log(prisma, 'rework_items', w.id, 'status', w.status, `CANCELLED (${GALV_JOB_TAG})`);
      }
    }
  }
  const proposed = planned.filter((p) => p.out.status === 'PROPOSED');
  summary.push(
    { Item: '2 Allocations – proposed (Puja approves on Approvals)', Value: proposed.map((p) => `${p.b.ref} → ${p.out.marks.map((m) => `${m.mark} ${m.pcs}`).join(' + ')}`).join('; ') || 'none' },
    { Item: '2 Allocations – blocked / hold', Value: planned.filter((p) => p.out.status === 'BLOCKED' || p.out.status === 'HOLD').map((p) => `${p.b.ref} ${p.out.status.toLowerCase()}: ${p.out.why}`).join(' · ') || 'none' },
    { Item: '2 Allocations – mismatches vs the brief', Value: planned.filter((p) => p.out.mismatches.length).map((p) => `${p.b.ref}: ${p.out.mismatches.join('; ')}`).join(' · ') || 'none' },
    { Item: '2 Requests', Value: apply && steps.alloc ? ([...reqOf.entries()].map(([k, id]) => `${BRIEF_ORDERS[k].label} #${id}`).join(', ') || 'none raised') : steps.alloc ? `${new Set(proposed.map((p) => p.b.order)).size} to raise (one per order) on apply` : 'not in steps=' },
  );

  // ================================================================ STEP 3 – cutting order Rev 1 (DRAFT daily plan)
  const cutRows: Row[] = [];
  const supersedeRows: Row[] = sameDate.map((p) => ({
    Plan: p.plan_no, Status: p.status, 'Lines of orders 26 / 29': Number(p.lines), 'Lines of other orders': Number(p.other_orders), 'Entries on its cards': Number(p.entries),
    Action: p.mine ? 'this job (Rev 1)' : p.status !== 'DRAFT' ? `${p.status.toLowerCase()} – never touched` : Number(p.entries) ? 'production entered – not touched' : Number(p.other_orders) ? 'superseded: only the lines of orders 26 / 29 closed (other orders stay)' : 'superseded by Rev 1 (closed, kept for the record)',
  }));
  const { markGates } = await import('@/modules/drawingValidation/server/service');
  const { consumedBars } = await import('@/modules/rm/server/lotAllocationRead');
  const { USABLE_DECISIONS } = await import('@/modules/rm/columns');
  /** Bars the order has of a section (+ length): reserved store rows, lot allocations (usable lots), pending stock assigns. */
  async function barsOf(orderId: number, sectionKey: string, lengthMm: number | null) {
    const store = (await q<{ id: number; section_key: string; length_mm: number; qty: number; reserved_indent_no: string | null; kind: string }>(`SELECT id, section_key, length_mm, qty, reserved_indent_no, kind FROM rm_store_stock WHERE active AND qty > 0 AND not_to_cut IS NULL AND reserved_indent_no IS NOT NULL`)).filter(
      (s) => reservationOrderId(s.reserved_indent_no) === orderId && sectionMatch(keyOf(s.section_key), sectionKey) === 'SAME' && (lengthMm === null || Number(s.length_mm) === lengthMm),
    );
    const lots = await q<{ lot_id: number; receipt_no: string; supplier: string | null; section_key: string; len: number; nos: number; bars: number | null; decision: string; receipt_order: number }>(
      `SELECT l.id AS lot_id, r.receipt_no, r.supplier, l.section_key, l.measured_length_mm AS len, l.nos, a.bars, l.decision, r.order_id AS receipt_order
         FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
         LEFT JOIN LATERAL (SELECT sum(x.bars)::int AS bars, count(*)::int AS n FROM rm_lot_allocations x WHERE x.lot_id = l.id AND x.active AND x.order_id = $1) a ON true
        WHERE l.decision = ANY($2::text[]) AND (a.bars > 0 OR (r.order_id = $1 AND NOT EXISTS (SELECT 1 FROM rm_lot_allocations y WHERE y.lot_id = l.id)))`,
      orderId,
      [...USABLE_DECISIONS],
    ).catch(async () =>
      // Before the lot-allocation migration: a lot is its receipt's order.
      q<{ lot_id: number; receipt_no: string; supplier: string | null; section_key: string; len: number; nos: number; bars: number | null; decision: string; receipt_order: number }>(
        `SELECT l.id AS lot_id, r.receipt_no, r.supplier, l.section_key, l.measured_length_mm AS len, l.nos, NULL::int AS bars, l.decision, r.order_id AS receipt_order FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE l.decision = ANY($2::text[]) AND r.order_id = $1`,
        orderId,
        [...USABLE_DECISIONS],
      ),
    );
    const mineLots = lots.filter((l) => sectionMatch(keyOf(l.section_key), sectionKey) === 'SAME' && (lengthMm === null || Number(l.len) === lengthMm));
    const used = await consumedBars(mineLots.map((l) => Number(l.lot_id))).catch(() => new Map<number, Map<number, number>>());
    const pend = (await q<{ id: number; ref_id: number; pcs: number; section_key: string; length_mm: number }>(
      `SELECT a.id, a.ref_id, coalesce((a.payload->>'pcs')::int, 0) AS pcs, s.section_key, s.length_mm FROM approval_requests a JOIN rm_store_stock s ON s.id = a.ref_id
        WHERE a.type = 'STOCK_ASSIGN' AND a.status = 'PENDING' AND a.ref_table = 'rm_store_stock' AND a.order_id = $1`,
      orderId,
    )).filter((p) => sectionMatch(keyOf(p.section_key), sectionKey) === 'SAME' && (lengthMm === null || Number(p.length_mm) === lengthMm));
    const byLen = new Map<number, { given: number; provisional: number; src: string[] }>();
    const add = (len: number, given: number, prov: number, s: string) => {
      const e = byLen.get(len) ?? { given: 0, provisional: 0, src: [] };
      e.given += given;
      e.provisional += prov;
      e.src.push(s);
      byLen.set(len, e);
    };
    for (const s of store) add(Number(s.length_mm), Number(s.qty), 0, `store row #${s.id} ${s.qty} bar(s) (${s.reserved_indent_no})`);
    for (const l of mineLots) {
      const b = l.bars ?? Number(l.nos);
      const c = used.get(Number(l.lot_id))?.get(orderId) ?? 0;
      if (b - c > 0) add(Number(l.len), b - c, 0, `lot ${l.receipt_no}${l.supplier ? ` (${l.supplier})` : ''} #${l.lot_id}: ${b - c} of ${l.nos} bar(s)${l.bars === null ? ' (receipt of the order)' : ''}`);
    }
    for (const p of pend) add(Number(p.length_mm), 0, Number(p.pcs), `store row #${p.ref_id} ${p.pcs} bar(s) – stock assign #${p.id} PENDING Puja`);
    // Bars of this order already on other open cards (share of the card's bars) and cut on closed plans.
    const cards = await q<{ len: number; bars: number }>(
      `SELECT c.bar_length_mm AS len, coalesce(sum(CASE WHEN c.pieces > 0 THEN ceil(c.bars_used::numeric * (SELECT coalesce(sum(l.planned_pcs), 0) FROM production_card_line l WHERE l.card_id = c.card_id AND l.order_id = $1) / c.pieces) ELSE 0 END), 0)::int AS bars
         FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE p.status IN ('DRAFT', 'RELEASED') AND c.section_key = $2 AND p.plan_id <> ALL($3::int[]) AND EXISTS (SELECT 1 FROM production_card_line l WHERE l.card_id = c.card_id AND l.order_id = $1 AND l.status = 'OPEN') GROUP BY 1`,
      orderId,
      sectionKey,
      [...superseding.map((s) => Number(s.plan_id)), ...(ownRev1 ? [Number(ownRev1.plan_id)] : [])],
    );
    const cutClosed = await q<{ len: number; bars: number }>(
      `SELECT c.bar_length_mm AS len, coalesce(sum(CASE WHEN c.pieces > 0 AND c.bars_used > 0 THEN ceil(coalesce((SELECT sum(e.qty_made) FROM production_entry e JOIN production_card_line cl ON cl.card_line_id = e.card_line_id WHERE cl.card_id = c.card_id AND cl.order_id = $1 AND e.operation IN ('CROPPING', 'SHEARING')), 0)::numeric / (c.pieces::numeric / c.bars_used)) ELSE 0 END), 0)::int AS bars
         FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id JOIN daily_plan_line dl ON dl.line_id = c.plan_line_id
        WHERE p.status = 'CLOSED' AND dl.source ILIKE '%new bar%' AND c.section_key = $2 GROUP BY 1`,
      orderId,
      sectionKey,
    );
    return [...byLen.entries()].map(([len, e]) => {
      const onCards = Number(cards.find((c) => Number(c.len) === len)?.bars ?? 0);
      const cutBefore = Number(cutClosed.find((c) => Number(c.len) === len)?.bars ?? 0);
      return { len, given: e.given, provisional: e.provisional, onCards, cutBefore, available: Math.max(0, e.given - onCards - cutBefore), src: e.src };
    });
  }

  /** G-1 of OZ26826-003 on 6000 bars: open card lines / cutting job lines with pieces still to cut = not complete. */
  async function ozG1Open(): Promise<string | null> {
    if (!oz) return 'OZ26826-003 not found – the condition cannot be checked';
    const cl = await q<{ card_no: string; mark_no: string; planned: number; made: number; plan_no: string; plan_status: string }>(
      `SELECT l.card_no, l.mark_no, l.planned_pcs AS planned, coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation IN ('CROPPING', 'SHEARING')), 0)::int AS made, p.plan_no, p.status AS plan_status
         FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE l.order_id = $1 AND l.status = 'OPEN' AND p.status IN ('DRAFT', 'RELEASED') AND c.bar_length_mm = 6000`,
      Number(oz.id),
    );
    const jl = await q<{ job_no: string; mark_no: string; planned: number; cut: number }>(
      `SELECT j.job_no, l.mark_no, l.pieces_planned AS planned, coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS cut
         FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = $1 AND j.bar_length_mm = 6000`,
      Number(oz.id),
    ).catch(() => [] as { job_no: string; mark_no: string; planned: number; cut: number }[]);
    // Mark G-1 only ("G-1 KIT-2" is another mark).
    const g1 = (m: string) => markKey(m) === 'G1';
    const g1Cards = cl.filter((x) => g1(x.mark_no) && Number(x.planned) > Number(x.made));
    const openJobs = jl.filter((x) => g1(x.mark_no) && Number(x.planned) > Number(x.cut));
    if (!g1Cards.length && !openJobs.length) return null;
    return `old OZ26826-003 G-1 work on 6000 bars not complete: ${[...g1Cards.map((x) => `card ${x.card_no} (${x.plan_no} ${x.plan_status.toLowerCase()}) ${x.made}/${x.planned}`), ...openJobs.map((x) => `job ${x.job_no} ${x.cut}/${x.planned}`)].join(', ')}`;
  }

  interface CutPlanLine {
    c: CutBrief;
    order: OrderRec;
    sectionKey: string | null;
    barMm: number | null;
    status: 'CARD' | 'PROVISIONAL' | 'HELD' | 'NOT MADE';
    why: string[];
    pieces: { key: string; mark: string; lengthMm: number; pcs: number; d: import('@/modules/production/server/dailyPlan').Demand }[];
    needBars: number;
    planBars: number;
    patterns: ReturnType<typeof barPatterns> | null;
    source: string;
    sources: string;
  }
  const cutPlan: CutPlanLine[] = [];
  const demOf = new Map<string, import('@/modules/production/server/dailyPlan').Demand[]>();
  const loadDem = async (orderId: number, sk: string) => {
    const k = `${orderId}|${sk}`;
    if (!demOf.has(k)) demOf.set(k, (await openDemand(prisma, sk, null, excludePlan, prio, { orderIds: [orderId] })).lines);
    return demOf.get(k)!;
  };
  const groupLeft = new Map<string, { available: number; provisional: number; len: number | null; text: string }>();
  /** Reuse proposed now on a BOM mark (key of the BOM line's own mark: exact plan mark, or a type line 1-FH-1). */
  const reuseOn = (orderId: number, bomMarkKey: string) =>
    planned
      .filter((p) => p.order?.id === orderId && p.out.status === 'PROPOSED')
      .flatMap((p) => [...p.split.values()].flat())
      .filter((t) => markKey(t.line.mark) === bomMarkKey)
      .reduce((a, t) => a + t.pcs, 0);
  const takenByCut = new Map<string, number>();
  if (steps.cut)
    for (const c of CUT_BRIEF) {
      const o = orders.get(c.order);
      if (!o) continue;
      const u = uploadOf.get(o.id);
      // Plan marks → BOM lines (exact mark, else the type lines 1-FH-1 / 3-FH-1 …).
      const mts = c.marks.map((m) => ({ m, mt: planLines(o.id, m.mark) }));
      const first = mts[0].mt.lines[0];
      const sk = c.section ? keyOf(c.section) : (first?.sectionKey ?? null);
      const why: string[] = [];
      let blocked = false;
      for (const { m, mt } of mts) {
        const bl = mt.lines[0];
        if (!bl) why.push(`${m.mark} not on the BOM (or on supply hold)`);
        else if (mt.differ) {
          why.push(`${m.mark}: ${mt.differ} – blocked, never guessed`);
          blocked = true;
        } else if (sk && bl.sectionKey && !sectionMatch(bl.sectionKey, sk)) why.push(`${m.mark}: BOM section ${bl.section} (${bl.sectionKey}), brief ${c.section} – BOM section used`);
      }
      const secKey = first?.sectionKey ?? sk;
      const line: CutPlanLine = { c, order: o, sectionKey: secKey, barMm: c.barMm, status: 'NOT MADE', why, pieces: [], needBars: 0, planBars: 0, patterns: null, source: c.source, sources: '' };
      cutPlan.push(line);
      // Type lines that differ: the line is blocked (listed under "Not done" with the NOT MADE lines).
      if (blocked) continue;
      if (!secKey) {
        why.push('section not known – no card');
        continue;
      }
      if (c.condition === 'OZ_G1_DONE') {
        const open = await ozG1Open();
        if (open) {
          line.status = 'HELD';
          why.push(`HELD – ${open} (condition: only when the old OZ26826-003 G-1 jobs on these bars are complete)`);
          continue;
        }
        why.push('condition met – old OZ26826-003 G-1 work on 6000 bars complete');
      }
      // Bars of the group's source (shared by the lines of one group, in brief order).
      if (!groupLeft.has(c.group)) {
        const bars = await barsOf(o.id, secKey, c.barMm);
        let pickLen = c.barMm;
        if (pickLen === null) pickLen = bars.slice().sort((a, b) => b.available + b.provisional - (a.available + a.provisional))[0]?.len ?? null;
        const b = bars.find((x) => x.len === pickLen);
        let text = bars.map((x) => `${x.len} mm: ${x.given} given${x.provisional ? ` + ${x.provisional} pending stock assign` : ''}${x.onCards ? `, ${x.onCards} on other open cards` : ''}${x.cutBefore ? `, ${x.cutBefore} cut before` : ''} – ${x.src.join('; ')}`).join(' | ') || 'no bars of this section are the order\'s (reserved store rows / lot allocations / pending stock assign)';
        if (c.receiptNo && !bars.some((x) => x.src.some((s) => s.includes(c.receiptNo!)))) text += ` | lot ${c.receiptNo} not given to ${o.po}`;
        if (c.group === 'K-FL50X6') {
          const big = await q<{ kind: string; id: number; len: number; n: number; who: string | null }>(
            `SELECT 'store row' AS kind, id, length_mm AS len, qty AS n, reserved_indent_no AS who FROM rm_store_stock WHERE active AND section_key = $1 AND qty = 154
             UNION ALL SELECT 'lot ' || r.receipt_no, l.id, l.measured_length_mm, l.nos, 'receipt of order ' || r.order_id FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE l.section_key = $1 AND l.nos = 154`,
            secKey,
          ).catch(() => [] as { kind: string; id: number; len: number; n: number; who: string | null }[]);
          text += big.length ? ` | 154-bar source: ${big.map((x) => `${x.kind} #${x.id} ${x.len} mm (${x.who ?? 'free'})`).join(', ')}` : ' | no 154-bar FL 50x6 lot / store row found';
        }
        groupLeft.set(c.group, { available: b?.available ?? 0, provisional: b?.provisional ?? 0, len: pickLen, text });
      }
      const g = groupLeft.get(c.group)!;
      line.barMm = g.len;
      line.sources = g.text;
      if (!g.len) {
        why.push('no bar length – no bars of this section are the order\'s');
        nd('3 Cutting order', `${c.ref} ${o.po} ${c.marks.map((m) => `${m.mark} ${m.pcs}`).join(', ')}`, `shortfall: ${g.text}`);
        continue;
      }
      if (u?.status !== 'CORRECT') {
        why.push(`BOM ${u ? u.status : 'missing'} – not validated: no card (validate the BOM, then Apply again)`);
        nd('3 Cutting order', `${c.ref} ${o.po}`, `BOM not validated (${u?.status ?? 'none'})`);
        continue;
      }
      // Pieces: open demand (gated: first-off sample, drawing validation) less the reuse proposed now.
      const dem = await loadDem(o.id, secKey);
      const gates = await markGates(dem.map((d) => ({ orderId: d.orderId, markNo: d.markNo })));
      for (const { m, mt } of mts) {
        // The BOM marks of the plan mark (type lines: lowest prefix first, then BOM order), each with its open qty less the
        // reuse proposed now and what earlier cut lines took; pieces go to them in that order up to each one's open qty.
        const typed = mt.how === 'TYPE';
        const groups = [...new Set(mt.lines.map((l) => markKey(l.mark)))]
          .map((k) => {
            const ds = dem.filter((d) => markKey(d.markNo) === k);
            const reuse = reuseOn(o.id, k);
            return { k, ds, reuse, open: ds.reduce((a, d) => a + d.open, 0) - (takenByCut.get(`${o.id}|${k}`) ?? 0) - reuse };
          })
          .filter((g) => g.ds.length);
        if (!groups.length) {
          why.push(`${m.mark}: nothing open to cut (cut / on other cards already, or BOM qty not set)`);
          continue;
        }
        const live = groups.filter((g) => {
          const gt = gates.get(`${o.id}|${up(g.ds[0].markNo)}`);
          if (gt && gt.ok === false) why.push(`${typed ? g.ds[0].markNo : m.mark}: drawing not validated (${gt.reason}) – not on the card`);
          return !(gt && gt.ok === false);
        });
        if (!live.length) continue;
        let want = m.pcs;
        const openAll = live.reduce((a, g) => a + Math.max(0, g.open), 0);
        const reuse = live.reduce((a, g) => a + g.reuse, 0);
        if (openAll < want) {
          why.push(`${m.mark}: ${openAll} open for cutting (after ${reuse} from the reuse proposed now), brief ${want}${live.some((g) => g.ds.some((d) => d.lengthMm !== d.bomLengthMm)) ? '; first-off / verified blank length applies' : ''}`);
          want = openAll;
        }
        const parts: string[] = [];
        for (const g of live) {
          let gw = Math.min(want, Math.max(0, g.open));
          if (gw <= 0) continue;
          want -= gw;
          takenByCut.set(`${o.id}|${g.k}`, (takenByCut.get(`${o.id}|${g.k}`) ?? 0) + gw);
          parts.push(`${g.ds[0].markNo} ${gw}`);
          for (const d of g.ds) {
            if (gw <= 0) break;
            const t = Math.min(gw, d.open);
            gw -= t;
            if (t > 0) line.pieces.push({ key: d.key, mark: d.markNo, lengthMm: d.lengthMm, pcs: t, d });
          }
        }
        if (typed && parts.length) why.push(`${m.mark} → ${parts.join(' + ')} (type lines in BOM order, each up to its open qty)`);
      }
      if (!line.pieces.length) continue;
      const need = barPatterns(g.len, line.pieces, { kerfMm: kerf, endAllowanceMm: endAllow, perBar: c.perBar });
      line.needBars = need.barsUsed;
      if (need.barsUsed !== c.bars) why.push(`bars: brief ${c.bars}, needed ${need.barsUsed} for ${line.pieces.reduce((a, p) => a + p.pcs, 0)} pcs on ${g.len} mm (kerf ${kerf}, end allowance ${endAllow}${c.perBar ? `, ${c.perBar} per bar` : ''})`);
      if (need.unplaced) why.push(`${need.unplaced} pc(s) longer than the bar`);
      const fromGiven = Math.min(need.barsUsed, g.available);
      const fromProv = Math.min(need.barsUsed - fromGiven, g.provisional);
      g.available -= fromGiven;
      g.provisional -= fromProv;
      line.planBars = fromGiven + fromProv;
      if (line.planBars < need.barsUsed) {
        why.push(`SHORTFALL ${need.barsUsed - line.planBars} bar(s) – only ${line.planBars} of the order's bars left at ${g.len} mm`);
        nd('3 Cutting order', `${c.ref} ${o.po} ${c.marks.map((m) => m.mark).join(', ')}`, `shortfall ${need.barsUsed - line.planBars} bar(s) ${secKey} × ${g.len} – ${g.text}`);
      }
      if (!line.planBars) continue;
      line.patterns = barPatterns(g.len, line.pieces, { kerfMm: kerf, endAllowanceMm: endAllow, perBar: c.perBar, maxBars: line.planBars });
      line.status = fromProv > 0 ? 'PROVISIONAL' : 'CARD';
      if (fromProv) why.push(`PROVISIONAL – ${fromProv} bar(s) held by a pending stock assign (Puja)`);
    }
  for (const l of cutPlan) {
    const placed = l.patterns ? [...l.patterns.placed.values()].reduce((a, x) => a + x, 0) : 0;
    cutRows.push({
      Ref: l.c.ref, Order: `${BRIEF_ORDERS[l.c.order].label} ${l.order.po}`, Marks: l.c.marks.map((m) => `${m.mark} ${m.pcs}`).join(', '), Section: l.sectionKey ?? '–', 'Bar mm': l.barMm ?? '–', Source: l.source, 'Bars (brief)': l.c.bars, 'Bars needed': l.needBars, 'Bars on the card': l.planBars,
      'Pieces on the card': l.patterns ? [...l.patterns.placed.entries()].map(([k, n]) => `${l.pieces.find((p) => p.key === k)?.mark ?? k} ${n}`).join(', ') : 0, 'Pieces short': l.c.marks.reduce((a, m) => a + m.pcs, 0) - placed,
      Patterns: l.patterns ? l.patterns.patterns.map((p) => `${p.bars} × [${p.cuts.map((x) => x.lengthMm).join(', ')}] scrap ${p.scrapMm} mm`).join(' · ') : '', Condition: l.c.condition ? 'only if the old OZ26826-003 G-1 jobs on these bars are complete' : '', Status: l.status, Note: l.why.join(' · '), 'Bars of the order': l.sources,
    });
  }
  // Reuse lines on the cutting order (re-cut / as is from stock – no bars, the rework item carries the work).
  for (const p of planned.filter((x) => x.out.status === 'PROPOSED' || x.out.status === 'ASSIGNED'))
    if (p.out.status === 'PROPOSED')
      cutRows.push({ Ref: p.b.ref, Order: `${BRIEF_ORDERS[p.b.order].label} ${p.order?.po ?? ''}`, Marks: p.out.marks.map((m) => `${m.mark} ${m.pcs}`).join(', '), Section: p.src.sectionKey ?? p.b.section, 'Bar mm': p.src.rows[0]?.lengthMm ?? p.b.sourceMm, Source: `reuse – ${p.src.label}`, 'Bars (brief)': p.b.sourcePcs, 'Bars on the card': '–', 'Pieces on the card': '–', Status: 'Reuse (Step 2) – stock allocation pending Puja; re-cut / checks on the rework item', Note: [`offcut ${p.out.offcutMm} mm (${p.out.offcutPct} %)`, ...p.out.checks].join(' · ') });
  for (const l of cutPlan.filter((x) => x.status === 'HELD' || x.status === 'NOT MADE')) nd('3 Cutting order', `${l.c.ref} ${l.order.po} ${l.c.marks.map((m) => `${m.mark} ${m.pcs}`).join(', ')}`, `${l.status}: ${l.why.join(' · ')}`);

  // apply: supersede earlier drafts + the Rev 1 plan with its cards
  const toCard = cutPlan.filter((l) => (l.status === 'CARD' || l.status === 'PROVISIONAL') && l.patterns && l.barMm && l.sectionKey);
  let planText = toCard.length ? `${toCard.length} card line(s) to make on apply` : 'nothing to card';
  if (ownRev1) planText = `Rev 1 plan ${ownRev1.plan_no} (${ownRev1.status.toLowerCase()}) already made by ${ownRev1.created_by ?? 'an earlier run'} – not made again (Undo that run to remake it)`;
  if (apply && steps.cut && !ownRev1 && toCard.length) {
    const { lockPlans, cardContext, writeCard, attachPartDrawings } = await import('@/modules/production/server/dailyPlan');
    const { audit } = await import('@/modules/rm/server/common');
    try {
      const res = await prisma.$transaction(
        async (tx) => {
          await lockPlans(tx);
          const supNos: string[] = [];
          for (const p of superseding) {
            const ids = (await tx.planCard.findMany({ where: { planId: Number(p.plan_id) }, select: { id: true } })).map((x) => x.id);
            const booked = ids.length ? await tx.cardEntry.findFirst({ where: { cardId: { in: ids } }, select: { cardNo: true } }) : null;
            if (booked) continue;
            const lines = await tx.planCardLine.findMany({ where: { cardId: { in: ids }, orderId: { in: orderIds }, status: 'OPEN' }, select: { id: true } });
            for (const l of lines) await audit(tx, au!, 'production_card_line', l.id, 'status', 'OPEN', `CLOSED – superseded by ${REV1_TEXT} (${GALV_JOB_TAG})`);
            await tx.planCardLine.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { status: 'CLOSED', closedAt: new Date() } });
            const note = `SUPERSEDED by ${REV1_TEXT} (${GALV_JOB_TAG}, Puja 11-12-2026)${p.note ? ` | ${p.note}` : ''}`.slice(0, 500);
            if (Number(p.other_orders) === 0) {
              await tx.dailyPlan.update({ where: { id: Number(p.plan_id) }, data: { status: 'CLOSED', closedAt: new Date(), note } });
              await audit(tx, au!, 'daily_plan', Number(p.plan_id), `superseded (${GALV_JOB_TAG})`, `${p.status} ${p.note ?? ''}`.trim(), `CLOSED – ${note}`);
            } else {
              await tx.dailyPlan.update({ where: { id: Number(p.plan_id) }, data: { note } });
              await audit(tx, au!, 'daily_plan', Number(p.plan_id), `superseded (${GALV_JOB_TAG})`, p.note ?? '', `lines of ${orderIds.join(' / ')} closed – ${note}`);
            }
            supNos.push(p.plan_no);
          }
          const prefix = `DP-${REV1_DATE.replace(/-/g, '').slice(2)}-`;
          const nos = (await tx.dailyPlan.findMany({ where: { planNo: { startsWith: prefix } }, select: { planNo: true } })).map((x) => Number(x.planNo.slice(prefix.length)) || 0);
          const note = `${REV1_TEXT} – production order for ${[...orders.values()].map((o) => o.po).join(' and ')} [${GALV_JOB_TAG}]${supNos.length ? `; supersedes ${supNos.join(', ')}` : ''}. DRAFT for Satya (validate, then release). Reuse from galvanised / store pieces: stock allocation request(s) ${[...reqOf.values()].map((id) => `#${id}`).join(', ') || '(see the job report)'} pending Puja, re-cut on the rework items. Cards made by the job – do not regenerate.`.slice(0, 500);
          const plan = await tx.dailyPlan.create({ data: { planNo: `${prefix}${Math.max(0, ...nos) + 1}`, planDate: new Date(`${REV1_DATE}T00:00:00Z`), note, createdBy: user!.name, createdById: user!.id } });
          await audit(tx, au!, 'daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', { planNo: plan.planNo, date: REV1_DATE, source: GALV_JOB_TAG, rev: 1, supersedes: supNos });
          const cctx = await cardContext(tx, plan, au!, prio);
          let lineNo = 0;
          const made: Row[] = [];
          // One plan line + card per bar source (group); lines of a group share the bars.
          const groups = new Map<string, CutPlanLine[]>();
          for (const l of toCard) groups.set(`${l.order.id}|${l.c.group}`, [...(groups.get(`${l.order.id}|${l.c.group}`) ?? []), l]);
          for (const ls of groups.values()) {
            const l0 = ls[0];
            const barMm = l0.barMm!;
            const sk = l0.sectionKey!;
            const kgpm = kgpmOf(sk);
            const bars = ls.reduce((a, l) => a + l.planBars, 0);
            const prov = ls.some((l) => l.status === 'PROVISIONAL');
            const pl = await tx.dailyPlanLine.create({
              data: { planId: plan.id, lineNo: ++lineNo, item: `${l0.order.po} ${ls.flatMap((l) => l.c.marks.map((m) => m.mark)).join(', ')}`.slice(0, 200), sectionKey: sk, sectionLabel: master.get(sk)?.label ?? sk, barLengthMm: barMm, qtyBars: bars, qtyKg: kgpm ? r3((bars * barMm * kgpm) / 1000) : null, kgPerM: kgpm, source: `${prov ? 'PROVISIONAL – ' : ''}${l0.source} (the order's bars)`.slice(0, 200), remarks: `${REV1_TEXT} (${GALV_JOB_TAG}): ${ls.map((l) => `${l.c.ref} ${l.planBars} bar(s)`).join(', ')}${prov ? ' – PROVISIONAL (stock assign pending Puja)' : ''}`.slice(0, 500) },
            });
            const dem = (await openDemand(tx, sk, null, null, prio, { orderIds: [l0.order.id] })).lines;
            const avail = dem.filter((d) => ls.some((l) => l.pieces.some((p) => p.key === d.key)));
            const patterns: BarPatternOut[] = [];
            const alloc = new Map<string, number>();
            for (const l of ls)
              for (const p of l.patterns!.patterns) {
                const sorted = p.cuts.slice().sort((a, b) => b.lengthMm - a.lengthMm);
                const tags: CutTag[] = sorted.map((x) => ({ lengthMm: x.lengthMm, orderId: l.order.id, poNumber: l.order.po, markNo: x.mark, key: x.key }));
                patterns.push({ cuts: sorted.map((x) => x.lengthMm), tags, bars: p.bars, scrapMm: p.scrapMm, scrapPct: p.scrapPct });
                for (const x of p.cuts) alloc.set(x.key, (alloc.get(x.key) ?? 0) + p.bars);
              }
            // Never more than the demand still open (the card is checked again inside the plan lock).
            for (const [k, n] of alloc) alloc.set(k, Math.min(n, avail.find((d) => d.key === k)?.open ?? 0));
            const pcs = [...alloc.values()].reduce((a, x) => a + x, 0);
            const barsUsed = patterns.reduce((a, p) => a + p.bars, 0);
            const cut: CutPlanOut = { patterns, alloc, barsUsed, barsIdle: 0, pieces: pcs, scrapPct: barsUsed ? Math.round((patterns.reduce((a, p) => a + p.scrapPct * p.bars, 0) / barsUsed) * 100) / 100 : 0 };
            const tagOf = new Map<string, string>();
            for (const l of ls) for (const p of l.pieces) tagOf.set(p.key, `${l.status === 'PROVISIONAL' ? 'PROVISIONAL (stock assign pending Puja) · ' : ''}${REV1_TEXT} · ${l.c.ref} · ${l.source}${l.c.condition ? ' · G-1 condition checked (old OZ26826-003 G-1 work complete)' : ''}`);
            if (!pcs) {
              made.push({ Plan: plan.planNo, Card: '–', Line: ls.map((l) => l.c.ref).join(', '), Result: 'no piece still open – no card' });
              continue;
            }
            const card = await writeCard(cctx, pl, avail.filter((d) => (alloc.get(d.key) ?? 0) > 0), dem, cut, tagOf);
            made.push({ Plan: plan.planNo, Card: card.cardNo, Line: ls.map((l) => l.c.ref).join(', '), Bar: `${sk} × ${barMm}`, Bars: barsUsed, Pieces: [...alloc.entries()].filter(([, n]) => n > 0).map(([k, n]) => `${avail.find((d) => d.key === k)?.markNo ?? k} ${n}`).join(', '), Result: prov ? 'PROVISIONAL – DRAFT' : 'DRAFT' });
          }
          if (!cctx.cardIds.length) {
            await tx.dailyPlan.delete({ where: { id: plan.id } });
            return { planNo: null as string | null, cardIds: [] as number[], made, warnings: cctx.warnings, sup: supNos };
          }
          return { planNo: plan.planNo, cardIds: cctx.cardIds, made, warnings: cctx.warnings, sup: supNos };
        },
        { timeout: 180_000, maxWait: 10_000 },
      );
      const notes = res.cardIds.length ? await attachPartDrawings(res.cardIds, orderIds, au!, true).catch((e) => [`part drawings: ${(e as Error).message}`]) : [];
      planText = res.planNo ? `${res.planNo} DRAFT dated 11-12-2026 – ${res.made.map((m) => `${m.Card} (${m.Line})`).join(', ')}${res.sup.length ? `; superseded ${res.sup.join(', ')}` : ''}${res.warnings.length ? ` · ${res.warnings.join(' · ')}` : ''}${notes.length ? ` · ${notes.join(' · ')}` : ''}` : `no card made – ${res.made.map((m) => m.Result).join(', ') || 'nothing open'}`;
      applied.push(...res.made.map((m) => ({ Step: '3 Cutting order Rev 1', Ref: m.Line, Result: `${m.Plan} ${m.Card} ${m.Bar ?? ''} ${m.Bars ?? ''} bar(s) ${m.Pieces ?? ''} – ${m.Result}` })));
    } catch (e) {
      planText = `NOT made: ${(e as Error).message}`;
      applied.push({ Step: '3 Cutting order Rev 1', Result: planText });
    }
  }
  summary.push(
    { Item: '3 Cutting order Rev 1 (DRAFT, 11-12-2026)', Value: steps.cut ? planText : 'not in steps=' },
    { Item: '3 Earlier same-date plans of orders 26 / 29', Value: supersedeRows.map((r) => `${r.Plan} ${r.Status}: ${r.Action}`).join('; ') || 'none' },
    { Item: '3 Lines', Value: cutPlan.map((l) => `${l.c.ref} ${l.status}${l.planBars ? ` ${l.planBars} bar(s)` : ''}`).join(' · ') || '–' },
    { Item: 'Where Satya sees it', Value: 'Factory › Plan & job cards › Production plan & machines (/factory/production-plan, "Orders on machines", date 11-12-2026) – DRAFT: validate the cards, then release; reuse lines = Approvals (Puja) + Factory › Rework' },
    { Item: 'While a reuse request is pending', Value: 'Generate indent of that order waits for Puja\'s decision (rule 224); on approval the pieces count as cut (From stock), the uncut plan comes down (stock first) and the indent nets them (Met from stock) – run this job again to mark the rework items approved' },
    { Item: 'Not done', Value: `${notDone.length} row(s) – sheet "Not done"` },
  );

  return {
    Summary: summary,
    Schema: schemaSheet(),
    Import: importSheet,
    Allocations: allocSheet,
    'Balance per mark': balSheet,
    'Cutting order': cutRows,
    'Same-date plans': supersedeRows,
    'Rework sync': rwSheet,
    'Not done': notDone,
    ...(apply ? { Applied: applied } : {}),
  };
}

/** Step 0 – the stock, allocation and production-order model the job writes to (report sheet "Schema"). */
function schemaSheet(): Row[] {
  return [
    { Table: 'cut_piece_stock', 'Key columns': 'section_key, section_label, grade, length_mm, pcs, mark_no, location, note (tags), physical_verification_pending, active, created_by_name', 'Stock page': 'group CUT_NOT_ASSIGNED – filter "Offcuts (cut, no order)"; [GALVANISED] / [FINISHED] = "Finished part (galvanised)", same mark only (never re-cut by the open-stock match); [ON HOLD] or fully held by a pending allocation = filter "On hold"; [KEEP FOR <PO>] = only that order (new, 11-12-2026). kg = section kg/m × length × pcs', 'This job': 'Step 1 rows (READY – UNASSIGNED [GALVANISED], key GALV-SrNo-<n> in the note)' },
    { Table: 'rm_store_stock', 'Key columns': 'section_key, length_mm, qty, kind FULL / OFFCUT, reserved_indent_no (IND-<order>-STOCK = assigned, IND-<order>-<n> = kept for an indent), not_to_cut, location, note', 'Stock page': 'FULL not reserved = UNCUT_FREE "Unassigned (uncut, free)"; OFFCUT not reserved = CUT_NOT_ASSIGNED "Offcuts"; reserved = UNCUT_ASSIGNED "Assigned (uncut, on an order)"; not_to_cut / pending STOCK_ASSIGN / delete pending = "On hold"', 'This job': 'Step 3 reads reserved rows as the order\'s bars (a pending STOCK_ASSIGN = PROVISIONAL)' },
    { Table: 'order marks (production entries × BOM)', 'Key columns': 'loadOrderFacts → markBuckets per order + mark (cut, marked, ready, galvanised, dispatched)', 'Stock page': 'CUT_ASSIGNED / FOR_MODIFICATION = "Semi-finished (cut, in process)", READY = "Ready" (net of dispatch); UNCUT_ASSIGNED estimate = accepted RM lots kg − cut kg', 'This job': '–' },
    { Table: 'stock_allocations', 'Key columns': 'order_id, source_kind FREE_BAR / OFFCUT / CUT_PIECE, source_id, source_length_mm, bars (bars / source pieces taken), bom_piece_id, mark_no, cut_length_mm, pcs, kg, status PENDING / APPROVED / REJECTED / WITHDRAWN, approval_request_id', 'Stock page': 'PENDING on a cut piece = held ("allocation pending Puja"); APPROVED cut piece = a From-stock cutting entry (counts as cut), bars = reserved IND-<order>-STOCK; fromStockForOrder nets the indent ("Met from stock")', 'This job': 'Step 2 lines (one galvanised piece re-cut to several pieces: first mark bars = source pieces, the others bars 0)' },
    { Table: 'approval_requests', 'Key columns': 'type STOCK_ALLOCATION (no auto rule – Puja on Approvals; approval = applyAllocation + stock-first plan reduction) / STOCK_ASSIGN (store row → order; auto rule) …, order_id, payload, status', 'Stock page': '–', 'This job': 'one STOCK_ALLOCATION per order via raiseAllocationRequest (payload.job = GALV_REUSE_1112, lines with offcut / checks)' },
    { Table: 'rm_lot_allocations (+ rm_receipt_lots, rm_receipts)', 'Key columns': 'lot_id, order_id (null = free), indent_line_id, bars, kg, basis INDENT / PRIORITY / MANUAL / FREE / COUNTED, active; lot: section_key, measured_length_mm, nos, decision', 'Stock page': 'received bars given to an order = UNCUT_ASSIGNED (estimate by lots kg)', 'This job': 'Step 3 reads them as the order\'s bars (usable decisions only, inspection-backfill bars off)' },
    { Table: 'daily_plan → daily_plan_line → production_card → production_card_line / card_operation', 'Key columns': 'plan_no DP-YYMMDD-n, plan_date, status DRAFT / RELEASED / CLOSED, note · line: section_key, bar_length_mm, qty_bars, source · card PC-YYMMDD-NNN: cutting_pattern, bars_used, pieces · card line: order_id, mark_no, bom_line_id, cut_length_mm, planned_pcs, status OPEN / CLOSED · operation: machine', 'Stock page': 'Factory › Plan & job cards › Production plan & machines (/factory/production-plan, "Orders on machines", by date) – the production / cutting order Satya validates and releases', 'This job': 'Step 3: DRAFT plan dated 11-12-2026 (Rev 1) with a card per bar source; an earlier same-date draft of orders 26 / 29 closed as superseded' },
    { Table: 'production_jobs / production_job_lines / production_job_bookings', 'Key columns': 'older cutting jobs J-<order>-n per bar source (STOCK / RECEIPT / NEW_RM), pieces_planned, bookings pieces_cut', 'Stock page': '–', 'This job': 'Step 3 condition: OZ26826-003 G-1 work on 6000 bars complete' },
    { Table: 'rework_items', 'Key columns': 'item_no RWK-NNNN, kind REASSIGN_MODIFY, order_id, mark_no, pieces, description, status, approved_by_name', 'Stock page': 'Factory › Rework › Reassign · modify', 'This job': 'Step 2: re-cut / trim / hole check / paint note per line + mark' },
  ];
}

/**
 * Undo (maintenance.ts): pending requests, allocations, plan log and rework items of the run (approved = Puja's decision,
 * kept), stock rows no allocation uses, the run's plans with nothing entered; superseded drafts / card lines and rework
 * items it changed come back from the run's copy.
 */
export async function undoGalvReuse(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const ar = await c.query("DELETE FROM approval_requests WHERE type = 'STOCK_ALLOCATION' AND status = 'PENDING' AND requested_by_name = $1", [runUser]);
  const sa = await c.query("DELETE FROM stock_allocations WHERE created_by_name = $1 AND status IN ('PENDING', 'WITHDRAWN', 'REJECTED')", [runUser]);
  const el = await c.query("DELETE FROM exec_plan_log WHERE created_by_name = $1 AND status = 'REQUESTED'", [runUser]);
  const rw = await c.query(
    "DELETE FROM rework_items w WHERE w.created_by_name = $1 AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.type = 'STOCK_ALLOCATION' AND a.status = 'APPROVED' AND strpos(w.description, 'request #' || a.id || '.') > 0)",
    [runUser],
  );
  const cp = await c.query("DELETE FROM cut_piece_stock p WHERE p.created_by_name = $1 AND NOT EXISTS (SELECT 1 FROM stock_allocations a WHERE a.source_kind = 'CUT_PIECE' AND a.source_id = p.id)", [runUser]);
  const plans = (await c.query<{ id: number; no: string }>('SELECT plan_id AS id, plan_no AS no FROM daily_plan WHERE created_by = $1', [runUser])).rows;
  const kept: string[] = [];
  let dp = 0;
  for (const p of plans) {
    const booked = (await c.query('SELECT 1 FROM production_entry e JOIN production_card k ON k.card_id = e.card_id WHERE k.plan_id = $1 LIMIT 1', [p.id])).rowCount;
    if (booked) {
      kept.push(p.no);
      continue;
    }
    dp += (await c.query('DELETE FROM daily_plan WHERE plan_id = $1', [p.id])).rowCount ?? 0;
  }
  const logged = async (t: string, field?: string) =>
    (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 AND old_value IS DISTINCT FROM 'NONE (New Record)'${field ? ' AND field_name = $3' : ''}`, field ? [t, runUser, field] : [t, runUser])).rows.map((x) => Number(x.id));
  let back = 0;
  const restore = async (t: string, key: string, cols: string[], field?: string) => {
    const b = bk(t);
    const ids = await logged(t, field);
    if (!b || !ids.length) return;
    back += (await c.query(`UPDATE ${t} x SET ${cols.map((k) => `${k} = b.${k}`).join(', ')} FROM ${b} b WHERE x.${key} = b.${key} AND x.${key} = ANY($1::int[])`, [ids])).rowCount ?? 0;
  };
  await restore('daily_plan', 'plan_id', ['status', 'note', 'closed_at'], `superseded (${GALV_JOB_TAG})`);
  await restore('production_card_line', 'card_line_id', ['status', 'closed_at'], 'status');
  await restore('rework_items', 'id', ['status', 'approved_by_name']);
  return `${ar.rowCount} pending request(s), ${sa.rowCount} allocation(s), ${el.rowCount} plan log row(s), ${rw.rowCount} rework item(s), ${cp.rowCount} GALV stock row(s) and ${dp} Rev 1 plan(s) deleted (approved requests and rows they use kept${kept.length ? `; plan(s) ${kept.join(', ')} kept – production entered` : ''}); ${back} superseded plan / card line / rework row(s) restored from the copy`;
}
