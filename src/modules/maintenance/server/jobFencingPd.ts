// FENCING_PD_1212 (Puja 12-12-2026, rule 248): part drawings – one sheet per BOM mark – with production-stage and
// assembly-stage guidelines for the Assam DTR fencing (order 9 OZ26826-003 / CEE-000538 and order 29 OZ26D08-001 /
// CEE-000542, same marks) and the KESCo Kanpur DTR fencing (order 26 N926Y-00023 / CEE-000536), mapped under each order.
//  Sheet   = CB/<docket>/PD/P-<mark>, next revision: page 1 = the production drawing (Lanarsy format: front view, holes
//            from end A, process stages), page 2 = 3D view with numbered stage balloons + PRODUCTION STAGES table + part
//            data (qty / set × sets, kg/m, unit / total wt). Values from the order's ✓ Correct BOM line and the captured
//            approved-sheet geometry only; holes / tolerance / weld size not on the approved drawing = red TO CONFIRM.
//            Order 29 gets its own sheets (its PO in the title block – rule 207 never files a sheet naming another PO),
//            drawn from the same data as order 9.
//  Guides  = ASSEMBLY-STAGE GUIDELINES per sub-assembly, CB/<docket>/AG-<n> (Assam 5, KESCo 3); one combined PDF per
//            order CB/<docket>/PD-SET (all sheets + guides) – its /api/drawings/open?id= link is in the report.
//  Mapping = the new sheet is the mark's CURRENT production drawing (BOM Drawing column, production card, indent
//            "Production drawing" column, order drawings list follow the current sheet); the older sheet of the mark and
//            the combined sheets of the order are SUPERSEDED with history (edit_logs). A mark validated on its older
//            sheet keeps production going: "Validated via <old no.> r<rev> (same data)"; GM approval is separate.
//  Approval = one PART_DRAWINGS_RELEASE request per order to Puja; Approve = every sheet of the request "Approved for
//            production – GM" (drawing_validations VALIDATED by the approver).
//  Input   = orders=9,29,26 (default) · stamp=yes (KESCo sheets stamped "ADVANCE – SUBJECT TO MC / RE-APPROVAL"; default
//            off: MC R826Y-063 received 02-12-2026 and the KESCo-approved revised drawing received 04-12-2026).
//  Undo    = the run's files, validations and pending requests deleted; superseded sheets current again.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import type { PartDrawingModel, PartHole } from '@/lib/fabdrawing/partAssembly';
import type { AssemblyGuideModel, FinishKind, SheetExtras } from '@/lib/fabdrawing/fencingSheets';

export const FENCING_PD_JOB = 'FENCING_PD_1212';
export const FENCING_PD_LABEL =
  'Fencing part drawings with production-stage and assembly-stage guidelines (Puja 12-12-2026, rule 248): Assam DTR fencing orders OZ26826-003 (CEE-000538) and OZ26D08-001 (CEE-000542), KESCo Kanpur N926Y-00023 (CEE-000536). One sheet per BOM mark (CB/<docket>/PD/P-<mark>, next revision): production drawing + 3D view with stage balloons + production stages table + part data; assembly-stage guideline sheets per sub-assembly (AG-n); one combined PDF per order (PD-SET). Values only from the ✓ Correct BOM and the approved drawing – the rest red TO CONFIRM. Older sheets and combined sheets superseded with history; validation carried over when the data is the same; one approval request per order to Puja. Undo restores all.';
export const FENCING_PD_INPUT_HELP = 'orders=9,29,26 (default) · stamp=yes – KESCo sheets stamped "ADVANCE – SUBJECT TO MC / RE-APPROVAL" (default off: MC and KESCo approval received)';

type Row = Record<string, unknown>;
const STAMP = 'ADVANCE – SUBJECT TO MC / RE-APPROVAL';
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const nk = (m: string | null | undefined) => String(m ?? '').toUpperCase().replace(/\s+/g, '');
const num = (d: { toNumber(): number } | null | undefined) => (d == null ? null : d.toNumber());
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

interface Family {
  kind: 'ASSAM' | 'KESCO';
  finish: FinishKind;
  finishText: string;
  approvedRef: string;
  approvedNo: string;
}
const ASSAM: Family = {
  kind: 'ASSAM',
  finish: 'GALV',
  finishText: 'Hot dip galvanised – IS 2629 / IS 4759',
  approvedRef: 'RDSS/ASSAM/22 Rev 0 (file #235) + GTP Laser Fencing Design (file #210)',
  approvedNo: 'RDSS/ASSAM/22',
};
const KESCO: Family = {
  kind: 'KESCO',
  finish: 'PAINT',
  // No "galvanis…" word here: the page-1 process stages add a galvanising stage for any finish that names it.
  finishText: 'Painted – red-oxide primer + 2 coats bus-green enamel (KESCo GTP / MC R826Y-063)',
  approvedRef: 'KESCo revised approved drawing 04-12-2026 (file #809 / #189) + fabrication drawings CB/KESCo/FEN/01-05 Rev 1 (file #168)',
  approvedNo: 'KESCo-DTR-FENCING-TYPE-A',
};
const familyOf = (docket: string | null) => (docket === 'CEE-000536' ? KESCO : ASSAM);

