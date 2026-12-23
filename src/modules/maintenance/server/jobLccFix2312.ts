// LCC PO 42008150 (CEE-000523) – Puja 23-12-2026 evening, each step checked first and written to edit_logs:
//  1. Drawing no. ("fix krdo"): the title block of all 7 sheets reads LCC-IRP-GJM-CHHELIGADA-MSDSS-RC-01 R0; CV-23-2/7-2026
//     is the number on the Chief Engineer's approval stamp (11-05-2026) – it becomes the approval letter no.
//  2. Mounting bolts BO-13 / BO-14: sheet 06 gives them as TOTAL NUMBERS (12 and 8), so R2's doubling for 2 sets goes back.
//  3. Foundation bolts: 72 confirmed ("correct h"); the 8-pole's 40 were never a BOM line.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { LCC_DRAWING_NO, LCC_OLD_NO, renameInRaw } from '@/lib/drawingmap/lccDrawingNo';

const PO = '42008150';
const TAG = 'LCC_FIX_2312';
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

async function lccOrderId(): Promise<number> {
  const o = await prisma.order.findMany({ where: { poNumber: PO, cancelStatus: null }, select: { id: true } });
  if (o.length !== 1) throw new Error(`PO ${PO} found ${o.length} times`);
  return o[0].id;
}
const logOf = (by: AuthUser) => (tx: Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: string) =>
  tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: `${newValue} (${TAG}, Puja 23-12-2026)`, userId: null, userName: by.name } });

async function drawingNo(by: AuthUser): Promise<string> {
  const orderId = await lccOrderId();
  const log = logOf(by);
  const lib = await prisma.approvedDrawing.findMany({ where: { drawingNo: LCC_OLD_NO }, select: { id: true, revision: true, approvalLetterNo: true } });
  if (await prisma.approvedDrawing.findFirst({ where: { drawingNo: LCC_DRAWING_NO }, select: { id: true } })) return `library already has ${LCC_DRAWING_NO} – not renamed`;
  const pieces = (await prisma.bomPiece.findMany({ where: { orderId }, select: { id: true, raw: true } })).map((p) => ({ id: p.id, raw: renameInRaw(p.raw) })).filter((p) => p.raw);
  return prisma.$transaction(async (tx) => {
    for (const d of lib) {
      await tx.approvedDrawing.update({ where: { id: d.id }, data: { drawingNo: LCC_DRAWING_NO, approvalLetterNo: d.approvalLetterNo ?? LCC_OLD_NO, approvalDate: new Date('2026-05-11T00:00:00Z') } });
      await log(tx, 'approved_drawings', d.id, 'drawing_no', LCC_OLD_NO, `${LCC_DRAWING_NO}; approval no. ${LCC_OLD_NO} dt 11-05-2026`);
    }
    for (const p of pieces) await tx.bomPiece.update({ where: { id: p.id }, data: { raw: p.raw as Prisma.InputJsonValue } });
    const files = await tx.drawingFile.updateMany({ where: { orderId, drawingNo: LCC_OLD_NO }, data: { drawingNo: LCC_DRAWING_NO } });
    const basis = await tx.drawingFile.updateMany({ where: { orderId, basisDrawingNo: LCC_OLD_NO }, data: { basisDrawingNo: LCC_DRAWING_NO } });
    const cards = await tx.planCardLine.updateMany({ where: { orderId, approvedDrawingNo: LCC_OLD_NO }, data: { approvedDrawingNo: LCC_DRAWING_NO } });
    const vals = await tx.drawingValidation.updateMany({ where: { orderId, approvedDrawingNo: LCC_OLD_NO }, data: { approvedDrawingNo: LCC_DRAWING_NO } });
    const jobs = await tx.productionJobLine.updateMany({ where: { job: { orderId }, drawingNo: LCC_OLD_NO }, data: { drawingNo: LCC_DRAWING_NO } });
    const note = `library ${lib.length}, BOM rows ${pieces.length}, drawing files ${files.count} (basis on ${basis.count}), card lines ${cards.count}, validations ${vals.count}, job lines ${jobs.count}`;
    await log(tx, 'orders', orderId, 'approved drawing no.', LCC_OLD_NO, `${LCC_DRAWING_NO} R0 – ${note}`);
    return `drawing no. ${LCC_OLD_NO} -> ${LCC_DRAWING_NO}: ${note}`;
  }, { timeout: 60_000 });
}

