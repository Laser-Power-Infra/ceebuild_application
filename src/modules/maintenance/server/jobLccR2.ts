// LCC_R2_1112 (Minmoy 11-12-2026): LCC PO 42008150 (CEE-000523, Chheligada MSDSS) brought to the R2 drawings of 10-12-2026
// (part drawings, final assembly, assembly + weld map, shop assembly / welding – Puja's R2 decisions, "R2 CHANGES" page).
//  BOM    = the order's confirmed BOM changed in place (row ids kept, so drawings / cards / indent links stay): 4P-5 cut
//           8,650 -> 6,914 (unit / total wt from its kg/m); 4P-21 3 -> 9; LA / LS 2 sets – every LA-* / LS-* mark and the
//           LA / LS bolts (BO lines of prefix LA / LS, foundation bolts BO-15 / BO-16) doubled; LA-21 added (PL 8 × 175 ×
//           175, 6 nos). Each change in edit_logs; BOM re-checked; status stays "Correct".
//  Drawings = the part drawings PDF split one page per mark (pages 3–112, 110 marks) and filed as the mark's production
//           drawing CB/CEE-000523/PD/P-<mark> rev 2 (the r0 sheet of the same no. is superseded and kept); the R2 changes
//           + foundation-bolt template pages and the three assembly PDFs filed as assembly drawings rev 2.
//  Jobs   = production plan re-run (INCREMENTAL: jobs with cards / bookings kept, the rest re-planned on the R2 BOM).
//  Indent = IND-5-1 is issued (never changed); no indent is made – the R2 page says the 2nd LA / LS set material is
//           mostly arranged (Bineet plates, channels indented to Pandeyji); the still-to-arrange list is an open point.
//  Not applied (open points listed in the report): 8P-25 / 8P-25A pipe weight, 8P foundation bolts (R2 says 40, not on
//           the BOM), templates FT-475 × 14 / FT-400 × 4.
//  Undo   = undoLccR2: run's drawing files go (superseded ones back), BOM rows back from the copy and LA-21 removed, run's
//           draft supplementary indent removed, production jobs / lines back from the copy.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const LCC_R2_JOB = 'LCC_R2_1112';
export const LCC_R2_FILES = {
  part: 'LCC_PO42008150_Part_Drawings_R2_10-12-2026.pdf',
  final: 'LCC_PO42008150_Final_Assembly_Drawings_R2_10-12-2026.pdf',
  weld: 'LCC_PO42008150_Assembly_Drawings_Weld_Map_R2_10-12-2026.pdf',
  shop: 'LCC_PO42008150_Shop_Assembly_Welding_Drawings_R2_10-12-2026.pdf',
} as const;
export const LCC_R2_LABEL =
  'LCC PO 42008150 (CEE-000523) – R2 drawings of 10-12-2026 (Minmoy 11-12-2026): BOM to R2 (4P-5 cut 6,914; 4P-21 9 nos; LA / LS 2 sets incl. their bolts; LA-21 added, 6 nos), part drawings filed one page per mark as P-<mark> rev 2 (r0 superseded, kept), R2 changes / templates + final assembly + weld map + shop welding PDFs filed as assembly drawings rev 2, production plan re-run; IND-5-1 (issued) not changed, no indent made – material still to arrange listed. Open points listed only: 8P-25 / 25A pipe weight, 8P foundation bolts, templates FT-475 / FT-400. Undo restores all.';

const PO = '42008150';
const DOCKET = 'CEE-000523';
const MARKS = ['4P-1','4P-2','4P-3','4P-4','4P-4A','4P-5','4P-6','4P-7','4P-8','4P-9','4P-10','4P-11','4P-12','4P-13','4P-14','4P-15','4P-16','4P-16A','4P-17','4P-18','4P-19','4P-20','4P-21','4P-22','4P-23','4P-24','4P-25','4P-26','4P-27','4P-28','4P-29','4P-30','4P-31','4P-32','4P-33','4P-34','4P-35','4P-36','4P-37','4P-37A','4P-38','4P-39','4P-40','4P-41','4P-42','4P-43','4P-43A','4P-44','4P-45','4P-46','4P-47','4P-48','8P-1','8P-2','8P-3','8P-4','8P-5','8P-5A','8P-6','8P-8','8P-8A','8P-8B','8P-9','8P-9A','8P-10','8P-10A','8P-10B','8P-11','8P-13','8P-15','8P-16','8P-18','8P-18A','8P-19','8P-20','8P-21','8P-22','8P-23','8P-24','8P-25','8P-25A','8P-26','8P-27','8P-28','8P-31','LA-1','LA-2','LA-2A','LA-3','LA-3A','LA-4','LA-5','LA-6','LA-7','LA-8','LA-9','LA-9A','LA-9B','LA-21','LS-10','LS-11','LS-12','LS-13','LS-14','LS-15','LS-16','LS-17','LS-18','LS-19','LS-20'];
const FIRST_PAGE = 3; // page 3 = 4P-1 … page 112 = LS-20; 113 = R2 changes, 114 = templates
const LA21 = { markNo: 'LA-21', section: 'FLAT 175x8', description: 'LA gusset plate PL 8 x 175 x 175 at brace ends (item 21, V1-V1) – R2 10-12-2026, 3 per LA frame', lengthMm: 175, qty: 6 };