/** Welding of a mark (sub-assembly it is welded in); null = not welded. Weld size / WPS not on the approved drawings. */
export function weldOf(kind: Family['kind'], mark: string): SheetExtras['weld'] {
  const m = nk(mark).replace(/^\d-/, '');
  if (kind === 'KESCO') {
    if (/^FC[AHV]-|^FTB-/.test(m)) return { joins: 'panel / gate frame (uprights FCA-1, horizontals FCH, verticals FCV, tie FTB-1)', size: null, wps: null };
    if (/^FH-/.test(m)) return { joins: 'gate hinge – gate frame to post', size: null, wps: null };
    if (/^FLP-/.test(m)) return { joins: 'pad-lock support on the gate', size: null, wps: null };
    return null;
  }
  if (m === 'A1') return { joins: 'post A1 + hinge pins A1-KIT2 + washers A1-KIT; belting B1 / B2 / B3', size: null, wps: null };
  if (m === 'A2') return { joins: 'post A2 + latch pipe A2 KIT; belting B1 / B2 / B3', size: null, wps: null };
  if (m === 'A3') return { joins: 'belting B1 / B2 / B3 to the post', size: null, wps: null };
  if (/^B[123]$/.test(m)) return { joins: 'belting to posts A1 / A2 / A3', size: null, wps: null };
  if (m === 'A1-KIT2' || m === 'A1-KIT') return { joins: 'hinge on post A1 (pin A1-KIT2 + washer A1-KIT)', size: null, wps: null };
  if (m === 'A2KIT') return { joins: 'latch pipe on post A2', size: null, wps: null };
  if (/^G-1/.test(m) || m === 'K1') return { joins: 'gate frame G-1 (G-1 × 3, G-1 KIT-2 × 2, infill G-1 KIT-3, hinge plates K1)', size: null, wps: null };
  if (m === 'L1KIT-1' || m === 'L1KIT-2') return { joins: 'latch L1 on the gate (plate L1 KIT-1, washers L1 KIT-2)', size: null, wps: null };
  return null;
}

/** Open points of a mark found in mail (12-12-2026 check) – printed red, never applied. */
export function mailOpenPoints(kind: Family['kind'], mark: string): string[] {
  const m = nk(mark);
  const out: string[] = [];
  if (kind === 'ASSAM') {
    if (m === 'K1') out.push('Cut length: BOM 300 mm, Satya (mail 03-12-2026) calculates about 78–80 mm; not dimensioned on the approved drawing – confirm before cutting.');
    if (m === 'M1' || m === 'M2') out.push('HOLD – do not cut: hole dia / pitch to match the posts not confirmed (Puja mails 08-12 and 11-12-2026).');
    if (m === 'B1' || m === 'B2') out.push('Qty per set: BOM B1 2 / B2 4; job card B1 4 / B2 2 (Satya mail 03-12-2026) – confirm.');
    if (m === 'G-1KIT-3') out.push('Qty per set 7 or 9 (Puja mail 08-12-2026) – confirm.');
    if (m === 'G-1') out.push('Cut length 950 or 995 mm (Puja mail 08-12-2026) – confirm.');
    if (m === 'L1KIT-2') out.push('Locking washer: planning L2 is 65 mm, stock pieces cut at 50 mm (Satya mail 03-12-2026) – confirm the length.');
  } else {
    if (/^\d-FCH-2$/.test(m)) out.push('Length: KESCo-approved drawing 04-12-2026 = 1940 mm (cutting order 11-12-2026 trims 2000 to 1940); BOM Rev 1 = 2000 mm – confirm and correct the BOM.');
    if (/^3-/.test(m)) out.push('Type B (without wire mesh) as per the approved GTP 18-09-2026 – confirm against the KESCo-approved drawing.');
  }
  return out;
}

