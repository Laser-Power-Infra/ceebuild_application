// Bihar Sasaram (PO UA26Y-00011, SBPDCL RDSS Sasaram, order #162) – material already made, galvanised and lying ready at
// the works for inspection (Puja 20-12-2026: "whatever is there on the order already exists in stock and is just lying
// ready at the works ready for inspection, so create that in stock too").
//  - Source of the pieces: the order's galvanising IN challans (galv_challan_lines / galv_challan_items, direction IN –
//    the 16-11-2026 backfill), mark-wise. Nothing is invented: a mark without an IN line is not loaded.
//  - Storage: cut_piece_stock (mark-level piece stock), note tagged [GALVANISED] [FINISHED] "ready for inspection"
//    (same mark only, never re-cut); kg = standard section kg/m × BOM length × pcs (planReadyLoad).
//  - Allocation: stock_allocations (CUT_PIECE) to order #162 against its BOM lines, one STOCK_ALLOCATION request that is
//    approved at once by the rule (Puja 20-12-2026: start from stock needs no approval, no WhatsApp check). The approve
//    path books the "from stock" entry per mark, so the marks count as made.
//  - Pieces above the open BOM qty = loaded FREE (flagged), never over-allocated. Sale items (danger board clamps) and
//    marks not on the BOM are not loaded.
import type { AuthUser } from '@/lib/auth/server';
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import { FINISHED_TAG, GALV_TAG, markKey, planReadyLoad, type BomMarkLine, type ReadyItem } from '@/lib/factory/readyParts';
import { standardKgm } from '@/lib/bom/revisionAdd';

