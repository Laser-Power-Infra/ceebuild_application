export {};
// Lanarsy SBPDCL order (Puja 01-12-2026, message 7): the drawing nos. on its BOM lines (EPC-PD-2023-HT
// series + the PIL-RDSS PSC cut-point drawing) and the SBPDCL pre-approved drawings already in the
// master (21 in all, SBPDCL letter 2333 dt 28-07-2025) are registered in the approved drawing master
// (approved_drawings) where missing, as "awaiting file" (no approved sheet uploaded yet). Existing
// master rows are never overwritten (only a blank letter no. / date is filled). Prints the Drawing Nos.
// still without an approved sheet, so Puja can ask Lanarsy for them.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/lanarsy_approved_drawings.ts [--dry]

import { prisma } from '../src/lib/prisma';
import { drawingKey } from '../src/lib/drawingmap/mapping';
import { approvedRefs, pieceDrawingNo } from '../src/modules/drawingmap/server/approvedRefs';

const LETTER = 'SBPDCL letter 2333';
const LETTER_DATE = new Date('2025-07-28T00:00:00Z');
const dry = process.argv.includes('--dry');

async function main() {
  const orders = await prisma.order.findMany({ where: { client: { contains: 'lanarsy', mode: 'insensitive' }, cancelStatus: null }, select: { id: true, poNumber: true } });
  const found = new Map<string, { drawingNo: string; orders: Set<string>; marks: number; structure: string | null }>();
  for (const o of orders) {
    const u = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
    if (!u) continue;
    const ps = await prisma.bomPiece.findMany({ where: { uploadId: u.id }, select: { markNo: true, lengthMm: true, raw: true } });
    for (const p of ps) {
      const no = pieceDrawingNo(p.markNo, p.raw, p.lengthMm);
      if (!no) continue;
      const k = drawingKey(no);
      const raw = (p.raw ?? {}) as Record<string, unknown>;
      const e = found.get(k) ?? { drawingNo: no.toUpperCase(), orders: new Set<string>(), marks: 0, structure: typeof raw.Structure === 'string' ? raw.Structure : null };
      e.orders.add(o.poNumber);
      e.marks++;
      found.set(k, e);
    }
  }
  // The SBPDCL pre-approved drawings already in the master count too (21 drawings, letter 2333).
  const lib = await prisma.approvedDrawing.findMany({ select: { id: true, drawingNo: true, revision: true, status: true, utility: true, approvalDate: true, approvalLetterNo: true } });
  for (const d of lib)
    if (/SBPDCL/i.test(d.utility) && (!d.approvalLetterNo || /2333/.test(d.approvalLetterNo)) && !found.has(drawingKey(d.drawingNo))) found.set(drawingKey(d.drawingNo), { drawingNo: d.drawingNo, orders: new Set(), marks: 0, structure: null });

  const all = [...found.values()].sort((a, b) => a.drawingNo.localeCompare(b.drawingNo, undefined, { numeric: true }));
  console.log(`Lanarsy orders: ${orders.map((o) => `#${o.id} ${o.poNumber}`).join(', ')}`);
  console.log(`SBPDCL pre-approved drawing nos.: ${all.length} (${all.filter((a) => /^EPC-PD-2023-HT-/i.test(a.drawingNo)).length} EPC-PD-2023-HT; ${all.filter((a) => a.marks).length} on BOM lines)`);

  let added = 0;
  let dated = 0;
  for (const a of all) {
    const rows = lib.filter((d) => drawingKey(d.drawingNo) === drawingKey(a.drawingNo));
    if (!rows.length) {
      if (!dry) {
        const d = await prisma.approvedDrawing.create({
          data: {
            utility: 'SBPDCL',
            state: 'Bihar',
            itemType: a.structure ?? `SBPDCL drawing ${a.drawingNo}`,
            drawingNo: a.drawingNo,
            revision: '0',
            approvalLetterNo: LETTER,
            approvalDate: LETTER_DATE,
            status: 'APPROVED',
            approvedByName: 'system (Lanarsy BOM)',
            approvedAt: new Date(),
            remarks: 'Awaiting file – registered from the Lanarsy SBPDCL BOM (Puja 01-12-2026); upload the approved sheet.',
            createdByName: 'system',
          },
        });
        await prisma.editLog.create({ data: { tableName: 'approved_drawings', recordId: d.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ drawingNo: a.drawingNo, letter: LETTER, date: '2025-07-28', source: 'scripts/lanarsy_approved_drawings.ts', orders: [...a.orders] }), userName: 'system' } });
      }
      added++;
      continue;
    }
    for (const r of rows.filter((x) => (!x.approvalDate || !x.approvalLetterNo) && x.status === 'APPROVED' && /SBPDCL/i.test(x.utility))) {
      if (!dry) {
        await prisma.approvedDrawing.update({ where: { id: r.id }, data: { approvalDate: r.approvalDate ?? LETTER_DATE, approvalLetterNo: r.approvalLetterNo ?? LETTER } });
        await prisma.editLog.create({ data: { tableName: 'approved_drawings', recordId: r.id, fieldName: 'approval_letter_no / approval_date', oldValue: `${r.approvalLetterNo ?? ''} / ${r.approvalDate?.toISOString().slice(0, 10) ?? ''}`, newValue: `${r.approvalLetterNo ?? LETTER} / ${r.approvalDate?.toISOString().slice(0, 10) ?? '2025-07-28'} (blank filled, Puja 01-12-2026)`, userName: 'system' } });
      }
      dated++;
    }
  }
  console.log(`${dry ? '[dry run] would register' : 'Registered'} ${added} drawing no(s) as awaiting file; ${dry ? 'would fill' : 'filled'} a blank letter no. / date on ${dated} existing row(s).`);

  const refs = await approvedRefs(all.map((a) => a.drawingNo));
  const without = all.filter((a) => refs.get(drawingKey(a.drawingNo))?.state !== 'AVAILABLE');
  console.log(`\nDrawing Nos. still without an approved sheet: ${without.length} of ${all.length}`);
  for (const a of without) console.log(`  ${a.drawingNo}${a.marks ? `  (${a.marks} BOM line(s): ${[...a.orders].join(', ')})` : '  (not on a current BOM)'}${refs.get(drawingKey(a.drawingNo))?.state === 'AWAITING_FILE' ? '  – in master, sheet awaited' : '  – not in master'}`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