interface GuideDef {
  no: number;
  title: string;
  marks: string[];
  notes: string[];
  toConfirm: string[];
  trialFit: boolean;
  welded: boolean;
}
export function guideDefs(kind: Family['kind']): GuideDef[] {
  if (kind === 'ASSAM')
    return [
      { no: 1, title: 'Post A1 with hinge pins A1-KIT2 and washers A1-KIT', marks: ['A1', 'A1-KIT2', 'A1-KIT'], notes: ['2 hinge pins per post at the gate hinge positions; washer A1-KIT under each pin.', 'Pin vertical and in line with the gate hinge plates K1.'], toConfirm: ['Hinge pin positions on A1 from the base – not dimensioned on RDSS/ASSAM/22.'], trialFit: false, welded: true },
      { no: 2, title: 'Post A2 with latch pipe A2 KIT', marks: ['A2', 'A2 KIT'], notes: ['Latch pipe at the latch height, in line with latch L1 on the gate.'], toConfirm: ['Latch pipe height on A2 – confirm from the approved drawing.'], trialFit: false, welded: true },
      { no: 3, title: 'Gate G-1: frame G-1 + G-1 KIT-2, infill G-1 KIT-3, hinge plates K1, latch L1 / L1 KIT-1 / L1 KIT-2', marks: ['G-1', 'G-1 KIT-2', 'G-1 KIT-3', 'K1', 'L1', 'L1 KIT-1', 'L1 KIT-2'], notes: ['Frame: 3 horizontals G-1 and 2 verticals G-1 KIT-2; infill bars G-1 KIT-3 at the pitch of the approved drawing.', 'Hinge plates K1 on the hinge side, in line with the A1 hinge pins.', 'Latch L1 with plate L1 KIT-1 and washers L1 KIT-2 on the latch side.', 'Trial fit on post A1 (hinge) and A2 (latch) before galvanising – the gate goes as one assembly.'], toConfirm: ['K1 cut length (300 vs 78–80 mm) and G-1 KIT-3 qty per set (7 or 9).'], trialFit: true, welded: true },
      { no: 4, title: 'Belting B1 / B2 / B3 to posts A1 / A2 / A3', marks: ['B1', 'B2', 'B3', 'A1', 'A2', 'A3'], notes: ['B1 long side, B2 short sides, B3 gate side – positions from RDSS/ASSAM/22.', 'Shop trial: posts square and at the plan spacing before the belting is welded.'], toConfirm: ['Shop or site welding of the belting – as per the approved drawing.', 'B1 / B2 qty per set (BOM vs job card).'], trialFit: false, welded: true },
      { no: 5, title: 'Mesh clamp strips M1 / M2 (bolted to the posts)', marks: ['M1', 'M2', 'A1', 'A2', 'A3'], notes: ['M1 on the posts, M2 at the gate-side posts; mesh held between the strip and the post.'], toConfirm: ['HOLD – hole dia / pitch to match the posts not confirmed. Do not cut M1 / M2.'], trialFit: false, welded: false },
    ];
  return [
    { no: 1, title: 'Panel frame Type A (1-): uprights FCA-1, horizontals FCH-1/2/3, verticals FCV-1 @ 0.5 m, tie FTB-1, welded wire fabric', marks: ['1-FCA-1', '1-FCH-1', '1-FCH-2', '1-FCH-3', '1-FCV-1', '1-FTB-1'], notes: ['Welded steel wire fabric (10 SWG, 50 x 50 mesh as per the KESCo-approved drawing) welded to the frame.', 'Vertical strips FCV-1 40x5 at 0.5 m on the fabric (MC item 7.08).'], toConfirm: ['FCH-2 length 1940 (approved drawing) vs 2000 (BOM).'], trialFit: false, welded: true },
    { no: 2, title: 'Panel frame Type B (3-): uprights FCA-1, horizontals FCH-1/2/3, verticals FCV-1 @ 75 mm, tie FTB-1 (no mesh)', marks: ['3-FCA-1', '3-FCH-1', '3-FCH-2', '3-FCH-3', '3-FCV-1', '3-FTB-1'], notes: ['Vertical strips FCV-1 40x5 at 75 mm (MC item 7.09), no wire fabric.'], toConfirm: ['Type B as per the approved GTP 18-09-2026 – confirm against the KESCo-approved drawing.'], trialFit: false, welded: true },
    { no: 3, title: 'Gate, hinges FH-1 and pad-lock supports FLP-1 / FLP-2 (Type A and B)', marks: ['1-FCV-2', '1-FH-1', '1-FLP-1', '1-FLP-2', '3-FCV-2', '3-FH-1', '3-FLP-1', '3-FLP-2'], notes: ['3 hinges FH-1 per gate; pad-lock supports FLP-1 / FLP-2 in line when the gate is shut.', 'Trial fit of the gate on the hinges and the pad-lock before painting.', 'Galvanised pieces used for hinges / pad-lock supports are painted over (KESCo paint requirement).'], toConfirm: [], trialFit: true, welded: true },
  ];
}

