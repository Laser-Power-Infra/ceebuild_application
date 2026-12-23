// LCC PO 42008150 (CEE-000523) – R3 production release, Puja 23-12-2026 ("baki drawings ko validate krk code m push krdo",
// "paint ka instruction de do"). Only marks whose numbers were checked against the approved drawing, the BOM and the MOM of
// 23-12-2026 are filed; everything on hold is listed on the register sheet (CB/CEE-000523/PR-R3).
//  Filed   = P-4P-1, P-8P-1, P-LA-1, P-LS-10 rev 3 (pitch 375 / 300), P-FT-475, P-FT-400 rev 1 (with paint instruction),
//            P-4P-5 rev 4 (cut + base + cap only), P-4P-21 rev 3 (cutting only), register set PR-R3 rev 1.
//  Withdrawn = the R3 sheets of 21-12-2026 with the ISMC 125 splice (P-8P-SP1, P-8P-SP2, END-8P-SPLICE, PD-R3): status
//            SUPERSEDED, files kept. BOM, indent and cards are not changed here.
import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { LCC_R3_RELEASE_PDF } from './lccR3ReleaseFiles';
import { LCC_R3_REV2_PDF } from './lccR3Rev2Files';

const PO = '42008150';
const DOCKET = 'CEE-000523';
const TAG = 'LCC_R3_RELEASE_2312';

export const LCC_R3_RELEASE: { key: string; no: string; rev: string; marks: string[] }[] = [
  { key: 'set', no: `CB/${DOCKET}/PR-R3`, rev: '1', marks: [] },
  { key: 'p4p1', no: `CB/${DOCKET}/PD/P-4P-1`, rev: '3', marks: ['4P-1'] },
  { key: 'p8p1', no: `CB/${DOCKET}/PD/P-8P-1`, rev: '3', marks: ['8P-1'] },
  { key: 'la1', no: `CB/${DOCKET}/PD/P-LA-1`, rev: '3', marks: ['LA-1'] },
  { key: 'ls10', no: `CB/${DOCKET}/PD/P-LS-10`, rev: '3', marks: ['LS-10'] },
  { key: 'ft475', no: `CB/${DOCKET}/PD/P-FT-475`, rev: '1', marks: ['FT-475'] },
  { key: 'ft400', no: `CB/${DOCKET}/PD/P-FT-400`, rev: '1', marks: ['FT-400'] },
  { key: 'p4p5', no: `CB/${DOCKET}/PD/P-4P-5`, rev: '4', marks: ['4P-5'] },
  { key: 'p4p21', no: `CB/${DOCKET}/PD/P-4P-21`, rev: '3', marks: ['4P-21'] },
];
export const LCC_R3_WITHDRAWN = ['PD-R3', 'PD/P-8P-SP1', 'PD/P-8P-SP2', 'PD/END-8P-SPLICE'].map((x) => `CB/${DOCKET}/${x}`);

/** Rev 2 of the same evening (Puja 23-12-2026 "review and do as per mom", "mila lo"): the four gussets checked, own tolerances removed. */
export const LCC_R3_REV2: typeof LCC_R3_RELEASE = [
  ...LCC_R3_RELEASE.map((f) => ({ ...f, rev: String(Number(f.rev) + 1) })),
  { key: 'p4p2', no: `CB/${DOCKET}/PD/P-4P-2`, rev: '3', marks: ['4P-2'] },
  { key: 'p8p2', no: `CB/${DOCKET}/PD/P-8P-2`, rev: '3', marks: ['8P-2'] },
  { key: 'p8p3', no: `CB/${DOCKET}/PD/P-8P-3`, rev: '3', marks: ['8P-3'] },
  { key: 'p4p37', no: `CB/${DOCKET}/PD/P-4P-37`, rev: '3', marks: ['4P-37'] },
];

