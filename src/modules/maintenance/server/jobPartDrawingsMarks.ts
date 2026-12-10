// Part drawings for marks covered only by an assembly-level production sheet (Puja 09-12-2026): OZ26826-003 M1 / M2
// (mesh clamp strips, Flat 75x6 × 1450, short supply). Annexure format; holes not captured = standard IS end holes,
// printed FOR APPROVAL with their source (QC checks the first piece). Dry run lists; apply generates and links.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

const PO_KEY = 'OZ26826003';
const MARKS = ['M1', 'M2'];

export async function runPartDrawingsMarks(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const [o] = await prisma.$queryRawUnsafe<{ id: number; po_number: string }[]>(`SELECT id, po_number FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1`, PO_KEY);
  if (!o) throw new Error('Order OZ26826-003 not found.');
  const pieces = await prisma.$queryRawUnsafe<{ mark_no: string; section: string; length_mm: number; total_qty: string }[]>(
    `SELECT p.mark_no, p.section, p.length_mm, p.total_qty::text FROM bom_pieces p WHERE p.upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = $1) AND upper(btrim(p.mark_no)) = ANY($2::text[])`,
    o.id, MARKS,
  );
  const rows = pieces.map((p) => ({ mark: p.mark_no, section: p.section, lengthMm: p.length_mm, qty: Number(p.total_qty) }));
  if (!ctx.apply || !user) return { Summary: [{ item: 'DRY RUN – part drawings to generate', value: `${o.po_number}: ${rows.map((r) => r.mark).join(', ')}` }], Marks: rows };
  const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
  const au = { id: user.id, name: user.name, role: 'Admin' } as unknown as Parameters<typeof generateMissingPartDrawings>[1];
  const g = await generateMissingPartDrawings(o.id, au, { marks: MARKS });
  return { Summary: [{ item: 'APPLIED', value: g.note }, { item: 'File', value: g.fileId ?? '–' }], Marks: rows };
}