interface MarkPlan {
  orderId: number;
  mark: string;
  model: PartDrawingModel;
  extras: SheetExtras;
  drawingNo: string;
  revision: string;
  supersede: { id: number; drawingNo: string; revision: string }[];
  carry: { from: string; by: string | null; at: Date | null } | null;
  holesFrom: string;
}
interface OrderPlan {
  order: { id: number; poNumber: string; docketNo: string | null };
  family: Family;
  uploadId: number;
  marks: MarkPlan[];
  guides: AssemblyGuideModel[];
  combined: { id: number; drawingNo: string; revision: string }[];
  setNo: string;
}

/** The plan of one order (no write). */
export async function planFencingOrder(orderId: number, user: { name: string }, opts: { stamp: boolean }): Promise<OrderPlan> {
  const { prisma } = await import('@/lib/prisma');
  const { clientLabel, projectRef } = await import('@/lib/orders/clientRef');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true } });
  if (!order) throw new Error(`Order #${orderId} not found.`);
  const family = familyOf(order.docketNo);
  const upload = await prisma.bomUpload.findFirst({ where: { orderId, status: 'CORRECT' }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!upload) throw new Error(`${order.poNumber}: no ✓ Correct BOM.`);
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });
  const files = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION', status: 'CURRENT' }, select: { id: true, drawingNo: true, revision: true, marks: true, meta: true } });
  const allRevs = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION' }, select: { drawingNo: true, revision: true } });
  const vals = await prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null, status: 'VALIDATED' }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, validatedByName: true, validatedAt: true } });
  let captured: Map<string, { captured: { holes: PartHole[] | null; bends: { positionMm: number; angleDeg: number }[] | null }; features: unknown[]; sheet: { holes?: PartHole[] | null; bends?: { positionMm: number; angleDeg: number }[] | null } | null }> = new Map();
  try {
    const { markCaptured } = await import('@/modules/drawingValidation/server/service');
    captured = (await markCaptured(orderId)) as unknown as typeof captured;
  } catch {
    // Geometry capture not available: holes stay TO CONFIRM.
  }
  const marksOf = (f: { marks: string | null }) => [...new Set(String(f.marks ?? '').split(',').map(nk).filter(Boolean))];
  const combined = files.filter((f) => marksOf(f).length > 1).map((f) => ({ id: f.id, drawingNo: f.drawingNo, revision: f.revision }));
  const docket = order.docketNo ?? `ORD-${orderId}`;
  const date = ist(new Date());
  const ctx: PartDrawingModel['ctx'] = {
    company: COMPANY,
    poNumber: order.poNumber,
    client: clientLabel(order) || order.client,
    projectRef: projectRef(order),
    state: order.state ?? null,
    parent: { drawingNo: family.approvedNo, revision: null, approvalRef: null, available: true, sheet: true },
    finish: family.finishText,
    date,
    preparedBy: user.name,
  };
  const stamp = opts.stamp && family.kind === 'KESCO' ? STAMP : null;
  const seen = new Set<string>();
  const marks: MarkPlan[] = [];
  for (const p of pieces) {
    const mk = nk(p.markNo);
    if (!mk || seen.has(mk)) continue;
    seen.add(mk);
    const drawingNo = `CB/${docket}/PD/P-${mk}`;
    const revs = allRevs.filter((r) => nk(r.drawingNo) === nk(drawingNo)).map((r) => Number(r.revision.replace(/\D/g, '')) || 0);
    const revision = String(revs.length ? Math.max(...revs) + 1 : 0);
    const own = files.filter((f) => marksOf(f).length === 1 && marksOf(f)[0] === mk);
    const prevModel = own.map((f) => ((f.meta as { pageModels?: PartDrawingModel[] } | null)?.pageModels ?? [])[0]).find(Boolean) ?? null;
    const cap = captured.get(String(p.markNo ?? '').trim().toUpperCase()) ?? captured.get(mk);
    const capHoles = cap?.sheet?.holes ?? cap?.captured?.holes ?? null;
    const holes = capHoles ?? prevModel?.holes ?? null;
    const bends = cap?.sheet?.bends ?? cap?.captured?.bends ?? prevModel?.bends ?? null;
    const holesFrom = capHoles ? 'approved sheet (captured)' : prevModel?.holes ? 'previous sheet' : 'not captured – TO CONFIRM';
    const qtyPerSet = num(p.qtyPerSet) ?? 0;
    const sets = num(p.sets) ?? 0;
    const totalQty = num(p.totalQty) ?? Math.round(qtyPerSet * sets);
    const kgPerM = num(p.kgPerM);
    const L = p.lengthMm ?? null;
    const unit = kgPerM != null && L ? Math.round(kgPerM * L) / 1000 : num(p.unitWtKg);
    const vText = vals.find((v) => nk(v.markNo) === mk && (own.some((f) => v.drawingRef === `DF:${f.id}`) || combined.some((f) => v.drawingRef === `DF:${f.id}`)));
    const fromFile = vText ? [...own, ...files].find((f) => vText.drawingRef === `DF:${f.id}`) : null;
    // KESCo Type B (3-) follows the Satwik / KESCo GTP of 19-09-2026; Type A the KESCo-approved revised drawing.
    const typeB = family.kind === 'KESCO' && /^3-/.test(mk);
    const approvedNo = typeB ? 'Satwik / KESCo 19-09-2026' : family.approvedNo;
    const markCtx: PartDrawingModel['ctx'] = typeB ? { ...ctx, parent: { ...ctx.parent, drawingNo: approvedNo, revision: '0' } } : ctx;
    const extras: SheetExtras = {
      finish: family.finish,
      finishText: family.finishText,
      kgPerM,
      lengthTol: null,
      weld: weldOf(family.kind, mk),
      bomLine: `BOM upload #${upload.id} row ${p.rowNo} – ${p.markNo} ${p.section ?? ''} × ${L ?? '?'} mm`,
      approvedRef: typeB ? 'Satwik / KESCo 19-09-2026 Rev 0 – approved GTP (file #166)' : family.approvedRef,
      stamp,
      statusText: `Rev R${revision} – ISSUED FOR PRODUCTION – approved for production only after GM validation`,
      openPoints: mailOpenPoints(family.kind, mk),
    };
    const model: PartDrawingModel = {
      kind: 'PART',
      ref: { drawingNo, rev: `R${revision}`, status: 'ISSUED FOR PRODUCTION – pending GM validation' },
      ctx: markCtx,
      mark: String(p.markNo).trim(),
      member: (p.description ?? String(p.markNo)).split(' – ').slice(0, 2).join(' – ').slice(0, 80),
      item: family.kind === 'ASSAM' ? 'DTR fencing (Assam RDSS)' : 'DTR fencing (KESCo Kanpur RDSS)',
      section: p.section ?? '',
      lengthMm: L,
      qtyPerSet,
      sets,
      totalQty,
      unitWtKg: unit,
      operations: [],
      basis: `BOM ${upload.id} row ${p.rowNo}; holes: ${holesFrom}`,
      toConfirm: [...(holes === null ? ['Holes not captured – take dia and positions from the approved drawing (TO CONFIRM)'] : []), `Cut-length tolerance – not on the approved drawing (TO CONFIRM; no generic tolerance)`],
      assemblyDrawingNo: `CB/${docket}/AG-${guideDefs(family.kind).find((g) => g.marks.some((x) => nk(x) === mk))?.no ?? '–'}`,
      holes,
      bends,
      features: (prevModel?.features as PartDrawingModel['features']) ?? [],
      holesNeverAssumed: true,
      bom: { section: p.section ?? null, lengthMm: L },
    };
    marks.push({
      orderId,
      mark: String(p.markNo).trim(),
      model,
      extras,
      drawingNo,
      revision,
      supersede: own.map((f) => ({ id: f.id, drawingNo: f.drawingNo, revision: f.revision })),
      carry: vText && fromFile ? { from: `${fromFile.drawingNo} r${fromFile.revision}`, by: vText.validatedByName, at: vText.validatedAt } : null,
      holesFrom,
    });
  }
  const byMark = new Map(marks.map((m) => [nk(m.mark), m]));
  const guides: AssemblyGuideModel[] = guideDefs(family.kind).map((g) => ({
    drawingNo: `CB/${docket}/AG-${g.no}`,
    rev: 'R0',
    title: g.title,
    ctx,
    approvedRef: family.approvedRef,
    finish: family.finish,
    sets: marks[0]?.model.sets ?? 0,
    parts: g.marks
      .map((x) => byMark.get(nk(x)))
      .filter((m): m is MarkPlan => !!m)
      .map((m) => ({ mark: m.mark, member: m.model.member, section: m.model.section, lengthMm: m.model.lengthMm, qtyPerSet: m.model.qtyPerSet, drawingNo: `${m.drawingNo} R${m.revision}` })),
    notes: g.notes,
    toConfirm: g.toConfirm,
    trialFit: g.trialFit,
    welded: g.welded,
    stamp,
    statusText: 'Rev R0 – ISSUED FOR PRODUCTION – approved for production only after GM validation',
  }));
  return { order: { id: order.id, poNumber: order.poNumber, docketNo: order.docketNo }, family, uploadId: upload.id, marks, guides, combined, setNo: `CB/${docket}/PD-SET` };
}