/** Puja 23-12-2026: factory work of this order is Tanmay's (open tasks still on Satya move); no reminder goes to LCC (open follow-ups held). */
export async function lccOwnerAndReminders(by: AuthUser): Promise<string[]> {
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const orderId = orders[0].id;
  const out: string[] = [];
  const owner = await bomOwnerUser();
  if (!owner) out.push('Tanmay login not found – tasks not moved');
  else {
    const tasks = (await prisma.adminTask.findMany({ where: { status: 'OPEN', assignedToName: { contains: 'satya', mode: 'insensitive' } }, select: { id: true, title: true, details: true, assignedToName: true, refTable: true, refId: true } }))
      .filter((t) => (t.refTable === 'orders' && t.refId === orderId) || `${t.title} ${t.details ?? ''}`.includes(PO));
    for (const t of tasks) {
      await prisma.$transaction([
        prisma.adminTask.update({ where: { id: t.id }, data: { assignedToUserId: owner.id, assignedToName: owner.name } }),
        prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'assigned_to', oldValue: t.assignedToName, newValue: `${owner.name} – LCC factory work is Tanmay's (Puja 23-12-2026)`, userId: null, userName: by.name } }),
      ]);
    }
    out.push(`open tasks moved from Satya to ${owner.name}: ${tasks.map((t) => `#${t.id} ${t.title.slice(0, 60)}`).join(', ') || 'none open'}`);
  }
  const rows = await prisma.clientQueryFollowup.findMany({ where: { status: 'OPEN', OR: [{ orderId }, { title: { contains: PO } }] }, select: { id: true, title: true } });
  for (const r of rows) {
    await prisma.$transaction([
      prisma.clientQueryFollowup.update({ where: { id: r.id }, data: { status: 'HELD', holdReason: 'No reminder to LCC (Puja 22 / 23-12-2026)' } }),
      prisma.editLog.create({ data: { tableName: 'client_query_followups', recordId: r.id, fieldName: 'status', oldValue: 'OPEN', newValue: 'HELD – no reminder to LCC (Puja 23-12-2026)', userId: null, userName: by.name } }),
    ]);
  }
  out.push(`LCC follow-ups held: ${rows.map((r) => `#${r.id} ${r.title}`).join(', ') || 'none open'}`);
  return out;
}

export const fileLccR3Rev2 = (by: AuthUser) => fileLccR3Release(by, LCC_R3_REV2, LCC_R3_REV2_PDF);

export async function fileLccR3Release(by: AuthUser, set = LCC_R3_RELEASE, pdf: Record<string, string> = LCC_R3_RELEASE_PDF): Promise<string[]> {
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const orders = (await prisma.order.findMany({ where: { poNumber: { contains: PO } }, select: { id: true, poNumber: true } })).filter((o) => poNoKey(o.poNumber).includes(PO));
  if (orders.length !== 1) return [`stopped: order PO ${PO} found ${orders.length} times`];
  const orderId = orders[0].id;
  const { putObject } = await import('@/lib/s3');
  const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
  const out: string[] = [];
  const stamp = Date.now().toString(36);
  let filed = 0;
  for (const f of set) {
    const have = await prisma.drawingFile.findFirst({ where: { orderId, kind: 'PRODUCTION', drawingNo: f.no, revision: f.rev, status: 'CURRENT' }, select: { id: true } });
    if (have) { out.push(`${f.no} rev ${f.rev}: already filed (#${have.id})`); continue; }
    try {
      const bytes = Buffer.from(pdf[f.key], 'base64');
      const name = `${f.no.replace(/\//g, '_')}_R${f.rev}_23-12-2026.pdf`;
      const key = `drawing-files/order-${orderId}/${stamp}${f.key}_${name}`;
      await putObject(key, bytes, 'application/pdf');
      const r = await saveDrawingFile({ kind: 'PRODUCTION', orderId, approvedDrawingId: null, drawingNo: f.no, basisDrawingNo: 'CV-23-2/7-2026', revision: f.rev, sheet: null, marks: f.marks, fileName: name, s3Key: key, mimeType: 'application/pdf', sizeBytes: bytes.length, source: 'UPLOAD', orderDocumentId: null }, by);
      filed++;
      out.push(`${f.no} rev ${f.rev}: #${r.id} ${r.status}, ${r.superseded} older superseded`);
    } catch (e) {
      out.push(`${f.no} rev ${f.rev}: NOT filed – ${(e as Error).message.slice(0, 200)}`);
    }
  }
  const old = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION', status: 'CURRENT', drawingNo: { in: LCC_R3_WITHDRAWN } }, select: { id: true, drawingNo: true, revision: true } });
  for (const o of old) {
    await prisma.$transaction([
      prisma.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED' } }),
      prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: o.id, fieldName: 'status', oldValue: `CURRENT (Rev ${o.revision})`, newValue: `SUPERSEDED – 21-12-2026 splice was drawn for ISMC 125, the 8P beams are ISMC 100; on hold (${TAG})`, userId: null, userName: by.name } }),
    ]);
    out.push(`${o.drawingNo} rev ${o.revision} (#${o.id}): withdrawn`);
  }
  out.unshift(`filed ${filed} of ${set.length}, withdrawn ${old.length}`);
  return out;
}
