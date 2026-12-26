import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { planCardReduction, reducePlanned } from '@/lib/production/stockPlanReduce';

// Puja 25-12-2026 (voice): one-time corrections. Each checks the data first and writes edit_logs.
const WHO = 'Puja Agarwal instruction 25-12-2026 (entered by system)';
const ACTOR = { id: null, name: WHO };
const CUT = ['CROPPING', 'SHEARING'];
const n3 = (n: number) => Math.round(n * 1000) / 1000;
const routeOps = (v: unknown) => (Array.isArray(v) ? (v as { op?: string }[]) : []).map((r) => String(r?.op ?? '')).filter(Boolean);
const log = (tx: Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
  tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: String(oldValue ?? ''), newValue: String(newValue ?? '').slice(0, 4000), userId: null, userName: WHO } });

/** Assam 33 sets: gate rods 7 per set, not 9 ("hamne 7 ke hisab se hi banaya hai"). Plan down to the new need, never below cut. */
export async function gateRod7(): Promise<string[]> {
  const o = await prisma.order.findFirst({ where: { id: 29, poNumber: 'OZ26D08-001' }, select: { id: true } });
  if (!o) return ['order OZ26D08-001 not found'];
  const { applyCardReduction, applyJobLineCut, loadCardOps } = await import('@/modules/production/server/stockPlanReduce');
  return prisma.$transaction(
    async (tx) => {
      const out: string[] = [];
      const up = await tx.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
      const ps = up ? await tx.bomPiece.findMany({ where: { uploadId: up.id, markNo: { contains: 'KIT-3', mode: 'insensitive' }, lengthMm: 1700 } }) : [];
      const hit = ps.filter((p) => /G-?\s*1/i.test(p.markNo ?? ''));
      if (hit.length !== 1) return [`G-1 KIT-3 (1700 mm): ${hit.length} BOM line(s) found – nothing changed (${ps.map((p) => p.markNo).join(', ')})`];
      const p = hit[0];
      const was = Number(p.qtyPerSet ?? 0);
      const need = 7 * 33;
      if (was !== 7) {
        if (was !== 9 || Number(p.sets ?? 33) !== 33) return [`G-1 KIT-3 is ${was} per set × ${p.sets} sets, not 9 × 33 – nothing changed`];
        const unit = p.unitWtKg !== null ? Number(p.unitWtKg) : null;
        const kg = unit === null ? null : n3(unit * need);
        await tx.bomPiece.update({ where: { id: p.id }, data: { qtyPerSet: 7, totalQty: need, ...(kg === null ? {} : { totalWtKg: kg }) } });
        await log(tx, 'bom_pieces', p.id, 'qty_per_set', '9 (total 297)', `7 (total ${need}) – gate rods made 7 per set`);
        await log(tx, 'bom_pieces', p.id, 'total_wt_kg', p.totalWtKg, kg);
        out.push(`BOM ${p.markNo}: 9 -> 7 per set, total 297 -> ${need}, ${p.totalWtKg} -> ${kg} kg`);
      } else out.push(`BOM ${p.markNo}: already 7 per set`);
      const mark = String(p.markNo).trim();
      const jl = await tx.$queryRaw<{ id: number; job_no: string; planned: number; cut: number }[]>(Prisma.sql`
        SELECT l.id, j.job_no, l.pieces_planned AS planned,
               greatest(coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0), coalesce((SELECT sum(e.pieces) FROM production_entries e WHERE e.job_line_id = l.id AND e.operation = ANY(${CUT})), 0))::int AS cut
          FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = ${o.id} AND upper(btrim(l.mark_no)) = upper(${mark}) ORDER BY l.id DESC FOR UPDATE OF l`);
      const [e] = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT coalesce(sum(pieces), 0)::int AS n FROM production_entries WHERE order_id = ${o.id} AND upper(btrim(mark_no)) = upper(${mark}) AND operation = ANY(${CUT})`);
      const cut = Math.max(e?.n ?? 0, jl.reduce((a, l) => a + l.cut, 0));
      const open = Math.max(0, need - cut);
      out.push(`cut so far ${cut} of ${need}${cut > need ? ` – ${cut - need} pcs more than needed, they are stock` : ''}`);
      const jobOpen = jl.reduce((a, l) => a + Math.max(0, l.planned - l.cut), 0);
      const jr = reducePlanned(jl.map((l) => ({ id: l.id, ref: l.job_no, planned: l.planned, floor: l.cut })), Math.max(0, jobOpen - open));
      for (const c of jr.changes) await applyJobLineCut(tx, c, ACTOR, `${c.newPlanned} – 7 per set, not 9 (${mark} −${c.oldPlanned - c.newPlanned})`);
      out.push(`cutting jobs: open ${jobOpen}, needed ${open}; ${jr.changes.map((c) => `${c.ref} ${c.oldPlanned}->${c.newPlanned}`).join(', ') || 'no change'}`);
      const cl = await tx.$queryRaw<{ id: number; card_id: number; card_no: string; planned: number; made: number; process_route: unknown; unit: number | null }[]>(Prisma.sql`
        SELECT l.card_line_id AS id, l.card_id, l.card_no, l.planned_pcs AS planned, l.process_route, l.unit_wt_kg::float AS unit,
               coalesce((SELECT max(x.m) FROM (SELECT sum(e.qty_made) AS m FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY e.operation) x), 0)::int AS made
          FROM production_card_line l WHERE l.order_id = ${o.id} AND upper(btrim(l.mark_no)) = upper(${mark}) AND l.status = 'OPEN' ORDER BY l.card_line_id DESC`);
      const cardOpen = cl.reduce((a, l) => a + Math.max(0, l.planned - l.made), 0);
      const minus = Math.max(0, cardOpen - open);
      const parts: string[] = [];
      if (minus > 0) {
        const red = planCardReduction(cl.map((l) => ({ id: l.id, cardId: l.card_id, cardNo: l.card_no, planned: l.planned, made: l.made, ops: routeOps(l.process_route), unitKg: l.unit })), await loadCardOps([...new Set(cl.map((l) => l.card_id))], tx), minus);
        await applyCardReduction(tx, red, 'BOM 7 per set', mark, ACTOR, parts, (n) => `[BOM 7 PER SET −${n}]`, 'not needed, gate rods are 7 per set');
      }
      out.push(`cards: open ${cardOpen}; ${parts.join(', ') || 'no change'}`);
      out.push('indent already issued and bought for 9 per set: 66 pcs = 22 bars of 5110 mm more than needed, not changed on the indent');
      return out;
    },
    { timeout: 120_000 },
  );
}

/** Sasaram UA25Y-00013: the 16 mm LT / 11 kV stay set drawing CCPL/ES/01 on the stay set marks (not the 33 kV 20 mm one). */
export async function staySet1613(): Promise<string[]> {
  const { ensureLibraryRow, libraryHeaderFor, linkMarks } = await import('@/modules/drawingmap/server/approvedLink');
  const o = await prisma.order.findFirst({ where: { poNumber: 'UA25Y-00013', cancelStatus: null }, select: { id: true } });
  if (!o) return ['order UA25Y-00013 not found'];
  const NO = 'CCPL/ES/01';
  const lib = await prisma.approvedDrawing.findMany({ where: { drawingNo: NO }, select: { id: true, revision: true, status: true, approvalLetterNo: true } });
  const files = await prisma.drawingFile.findMany({ where: { drawingNo: NO, status: 'CURRENT' }, orderBy: { id: 'desc' }, select: { id: true, orderId: true, approvedDrawingId: true, revision: true } });
  const file = files.find((f) => f.orderId === o.id) ?? files[0];
  if (!file) return [`${NO}: no sheet in the app – not linked`];
  const who = { userId: null, userName: WHO };
  const head = await libraryHeaderFor(o.id);
  return prisma.$transaction(async (tx) => {
    const live = lib.find((l) => l.status === 'APPROVED');
    const row = live
      ? { id: live.id, note: 'already in the library' }
      : await ensureLibraryRow(tx, { drawingNo: NO, revision: file.revision || '0', utility: head.utility, state: head.state, itemType: '16 MM HDG STAY SET FOR LT LINE', letterNo: null, letterDate: null, remarks: 'Named as approved drawing in the joint inspection report of 18/19-08-2026' }, who);
    if (file.orderId === o.id && !file.approvedDrawingId) await tx.drawingFile.update({ where: { id: file.id }, data: { approvedDrawingId: row.id } });
    const u = await tx.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
    const all = u ? await tx.bomPiece.findMany({ where: { uploadId: u.id }, select: { markNo: true } }) : [];
    const marks = [...new Set(all.map((p) => String(p.markNo ?? '')).filter((m) => /turn\s*buckle|round for bow|eye\s*rod|hex\s*nut|anchor\s*rod|stay\s*plate|thimble|^washer$/i.test(m.trim())))];
    const m = await linkMarks(tx, o.id, marks, NO, 'UPLOAD', who);
    return [`${NO}: ${row.note}; sheet #${file.id}`, `linked: ${m.linked.join(', ') || 'none'}`, `kept: ${m.kept.join(', ') || 'none'}`, `marks found: ${marks.join(', ')}`];
  });
}