type Row = Record<string, unknown>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

interface Change { id: number | null; markNo: string; field: string; oldValue: string; newValue: string; data: Record<string, unknown>; why: string }

export async function runLccR2(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { PDFDocument } = await import('pdf-lib');

  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true, docketNo: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) throw new Error(`Order PO ${PO}: ${orders.length} found – expected one.`);
  const order = orders[0];
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' } });
  if (!upload) throw new Error('No BOM on the order.');
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });
  const byMark = new Map(pieces.filter((p) => p.markNo).map((p) => [up(p.markNo), p]));
  const summary: Row[] = [{ item: 'Order', value: `${order.poNumber} (${order.docketNo ?? DOCKET}) · BOM upload #${upload.id} ${upload.status} · ${pieces.length} rows` }];
  const open: Row[] = [];

  // ---------------------------------------------------------------- BOM changes
  const changes: Change[] = [];
  const n = (d: { toNumber(): number } | null) => (d === null ? null : d.toNumber());
  const qtyChange = (p: (typeof pieces)[number], to: number, why: string) => {
    const from = n(p.totalQty);
    if (from === to) return;
    const unit = n(p.unitWtKg);
    const data: Record<string, unknown> = { totalQty: to, totalWtKg: unit !== null ? r3(unit * to) : p.totalWtKg };
    if (p.sets !== null && p.qtyPerSet !== null) data.sets = r3((n(p.sets) ?? 0) * (to / Math.max(1, from ?? to)));
    changes.push({ id: p.id, markNo: p.markNo!, field: 'totalQty', oldValue: String(from ?? ''), newValue: String(to), data, why });
  };
  const p5 = byMark.get('4P-5');
  if (p5 && p5.lengthMm !== 6914) {
    const kgm = n(p5.kgPerM) ?? (n(p5.unitWtKg) !== null && p5.lengthMm ? n(p5.unitWtKg)! / (p5.lengthMm / 1000) : null);
    const unit = kgm !== null ? r3(kgm * 6.914) : null;
    changes.push({ id: p5.id, markNo: '4P-5', field: 'lengthMm', oldValue: String(p5.lengthMm), newValue: '6914', data: { lengthMm: 6914, ...(unit !== null ? { unitWtKg: unit, totalWtKg: r3(unit * (n(p5.totalQty) ?? 0)) } : {}) }, why: 'R2 #4: cut 6,914 (top of cap 6,945 – 25 base – 6 cap)' });
  }
  const p21 = byMark.get('4P-21');
  if (p21) qtyChange(p21, 9, 'R2 #5: LA plates at all 9 positions');
  for (const p of pieces) {
    const m = up(p.markNo);
    const bolt = /^BO-/.test(m) && (['LA', 'LS'].includes(up(p.assemblyPrefix)) || m === 'BO-15' || m === 'BO-16');
    if (!/^(LA|LS)-/.test(m) && !bolt) continue;
    const from = n(p.totalQty);
    if (from === null) continue;
    qtyChange(p, from * 2, 'R2 #9: LA and LS 2 sets each – quantity doubled');
  }
  const hasLa21 = byMark.has('LA-21');
  const la8 = byMark.get('LA-8');
  if (!hasLa21) changes.push({ id: null, markNo: 'LA-21', field: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${LA21.section} × ${LA21.lengthMm} mm × ${LA21.qty}`, data: {}, why: 'R2 #10: new mark, item 21 on V1-V1' });
  const bomRows: Row[] = changes.map((c) => ({ mark: c.markNo, field: c.field, from: c.oldValue, to: c.newValue, why: c.why }));
  summary.push({ item: 'BOM changes', value: `${changes.length} (${changes.filter((c) => c.field === 'totalQty').length} quantities, ${changes.filter((c) => c.field === 'lengthMm').length} length, ${hasLa21 ? 0 : 1} new mark)` });

  // Delta pieces for the supplementary indent (fabricated marks only).
  const extra = new Map<string, number>();
  for (const c of changes) {
    if (/^BO-/.test(c.markNo)) continue;
    if (c.field === 'totalQty') extra.set(c.markNo, Number(c.newValue) - Number(c.oldValue));
    if (c.field === 'ALL_FIELDS') extra.set(c.markNo, LA21.qty);
  }
  open.push({ point: 'Material for the extra pieces (R2 page): Bineet extra plates kept, channels already indented to Pandeyji; STILL TO ARRANGE – plates 400×400×25 ×2, 150×400×8 ×4, 180×150×8 ×14, 296×280×8 ×3, 120×150×8 ×1, 40×260×6 ×2, 105×172×3 ×1, 100×201×3 ×1; 50 NB pipe × 2400 ×1; ISA 75 × 195 ×6 (stock offcuts); LA-21 ×6. No supplementary indent made by this job (IND-5-1 issued, not changed).', who: 'Purchase / Pandeyji' });
  summary.push({ item: 'Extra pieces (no indent made – see Open points)', value: [...extra].map(([m, q]) => `${m} +${q}`).join(', ') || 'none' });

  // ---------------------------------------------------------------- drawings
  const partPdf = ctx.files[LCC_R2_FILES.part];
  if (!partPdf) throw new Error(`Upload ${LCC_R2_FILES.part} first.`);
  const src = await PDFDocument.load(partPdf);
  if (src.getPageCount() !== FIRST_PAGE - 1 + MARKS.length + 2) throw new Error(`Part drawings PDF has ${src.getPageCount()} pages – expected ${FIRST_PAGE - 1 + MARKS.length + 2} (2 intro + 110 marks + R2 changes + templates).`);
  const pageOf = async (pages: number[]) => {
    const out = await PDFDocument.create();
    for (const pg of await out.copyPages(src, pages.map((x) => x - 1))) out.addPage(pg);
    return Buffer.from(await out.save());
  };
  const drawRows: Row[] = MARKS.map((m, i) => ({ mark: m, page: FIRST_PAGE + i, drawingNo: `CB/${DOCKET}/PD/P-${m}`, revision: '2', onBom: byMark.has(m) || m === 'LA-21' ? 'yes' : 'NOT ON BOM' }));
  const missing = drawRows.filter((r) => r.onBom !== 'yes');
  if (missing.length) open.push({ point: `Marks with a drawing but not on the BOM: ${missing.map((r) => r.mark).join(', ')}`, who: 'Office' });
  const asm = [
    { key: 'r2', drawingNo: `CB/${DOCKET}/PD-R2`, name: 'R2 changes + foundation bolt templates FT-475 / FT-400', pages: [113, 114] },
    { key: 'final', drawingNo: `CB/${DOCKET}/GA`, name: 'Final assembly drawings GA-01…GA-09 (marking + positions)', file: LCC_R2_FILES.final },
    { key: 'weld', drawingNo: `CB/${DOCKET}/AD-WM`, name: 'Assembly drawings + weld map', file: LCC_R2_FILES.weld },
    { key: 'shop', drawingNo: `CB/${DOCKET}/SAW`, name: 'Shop assembly / welding drawings', file: LCC_R2_FILES.shop },
  ];
  for (const a of asm) if (a.file && !ctx.files[a.file]) throw new Error(`Upload ${a.file} first.`);
  summary.push({ item: 'Part drawings to file (rev 2)', value: `${MARKS.length} (one page per mark)` });
  summary.push({ item: 'Assembly drawings to file (rev 2)', value: asm.map((a) => a.drawingNo).join(', ') });

  open.push({ point: '8P-25 / 8P-25A pipe 25 NB × 2400: BOM unit weight 12.240 kg vs 5.832 kg calculated (BOM uses the 50 NB weight) – correct section or weight', who: 'Office (BOM owner)' });
  open.push({ point: 'Foundation bolts: R2 says 72 (4P 16 + 8P 40 + LA 8 + LS 8); the BOM has no 8P foundation bolt line – add if supplied by us', who: 'Office / Pandeyji' });
  open.push({ point: 'Templates FT-475 × 14 and FT-400 × 4 (MS flat 50 × 6, black + primer) – not a BOM line yet', who: 'Satya' });
  open.push({ point: 'R2 part drawings need factory validation (Satya) before release', who: 'Satya / Puja' });

  if (!apply) return { Summary: summary, 'BOM changes': bomRows, 'Part drawings': drawRows, 'Open points': open };

  // ---------------------------------------------------------------- apply
  const u = await prisma.user.findUnique({ where: { id: user!.id }, select: { id: true, username: true, role: true } });
  const authUser = { id: user!.id, username: u?.username ?? 'system', name: user!.name, role: (u?.role ?? 'Admin') as never };

  // 1. BOM in place.
  await prisma.$transaction(async (tx) => {
    for (const c of changes) {
      if (c.id === null) continue;
      await tx.bomPiece.update({ where: { id: c.id }, data: c.data });
      await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: c.id, fieldName: c.field, oldValue: c.oldValue, newValue: `${c.newValue} – ${c.why} (${LCC_R2_JOB})`, userId: user!.id, userName: user!.name } });
    }
    if (!hasLa21) {
      const { sectionKeyWithMaster, sectionMasterIndex } = await import('@/lib/bom/parse');
      const idx = sectionMasterIndex(await tx.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true } }));
      const kgm = r3(0.175 * 8 * 7.85);
      const unit = r3((kgm * LA21.lengthMm) / 1000);
      const maxRow = pieces.reduce((a, p) => Math.max(a, p.rowNo), 0);
      const row = await tx.bomPiece.create({
        data: {
          uploadId: upload.id, orderId: order.id, rowNo: maxRow + 1, markNo: LA21.markNo, description: LA21.description, section: LA21.section,
          sectionKey: sectionKeyWithMaster(LA21.section, idx), lengthMm: LA21.lengthMm, totalQty: LA21.qty, kgPerM: kgm, unitWtKg: unit, totalWtKg: r3(unit * LA21.qty),
          raw: { ...((la8?.raw ?? {}) as Record<string, unknown>), 'Mark No': LA21.markNo, Description: LA21.description, Section: LA21.section, 'Length (mm)': LA21.lengthMm, 'Total Qty': LA21.qty, source: `${LCC_R2_JOB} – part drawing R2 page 101` },
          assemblyPrefix: 'LA', partNo: 'LA-21',
        },
      });
      await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ ...LA21, job: LCC_R2_JOB }), userId: user!.id, userName: user!.name } });
    }
    const { recheckUpload } = await import('@/modules/bom/server/mutations');
    await recheckUpload(tx, upload.id);
    await tx.bomUpload.update({ where: { id: upload.id }, data: { overrideNote: `${upload.overrideNote ?? ''} · R2 10-12-2026 applied (${LCC_R2_JOB}): 4P-5 6914, 4P-21 ×9, LA/LS 2 sets, LA-21 added`.slice(0, 1000) } });
  }, { timeout: 60_000 });

  // 2. Drawings.
  const { putObject } = await import('@/lib/s3');
  const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
  const tag = Date.now().toString(36);
  let filed = 0;
  for (let i = 0; i < MARKS.length; i++) {
    const m = MARKS[i];
    const bytes = await pageOf([FIRST_PAGE + i]);
    const fileName = `CB_${DOCKET}_PD_P-${m}_R2.pdf`;
    const key = `drawing-files/order-${order.id}/${tag}${i}_${fileName}`;
    await putObject(key, bytes, 'application/pdf');
    await saveDrawingFile({ kind: 'PRODUCTION', orderId: order.id, approvedDrawingId: null, drawingNo: `CB/${DOCKET}/PD/P-${m}`, basisDrawingNo: 'CV-23-2/7-2026', revision: '2', sheet: null, marks: [m], fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'UPLOAD', orderDocumentId: null }, authUser);
    filed++;
  }
  for (const a of asm) {
    const bytes = a.pages ? await pageOf(a.pages) : ctx.files[a.file!];
    const fileName = a.file ?? `CB_${DOCKET}_PD_R2_changes_templates.pdf`;
    const key = `drawing-files/order-${order.id}/${tag}${a.key}_${fileName}`;
    await putObject(key, bytes, 'application/pdf');
    // Stored as kind ASSEMBLY (run #98 applied 11-12-2026); the file Kind union does not list it.
    await saveDrawingFile({ kind: 'ASSEMBLY' as never, orderId: order.id, approvedDrawingId: null, drawingNo: a.drawingNo, basisDrawingNo: 'CV-23-2/7-2026', revision: '2', sheet: null, marks: [], fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'UPLOAD', orderDocumentId: null }, authUser);
  }
  summary.push({ item: 'Drawings filed', value: `${filed} part drawings + ${asm.length} assembly drawings` });

  // 3. Production plan on the R2 BOM.
  try {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    await generateProductionPlan(order.id, authUser, 'INCREMENTAL');
    summary.push({ item: 'Production plan', value: 're-run (jobs with cards / bookings kept)' });
  } catch (e) {
    summary.push({ item: 'Production plan', value: `NOT re-run: ${(e as Error).message}` });
  }

  return { Summary: summary, 'BOM changes': bomRows, 'Part drawings': drawRows, 'Open points': open };
}

/** Undo of LCC_R2_1112 (see the header). */
export async function undoLccR2(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const done: string[] = [];
  const files = (await c.query<{ id: number }>('SELECT id FROM drawing_files WHERE uploaded_by_name = $1', [runUser])).rows.map((r) => r.id);
  if (files.length) {
    const back = await c.query("UPDATE drawing_files SET status = 'CURRENT', superseded_by_id = NULL WHERE superseded_by_id = ANY($1::int[])", [files]);
    await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [files]);
    done.push(`${files.length} drawing file(s) deleted, ${back.rowCount} superseded back to current`);
  }
  const ind = await c.query("DELETE FROM rm_indents WHERE created_by_name = $1 AND status = 'DRAFT' AND kind = 'SUPPLEMENTARY'", [runUser]);
  done.push(`${ind.rowCount} supplementary draft indent(s) deleted`);
  const bp = bk('bom_pieces');
  if (bp) {
    const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'bom_pieces' AND user_name = $1`, [runUser])).rows.map((r) => Number(r.id));
    if (ids.length) {
      const r = await c.query(`UPDATE bom_pieces x SET length_mm = b.length_mm, total_qty = b.total_qty, sets = b.sets, unit_wt_kg = b.unit_wt_kg, total_wt_kg = b.total_wt_kg FROM ${bp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids]);
      const d = await c.query(`DELETE FROM bom_pieces WHERE id = ANY($1::int[]) AND id NOT IN (SELECT id FROM ${bp})`, [ids]);
      done.push(`${r.rowCount} BOM row(s) restored, ${d.rowCount} added row(s) deleted`);
    }
  }
  const bu = bk('bom_uploads');
  if (bu) await c.query(`UPDATE bom_uploads x SET override_note = b.override_note FROM ${bu} b WHERE x.id = b.id AND x.override_note LIKE '%${LCC_R2_JOB}%'`);
  const pj = bk('production_jobs');
  const pl = bk('production_job_lines');
  if (pj && pl) {
    const ord = (await c.query<{ id: number }>(`SELECT id FROM orders WHERE po_number LIKE '%${PO}%'`)).rows.map((r) => r.id);
    if (ord.length === 1) {
      // Re-planned jobs without bookings go (a job booked since is kept).
      const del = await c.query("DELETE FROM production_jobs j WHERE j.order_id = $1 AND j.created_by_name = $2 AND NOT EXISTS (SELECT 1 FROM production_job_lines l JOIN production_job_bookings b ON b.job_line_id = l.id WHERE l.job_id = j.id)", [ord[0], runUser]);
      const ins = await c.query(`INSERT INTO production_jobs SELECT * FROM ${pj} b WHERE b.order_id = $1 AND b.id NOT IN (SELECT id FROM production_jobs)`, [ord[0]]);
      await c.query(`INSERT INTO production_job_lines SELECT * FROM ${pl} b WHERE b.job_id IN (SELECT id FROM ${pj} WHERE order_id = $1) AND b.id NOT IN (SELECT id FROM production_job_lines)`, [ord[0]]);
      done.push(`${del.rowCount} re-planned job(s) deleted, ${ins.rowCount} job(s) restored with their lines`);
    }
  }
  return done.join('; ');
}
