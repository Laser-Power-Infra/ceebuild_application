export {};
// Approval register – entries already sent for order #5 (LCC Engineering, PO 42008150, CEE-000523),
// from Puja Agarwal's mail of 01-12-2026 (message 8). Idempotent (upsert by order + type + doc no + rev).
// Also fills the assembly prefix / part no. of the order's BOM lines (4P-5, BO-n, JB-n; foundation bolts FB).
// The Drive file ids of Puja's JSON are not available (attachment not received): add the links later.
//   node --env-file=.env --conditions=react-server --import tsx scripts/approval_register_lcc_5.ts [--apply]

import { prisma } from '../src/lib/prisma';
import { logSent } from '../src/modules/approvals/server/register';
import { autoAssignParts } from '../src/modules/assembly/server/service';
import { adDrawingNo } from '../src/lib/assembly/core';

const APPLY = process.argv.includes('--apply');
const ORDER_ID = 5;
const SENT = new Date('2026-12-01T00:00:00Z');
const TO = 'LCC Engineering Pvt Ltd (order mail thread)';
const NOTE = 'Sent by Puja Agarwal outside the app (mail 01-12-2026); Drive file id in her JSON – link to be added.';

(async () => {
  const o = await prisma.order.findUnique({ where: { id: ORDER_ID }, select: { id: true, poNumber: true, docketNo: true } });
  if (!o || o.poNumber !== '42008150') throw new Error(`Order #${ORDER_ID} is not PO 42008150 (found ${o?.poNumber}).`);
  const docket = o.docketNo ?? 'CEE-000523';
  const ads: { prefix: string; title: string; sheets: number | null; disclaimer?: string }[] = [
    { prefix: '00', title: 'Index of item-wise assembly drawings (total = BOM weight)', sheets: 1 },
    { prefix: '4P', title: 'Assembly drawing – 4-pole structure', sheets: null },
    { prefix: '8P', title: 'Assembly drawing – 8-pole structure', sheets: 3 },
    { prefix: 'LA', title: 'Assembly drawing – transformer LA structure', sheets: null, disclaimer: 'Item 21 (LA) shown in the approved drawing view but not in the BOM – excluded from supply until LCC confirms in writing.' },
    { prefix: 'LS', title: 'Assembly drawing – lightning spike structure', sheets: null },
    { prefix: 'FB', title: 'Assembly drawing – foundation bolts', sheets: null },
  ];
  const plan = [
    { docType: 'QAP' as const, docNo: 'CB/QAP/MSDSS/001', rev: '2', title: 'Quality Assurance Plan (MSDSS supporting structures)', dateSent: null, status: 'Superseded' as const },
    { docType: 'QAP' as const, docNo: 'CB/QAP/MSDSS/001', rev: '3', title: 'Quality Assurance Plan (MSDSS supporting structures)', dateSent: SENT, status: 'Sent' as const },
    ...ads.map((a) => ({ docType: 'AD' as const, docNo: adDrawingNo(docket, a.prefix), rev: 'R0', title: a.title, sheets: a.sheets, dateSent: SENT, status: 'Sent' as const, disclaimer: a.disclaimer ?? null })),
  ];
  for (const p of plan) console.log(`${APPLY ? 'upsert' : 'would upsert'}: ${p.docType} ${p.docNo} Rev ${p.rev} – ${p.status}${p.dateSent ? ` ${p.dateSent.toISOString().slice(0, 10)}` : ''}`);
  if (!APPLY) {
    console.log('Dry run – add --apply to write.');
    process.exit(0);
  }
  for (const p of plan) {
    await logSent({ orderId: ORDER_ID, docType: p.docType, docNo: p.docNo, rev: p.rev, title: p.title, sheets: 'sheets' in p ? p.sheets : null, dateSent: p.dateSent, sentTo: TO, status: p.status, disclaimer: 'disclaimer' in p ? p.disclaimer : null, source: 'SEED', remarks: NOTE }, null);
  }
  const rev3 = await prisma.approvalRegister.findUnique({ where: { orderId_docType_docNo_rev: { orderId: ORDER_ID, docType: 'QAP', docNo: 'CB/QAP/MSDSS/001', rev: '3' } } });
  await prisma.approvalRegister.updateMany({ where: { orderId: ORDER_ID, docType: 'QAP', docNo: 'CB/QAP/MSDSS/001', rev: '2', supersededById: null }, data: { supersededById: rev3?.id ?? null } });
  const parts = await autoAssignParts(ORDER_ID, null);
  console.log(`Part nos / assemblies set on ${parts.updated} of ${parts.lines} BOM lines.`);
  const byPrefix = await prisma.bomPiece.groupBy({ by: ['assemblyPrefix'], where: { orderId: ORDER_ID, uploadId: (await prisma.bomUpload.findFirst({ where: { orderId: ORDER_ID }, orderBy: { id: 'desc' } }))!.id }, _count: true, _sum: { totalWtKg: true } });
  for (const g of byPrefix) console.log(`  ${g.assemblyPrefix ?? '(none)'}: ${g._count} lines, ${g._sum.totalWtKg ?? 0} kg`);
  process.exit(0);
})();