const MOUNTING = [
  { mark: 'BO-13', from: 24, to: 12 },
  { mark: 'BO-14', from: 16, to: 8 },
];

async function bolts(by: AuthUser): Promise<string[]> {
  const orderId = await lccOrderId();
  const log = logOf(by);
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!upload) return ['no BOM'];
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id } });
  const out: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const m of MOUNTING) {
      const p = pieces.find((x) => up(x.markNo) === m.mark);
      const now = p?.totalQty?.toNumber() ?? null;
      if (!p || now !== m.from) { out.push(`${m.mark}: ${p ? `qty is ${now}, expected ${m.from}` : 'not on the BOM'} – not changed`); continue; }
      const half = (v: Prisma.Decimal | null) => (v === null ? null : v.toNumber() / 2);
      await tx.bomPiece.update({ where: { id: p.id }, data: { totalQty: m.to, sets: half(p.sets), totalWtKg: half(p.totalWtKg) } });
      await log(tx, 'bom_pieces', p.id, 'totalQty', String(m.from), `${m.to} – approved drawing sheet 06: mounting fasteners are total numbers, not per set`);
      out.push(`${m.mark}: ${m.from} -> ${m.to}`);
    }
    const fdn = pieces.filter((p) => !p.scopeRemoved && /foundation/i.test(p.description ?? '') && /^BO-/.test(up(p.markNo)));
    const have = fdn.reduce((a, p) => a + (p.totalQty?.toNumber() ?? 0), 0);
    if (have !== 32) out.push(`foundation bolts on the BOM: ${have} (expected 32) – 8-pole line not added`);
    else {
      const no = pieces.reduce((a, p) => Math.max(a, Number(/^BO-(\d+)$/.exec(up(p.markNo))?.[1] ?? 0)), 0) + 1;
      const mark = `BO-${no}`;
      const description = 'M20 x 615 mm foundation bolt, Grade 4.6, with nut & washer (Eight-pole supporting structure, 10 bases x 4)';
      const row = await tx.bomPiece.create({
        data: {
          uploadId: upload.id, orderId, rowNo: pieces.reduce((a, p) => Math.max(a, p.rowNo), 0) + 1, markNo: mark, description, totalQty: 40, assemblyPrefix: 'FB', partNo: mark,
          raw: { 'Mark No': mark, Description: description, 'Total Qty': 40, Category: 'Bought-out', approvedDrawingNo: LCC_DRAWING_NO, source: `${TAG} – sheet 05, 4 per base plate 8P-1` },
        },
      });
      await log(tx, 'bom_pieces', row.id, 'ALL_FIELDS', 'NONE (New Record)', `${mark} M20 x 615 x 40 for the 8-pole; total 72`);
      out.push(`${mark}: 8-pole foundation bolts x 40 added (total 72)`);
    }
    const { recheckUpload } = await import('@/modules/bom/server/mutations');
    await recheckUpload(tx, upload.id);
  }, { timeout: 60_000 });
  const { boltsFromGmd } = await import('./lccCorrections1712');
  out.push(await boltsFromGmd(by)); // bought-out lines follow the BOM; foundation bolts are GMD's (72 = 24 dispatched + 48 at the galvaniser)
  return out;
}

export async function lccFix2312(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  for (const step of [drawingNo, bolts]) out.push(...[await step(by).catch((e: unknown) => `NOT done (${step.name}) – ${e instanceof Error ? e.message : String(e)}`.slice(0, 400))].flat());
  return out;
}
