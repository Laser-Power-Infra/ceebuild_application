// LCC R3 (Puja 21-12-2026): LCC PO 42008150 (CEE-000523, Chheligada MSDSS) brought to R3.
// Puja's decisions 21-12-2026 (chat): drawing figures as printed govern; 4P grid A–B 5,303; column height 6,400 (original
// ISMC 200 × 6,400 indent, R2 change to 6,950 cancelled) -> 4P-5 cut 6,369; 4P-21 back to 3 nos (grid B LA beam only);
// 8P beams stay as the LCC BOM (11,003 / 8,060 / 10,937), continuous with two bolted splices per run (no 8,635 bar);
// 8P pedestals 10; templates FT-475 × 14 (pitch 375) and FT-400 × 4 (pitch 300).
//  BOM    = changed in place (row ids kept): 4P-5 length, 4P-21 qty; new marks 8P-SP1, 8P-SP2, FT-475, FT-400 and the
//           bought-out BO-17 (M16 splice bolt sets). Every change in edit_logs; BOM re-checked.
//  Drawings = R3 set (5 sheets) filed as assembly drawing CB/CEE-000523/PD-R3 rev 3; part drawings P-4P-5 rev 3 (r2
//           superseded), P-8P-SP1 / P-8P-SP2 / P-FT-475 / P-FT-400 rev 0, and the 8P splice end detail as rev 3 of the
//           six 8P beam marks' end-detail sheet.
//  Indent = not changed here (IND-5-1 issued); the R3 indent effect is reported for Purchase.
// Run once at app start (onceFixes once_20261221_lcc_r3).
import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { LCC_R3_PDF } from './lccR3Files';

const PO = '42008150';
const DOCKET = 'CEE-000523';
const TAG = 'LCC_R3_2112';
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const num = (d: { toNumber(): number } | null) => (d === null ? null : d.toNumber());

interface NewMark { markNo: string; section: string; description: string; lengthMm: number | null; qty: number; kgm: number | null; prefix: string; boughtOut?: boolean }