/** PDF of one mark: page 1 production drawing, page 2 3D view + production stages. */
export async function markPdf(m: MarkPlan): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { renderGeneratedDrawingPdf } = await import('@/lib/fabdrawing/partAssembly');
  const { addA3, renderStagePage } = await import('@/lib/fabdrawing/fencingSheets');
  const doc = await PDFDocument.load(await renderGeneratedDrawingPdf(m.model));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  renderStagePage(addA3(doc, font, bold), m.model, m.extras);
  doc.setTitle(`${m.drawingNo} Rev R${m.revision}`);
  return Buffer.from(await doc.save());
}

export async function guidePdf(g: AssemblyGuideModel): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { addA3, renderGuidePage } = await import('@/lib/fabdrawing/fencingSheets');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  renderGuidePage(addA3(doc, font, bold), g);
  doc.setTitle(`${g.drawingNo} Rev ${g.rev}`);
  return Buffer.from(await doc.save());
}

export async function mergePdfs(parts: Buffer[]): Promise<Buffer> {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  for (const b of parts) {
    const src = await PDFDocument.load(b);
    for (const pg of await out.copyPages(src, src.getPageIndices())) out.addPage(pg);
  }
  return Buffer.from(await out.save());
}

export function parseFencingInput(input: Record<string, unknown> | null | undefined): { orders: number[]; stamp: boolean } {
  const o = String(input?.orders ?? '9,29,26')
    .split(/[,\s|]+/)
    .map(Number)
    .filter((x) => Number.isInteger(x) && x > 0);
  return { orders: o.length ? o : [9, 29, 26], stamp: /^(y|yes|true|1|on)$/i.test(String(input?.stamp ?? '')) };
}

