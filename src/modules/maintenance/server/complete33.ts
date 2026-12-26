import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { isNotFabricated } from '@/lib/bom/checks';
import { OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { cutStep } from '@/lib/planning/jobSteps';
import { BACKFILL_NO_PREFIX, BACKFILL_PREFIX } from '@/lib/inspection/inspectionBackfill';
import { qcGaps, type MadeRow } from '@/lib/qa/stageQcStatement';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Puja 25-12-2026 (voice): "ye 100% 33 set ban chuke hain, sare stage complete, inspection ka offer ja chuka hai"; material
// that went for GI had passed the internal checks, enter those too, in Abhijit's name. Quantities come from the gate sheet /
// BOM; what is not known (date, machine, kg, readings) is left out and said so on the row.
const BY = { id: 0, username: 'system', name: 'Puja Agarwal statement 25-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
export const INSPECTOR = 'Abhijit';
export const CHECK_NOTE = 'Internal check OK – Puja Agarwal 25-12-2026: material went for galvanising only after the check. Entered by the system in Abhijit\'s name on her statement; no reading was recorded, Abhijit to confirm.';
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** Two galvanising OUT challans in the AD Report gate sheet (IN-OUT rows 2942, 2944) that were never entered in the app. */
const GATE_OUTS = [
  { challan: 'CB/CHALLAN/26-27/265', vendor: 'SOLITARE METALLIC COMPANY', date: '2026-12-17', kg: 630, row: 2942, lines: [{ markNo: 'B2', pieces: 92 }] },
  { challan: 'CB/CHALLAN/26-27/267', vendor: 'DC Power Products Private Limited', date: '2026-12-18', kg: 380, row: 2944, lines: [{ markNo: 'G-1 KIT-3', pieces: 70 }, { markNo: 'G-1', pieces: 30 }, { markNo: 'G-1 KIT-2', pieces: 20 }] },
];

export async function gateOuts33(): Promise<string[]> {
  const o = await prisma.order.findFirst({ where: { id: 29, poNumber: 'OZ26D08-001' }, select: { id: true } });
  if (!o) return ['order OZ26D08-001 not found'];
  const { addRegisterEntry } = await import('@/modules/registers/server/mutations');
  const out: string[] = [];
  for (const g of GATE_OUTS) {
    const had = await prisma.galvChallan.findFirst({ where: { direction: 'OUT', OR: [{ challanNo: g.challan }, { orderId: o.id, lines: { some: { markNo: { in: g.lines.map((l) => l.markNo), mode: 'insensitive' } } } }] }, select: { challanNo: true } });
    if (had) {
      out.push(`${g.challan}: already in the app as ${had.challanNo}`);
      continue;
    }
    const v = await prisma.partyMaster.findMany({ where: { name: { equals: g.vendor, mode: 'insensitive' }, active: true }, select: { id: true } });
    if (v.length !== 1) {
      out.push(`${g.challan}: ${g.vendor} found ${v.length} times – not entered`);
      continue;
    }
    const r = await addRegisterEntry('galv', o.id, { direction: 'OUT', challanNo: g.challan, date: g.date, vendorId: v[0].id, blackWtKg: g.kg, remarks: `From the gate movement report (AD Report, IN-OUT row ${g.row}): ${g.kg} kg`, lines: g.lines }, BY).catch((e: unknown) => ({ id: 0, warning: msg(e) }));
    out.push(r.id ? `${g.challan} ${g.date} ${g.vendor}: ${g.lines.map((l) => `${l.markNo} ${l.pieces}`).join(', ')}, ${g.kg} kg entered` : `${g.challan}: NOT entered – ${r.warning}`);
  }
  return out;
}

async function bomOf(orderId: number) {
  const u = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  return u ? prisma.bomPiece.findMany({ where: { uploadId: u.id, scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' }, select: { markNo: true, sectionKey: true, lengthMm: true, totalQty: true, raw: true, supplyHold: true } }) : [];
}

/** 33 sets: every stage and galvanising up to the BOM qty. */
export async function complete33(): Promise<string[]> {
  const o = await prisma.order.findFirst({ where: { id: 29, poNumber: 'OZ26D08-001' }, select: { id: true } });
  if (!o) return ['order OZ26D08-001 not found'];
  const out: string[] = [];
  const pend = await prisma.approvalRequest.findMany({ where: { orderId: o.id, type: 'STOCK_ALLOCATION', status: 'PENDING' }, select: { id: true } });
  // Approvals go one at a time via Arpan (rule 320): a waiting stock request is only named here, never decided.
  if (pend.length) out.push(`stock requests still waiting for approval: ${pend.map((p) => `#${p.id}`).join(', ')}`);
  const fab = (await bomOf(o.id)).filter((p) => p.markNo?.trim() && !p.supplyHold && !isNotFabricated(p.raw) && Number(p.totalQty) > 0);
  const marks: Record<string, number> = {};
  for (const p of fab) marks[up(p.markNo)] = (marks[up(p.markNo)] ?? 0) + Math.round(Number(p.totalQty));
  const { runInspectionBackfill } = await import('./jobInspectionBackfill');
  const input = { po: 'OZ26D08-001', ready: true, date: '2026-12-25', note: 'Inspection offered; Puja 25-12-2026: all 33 sets made, every stage complete', lines: [{ line: 1, item: 'Goat Proof Security GI Fencing for DTR', uom: 'SET', qty: 33, make: 'FAB', marks }] };
  const rep = await runInspectionBackfill({ apply: true, user: { id: 0, name: 'system:maint#251225 (Puja Agarwal statement 25-12-2026)' }, files: {}, inputText: JSON.stringify(input), input });
  for (const l of rep.Lines ?? []) out.push(`${String(l['Terminal result'] ?? '').slice(0, 900)}`);
  const added = (rep.Trail ?? []).filter((t) => Number(t.Added) > 0);
  out.push(`added: ${added.map((t) => `${t.Mark} ${String(t.Step).replace('Production – ', '')} ${t.Added}`).join(', ').slice(0, 1800) || 'nothing'}`);
  return out;
}

/** Pieces sent for galvanising without a production entry, all live orders: entered up to the pieces sent. */
export async function giWithoutProduction(): Promise<string[]> {
  const sent = await prisma.$queryRaw<{ order_id: number; po: string; mark: string; pcs: number; d: Date; ch: string }[]>(Prisma.sql`
    SELECT c.order_id, o.po_number AS po, upper(btrim(l.mark_no)) AS mark, sum(l.pieces)::int AS pcs, max(c.challan_date) AS d, string_agg(DISTINCT c.challan_no, ', ') AS ch
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id JOIN orders o ON o.id = c.order_id
     WHERE c.direction = 'OUT' AND o.cancel_status IS NULL AND c.challan_no NOT LIKE ${`${BACKFILL_NO_PREFIX}%`} GROUP BY 1, 2, 3 ORDER BY 1, 3`);
  const { markRoutesFor } = await import('@/modules/production/server/markRoutes');
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, operation: true } });
  const added: string[] = [];
  const left: string[] = [];
  let ok = 0;
  for (const orderId of new Set(sent.map((s) => s.order_id))) {
    const bom = await bomOf(orderId);
    const routes = await markRoutesFor(orderId);
    const done = await prisma.$queryRaw<{ mark: string; op: string; pcs: number }[]>(Prisma.sql`SELECT upper(btrim(mark_no)) AS mark, operation AS op, sum(pieces)::int AS pcs FROM production_entries WHERE order_id = ${orderId} GROUP BY 1, 2`);
    for (const s of sent.filter((x) => x.order_id === orderId)) {
      const b = bom.find((x) => up(x.markNo) === s.mark);
      const ops: Operation[] = routes.get(s.mark)?.ops ?? (b ? [cutStep(b.sectionKey ?? '').op as Operation] : []);
      const cutDone = Math.max(0, ...done.filter((d) => d.mark === s.mark && (d.op === 'CROPPING' || d.op === 'SHEARING')).map((d) => d.pcs));
      const gaps = ops.map((op) => ({ op, pcs: s.pcs - (op === 'CROPPING' || op === 'SHEARING' ? cutDone : (done.find((d) => d.mark === s.mark && d.op === op)?.pcs ?? 0)) })).filter((g) => g.pcs > 0);
      if (b && !gaps.length) {
        ok++;
        continue;
      }
      const why = !b ? 'mark not on the BOM' : isNotFabricated(b.raw) ? 'not made here' : /^O2\d{2}Y/i.test(s.po) ? 'direct dispatch order' : s.pcs > Number(b.totalQty) ? `sent ${s.pcs}, BOM ${b.totalQty}` : null;
      if (why) {
        left.push(`${worksOrderNo(orderId)} ${s.po} ${s.mark} ${s.pcs} pcs (${s.ch}): ${why}`);
        continue;
      }
      for (const g of gaps) {
        const m = machines.find((x) => x.operation === g.op);
        if (!m) {
          left.push(`${s.po} ${s.mark} ${g.op}: no active machine`);
          continue;
        }
        const e = await prisma.productionEntry.create({ data: { orderId, entryDate: s.d, shift: 'A', machineId: m.id, operation: g.op, markNo: s.mark, pieces: g.pcs, labourBy: 'LEGACY', remarks: `${BACKFILL_PREFIX} not raised yet: made before it went for galvanising (${s.ch}); actual date / machine not known – no labour cost, no scrap booked`, createdById: null, createdByName: BY.name, sectionKey: null, lengthMm: b!.lengthMm, autoMapped: true } });
        await prisma.editLog.create({ data: { tableName: 'production_entries', recordId: e.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${s.po} ${s.mark} ${g.op} ${g.pcs} – went for GI on ${s.ch}, not entered before`, userId: null, userName: BY.name } });
        added.push(`${s.po} ${s.mark} ${g.op.toLowerCase()} ${g.pcs}`);
      }
    }
  }
  return [`marks sent for GI: ${sent.length}; production complete ${ok}; entries added ${added.length}; left for a person ${left.length}`, `added: ${added.join(', ').slice(0, 1500) || 'none'}`, `left: ${left.join('; ').slice(0, 2000) || 'none'}`];
}

/** Internal stage checks of everything that went for galvanising, in Abhijit's name on Puja's statement. No readings. */
export async function checksAbhijit(): Promise<string[]> {
  const made = await prisma.$queryRaw<MadeRow[]>`SELECT order_id AS "orderId", upper(btrim(mark_no)) AS "markNo", operation, sum(pieces)::int AS pieces, max(entry_date) AS "lastDate"
    FROM production_entries WHERE pieces > 0 AND btrim(coalesce(mark_no, '')) <> '' GROUP BY 1, 2, 3`;
  const acc = await prisma.$queryRaw<{ orderId: number; markNo: string; stage: string; accepted: number }[]>`SELECT order_id AS "orderId", upper(btrim(coalesce(mark_no, ''))) AS "markNo", upper(btrim(stage)) AS stage, sum(pieces_accepted)::int AS accepted FROM stage_inspections GROUP BY 1, 2, 3`;
  const sent = new Map((await prisma.$queryRaw<{ k: string; n: number }[]>`SELECT c.order_id || '|' || upper(btrim(l.mark_no)) AS k, sum(l.pieces)::int AS n FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.direction = 'OUT' GROUP BY 1`).map((r) => [r.k, r.n]));
  const accBy = new Map(acc.map((a) => [`${a.orderId}|${a.markNo}|${a.stage}`, a.accepted]));
  // Only the pieces that went for galvanising, less what was accepted already.
  const gaps = qcGaps(made, acc, (op) => OPERATION_LABELS[op as Operation] ?? op)
    .map((g) => ({ ...g, pieces: Math.min(g.pieces, Math.max(0, (sent.get(`${g.orderId}|${g.markNo}`) ?? 0) - (accBy.get(`${g.orderId}|${g.markNo}|${g.stage.toUpperCase()}`) ?? 0))) }))
    .filter((g) => g.pieces > 0);
  const rows = gaps.length
    ? await prisma.stageInspection.createManyAndReturn({ data: gaps.map((g) => ({ orderId: g.orderId, inspectionDate: g.lastDate, stage: g.stage, markNo: g.markNo, piecesOffered: g.pieces, piecesAccepted: g.pieces, piecesRejected: 0, inspector: INSPECTOR, remarks: CHECK_NOTE, createdById: null, createdByName: BY.name })), select: { id: true, orderId: true, markNo: true, stage: true, piecesAccepted: true } })
    : [];
  await prisma.editLog.createMany({ data: rows.map((r) => ({ tableName: 'stage_inspections', recordId: r.id, fieldName: 'created', oldValue: null, newValue: `order ${r.orderId} · ${r.markNo} · ${r.stage} · accepted ${r.piecesAccepted} – ${CHECK_NOTE}`, userId: null, userName: BY.name })) });
  // The checks written for the 33 sets today were on the statement without a checker's name.
  const mine = await prisma.stageInspection.findMany({ where: { orderId: 29, inspector: 'Puja Agarwal (statement)' }, select: { id: true } });
  await prisma.stageInspection.updateMany({ where: { id: { in: mine.map((x) => x.id) } }, data: { inspector: INSPECTOR, remarks: CHECK_NOTE } });
  await prisma.editLog.createMany({ data: mine.map((x) => ({ tableName: 'stage_inspections', recordId: x.id, fieldName: 'inspector', oldValue: 'Puja Agarwal (statement)', newValue: `${INSPECTOR} – ${CHECK_NOTE}`, userId: null, userName: BY.name })) });
  // Tests and papers of the 33 sets that have no record: listed, never made up.
  const { orderQaFlags } = await import('@/modules/qa/server/service');
  const f = await orderQaFlags(prisma, 29).catch(() => null);
  const { getOrderInspection } = await import('@/modules/inspection/server/calls');
  const v = await getOrderInspection(29).catch(() => null);
  return [
    `checks added ${rows.length} (${rows.reduce((t, r) => t + r.piecesAccepted, 0)} pcs, ${new Set(rows.map((r) => r.orderId)).size} orders); 33 sets: ${mine.length} checks now in ${INSPECTOR}'s name`,
    `33 sets ready: ${v ? v.marks.map((m) => `${m.markNo} ${m.ready}/${m.bomQty}`).join(', ').slice(0, 900) : 'not read'}`,
    `test papers without a record (33 sets): ${f ? f.flags.map((x) => `${x.label}${x.lotLabel ? ` – ${x.lotLabel}` : ''}`).join('; ').slice(0, 1200) || 'none' : 'not read'}`,
  ];
}

/** Sasaram, inspection 28-12-2026: details as in SBPDCL letter no. 1616 dated 23-12-2026; the pipe earth order is on the same report. */
export async function sasaramReport(): Promise<string[]> {
  const { reportDetails, saveReportDetails } = await import('@/modules/inspection/server/reportDetails');
  const os = await prisma.order.findMany({ where: { id: { in: [162, 17] } }, select: { id: true, poNumber: true } });
  if (os.find((o) => o.id === 162)?.poNumber !== 'UA26Y-00011' || os.find((o) => o.id === 17)?.poNumber !== 'UA25Y-00013') return [`skipped: orders are ${os.map((o) => `${o.id} ${o.poNumber}`).join(', ')}`];
  if ((await reportDetails(162)).data.noaNo) return ['already filled'];
  await saveReportDetails([162, 17], {
    customer: 'South Bihar Power Distribution Co. Ltd.', contractor: 'M/s Laser Power & Infra Limited, Kolkata', project: 'RDSS - SASARAM',
    noaNo: '2178 & 2179 dated 27.11.2024', inspectionRef: 'SB/P-II/Ongrid Electrification/Sasaram/Insp/455/2020, Letter No. 1616 dated 23.12.2026',
    officerOrg: 'NPCC', inspectionDate: '28.12.2026',
    materials: [
      { name: 'Galvanized Pre-Fabricated Steel items (Billable)', poType: 'BILLABLE', orderId: 162, unit: 'MT', callQty: 10.981 },
      { name: 'Galvanized Pre-Fabricated Steel items (Non-Billable)', poType: 'NON BILLABLE', orderId: 162, unit: 'MT', callQty: 18.287, marks: ['8DCL-1', '8ACL-1', '8ACL-2', 'STP-8DCL-1', 'STP-8ACL-1'] },
      { name: '40 mm dia. 3000 mm long GI Pipe earth', poType: 'BILLABLE', orderId: 17, unit: 'Set', callQty: 600 },
    ],
  }, { id: null, name: 'SBPDCL letter 1616 (entered by system)' });
  return ['UA26Y-00011 + UA25Y-00013: report details filled from SBPDCL letter 1616; officer name, readings and results are blank'];
}

/** Pipe earth counted on the 805 sets of its order (600 offered now, stay sets not on this report); 33 sets as one set item. */
export async function reportMaterials(): Promise<string[]> {
  const { reportDetails, saveReportDetails } = await import('@/modules/inspection/server/reportDetails');
  const by = { id: null, name: BY.name };
  const s = await reportDetails(162);
  const mats = (s.data.materials ?? []).map((m) => (m.orderId === 17 ? { ...m, orderQty: 805, marks: ['PI', 'PC', 'HBN', 'HBN M12X40MM', 'PW', 'PW M12', 'SW', 'SW M12'] } : m));
  await saveReportDetails(s.orderIds, { ...s.data, materials: mats }, by);
  const o = await prisma.order.findFirst({ where: { id: 29, poNumber: 'OZ26D08-001' }, select: { id: true } });
  if (o) {
    const d = await reportDetails(29);
    if (!d.data.materials?.length) await saveReportDetails([29], { ...d.data, materials: [{ name: 'Goat Proof Security GI Fencing for DTR', orderId: 29, unit: 'Set', callQty: 33, orderQty: 33 }] }, by);
  }
  return [`Sasaram: ${mats.map((m) => `${m.name} ${m.callQty} ${m.unit}`).join('; ')}`, `33 sets: ${o ? 'one set item' : 'order not found'}`];
}

/** Lanarsy (SBPDCL): the report format stands ready for the inspection of 28-12-2026 (Puja); qty comes with the entries. */
export async function lanarsyReport(): Promise<string[]> {
  const { reportDetails, saveReportDetails } = await import('@/modules/inspection/server/reportDetails');
  const o = await prisma.order.findUnique({ where: { id: 2 }, select: { poNumber: true, poDate: true } });
  if (!o || !/^LIL\/SBPDCL\//.test(o.poNumber)) return [`skipped: order 2 is ${o?.poNumber ?? 'missing'}`];
  const d = await reportDetails(2);
  if (d.data.inspectionDate) return ['already filled'];
  await saveReportDetails([2], { ...d.data, inspectionDate: '28.12.2026' }, { id: null, name: BY.name });
  return ['Lanarsy: report draft ready, inspection date 28.12.2026'];
}

/** Puja 25-12-2026: "satya ko only view access do, baki sab hatao – wo bhi only factory level ka". */
export async function satyaViewOnly(): Promise<string[]> {
  const us = await prisma.user.findMany({ where: { isActive: true, name: { startsWith: 'satya', mode: 'insensitive' } }, select: { id: true, username: true, name: true, role: true, drawingEditor: true } });
  if (!us.length) return ['no active login named Satya found'];
  const out: string[] = [];
  for (const u of us) {
    if (!/nayak/i.test(u.name) && us.length > 1) {
      out.push(`${u.username} (${u.name}, ${u.role}): other person – not changed`);
      continue;
    }
    // sessionVersion + 1: an open session ends, the next sign-in has the new rights.
    await prisma.user.update({ where: { id: u.id }, data: { role: 'FactoryView', drawingEditor: false, isAdminExempt: false, sessionVersion: { increment: 1 } } });
    await prisma.editLog.create({ data: { tableName: 'users', recordId: u.id, fieldName: 'role', oldValue: `${u.role}${u.drawingEditor ? ' + drawing editor' : ''}`, newValue: 'FactoryView (Puja 25-12-2026: factory, view only)', userId: null, userName: BY.name } });
    out.push(`${u.username} (${u.name}): ${u.role} -> Factory (view only)`);
  }
  const left = await prisma.user.findMany({ where: { isActive: true, role: { contains: 'Production' } }, select: { name: true, role: true } });
  out.push(`logins that can still make factory entries: ${left.map((x) => `${x.name} (${x.role})`).join(', ') || 'none besides Admin'}`);
  return out;
}

/** Puja 26-12-2026: the Sasaram call of 23-11-2026 (Satya's WhatsApp 30-11) – page 2 is the rest of the 18.287 MT non-billable: 4 marks of OZ25302-001. */
export const SASARAM_CALL_ROWS = [
  { markNo: 'ABCL-1', description: 'LT POLE CLAMP (TYPE-1)', section: '50x6', lengthMm: 426, unitWtKg: 1.0224, qty: 6900 },
  { markNo: 'ABCL-2', description: 'LT POLE CLAMP (TYPE-1)', section: '50x6', lengthMm: 426, unitWtKg: 1.0224, qty: 3200 },
  { markNo: 'LSC-1', description: 'STAY CLAMP', section: '50x8', lengthMm: 367, unitWtKg: 1.15238, qty: 1210 },
  { markNo: 'LSC-2', description: 'STAY CLAMP', section: '50x8', lengthMm: 367, unitWtKg: 1.15238, qty: 400 },
];
export async function sasaramCallRows(): Promise<string[]> {
  const { reportDetails, saveReportDetails } = await import('@/modules/inspection/server/reportDetails');
  const src = await prisma.order.findUnique({ where: { id: 22 }, select: { poNumber: true } });
  if (src?.poNumber !== 'UA25Y-00005') return [`skipped: order 22 is ${src?.poNumber ?? 'missing'}`];
  const s = await reportDetails(162);
  const i = (s.data.materials ?? []).findIndex((m) => m.orderId === 162 && m.marks?.includes('8DCL-1'));
  if (i < 0) return ['skipped: non-billable line not on the report'];
  const rows = SASARAM_CALL_ROWS.map((r) => ({ ...r, sourceOrderId: 22, po: 'OZ25302-001' }));
  const marks = [...new Set([...s.data.materials![i].marks!, ...rows.map((r) => r.markNo)])];
  await saveReportDetails(s.orderIds, { ...s.data, materials: s.data.materials!.map((m, k) => (k === i ? { ...m, marks, callRows: rows } : m)) }, { id: null, name: BY.name });
  return [`non-billable: ${rows.map((r) => `${r.markNo} ${r.qty}`).join(', ')} added (${(rows.reduce((t, r) => t + r.qty * r.unitWtKg, 0) / 1000).toFixed(3)} MT); offered qty stays blank until their entries are made`];
}

/** Puja 26-12-2026 "wahi hai": the 38 pipes 300 NB × 5,500 mm in store went from Kharagpur to the Assam site on bills CB/178, 179, 180. */
export async function pipes38Out(): Promise<string[]> {
  const rows = (await prisma.rmStoreStock.findMany({ where: { active: true, lengthMm: 5500, section: { contains: '300 NB', mode: 'insensitive' } } })).filter((r) => /kharagpur/i.test(r.location ?? ''));
  if (rows.length !== 1 || rows[0].qty !== 38) return [`skipped: ${rows.map((r) => `#${r.id} ${r.qty} pcs`).join(', ') || 'no such stock line'}`];
  const r = rows[0];
  const note = 'Sent from Kharagpur straight to the Assam site, bills CB/178, 179, 180 of 14-12-2026 (Puja 26-12-2026) – not in stock';
  await prisma.$transaction([
    prisma.rmStoreStock.update({ where: { id: r.id }, data: { active: false, note: [r.note, note].filter(Boolean).join(' · ').slice(0, 500), updatedByName: BY.name } }),
    prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.id, fieldName: 'active', oldValue: 'true (38 pcs)', newValue: `false – ${note}`, userId: null, userName: BY.name } }),
  ]);
  return ['38 pipes 300 NB taken off the stock'];
}

/** Puja 26-12-2026 "koi draft indent nahi chahiye": open drafts planned on a BOM that is not validated are cancelled (record kept). */
export async function dropDraftBomIndents(): Promise<string[]> {
  const { isDraftBomIndent } = await import('@/lib/drawingCapture/autoRead');
  const { cancelIndent } = await import('@/modules/rm/server/indents');
  const all = await prisma.rmIndent.findMany({ where: { status: 'DRAFT' }, select: { id: true, indentNo: true, settings: true, orderId: true } });
  const done: string[] = [];
  const kept: string[] = [];
  for (const d of all) {
    const bom = await prisma.bomUpload.findFirst({ where: { orderId: d.orderId }, orderBy: { id: 'desc' }, select: { status: true } });
    if (!isDraftBomIndent(d.settings) || bom?.status === 'CORRECT') {
      kept.push(d.indentNo);
      continue;
    }
    await cancelIndent(d.id, 'BOM not validated – no draft indent (Puja 26-12-2026); made again once the BOM is validated', { id: 0, name: BY.name, role: 'Admin' } as never)
      .then(() => done.push(d.indentNo))
      .catch((e: Error) => kept.push(`${d.indentNo} (${e.message.slice(0, 80)})`));
  }
  return [`cancelled ${done.length}: ${done.join(', ') || '–'}`, `left ${kept.length} (BOM validated, waiting for line approval / MC): ${kept.join(', ') || '–'}`];
}
