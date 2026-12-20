import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { prisma } from '@/lib/prisma';
import { uploadDrawingFile } from '@/modules/drawingmap/server/files';

/**
 * Bulk part-drawing upload (Puja 20-12-2026 "complete set ka issue resolve kro"): Admin only. FormData: orderId,
 * validateAs ("puja" = validate each mark in Puja's name, no Satya), remark, and per file `file` + `meta` (JSON:
 * { drawingNo, basisDrawingNo, revision, marks }). Each file goes through the normal production-drawing upload (S3,
 * supersede older revision, edit_logs); the validation row of each mark is then set VALIDATED with the remark.
 */
export const maxDuration = 300;

export async function POST(req: Request) {
  const res = await requireUser(['Admin']);
  if (res.error) return res.error;
  const auth = res.user;
  const form = await req.formData();
  const orderId = Number(form.get('orderId'));
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'orderId missing' }, { status: 400 });
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  const metas = form.getAll('meta').map((m) => JSON.parse(String(m)) as { drawingNo: string; basisDrawingNo?: string; revision?: string; marks: string });
  if (!files.length || files.length !== metas.length) return NextResponse.json({ error: 'file / meta count differ' }, { status: 400 });
  const validate = String(form.get('validateAs') ?? '') === 'puja';
  const remark = String(form.get('remark') ?? '').slice(0, 300) || 'Validated by Puja – part drawing from the SBPDCL approved drawing';
  const who = 'Puja Agarwal (Admin) – part drawing from the SBPDCL approved drawing, no Satya validation';
  const out: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const m = metas[i];
    try {
      const fd = new FormData();
      fd.set('file', files[i]); fd.set('kind', 'PRODUCTION'); fd.set('orderId', String(orderId)); fd.set('drawingNo', m.drawingNo);
      if (m.basisDrawingNo) fd.set('basisDrawingNo', m.basisDrawingNo);
      fd.set('revision', m.revision ?? '1'); fd.set('marks', m.marks);
      await uploadDrawingFile(fd, auth);
      const row = await prisma.drawingFile.findFirst({ where: { kind: 'PRODUCTION', orderId, status: 'CURRENT', fileName: files[i].name }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true, revision: true } });
      if (validate && row) {
        const now = new Date();
        for (const mark of m.marks.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
          const ref = `DF:${row.id}`;
          const has = await prisma.drawingValidation.findFirst({ where: { orderId, unitKind: 'PART', deletedAt: null, markNo: mark, drawingRef: ref }, select: { id: true, status: true } });
          const v = has
            ? await prisma.drawingValidation.update({ where: { id: has.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks: remark, updatedAt: now } })
            : await prisma.drawingValidation.create({ data: { orderId, unitKind: 'PART', markNo: mark, drawingRef: ref, drawingNo: row.drawingNo, revision: row.revision, approvedDrawingNo: m.basisDrawingNo ?? null, status: 'VALIDATED', remarks: remark, validatedById: null, validatedByName: who, validatedAt: now, createdByName: auth.name } });
          await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: v.id, fieldName: 'status', oldValue: has?.status ?? 'NONE', newValue: `VALIDATED – ${who}`, userId: auth.id, userName: auth.name } });
        }
      }
      out.push(`${m.marks}: ${row ? `${row.drawingNo} r${row.revision}` : 'stored'}${validate ? ' · validated' : ''}`);
    } catch (e) {
      out.push(`${m.marks}: ERROR ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return NextResponse.json({ ok: true, results: out });
}