export async function runFencingPd(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const runUser = user ?? { id: 0, name: 'dry run' };
  const { prisma } = await import('@/lib/prisma');
  const opts = parseFencingInput(ctx.input);
  const summary: Row[] = [];
  const sheets: Row[] = [];
  const guidesRows: Row[] = [];
  const confirmRows: Row[] = [];
  const links: Row[] = [];
  const plans: OrderPlan[] = [];
  for (const id of opts.orders) plans.push(await planFencingOrder(id, runUser, opts));
  for (const pl of plans) {
    summary.push({ item: `${pl.order.poNumber} (${pl.order.docketNo})`, value: `${pl.marks.length} part sheets (${pl.marks.filter((m) => m.supersede.length).length} re-issued, ${pl.marks.filter((m) => !m.supersede.length).length} new), ${pl.guides.length} assembly guideline sheets, ${pl.combined.length} combined sheet(s) superseded · BOM upload #${pl.uploadId} · ${pl.family.kind === 'KESCO' ? 'painted' : 'galvanised'}${opts.stamp && pl.family.kind === 'KESCO' ? ` · stamp "${STAMP}"` : ''}` });
    for (const m of pl.marks) {
      sheets.push({ order: pl.order.poNumber, mark: m.mark, sheet: `${m.drawingNo} R${m.revision}`, replaces: m.supersede.map((s) => `${s.drawingNo} r${s.revision}`).join(', ') || 'NEW sheet', section: m.model.section, lengthMm: m.model.lengthMm ?? 'TO CONFIRM', qty: `${m.model.qtyPerSet} / set × ${m.model.sets} = ${m.model.totalQty}`, holes: m.holesFrom, validation: m.carry ? `carried: validated via ${m.carry.from} (same data)` : 'PENDING – waits for validation' });
      const open = [...m.extras.openPoints, ...(m.model.holes === null ? ['holes not captured'] : []), 'cut-length tolerance not on the approved drawing', ...(m.extras.weld ? ['weld size / WPS'] : [])];
      confirmRows.push({ order: pl.order.poNumber, mark: m.mark, toConfirm: open.join(' · ') });
    }
    for (const g of pl.guides) guidesRows.push({ order: pl.order.poNumber, sheet: `${g.drawingNo} ${g.rev}`, title: g.title, parts: g.parts.map((p) => p.mark).join(', '), toConfirm: g.toConfirm.join(' · ') || '–' });
    for (const c of pl.combined) links.push({ order: pl.order.poNumber, action: 'combined sheet superseded', file: `${c.drawingNo} r${c.revision} (#${c.id})` });
  }
  summary.push({ item: 'Approval', value: `one "Part drawings – approve for production" request per order to Puja (${plans.length})` });
  summary.push({ item: 'Word "lot"', value: 'not used on the sheets (transaction / line item)' });
  if (!apply) return { Summary: summary, Sheets: sheets, 'Assembly guidelines': guidesRows, 'TO CONFIRM': confirmRows, Links: links };

  // ---------------------------------------------------------------- apply
  const { putObject } = await import('@/lib/s3');
  const u = await prisma.user.findUnique({ where: { id: user!.id }, select: { username: true, role: true } });
  const authUser = { id: user!.id, username: u?.username ?? 'system', name: user!.name, role: (u?.role ?? 'Admin') as never };
  const tag = Date.now().toString(36);
  const log = (tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string) =>
    prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: newValue.slice(0, 5000), userId: user!.id, userName: user!.name } });
  const file = async (orderId: number, kind: string, drawingNo: string, revision: string, marks: string[], fileName: string, bytes: Buffer, meta: unknown) => {
    const key = `drawing-files/order-${orderId}/${tag}_${fileName}`;
    await putObject(key, bytes, 'application/pdf');
    const f = await prisma.drawingFile.create({
      data: { kind, orderId, approvedDrawingId: null, drawingNo, basisDrawingNo: null, revision, sheet: null, marks: marks.length ? marks.join(',') : null, fileName, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, status: 'CURRENT', source: 'UPLOAD', uploadedById: user!.id, uploadedByName: user!.name, meta: JSON.parse(JSON.stringify(meta)) },
    });
    await log('drawing_files', f.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ kind, orderId, drawingNo, revision, marks, fileName, job: FENCING_PD_JOB, rule: 248 }));
    return f.id;
  };
  const supersede = async (id: number, byId: number, why: string) => {
    const o = await prisma.drawingFile.findUnique({ where: { id }, select: { status: true, revision: true } });
    if (!o || o.status !== 'CURRENT') return;
    await prisma.drawingFile.update({ where: { id }, data: { status: 'SUPERSEDED', supersededById: byId } });
    await log('drawing_files', id, 'status', `CURRENT (Rev ${o.revision})`, `SUPERSEDED by file #${byId} – ${why} (${FENCING_PD_JOB})`);
  };
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  for (const pl of plans) {
    const fileIds: number[] = [];
    const pdfs: Buffer[] = [];
    for (const m of pl.marks) {
      const bytes = await markPdf(m);
      pdfs.push(bytes);
      const id = await file(pl.order.id, 'PRODUCTION', m.drawingNo, m.revision, [m.mark], `${m.drawingNo.replace(/\//g, '_')}_R${m.revision}.pdf`, bytes, { fencingPd: { rule: 248, job: FENCING_PD_JOB, extras: m.extras, holesFrom: m.holesFrom }, pageMarks: [m.mark], partModel: m.model });
      fileIds.push(id);
      for (const s of m.supersede) await supersede(s.id, id, `re-issued as ${m.drawingNo} R${m.revision} with production / assembly-stage guidelines`);
      const v = await prisma.drawingValidation.create({
        data: {
          orderId: pl.order.id, unitKind: 'PART', markNo: m.mark, drawingRef: `DF:${id}`, drawingNo: m.drawingNo, revision: m.revision, approvedDrawingNo: m.model.ctx.parent.drawingNo ?? pl.family.approvedNo, approvedFileId: null,
          status: m.carry ? 'VALIDATED' : 'PENDING',
          data: JSON.parse(JSON.stringify({ section: m.model.section, lengthMm: m.model.lengthMm, holes: m.model.holes ?? null, bends: m.model.bends ?? null })),
          remarks: m.carry ? `Validated via ${m.carry.from} (same data) – by ${m.carry.by ?? '–'} (${FENCING_PD_JOB}); GM approval for production pending` : `New sheet (${FENCING_PD_JOB}) – waits for validation`,
          validatedById: null, validatedByName: m.carry ? `${m.carry.by ?? 'validated before'} (via ${m.carry.from})` : null, validatedAt: m.carry ? (m.carry.at ?? new Date()) : null, createdByName: user!.name,
        },
      });
      await log('drawing_validations', v.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ mark: m.mark, drawingRef: `DF:${id}`, status: v.status, job: FENCING_PD_JOB }));
    }
    const firstId = fileIds[0] ?? 0;
    for (const c of pl.combined) await supersede(c.id, firstId, 'combined sheet replaced by one sheet per mark (rule 216 / 248)');
    const gBytes: Buffer[] = [];
    for (const g of pl.guides) {
      const b = await guidePdf(g);
      gBytes.push(b);
      await file(pl.order.id, 'ASSEMBLY', g.drawingNo, g.rev, [], `${g.drawingNo.replace(/\//g, '_')}_${g.rev}.pdf`, b, { fencingPd: { rule: 248, job: FENCING_PD_JOB, guide: g.title } });
    }
    const setId = await file(pl.order.id, 'ASSEMBLY', pl.setNo, '0', [], `${pl.setNo.replace(/\//g, '_')}_all_part_drawings_and_guidelines.pdf`, await mergePdfs([...pdfs, ...gBytes]), { fencingPd: { rule: 248, job: FENCING_PD_JOB, combinedOf: fileIds } });
    links.push({ order: pl.order.poNumber, action: 'combined part-drawing PDF', file: `/api/drawings/open?id=${setId}` });
    try {
      const r = await createApprovalRequest(
        {
          type: 'PART_DRAWINGS_RELEASE',
          orderId: pl.order.id,
          reason: `Part drawings with production / assembly-stage guidelines issued for ${pl.order.poNumber} (${FENCING_PD_JOB}, rule 248) – GM validation before "Approved for production". Combined PDF: /api/drawings/open?id=${setId}`,
          payload: { poNumber: pl.order.poNumber, fileIds, setFileId: setId, count: fileIds.length, marks: pl.marks.map((m) => m.mark) },
        },
        authUser,
      );
      links.push({ order: pl.order.poNumber, action: 'approval request to Puja', file: `#${r.id}` });
    } catch (e) {
      links.push({ order: pl.order.poNumber, action: 'approval request NOT raised', file: (e as Error).message });
    }
  }
  summary.push({ item: 'Filed', value: `${plans.reduce((a, p) => a + p.marks.length, 0)} part sheets, ${plans.reduce((a, p) => a + p.guides.length, 0)} guideline sheets, ${plans.length} combined PDFs` });
  return { Summary: summary, Sheets: sheets, 'Assembly guidelines': guidesRows, 'TO CONFIRM': confirmRows, Links: links };
}