/** CB/167 and CB/168 (50 sets each, Badarpur): dispatch entered from the AD Report gate sheet, IN-OUT rows 2895 / 2896. */
export async function badarpurDispatch(): Promise<string[]> {
  const o = await prisma.order.findFirst({ where: { id: 9, poNumber: 'OZ26826-003' }, select: { id: true } });
  if (!o) return ['order OZ26826-003 not found'];
  const out: string[] = [];
  const day = new Date('2026-11-18T00:00:00Z');
  for (const b of [
    { inv: 'CB/167/2026-27', vehicle: 'WB59C5043', lr: 'RCL/26-27/1741', kanta: 'kanta slip 789 (Kumar Kanta); sent to Hailakandi', row: 2895 },
    { inv: 'CB/168/2026-27', vehicle: 'WB56C5043', lr: 'RCL/26-27/1742', kanta: 'gate sheet has WB56C5043, the other two bills of the day WB59C5043 (same truck?)', row: 2896 },
  ]) {
    const have = await prisma.dispatch.findFirst({ where: { invoiceNo: b.inv }, select: { id: true, orderId: true } });
    if (have) {
      out.push(`${b.inv}: dispatch #${have.id} already there (order ${have.orderId})`);
      continue;
    }
    const sold = await prisma.tlSales.findFirst({ where: { voucherNo: b.inv }, select: { voucherDate: true, qty: true, uom: true } });
    const d = await prisma.dispatch.create({
      data: { orderId: o.id, invoiceNo: b.inv, lrNo: b.lr, transporter: 'RC LOGISTICS', vehicleNo: b.vehicle, dispatchDate: day, createdByName: WHO, remarks: `50 sets GI fencing for DTR. From the gate movement report (AD Report, IN-OUT row ${b.row}); ${b.kanta}. Weight not written there.` },
    });
    await prisma.editLog.create({ data: { tableName: 'dispatches', recordId: d.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId: o.id, ...b, sets: 50 }), userId: null, userName: WHO } });
    out.push(`${b.inv}: dispatch #${d.id}, 18-11-2026, ${b.vehicle}, LR ${b.lr}, 50 sets (Tally: ${sold ? `${sold.voucherDate.toISOString().slice(0, 10)} ${sold.qty} ${sold.uom}` : 'voucher not found'})`);
  }
  return out;
}