export async function runLccR3(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const order = orders[0];
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' } });
  if (!upload) return ['stopped: no BOM on the order'];
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });
  const byMark = new Map(pieces.filter((p) => p.markNo).map((p) => [up(p.markNo), p]));

  const q8a = num(byMark.get('8P-8A')?.totalQty ?? null) ?? 0;
  const q10a = num(byMark.get('8P-10A')?.totalQty ?? null) ?? 0;
  const joints = 2 * (q8a + q10a);
  out.push(`8P-8A ${q8a} + 8P-10A ${q10a} -> ${joints} splice joints${joints !== 16 ? ' (drawing sheet says 16 – BOM count used)' : ''}`);

  const updates: { id: number; mark: string; field: string; from: string; to: string; data: Record<string, unknown>; why: string }[] = [];
  const p5 = byMark.get('4P-5');
  if (!p5) out.push('4P-5 not on the BOM – skipped');
  else if (p5.lengthMm !== 6369) {
    const kgm = num(p5.kgPerM) ?? (num(p5.unitWtKg) !== null && p5.lengthMm ? num(p5.unitWtKg)! / (p5.lengthMm / 1000) : null);
    const unit = kgm !== null ? r3(kgm * 6.369) : null;
    updates.push({ id: p5.id, mark: '4P-5', field: 'lengthMm', from: String(p5.lengthMm), to: '6369', data: { lengthMm: 6369, ...(unit !== null ? { unitWtKg: unit, totalWtKg: r3(unit * (num(p5.totalQty) ?? 0)) } : {}) }, why: 'R3: column 6,400 (top of cap from underside of base plate) − 25 base − 6 cap; bar ISMC 200 × 6,400 (R2 6,914 / 6,950 cancelled)' });
  }
  const p21 = byMark.get('4P-21');
  if (p21 && num(p21.totalQty) !== 3) {
    const unit = num(p21.unitWtKg);
    updates.push({ id: p21.id, mark: '4P-21', field: 'totalQty', from: String(num(p21.totalQty)), to: '3', data: { totalQty: 3, ...(unit !== null ? { totalWtKg: r3(unit * 3) } : {}) }, why: 'R3: LA plates on the grid B LA beam only, 3 nos (R2 9 cancelled)' });
  }

  const flat = (w: number, t: number) => r3((w / 1000) * t * 7.85);
  const news: NewMark[] = [
    { markNo: '8P-SP1', section: 'FLAT 80x8', description: '8P beam splice web plate PL 8 x 80 x 300, 4 x 18 dia (R3 sheet 5)', lengthMm: 300, qty: joints, kgm: flat(80, 8), prefix: '8P' },
    { markNo: '8P-SP2', section: 'FLAT 55x8', description: '8P beam splice flange plate PL 8 x 55 x 300, 4 x 18 dia (R3 sheet 5)', lengthMm: 300, qty: 2 * joints, kgm: flat(55, 8), prefix: '8P' },
    { markNo: 'FT-475', section: 'FLAT 50x6', description: 'Foundation bolt template FT-475 flat (4 per template, 14 templates, pitch 375) – black + primer', lengthMm: 425, qty: 56, kgm: flat(50, 6), prefix: 'FB' },
    { markNo: 'FT-400', section: 'FLAT 50x6', description: 'Foundation bolt template FT-400 flat (4 per template, 4 templates, pitch 300) – black + primer', lengthMm: 350, qty: 16, kgm: flat(50, 6), prefix: 'FB' },
    { markNo: 'BO-17', section: '', description: 'M16 x 40 bolt Gr 4.6 HDG + nut + 2 washers – 8P beam splice (12 per joint)', lengthMm: null, qty: 12 * joints, kgm: null, prefix: '8P', boughtOut: true },
  ].filter((m) => !byMark.has(m.markNo));

  const { sectionKeyWithMaster, sectionMasterIndex } = await import('@/lib/bom/parse');
  await prisma.$transaction(async (tx) => {
    for (const c of updates) {
      await tx.bomPiece.update({ where: { id: c.id }, data: c.data });
      await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: c.id, fieldName: c.field, oldValue: c.from, newValue: `${c.to} – ${c.why} (${TAG})`, userId: null, userName: by.name } });
    }
    const idx = sectionMasterIndex(await tx.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true } }));
    let rowNo = pieces.reduce((a, p) => Math.max(a, p.rowNo), 0);
    const tmplRaw = (byMark.get('8P-8A')?.raw ?? {}) as Record<string, unknown>;
    for (const m of news) {
      const unit = m.kgm !== null && m.lengthMm ? r3((m.kgm * m.lengthMm) / 1000) : null;
      const raw: Record<string, unknown> = { ...tmplRaw, 'Mark No': m.markNo, Description: m.description, Section: m.section, 'Length (mm)': m.lengthMm, 'Total Qty': m.qty, source: `${TAG} – R3 drawings 21-12-2026` };
      if (m.boughtOut) raw.Category = 'Bought-out';
      const row = await tx.bomPiece.create({
        data: {
          uploadId: upload.id, orderId: order.id, rowNo: ++rowNo, markNo: m.markNo, description: m.description, section: m.section || null,
          sectionKey: m.section ? sectionKeyWithMaster(m.section, idx) : null, lengthMm: m.lengthMm, totalQty: m.qty,
          kgPerM: m.kgm, unitWtKg: unit, totalWtKg: unit !== null ? r3(unit * m.qty) : null, raw: raw as never, assemblyPrefix: m.prefix, partNo: m.markNo,
        },
      });
      await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ ...m, job: TAG }), userId: null, userName: by.name } });
    }
    const { recheckUpload } = await import('@/modules/bom/server/mutations');
    await recheckUpload(tx, upload.id);
    await tx.bomUpload.update({ where: { id: upload.id }, data: { overrideNote: `${upload.overrideNote ?? ''} · R3 21-12-2026 applied (${TAG}): 4P-5 6369, 4P-21 ×3, 8P splices, templates`.slice(0, 1000) } });
  }, { timeout: 60_000 });
  out.push(`BOM: ${updates.map((u) => `${u.mark} ${u.field} ${u.from} -> ${u.to}`).join(', ') || 'no changes'}; added ${news.map((m) => `${m.markNo} ×${m.qty}`).join(', ') || 'none'}`);

  // Drawings.
  const { putObject } = await import('@/lib/s3');
  const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
  const stamp = Date.now().toString(36);
  const files: { key: keyof typeof LCC_R3_PDF; kind: 'PRODUCTION' | 'ASSEMBLY'; drawingNo: string; rev: string; marks: string[]; name: string }[] = [
    { key: 'set', kind: 'ASSEMBLY', drawingNo: `CB/${DOCKET}/PD-R3`, rev: '3', marks: [], name: `CB_${DOCKET}_PD-R3_changes_foundation_4P_8P_splice.pdf` },
    { key: 'p4p5', kind: 'PRODUCTION', drawingNo: `CB/${DOCKET}/PD/P-4P-5`, rev: '3', marks: ['4P-5'], name: `CB_${DOCKET}_PD_P-4P-5_R3.pdf` },
    { key: 'sp1', kind: 'PRODUCTION', drawingNo: `CB/${DOCKET}/PD/P-8P-SP1`, rev: '0', marks: ['8P-SP1'], name: `CB_${DOCKET}_PD_P-8P-SP1_R0.pdf` },
    { key: 'sp2', kind: 'PRODUCTION', drawingNo: `CB/${DOCKET}/PD/P-8P-SP2`, rev: '0', marks: ['8P-SP2'], name: `CB_${DOCKET}_PD_P-8P-SP2_R0.pdf` },
    { key: 'ft475', kind: 'PRODUCTION', drawingNo: `CB/${DOCKET}/PD/P-FT-475`, rev: '0', marks: ['FT-475'], name: `CB_${DOCKET}_PD_P-FT-475_R0.pdf` },
    { key: 'ft400', kind: 'PRODUCTION', drawingNo: `CB/${DOCKET}/PD/P-FT-400`, rev: '0', marks: ['FT-400'], name: `CB_${DOCKET}_PD_P-FT-400_R0.pdf` },
    { key: 'end8p', kind: 'ASSEMBLY', drawingNo: `CB/${DOCKET}/PD/END-8P-SPLICE`, rev: '3', marks: [], name: `CB_${DOCKET}_8P_beam_end_detail_R3.pdf` },
  ];
  let filed = 0;
  for (const f of files) {
    try {
      const bytes = Buffer.from(LCC_R3_PDF[f.key], 'base64');
      const key = `drawing-files/order-${order.id}/${stamp}${f.key}_${f.name}`;
      await putObject(key, bytes, 'application/pdf');
      await saveDrawingFile({ kind: f.kind as never, orderId: order.id, approvedDrawingId: null, drawingNo: f.drawingNo, basisDrawingNo: 'CV-23-2/7-2026', revision: f.rev, sheet: null, marks: f.marks, fileName: f.name, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'UPLOAD', orderDocumentId: null }, by);
      filed++;
    } catch (e) {
      out.push(`drawing ${f.drawingNo} NOT filed: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  out.push(`drawings filed: ${filed} of ${files.length}`);

  try {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(order.id, by as never, 'INCREMENTAL');
    out.push('production plan re-run (jobs with cards / bookings kept)');
  } catch (e) {
    out.push(`production plan NOT re-run: ${(e as Error).message.slice(0, 200)}`);
  }
  out.push('Indent (for Purchase): ISMC 200 bar 6,400 × 8 (R2 6,950 request cancelled); no ISMC 125 × 8,635; new FLAT 80x8 / 55x8 splice plates, FLAT 50x6 templates (29.4 m), BO-17 M16 bolt sets');
  return out;
}

/** Second pass (21-12-2026): the R3 set and the 8P end detail as PRODUCTION drawings of the order (no marks) –
 *  'ASSEMBLY' is not a drawing_files kind, so the first pass could not file them. Existing rows are left alone. */
export async function fileLccR3Sheets(by: AuthUser): Promise<string[]> {
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const orderId = orders[0].id;
  const { putObject } = await import('@/lib/s3');
  const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
  const out: string[] = [];
  const stamp = Date.now().toString(36);
  for (const f of [
    { key: 'set' as const, drawingNo: `CB/${DOCKET}/PD-R3`, rev: '3', name: `CB_${DOCKET}_PD-R3_changes_foundation_4P_8P_splice.pdf` },
    { key: 'end8p' as const, drawingNo: `CB/${DOCKET}/PD/END-8P-SPLICE`, rev: '3', name: `CB_${DOCKET}_8P_beam_end_detail_R3.pdf` },
  ]) {
    const have = await prisma.drawingFile.findFirst({ where: { orderId, drawingNo: f.drawingNo, status: 'CURRENT', kind: 'PRODUCTION' } });
    if (have) { out.push(`${f.drawingNo}: already filed (#${have.id})`); continue; }
    try {
      const bytes = Buffer.from(LCC_R3_PDF[f.key], 'base64');
      const key = `drawing-files/order-${orderId}/${stamp}${f.key}_${f.name}`;
      await putObject(key, bytes, 'application/pdf');
      await saveDrawingFile({ kind: 'PRODUCTION' as never, orderId, approvedDrawingId: null, drawingNo: f.drawingNo, basisDrawingNo: 'CV-23-2/7-2026', revision: f.rev, sheet: null, marks: [], fileName: f.name, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'UPLOAD', orderDocumentId: null }, by);
      out.push(`${f.drawingNo}: filed`);
    } catch (e) {
      out.push(`${f.drawingNo}: NOT filed – ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return out;
}

/** 4P-5 description still read LCC's "8650 mm" after R3 (Puja 21-12-2026 "thik kro"): description + raw Description. */
export async function fixLccR3Desc(by: AuthUser): Promise<string[]> {
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: orders[0].id }, orderBy: { id: 'desc' } });
  if (!upload) return ['stopped: no BOM'];
  const p = (await prisma.bomPiece.findMany({ where: { uploadId: upload.id } })).find((x) => up(x.markNo) === '4P-5');
  if (!p) return ['4P-5 not on the BOM'];
  const text = 'ISMC 200 4P column, cut 6,369 mm from 6,400 bar (R3 21-12-2026)';
  if (p.description === text) return ['already done'];
  const raw = { ...((p.raw ?? {}) as Record<string, unknown>), Description: text };
  await prisma.bomPiece.update({ where: { id: p.id }, data: { description: text, raw: raw as never } });
  await prisma.editLog.create({ data: { tableName: 'bom_pieces', recordId: p.id, fieldName: 'description', oldValue: p.description ?? '', newValue: `${text} (${TAG})`, userId: null, userName: by.name } });
  return [`4P-5 description: "${p.description}" -> "${text}"`];
}

/**
 * Puja 22-12-2026 ("approved drawing ki copy bhi ni lagi h – app m fix kro"): the LCC approved drawing file
 * (CIP Approved MSDSS Supporting Structures Drawings.pdf = CV-23-2/7-2026 dt 11-05-2026, rev 0) was still "to confirm",
 * so no mark showed its approved copy – confirmed here through the normal confirm path (library row + all marks linked).
 * Also: the splice bolts were not added on 21-12 because BO-17 already exists (M8 fixing bolt) – added as the next free BO no.
 */
export async function lccApprovedAndBolts(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const orderId = orders[0].id;
  // 1. Approved drawing.
  const files = await prisma.drawingFile.findMany({ where: { orderId, status: 'CURRENT' }, select: { id: true, fileName: true, kind: true } });
  const appr = files.filter((f) => /CIP Approved MSDSS Supporting Structures Drawings/i.test(f.fileName));
  if (!appr.length) out.push('approved drawing file not found on the order');
  for (const f of appr) {
    if (f.kind === 'APPROVED') { out.push(`#${f.id} already approved`); continue; }
    try {
      const { confirmApprovedFile } = await import('@/modules/drawingmap/server/approvedLink');
      const r = await confirmApprovedFile(f.id, { drawingNo: 'CV-23-2/7-2026', revision: '0', sheet: '', reason: 'LCC approved drawing CV-23-2/7-2026 dt 11-05-2026 (title block read for the part drawings R1/R2/R3) – Puja 22-12-2026' }, by);
      out.push(`#${f.id} confirmed as CV-23-2/7-2026 rev 0: ${r.linked.length} marks linked, ${r.kept.length} kept`);
    } catch (e) {
      out.push(`#${f.id} NOT confirmed: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  // 2. Splice bolts under the next free BO no.
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' } });
  if (!upload) return [...out, 'no BOM'];
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id } });
  if (pieces.some((p) => /M16 x 40 bolt .*8P beam splice/i.test(p.description ?? ''))) return [...out, 'splice bolts already on the BOM'];
  const marks = new Map(pieces.map((p) => [up(p.markNo), p]));
  const joints = 2 * ((num(marks.get('8P-8A')?.totalQty ?? null) ?? 0) + (num(marks.get('8P-10A')?.totalQty ?? null) ?? 0));
  const maxBo = pieces.reduce((a, p) => { const m = /^BO-(\d+)$/.exec(up(p.markNo)); return m ? Math.max(a, Number(m[1])) : a; }, 0);
  const mark = `BO-${maxBo + 1}`;
  const description = 'M16 x 40 bolt Gr 4.6 HDG + nut + 2 washers – 8P beam splice (12 per joint, R3 sheet 5)';
  const raw = { 'Mark No': mark, Description: description, 'Total Qty': 12 * joints, Category: 'Bought-out', approvedDrawingNo: 'CV-23-2/7-2026', source: `${TAG} – R3 drawings 21-12-2026` };
  await prisma.$transaction(async (tx) => {
    const row = await tx.bomPiece.create({ data: { uploadId: upload.id, orderId, rowNo: pieces.reduce((a, p) => Math.max(a, p.rowNo), 0) + 1, markNo: mark, description, section: null, sectionKey: null, lengthMm: null, totalQty: 12 * joints, kgPerM: null, unitWtKg: null, totalWtKg: null, raw: raw as never, assemblyPrefix: '8P', partNo: mark } });
    await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ mark, qty: 12 * joints, note: 'BO-17 was already the M8 fixing bolt – splice bolts under the next free BO no.', job: TAG }), userId: null, userName: by.name } });
    const { recheckUpload } = await import('@/modules/bom/server/mutations');
    await recheckUpload(tx, upload.id);
  }, { timeout: 60_000 });
  out.push(`splice bolts added as ${mark} × ${12 * joints} (BO-17 untouched – M8 fixing bolt)`);
  return out;
}

/**
 * Second pass 22-12-2026: the first pass skipped the CIP file because its kind was already APPROVED (file-name fallback,
 * still "to confirm"). Confirm it now whatever its kind, and take the order documents that are not client drawings
 * (QAPs, TC photo, WhatsApp images, screenshot, our own R1 / R2 drawing sets) out of "approved drawing to confirm" –
 * kind DOCUMENT, files kept, each change in edit_logs. Stamped SMU Foundation stays to confirm (its no. is not on record).
 */
export async function lccApprovedPass2(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const orderId = orders[0].id;
  const { toConfirmFiles, confirmApprovedFile } = await import('@/modules/drawingmap/server/approvedLink');
  const tc = await toConfirmFiles(orderId);
  out.push(`to confirm before: ${tc.length} files`);
  const notDrawing = /QAP|TC not Available|WhatsApp Image|Screenshot|^LCC_PO42008150_/i;
  for (const f of tc.filter((x) => notDrawing.test(x.fileName))) {
    const row = await prisma.drawingFile.findUnique({ where: { id: f.fileId }, select: { kind: true } });
    await prisma.drawingFile.update({ where: { id: f.fileId }, data: { kind: 'DOCUMENT' } });
    await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: f.fileId, fieldName: 'kind', oldValue: row?.kind ?? '', newValue: `DOCUMENT – not a client approved drawing (${f.fileName}); file kept (${TAG}, Puja 22-12-2026)`, userId: null, userName: by.name } });
    out.push(`#${f.fileId} ${f.fileName.slice(0, 60)} -> DOCUMENT`);
  }
  for (const f of tc.filter((x) => /CIP Approved MSDSS Supporting Structures Drawings/i.test(x.fileName))) {
    try {
      const r = await confirmApprovedFile(f.fileId, { drawingNo: 'CV-23-2/7-2026', revision: '0', sheet: '', reason: 'LCC approved drawing CV-23-2/7-2026 dt 11-05-2026 (title block read for the part drawings R1/R2/R3) – Puja 22-12-2026' }, by);
      out.push(`#${f.fileId} confirmed as CV-23-2/7-2026 rev 0: ${r.linked.length} marks linked, ${r.kept.length} kept`);
    } catch (e) {
      out.push(`#${f.fileId} NOT confirmed: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  out.push(`to confirm after: ${(await toConfirmFiles(orderId)).map((x) => x.fileName).join(', ') || 'none'}`);
  return out;
}
