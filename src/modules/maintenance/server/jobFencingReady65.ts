// Assam DTR fencing – Satya's "Fencing - planning 65" finished parts (Cachar planning CPL0000065, PO OZ25120-001, mail
// 03-12-2026; Puja 09-12-2026) loaded as READY / finished-part stock, mark-wise, and allocated to the 33-set Badarpur
// order "PO AWAITED – ADV-33SETS" through ONE approval request for Puja.
//  - Storage: cut_piece_stock (mark-level piece stock), note tagged [FINISHED] (same mark / length only, never re-cut) or
//    [ON HOLD] (L2: cut 50 mm, BOM 65 mm – never matched, never free). kg = standard section kg/m × length × pcs.
//  - Allocation: stock_allocations (CUT_PIECE) + one STOCK_ALLOCATION approval request (the request type that carries
//    many mark lines; STOCK_ASSIGN is one store bar row). Puja's Approve runs applyAllocation: pieces leave the stock
//    row, a "from stock" cutting entry per mark is booked (openDemand / cutting plan count them done) and the APPROVED
//    allocation nets the RM indent (fromStockForOrder -> netFromStock in generateIndent). No indent / PO is changed here.
//  - Satya's "Assam_DTR_Fencing_BOM_Rev1_27-11-2026 (2).xlsx" ("Correct BOM") is NOT applied: its rows are embedded
//    and compared mark by mark with the order's BOM Rev 2 – flag only.
import type { AuthUser } from '@/lib/auth/server';
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import { FINISHED_TAG, HOLD_TAG, compareBomRows, markKey, planReadyLoad, type BomMarkLine, type OrderBomRow, type ReadyItem, type SheetRow } from '@/lib/factory/readyParts';
import { standardKgm } from '@/lib/bom/revisionAdd';

export const FENCING_JOB_TAG = 'FENCING_READY_65_0912';
const NEW_PO = 'PO AWAITED – ADV-33SETS';
export const READY_SOURCE = 'Cachar planning CPL0000065 / PO OZ25120-001 – Satya mail 03-12-2026 (Fencing - planning 65)';
const REV3_PREFIX = 'Rev 3 – hinge parts added';

/** Satya's list (pcs). B1: 66 allocated + 14 free; L2 on hold; K1 0. */
export const READY_65: ReadyItem[] = [
  { mark: 'A3', pcs: 41 },
  { mark: 'A2', pcs: 20 },
  { mark: 'A1', pcs: 20 },
  { mark: 'A1-KIT2', pcs: 40 },
  { mark: 'A1-KIT', pcs: 49 },
  { mark: 'MW', pcs: 25 },
  { mark: 'B1', pcs: 66 },
  { mark: 'B1', pcs: 14, free: true, note: "Kept FREE (not allocated) – recut to B2 only after Puja's OK" },
  { mark: 'B2', pcs: 40 },
  { mark: 'B3', pcs: 39 },
  { mark: 'H1', pcs: 66 },
  { mark: 'V1', pcs: 46 },
  { mark: 'R1', pcs: 158 },
  { mark: 'L1', pcs: 25 },
  { mark: 'L3', pcs: 25 },
  { mark: 'L2', pcs: 20, hold: true, actualLengthMm: 50, note: 'ON HOLD – cut 50 mm, BOM 65 mm (not allocated)' },
  { mark: 'K1', pcs: 0 },
];