/** Stock origin again: every line with an order. */
export async function originAll(): Promise<string[]> {
  const m = await import('@/modules/stores/server/stockOrigin');
  const rows = await m.computeStockOrigins();
  await m.saveStockOrigins(rows, 'once 25-12-2026 (no stock without an order)');
  const act = rows.filter((r) => r.active && r.pcs > 0);
  const left = act.filter((r) => r.basis === 'NOT_TRACED');
  return [`${act.length} active stock lines, without an order: ${left.length}`, left.map((r) => `${r.section}: ${r.how}`).join('; ').slice(0, 900), `assumed: ${act.filter((r) => r.basis === 'PURCHASE_ASSUMED').length}`];
}

/** Rule 311 figures as the order pages show them. */
export async function oldMaterialReport(): Promise<string[]> {
  const { oldMaterialFresh } = await import('@/modules/finance/server/oldMaterial');
  const { worksOrderNo } = await import('@/lib/orders/worksOrder');
  const r = await oldMaterialFresh();
  const by = new Map<string, { n: number; kg: number; none: number }>();
  for (const m of r.moves) {
    const k = `${m.fromOrderId ? worksOrderNo(m.fromOrderId) : 'not traced'} -> ${worksOrderNo(m.toOrderId)}`;
    const x = by.get(k) ?? { n: 0, kg: 0, none: 0 };
    x.n++;
    if (m.kg === null) x.none++;
    else x.kg += m.kg;
    by.set(k, x);
  }
  const why = new Map<string, number>();
  for (const s of r.skipped) why.set(s.why, (why.get(s.why) ?? 0) + 1);
  const rate = await prisma.$queryRaw<{ value: number; d: string }[]>(Prisma.sql`SELECT value::float AS value, to_char(effective_from, 'DD-MM-YYYY') AS d FROM cost_rates WHERE kind = 'SCRAP_RATE' ORDER BY effective_from DESC LIMIT 1`).catch(() => []);
  return [`from ${r.from}: ${r.moves.length} move(s); left out ${[...why].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`, `scrap rate ${rate[0] ? `Rs ${rate[0].value}/kg from ${rate[0].d}` : 'not set'}`, ...[...by].sort((a, b) => b[1].kg - a[1].kg).slice(0, 30).map(([k, x]) => `${k}: ${x.n}, ${n3(x.kg)} kg${x.none ? ` (${x.none} without weight)` : ''}`)];
}