export const SASARAM_JOB_TAG = 'SASARAM_READY_2012';
const PO = 'UA26Y-00011';
export const SASARAM_SOURCE = 'Galvanised, ready at works for inspection – galvanising IN challan(s) of PO UA26Y-00011 (Puja 20-12-2026)';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export async function runSasaramReady2012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { sectionKeyWithMaster, sectionMasterIndex } = await import('@/lib/bom/parse');
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);

  // ---------------------------------------------------------------- read
  const orderInput = numOrNull(ctx.input?.order);
  const [o] = orderInput
    ? await q(`SELECT id, po_number FROM orders WHERE id = $1`, orderInput)
    : await q(`SELECT id, po_number FROM orders WHERE upper(regexp_replace(po_number, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace($1, '[^A-Za-z0-9]', '', 'g')) AND coalesce(cancel_status, '') = '' ORDER BY id DESC LIMIT 1`, PO);
  if (!o) throw new Error(`Order ${PO} not found (give order=<id> in the box).`);
  const orderId = Number(o.id);
  const uploads = await q(`SELECT id, file_name, status FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC`, orderId);
  if (!uploads.length) throw new Error(`${o.po_number} has no BOM.`);
  const latest = uploads[0];
  const pieces = await q(`SELECT id, mark_no, section, section_key, length_mm, total_qty, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, latest.id);

  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, label: true, grade: true } });
  const idx = sectionMasterIndex(masterRows as never);
  const master = new Map(masterRows.map((m) => [m.sectionKey.toUpperCase(), m]));
  const keyOf = (s: string | null) => (s ? sectionKeyWithMaster(s, idx) : null);
  const lines: BomMarkLine[] = pieces
    .filter((p) => String(p.mark_no ?? '').trim())
    .map((p) => {
      const key = (p.section_key as string | null) ?? keyOf(p.section as string | null);
      const std = standardKgm(key, key ? (master.get(key.toUpperCase())?.kgPerM.toNumber() ?? null) : null);
      return { bomPieceId: Number(p.id), mark: String(p.mark_no).trim(), section: (p.section as string | null) ?? null, sectionKey: key, lengthMm: numOrNull(p.length_mm), totalQty: num(p.total_qty), kgPerM: std.kgPerM, boughtOut: isNotFabricated(p.raw) };
    });

  // Galvanised pieces back (IN), mark-wise: challan lines, else challan items.
  const inLines = await q<{ mark: string; pcs: number; challans: string }>(
    `SELECT upper(btrim(l.mark_no)) AS mark, sum(l.pieces)::int AS pcs, string_agg(DISTINCT c.challan_no, ', ') AS challans
       FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
      WHERE c.order_id = $1 AND upper(c.direction) = 'IN' AND coalesce(l.pieces, 0) > 0 GROUP BY 1`,
    orderId,
  );
  const inItems = inLines.length
    ? []
    : await q<{ mark: string; pcs: number; challans: string }>(
        `SELECT upper(btrim(i.mark_no)) AS mark, sum(i.pieces)::int AS pcs, string_agg(DISTINCT i.challan_id::text, ', ') AS challans
           FROM galv_challan_items i WHERE i.order_id = $1 AND upper(i.direction) = 'IN' AND coalesce(i.mark_no, '') <> '' AND i.pieces > 0 GROUP BY 1`,
        orderId,
      );
  const galvIn = inLines.length ? inLines : inItems;

  // Already dispatched / cut / allocated (counted once).
  const disp = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id WHERE d.order_id = $1 GROUP BY 1`, orderId).catch(() => [] as { mark: string; pcs: number }[]);
  const cut = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`, orderId);
  const allocs = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1`, orderId);
  const done = new Map<string, number>();
  for (const r of [...cut, ...allocs]) done.set(markKey(r.mark), (done.get(markKey(r.mark)) ?? 0) + Number(r.pcs));
  const dispatched = new Map(disp.map((d) => [markKey(d.mark), Number(d.pcs)]));
  const already = await q(`SELECT id, mark_no, pcs FROM cut_piece_stock WHERE note LIKE $1 ORDER BY id`, `%${SASARAM_JOB_TAG}%`);
  const pendingAlloc = await q(`SELECT id, approval_request_id FROM stock_allocations WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`, orderId);

  // Lying at works = galvanised IN − dispatched.
  const items: ReadyItem[] = galvIn.map((g) => {
    const left = Math.max(0, Number(g.pcs) - (dispatched.get(markKey(g.mark)) ?? 0));
    return { mark: g.mark, pcs: left };
  });
  const plan = planReadyLoad(items, lines.filter((l) => !l.boughtOut), done);

  // ---------------------------------------------------------------- report
  const stockSheet: Row[] = plan.rows.map((r) => ({
    mark: r.mark, bom_mark: r.bomMark ?? '–', bom_line: r.bomPieceId ?? '–', section: r.section ?? '–', length_mm: r.lengthMm ?? '–', pcs: r.pcs, kg_per_m: r.kgPerM ?? '–', kg: r.kg ?? '–',
    galv_in: galvIn.find((g) => markKey(g.mark) === markKey(r.mark))?.pcs ?? '–', dispatched: dispatched.get(markKey(r.mark)) ?? 0, status: r.status, why: r.why,
  }));
  const allocated = plan.rows.filter((r) => r.status === 'ALLOCATED');
  const reqPcs = allocated.reduce((a, r) => a + r.pcs, 0);
  const reqKg = r3(allocated.reduce((a, r) => a + (r.kg ?? 0), 0));
  const bomNotIn = lines.filter((l) => !l.boughtOut && !galvIn.some((g) => markKey(g.mark) === markKey(l.mark))).map((l) => ({ mark: l.mark, bom_qty: l.totalQty, note: 'No galvanising IN for this mark – not loaded (not at works as per the records)' }));
  const flags: Row[] = plan.flags.map((f) => ({ mark: f.mark, flag: f.flag }));
  if (!galvIn.length) flags.push({ mark: '–', flag: 'No galvanising IN challan lines on this order – nothing to load' });
  if (String(latest.status) !== 'CORRECT') flags.push({ mark: '–', flag: `BOM upload #${latest.id} (${latest.file_name}) is ${latest.status} – allocation kept against its lines` });
  if (already.length) flags.push({ mark: '–', flag: `Already loaded by this job (cut piece rows ${already.map((a) => `#${a.id}`).join(', ')}) – apply refused` });
  if (pendingAlloc.length) flags.push({ mark: '–', flag: `A stock allocation of this order is pending (request #${pendingAlloc[0].approval_request_id ?? '–'}) – apply refused until it is decided` });

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${o.po_number} (#${orderId})` },
    { item: 'Source', value: `${SASARAM_SOURCE}; IN challans: ${[...new Set(galvIn.map((g) => g.challans))].join(', ') || '–'}` },
    { item: 'BOM used', value: `upload #${latest.id} ${latest.file_name} (${latest.status})` },
    { item: 'Stored as', value: `cut_piece_stock tagged ${GALV_TAG} ${FINISHED_TAG} – ready for inspection` },
    { item: 'Allocated to the order', value: `${reqPcs} pcs / ${reqKg} kg in ${allocated.length} line(s) – approved by the rule (no approval, no WhatsApp)` },
    { item: 'Free (above BOM open qty)', value: `${plan.rows.filter((r) => r.status === 'FREE').reduce((a, r) => a + r.pcs, 0)} pcs` },
    { item: 'Not loaded', value: plan.rows.filter((r) => r.status === 'NOT_LOADED').map((r) => `${r.mark} ${r.pcs}`).join(', ') || 'none' },
  ];
  const report: JobReport = { Summary: summary, 'Ready stock to load': stockSheet, 'BOM marks not at works': bomNotIn, Flags: flags };
  if (!ctx.apply || !user) return report;

  // ---------------------------------------------------------------- apply
  if (already.length) throw new Error('Already loaded by this job (Undo it first).');
  if (pendingAlloc.length) throw new Error(`A stock allocation of ${o.po_number} is pending – decide it first.`);
  const load = plan.rows.filter((r) => (r.status === 'ALLOCATED' || r.status === 'FREE') && r.sectionKey && r.lengthMm);
  if (!load.length) throw new Error('Nothing to load – see Flags.');
  const by = user.name;
  const applied: Row[] = [];
  const allocIds = await prisma.$transaction(
    async (tx) => {
      const ids: number[] = [];
      for (const r of load) {
        const m = master.get(r.sectionKey!.toUpperCase());
        const note = `${GALV_TAG} ${FINISHED_TAG} ready for inspection${r.status === 'FREE' ? ` – ${r.why}` : ''} | ${SASARAM_SOURCE} | ${SASARAM_JOB_TAG}`.slice(0, 500);
        const c = await tx.cutPieceStock.create({ data: { sectionKey: r.sectionKey!, sectionLabel: m?.label ?? r.section, grade: m?.grade ?? null, lengthMm: r.lengthMm!, pcs: r.pcs, markNo: (r.bomMark ?? r.mark).toUpperCase(), physicalVerificationPending: true, note, createdByName: by } });
        await tx.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ mark: r.bomMark, sectionKey: r.sectionKey, lengthMm: r.lengthMm, pcs: r.pcs, kg: r.kg, status: r.status, note }).slice(0, 5000), userId: user.id, userName: by } });
        if (r.status === 'ALLOCATED') {
          const a = await tx.stockAllocation.create({ data: { orderId, sourceKind: 'CUT_PIECE', sourceId: c.id, sectionKey: r.sectionKey!, sourceLengthMm: r.lengthMm!, bars: r.pcs, bomPieceId: r.bomPieceId, markNo: r.bomMark ?? r.mark, cutLengthMm: r.lengthMm!, pcs: r.pcs, kg: r.kg, grade: m?.grade ?? null, physicalVerificationPending: true, createdByName: by } });
          await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, source: `galvanised ready part #${c.id}`, mark: r.bomMark, pcs: r.pcs, kg: r.kg, job: SASARAM_JOB_TAG }), userId: user.id, userName: by } });
          ids.push(a.id);
        }
        applied.push({ step: 'Stock', mark: r.mark, result: `cut piece #${c.id}: ${r.pcs} pcs × ${r.lengthMm} mm ${r.status}` });
      }
      return ids;
    },
    { timeout: 60_000 },
  );
  if (allocIds.length) {
    const { createApprovalRequest, decideApprovalRequest } = await import('@/modules/approvalRequests/server');
    const { AUTO_RULE_USER } = await import('@/modules/satya/server/stockAssignAuto');
    const au = { id: user.id, name: by, username: 'maintenance', role: 'Admin' } as AuthUser;
    const req = await createApprovalRequest(
      { type: 'STOCK_ALLOCATION', orderId, reason: `Galvanised parts ready at works for inspection → ${o.po_number}: ${reqPcs} pcs / ${reqKg} kg (${allocIds.length} mark lines).`.slice(0, 1000), payload: { allocationIds: allocIds, pcs: reqPcs, kg: reqKg, job: SASARAM_JOB_TAG, source: SASARAM_SOURCE } },
      au,
    );
    await prisma.stockAllocation.updateMany({ where: { id: { in: allocIds } }, data: { approvalRequestId: req.id } });
    try {
      await decideApprovalRequest(req.id, true, 'Rule (Puja 20-12-2026): ready stock goes to the order without approval', AUTO_RULE_USER);
      applied.push({ step: 'Allocation', mark: '–', result: `request #${req.id} approved by the rule – ${reqPcs} pcs booked as made for ${o.po_number}` });
    } catch (e) {
      applied.push({ step: 'Allocation', mark: '–', result: `request #${req.id} stays PENDING: ${(e as Error).message}` });
    }
  }
  return { ...report, Applied: applied };
}