/** Approve of a PART_DRAWINGS_RELEASE request: every sheet "Approved for production – GM". */
export async function applyPartDrawingsRelease(p: Record<string, unknown>, remark: string, admin: { id: number; name: string }, requestId: number): Promise<string> {
  const { prisma } = await import('@/lib/prisma');
  const ids = (Array.isArray(p.fileIds) ? p.fileIds : []).map(Number).filter((x) => x > 0);
  const files = await prisma.drawingFile.findMany({ where: { id: { in: ids }, status: 'CURRENT' }, select: { id: true, orderId: true, drawingNo: true, revision: true, marks: true } });
  let n = 0;
  for (const f of files) {
    const mark = String(f.marks ?? '').split(',')[0];
    if (!f.orderId || !mark) continue;
    const v = await prisma.drawingValidation.create({
      data: { orderId: f.orderId, unitKind: 'PART', markNo: mark, drawingRef: `DF:${f.id}`, drawingNo: f.drawingNo, revision: f.revision, status: 'VALIDATED', remarks: `Approved for production – GM (request #${requestId})${remark ? `: ${remark}` : ''}`.slice(0, 1000), validatedById: admin.id, validatedByName: `${admin.name} (GM – approved for production)`, validatedAt: new Date(), createdByName: admin.name },
    });
    await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: v.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `Approved for production – GM, ${f.drawingNo} r${f.revision} (request #${requestId})`, userId: admin.id, userName: admin.name } });
    n++;
  }
  return `${n} part sheet(s) approved for production${files.length < ids.length ? ` (${ids.length - files.length} no longer current – skipped)` : ''}.`;
}

/** Undo of FENCING_PD_1212. */
export async function undoFencingPd(c: PgClient, runUser: string): Promise<string> {
  const files = (await c.query<{ id: number }>('SELECT id FROM drawing_files WHERE uploaded_by_name = $1', [runUser])).rows.map((r) => r.id);
  const done: string[] = [];
  if (files.length) {
    const back = await c.query("UPDATE drawing_files SET status = 'CURRENT', superseded_by_id = NULL WHERE superseded_by_id = ANY($1::int[])", [files]);
    const v = await c.query('DELETE FROM drawing_validations WHERE created_by_name = $1', [runUser]);
    await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [files]);
    done.push(`${files.length} drawing file(s) deleted, ${back.rowCount} superseded back to current, ${v.rowCount} validation row(s) deleted`);
  }
  const r = await c.query("DELETE FROM approval_requests WHERE requested_by_name = $1 AND type = 'PART_DRAWINGS_RELEASE' AND status = 'PENDING'", [runUser]);
  done.push(`${r.rowCount} pending approval request(s) deleted`);
  return done.join('; ');
}