/** BOM Register lines "not checked" against the approved drawing: compared now by the app (rules only, no AI). */
export async function registerCheck(): Promise<string[]> {
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { markKey } = await import('@/lib/factory/readyParts');
  const rows = await prisma.$queryRaw<{ order_id: number; mark: string; section: string | null; length_mm: number | null; qty: number | null; po: string | null }[]>(Prisma.sql`
    SELECT r.order_id, r.mark, r.section, r.length_mm::float AS length_mm, r.qty_per_set::float AS qty, o.po_number AS po
      FROM bom_register_rows r LEFT JOIN orders o ON o.id = r.order_id WHERE r.check_vs_approved ~* 'not checked' ORDER BY r.order_id, r.sheet_row_no`);
  const res = { same: 0, differ: [] as string[], noDrawing: new Map<string, number>(), noLine: 0, blank: 0 };
  for (const orderId of new Set(rows.map((r) => r.order_id))) {
    const m = await loadMapping(orderId, { sync: false }).catch(() => null);
    for (const r of rows.filter((x) => x.order_id === orderId)) {
      const hits = (m?.rows ?? []).filter((x) => markKey(x.markNo) === markKey(r.mark));
      const a = hits.find((x) => x.lengthMm === r.length_mm) ?? hits[0];
      if (!a) {
        res.noLine++;
        continue;
      }
      if (!a.approved) {
        const k = `${r.po}: ${a.approvedNo ? `${a.approvedNo} (${a.approvedMiss ?? 'mark not read on the sheet'})` : 'no drawing no.'}`;
        res.noDrawing.set(k, (res.noDrawing.get(k) ?? 0) + 1);
        continue;
      }
      const d: string[] = [];
      if (a.approved.lengthMm !== null && a.lengthMm !== null && a.approved.lengthMm !== a.lengthMm) d.push(`length ${a.lengthMm} / drawing ${a.approved.lengthMm}`);
      if (a.approved.qtyPerSet !== null && a.qtyPerSet !== null && Math.abs(a.approved.qtyPerSet - a.qtyPerSet) > 0.001) d.push(`qty ${a.qtyPerSet} / drawing ${a.approved.qtyPerSet}`);
      if (a.approved.lengthMm === null && a.approved.qtyPerSet === null) res.blank++;
      else if (d.length) res.differ.push(`${r.po} ${r.mark} ${d.join(', ')}`);
      else res.same++;
    }
  }
  return [
    `${rows.length} line(s) not checked; as per approved drawing ${res.same}, different ${res.differ.length}, drawing lines not readable ${[...res.noDrawing.values()].reduce((x, y) => x + y, 0)}, not in the app BOM ${res.noLine}, drawing has the mark but no length / qty ${res.blank}`,
    ...res.differ.slice(0, 25),
    `no drawing side: ${[...res.noDrawing].sort((x, y) => y[1] - x[1]).slice(0, 20).map(([k, n]) => `${k} x${n}`).join('; ') || 'none'}`,
  ];
}

/** The total weight of the gate rod line did not follow the qty (no unit weight on the line). */
export async function gateRodWeight(): Promise<string[]> {
  const up = await prisma.bomUpload.findFirst({ where: { orderId: 29 }, orderBy: { id: 'desc' }, select: { id: true } });
  const p = up ? await prisma.bomPiece.findFirst({ where: { uploadId: up.id, markNo: { equals: 'G-1 KIT-3', mode: 'insensitive' }, lengthMm: 1700 } }) : null;
  if (!p || Number(p.qtyPerSet) !== 7 || Number(p.totalQty) !== 231) return ['G-1 KIT-3 is not 7 per set / 231 – nothing changed'];
  if (Number(p.totalWtKg) !== 570.537) return [`weight is ${p.totalWtKg} kg – nothing changed`];
  const kg = n3((570.537 * 231) / 297);
  await prisma.$transaction(async (tx) => {
    await tx.bomPiece.update({ where: { id: p.id }, data: { totalWtKg: kg } });
    await log(tx, 'bom_pieces', p.id, 'total_wt_kg', p.totalWtKg, `${kg} – 231 pcs, 7 per set`);
  });
  return [`G-1 KIT-3 total weight 570.537 -> ${kg} kg`];
}

/** Stock lines no record explains: what they are, for a person to name the order. */
export async function originLeft(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: number; section: string; length_mm: number; qty: number; note: string | null; d: string }[]>(Prisma.sql`
    SELECT r.id, r.section, r.length_mm, r.qty, r.note, to_char(r.created_at, 'DD-MM-YYYY') AS d FROM stock_origin s JOIN rm_store_stock r ON r.id = s.source_id
     WHERE s.source_kind = 'STORE' AND s.basis = 'NOT_TRACED' AND r.qty > 0 ORDER BY r.section`);
  return rows.map((r) => `#${r.id} ${r.section} ${r.length_mm} mm x ${r.qty}, in stock from ${r.d}${r.note ? `, ${r.note.slice(0, 120)}` : ''}`);
}