/** "Assam_DTR_Fencing_BOM_Rev1_27-11-2026 (2).xlsx" sheet BOM_REV1 (165 sets), as sent by Satya 09-12-2026 – NOT applied. */
export const SATYA_REV1_2_SETS = 165;
export const SATYA_REV1_2: SheetRow[] = [
  { mark: 'A1', member: 'GI Post', item: 'Post – corner', section: 'Angle 75x75x6', kgPerM: 6.8, lengthMm: 2340, qtyPerSet: 1, status: 'As per BOM CPL0000108', remarks: 'Holes: 18 dia earthing hole (drawing) + mesh-strip holes – TO ADD (see M1/M2)' },
  { mark: 'A2', member: 'GI Post', item: 'Post – gate (with latch pipe A2 KIT)', section: 'Angle 75x75x6', kgPerM: 6.8, lengthMm: 2340, qtyPerSet: 1, status: 'As per BOM CPL0000108' },
  { mark: 'A3', member: 'GI Post', item: 'Post – intermediate / corner', section: 'Angle 75x75x6', kgPerM: 6.8, lengthMm: 2340, qtyPerSet: 3, status: 'As per BOM CPL0000108' },
  { mark: 'B1', member: 'Belting Flat', item: 'Belting – long side', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 2920, qtyPerSet: 2, status: 'As per BOM CPL0000108', remarks: 'Top + bottom' },
  { mark: 'B2', member: 'Belting Flat', item: 'Belting – short sides', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 1870, qtyPerSet: 4, status: 'As per BOM CPL0000108', remarks: 'Top + bottom, 2 sides' },
  { mark: 'B3', member: 'Belting Flat', item: 'Belting – gate side', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 1490, qtyPerSet: 2, status: 'As per BOM CPL0000108', remarks: 'Top + bottom' },
  { mark: 'M1', member: 'Mesh clamp strip', item: 'Vertical flat – fixes chain-link mesh to post', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 1150, qtyPerSet: 5, status: 'ADDED – missing in CPL0000108', remarks: 'Rangia store 24-11: 225 nos short. Section 75x6 – CONFIRM. Holes to match post – CONFIRM' },
  { mark: 'M2', member: 'Mesh clamp strip', item: 'Vertical flat – fixes mesh at gate-side posts', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 1165, qtyPerSet: 2, status: 'ADDED – missing in CPL0000108', remarks: 'Rangia store 24-11: 90 nos short. Section / holes – CONFIRM' },
  { mark: 'G-1', member: 'Gate', item: 'Gate horizontal', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 995, qtyPerSet: 3, status: 'As per BOM CPL0000108' },
  { mark: 'G-1 KIT-2', member: 'Gate', item: 'Gate vertical', section: 'Flat 75x6', kgPerM: 3.5325, lengthMm: 1800, qtyPerSet: 2, status: 'As per BOM CPL0000108' },
  { mark: 'G-1 KIT-3', member: 'Gate', item: 'Gate infill bars @100 c/c', section: 'SQ bar 12', kgPerM: 1.13, lengthMm: 1700, qtyPerSet: 9, status: 'As per BOM CPL0000108', remarks: 'BOM unit wt 1.921 kg/pc' },
  { mark: 'L1', member: 'Latch', item: 'Lock handle', section: 'Round 16', kgPerM: 1.58, lengthMm: 450, qtyPerSet: 1, status: 'As per BOM CPL0000108' },
  { mark: 'L1 KIT-1', member: 'Latch', item: 'Latch plate', section: 'Flat 50x6', kgPerM: 2.355, lengthMm: 150, qtyPerSet: 1, status: 'As per BOM CPL0000108' },
  { mark: 'L1 KIT-2', member: 'Latch', item: 'Locking washer', section: 'Flat 50x6', kgPerM: 2.355, lengthMm: 50, qtyPerSet: 3, status: 'As per BOM CPL0000108' },
  { mark: 'A2 KIT', member: 'Latch', item: 'Latch hole pipe', section: 'Pipe 20 NB (B)', kgPerM: 1.56, lengthMm: 60, qtyPerSet: 1, status: 'As per BOM CPL0000108' },
  { mark: 'KABJA', member: 'Hinge', item: 'Hinge 1x4 inch', section: 'Bought-out', kgPerM: 0.35, lengthMm: null, qtyPerSet: 2, status: 'As per BOM CPL0000108', remarks: 'kg per piece' },
  { mark: 'MW', member: 'Mesh', item: 'Chain-link mesh 4 mm, 75x75, 1500 high', section: 'Bought-out', kgPerM: 4.5, lengthMm: 8800, qtyPerSet: 1, status: 'As per BOM CPL0000108', remarks: 'BOM 39.6 kg per set' },
];

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export async function runFencingReady65(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { sectionKeyWithMaster, sectionMasterIndex } = await import('@/lib/bom/parse');
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);

  // ---------------------------------------------------------------- read
  const [o] = await q(`SELECT id, po_number, docket_no FROM orders WHERE po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%') ORDER BY id LIMIT 1`, NEW_PO);
  if (!o) throw new Error(`Order "${NEW_PO}" not found – run OZ26826_SPLIT_0912 first.`);
  const orderId = Number(o.id);
  const uploads = await q(`SELECT id, file_name, status FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC`, orderId);
  if (!uploads.length) throw new Error(`${o.po_number} has no BOM.`);
  const latest = uploads[0];
  const rev2 = uploads.find((u) => !String(u.file_name ?? '').startsWith(REV3_PREFIX)) ?? latest;
  const pieceSql = `SELECT id, upload_id, row_no, mark_no, description, section, section_key, length_mm, qty_per_set, sets, total_qty, kg_per_m, raw, supply_hold FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`;
  const pieces = await q(pieceSql, latest.id);
  const rev2Pieces = Number(rev2.id) === Number(latest.id) ? pieces : await q(pieceSql, rev2.id);

  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true, kgPerM: true, label: true, grade: true } });
  const idx = sectionMasterIndex(masterRows);
  const master = new Map(masterRows.map((m) => [m.sectionKey.toUpperCase(), m]));
  const keyOf = (s: string | null) => (s ? sectionKeyWithMaster(s, idx) : null);

  const lines: BomMarkLine[] = pieces
    .filter((p) => String(p.mark_no ?? '').trim())
    .map((p) => {
      const key = (p.section_key as string | null) ?? keyOf(p.section as string | null);
      const std = standardKgm(key, key ? (master.get(key.toUpperCase())?.kgPerM.toNumber() ?? null) : null);
      return { bomPieceId: Number(p.id), mark: String(p.mark_no).trim(), section: (p.section as string | null) ?? null, sectionKey: key, lengthMm: numOrNull(p.length_mm), totalQty: num(p.total_qty), kgPerM: std.kgPerM, boughtOut: isNotFabricated(p.raw) };
    });

  // Pieces of each mark already cut (cutting entries) or in a pending / approved allocation (approved cut-piece
  // allocations are already cutting entries – counted once).
  const cut = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`, orderId);
  const allocs = await q<{ mark: string; pcs: number }>(
    `SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1`,
    orderId,
  );
  const done = new Map<string, number>();
  for (const r of [...cut, ...allocs]) done.set(markKey(r.mark), (done.get(markKey(r.mark)) ?? 0) + Number(r.pcs));
  const already = await q(`SELECT id, mark_no, pcs, active FROM cut_piece_stock WHERE note LIKE '%CPL0000065%' ORDER BY id`);
  const pendingAlloc = await q(`SELECT id, approval_request_id FROM stock_allocations WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`, orderId);

  const plan = planReadyLoad(READY_65, lines, done);
  const sets = (() => {
    const s = [...new Set(pieces.map((p) => num(p.sets)).filter((x) => x > 0))];
    return s.length === 1 ? s[0] : null;
  })();

  // ---------------------------------------------------------------- report
  const stockSheet: Row[] = plan.rows.map((r) => ({
    mark: r.mark, bom_mark: r.bomMark ?? '–', bom_line: r.bomPieceId ?? '–', section: r.section ?? '–', section_key: r.sectionKey ?? '–', length_mm: r.lengthMm ?? '–', bom_length_mm: r.bomLengthMm ?? '–',
    pcs: r.pcs, kg_per_m: r.kgPerM ?? '–', kg: r.kg ?? '–', status: r.status === 'ON_HOLD' ? 'ON HOLD' : r.status === 'NOT_LOADED' ? 'NOT LOADED' : r.status, why: r.why,
  }));
  const allocated = plan.rows.filter((r) => r.status === 'ALLOCATED');
  const payloadLines = allocated.map((r) => ({ mark: r.bomMark ?? r.mark, bomPieceId: r.bomPieceId, section: r.section, lengthMm: r.lengthMm, pcs: r.pcs, kg: r.kg }));
  const reqPcs = allocated.reduce((a, r) => a + r.pcs, 0);
  const reqKg = r3(allocated.reduce((a, r) => a + (r.kg ?? 0), 0));
  const payloadSheet: Row[] = [
    { field: 'type', value: 'STOCK_ALLOCATION (one request, Puja approves – Approvals)' },
    { field: 'order', value: `${o.po_number} (#${orderId})` },
    { field: 'pcs / kg', value: `${reqPcs} pcs / ${reqKg} kg in ${allocated.length} line(s)` },
    { field: 'source', value: READY_SOURCE },
    ...payloadLines.map((l) => ({ field: `line ${l.mark}`, value: `${l.pcs} pcs × ${l.lengthMm} mm ${l.section ?? ''} = ${l.kg ?? '–'} kg (BOM line #${l.bomPieceId})` })),
  ];
  const openSheet: Row[] = plan.open.map((x) => ({ mark: x.mark, bom_line: x.bomPieceId, bom_qty: x.bomQty, cut_or_allocated_before: x.doneBefore, open_before: x.openBefore, allocated_ready: x.allocated, open_after_approval: x.openAfter }));

  const rev2Rows: OrderBomRow[] = rev2Pieces
    .filter((p) => String(p.mark_no ?? '').trim())
    .map((p) => ({ mark: String(p.mark_no).trim(), description: (p.description as string | null) ?? null, section: (p.section as string | null) ?? null, sectionKey: (p.section_key as string | null) ?? keyOf(p.section as string | null), lengthMm: numOrNull(p.length_mm), qtyPerSet: numOrNull(p.qty_per_set), kgPerM: numOrNull(p.kg_per_m) }));
  const diffs = compareBomRows(SATYA_REV1_2, rev2Rows, keyOf);
  const rev2Sets = (() => {
    const s = [...new Set(rev2Pieces.map((p) => num(p.sets)).filter((x) => x > 0))];
    return s.length === 1 ? s[0] : s.join(' / ') || '–';
  })();
  const diffSheet: Row[] = [
    { mark: '–', change: 'CHANGED', field: 'no. of sets', sheet: SATYA_REV1_2_SETS, bom: rev2Sets },
    ...diffs.map((d) => ({ mark: d.mark, change: d.change, field: d.field, sheet: d.sheet, bom: d.bom })),
  ];

  const flags: Row[] = plan.flags.map((f) => ({ mark: f.mark, flag: f.flag }));
  if (String(latest.status) !== 'CORRECT') flags.push({ mark: '–', flag: `Latest BOM upload #${latest.id} (${latest.file_name}) is ${latest.status} – the daily plan / RM indent use the order only after Satya marks it "✓ Correct BOM"; the allocation is kept against its lines` });
  if (Number(rev2.id) !== Number(latest.id)) flags.push({ mark: '–', flag: `Quantities against the latest BOM #${latest.id} (Rev 3 incl. hinge parts); Rev1(2) compared with Rev 2 #${rev2.id}` });
  else flags.push({ mark: 'A1-KIT2, A1-KIT, K1', flag: 'Rev 3 (hinge parts) not on the order yet – these marks are compared / allocated against Rev 2 (not found = not loaded); run HINGE_PARTS_OZ26826 first' });
  if (already.length) flags.push({ mark: '–', flag: `Planning 65 pieces already in stock (cut piece rows ${already.map((a) => `#${a.id}`).join(', ')}) – apply refused` });
  if (pendingAlloc.length) flags.push({ mark: '–', flag: `A stock allocation of this order is already waiting for Puja (request #${pendingAlloc[0].approval_request_id ?? '–'}) – apply refused until it is decided` });
  flags.push({ mark: '–', flag: 'Satya\'s "Assam_DTR_Fencing_BOM_Rev1_27-11-2026 (2).xlsx" ("Correct BOM") is NOT applied – differences listed only (sheet "Rev1(2) vs Rev 2 differences")' });

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${o.po_number} (#${orderId}), ${sets ?? '?'} sets` },
    { item: 'Source', value: READY_SOURCE },
    { item: 'BOM used', value: `upload #${latest.id} ${latest.file_name} (${latest.status}); Rev 2 = #${rev2.id}` },
    { item: 'Stored as', value: `cut_piece_stock (Factory › Stock, mark-wise) tagged ${FINISHED_TAG} / ${HOLD_TAG}; free until Puja approves` },
    { item: 'Allocated (request)', value: `${reqPcs} pcs / ${reqKg} kg in ${allocated.length} line(s) – one STOCK_ALLOCATION request` },
    { item: 'Free', value: `${plan.rows.filter((r) => r.status === 'FREE').reduce((a, r) => a + r.pcs, 0)} pcs` },
    { item: 'On hold', value: `${plan.rows.filter((r) => r.status === 'ON_HOLD').reduce((a, r) => a + r.pcs, 0)} pcs` },
    { item: 'Not loaded', value: plan.rows.filter((r) => r.status === 'NOT_LOADED').map((r) => `${r.mark} ${r.pcs}`).join(', ') || 'none' },
    { item: 'Rev1(2) vs Rev 2', value: `${diffs.length} difference(s) – flag only, nothing changed` },
    { item: 'Not done here', value: 'No indent / PO change; Puja\'s approval books the pieces' },
  ];
  const report: JobReport = { Summary: summary, 'Ready stock to load': stockSheet, 'Request payload': payloadSheet, 'Open qty before → after': openSheet, 'Rev1(2) vs Rev 2 differences': diffSheet, Flags: flags };
  if (!ctx.apply || !user) return report;

  // ---------------------------------------------------------------- apply
  if (already.length) throw new Error('Planning 65 finished parts are already loaded – this job has run (Undo it first).');
  if (pendingAlloc.length) throw new Error(`A stock allocation of ${o.po_number} is already waiting for Puja – decide it first.`);
  const load = plan.rows.filter((r) => r.status === 'ALLOCATED' || r.status === 'FREE' || r.status === 'ON_HOLD');
  if (!load.length) throw new Error('Nothing to load – see Flags.');
  const by = user.name;
  const applied: Row[] = [];
  const allocIds = await prisma.$transaction(
    async (tx) => {
      const ids: number[] = [];
      for (const r of load) {
        const m = r.sectionKey ? master.get(r.sectionKey.toUpperCase()) : undefined;
        const tag = r.status === 'ON_HOLD' ? `${HOLD_TAG} ${r.why.replace(/^ON HOLD – /, '')}` : `${FINISHED_TAG} ${r.status === 'FREE' ? r.why : 'finished part'}`;
        const note = `${tag} | ${READY_SOURCE} | ${FENCING_JOB_TAG}`.slice(0, 500);
        const c = await tx.cutPieceStock.create({
          data: { sectionKey: r.sectionKey!, sectionLabel: m?.label ?? r.section, grade: m?.grade ?? null, lengthMm: r.lengthMm!, pcs: r.pcs, markNo: (r.bomMark ?? r.mark).toUpperCase(), physicalVerificationPending: true, note, createdByName: by },
        });
        await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ mark: r.bomMark, sectionKey: r.sectionKey, lengthMm: r.lengthMm, pcs: r.pcs, kg: r.kg, status: r.status, note }).slice(0, 5000), userId: user.id, userName: by } });
        let allocNote = '–';
        if (r.status === 'ALLOCATED') {
          const a = await tx.stockAllocation.create({
            data: { orderId, sourceKind: 'CUT_PIECE', sourceId: c.id, sectionKey: r.sectionKey!, sourceLengthMm: r.lengthMm!, bars: r.pcs, bomPieceId: r.bomPieceId, markNo: r.bomMark ?? r.mark, cutLengthMm: r.lengthMm!, pcs: r.pcs, kg: r.kg, grade: m?.grade ?? null, physicalVerificationPending: true, createdByName: by },
          });
          await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, source: `finished part #${c.id}`, mark: r.bomMark, pcs: r.pcs, kg: r.kg, job: FENCING_JOB_TAG }), userId: user.id, userName: by } });
          ids.push(a.id);
          allocNote = `allocation #${a.id}`;
        }
        applied.push({ step: 'Stock', mark: r.mark, result: `cut piece #${c.id}: ${r.pcs} pcs × ${r.lengthMm} mm ${r.status} (${allocNote})` });
      }
      return ids;
    },
    { timeout: 60_000 },
  );
  if (allocIds.length) {
    const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
    const au = { id: user.id, name: by, username: 'maintenance', role: 'Admin' } as AuthUser;
    try {
      const req = await createApprovalRequest(
        {
          type: 'STOCK_ALLOCATION',
          orderId,
          reason: `Finished parts of ${READY_SOURCE} to ${o.po_number}: ${payloadLines.map((l) => `${l.mark} ${l.pcs}`).join(', ')} = ${reqPcs} pcs / ${reqKg} kg. On approval they count as done for these marks (daily plan, RM indent "From stock").`.slice(0, 1000),
          payload: { allocationIds: allocIds, pcs: reqPcs, kg: reqKg, job: FENCING_JOB_TAG, source: READY_SOURCE, lines: payloadLines },
        },
        au,
      );
      await prisma.stockAllocation.updateMany({ where: { id: { in: allocIds } }, data: { approvalRequestId: req.id } });
      await prisma.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'REQUESTED', recipient: 'Puja', refId: req.id, message: `Finished parts (planning 65): ${reqPcs} pcs / ${reqKg} kg (${allocIds.length} line(s)) – physical verification pending`, createdByName: by } });
      applied.push({ step: 'Approval request', mark: '–', result: `STOCK_ALLOCATION #${req.id} pending Puja (${allocIds.length} lines)` });
    } catch (e) {
      await prisma.stockAllocation.updateMany({ where: { id: { in: allocIds } }, data: { status: 'WITHDRAWN' } });
      applied.push({ step: 'Approval request', mark: '–', result: `NOT raised: ${(e as Error).message} – allocations withdrawn, pieces stay free` });
    }
  }
  return { ...report, Applied: applied };
}
