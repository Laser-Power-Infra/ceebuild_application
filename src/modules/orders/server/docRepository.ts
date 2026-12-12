import 'server-only';
import { prisma } from '@/lib/prisma';
import { can } from '@/lib/auth/permissions';
import { gmailThreadLink } from '@/lib/orders/mailThreads';
import { buildRepository, FOLDER_CAP, folderForOrderDocKind, markSuperseded, type RepoDoc, type RepoFolder, type RepoFolderKey } from '@/lib/orders/docRepository';
import { DRAFT_LABEL, RELEASED_LABEL, packMetaOf } from '@/lib/fabdrawing/drawingPack';

// Contract document repository (Puja 05-12-2026): every document the app keeps for an order, in the 11 order folders
// with nested sub-folders. Each source is read on its own – a source that fails (table not migrated yet) is skipped
// and named in `missing`, never breaking the page. Files open through /api/orders/<id>/docs (row lookup, never a raw key).

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const fileHref = (orderId: number, src: string, id: number) => `/api/orders/${orderId}/docs?src=${src}&id=${id}`;

const MAIL_FOLDER: Record<string, RepoFolderKey> = {
  'Enquiry/Offer': '01_PO',
  'PO/Order': '01_PO',
  Drawings: '03_APPROVED_DRG',
  QAP: '05_QAP',
  Inspection: '08_INSPECTION',
  Dispatch: '09_DISPATCH',
  Billing: '10_BILLING',
  Supplier: '06_INDENT_PO',
};

const QA_FORM_FOLDER = (form: string): RepoFolderKey => (/^F-0?6\b/i.test(form) ? '08_INSPECTION' : '05_QAP');

type Collector = (orderId: number, docketId: number) => Promise<RepoDoc[]>;

const COLLECTORS: Record<string, Collector> = {
  'PO & order documents': async (orderId) =>
    (await prisma.orderDocument.findMany({ where: { orderId, s3Key: { not: null } }, orderBy: { id: 'asc' } })).map((d) => {
      const folder = folderForOrderDocKind(d.kind);
      return {
        src: 'od',
        id: d.id,
        folder,
        path: folder === '03_APPROVED_DRG' ? [d.kind === 'BOM' ? 'BOM (client)' : d.kind === 'GTP' ? 'GTP' : 'Drawings received with the PO'] : folder === '01_PO' ? [d.kind === 'OFFER' ? 'Our offer (as attached)' : 'PO & amendments'] : [d.kind],
        title: d.fileName,
        fileName: d.fileName,
        date: ymd(d.createdAt),
        rev: null,
        status: null,
        href: fileHref(orderId, 'od', d.id),
      };
    }),
  // Mail documents mapped by Puja's "Mail Documents" sheet (Minmoy 08-12-2026): kept on Drive only (no app copy),
  // so the row has drive_url and no s3_key – listed with the Drive link.
  'Mail documents (Drive)': async (orderId) =>
    (
      await prisma.$queryRaw<{ id: number; kind: string; file_name: string; drive_url: string; created_at: Date }[]>`
        SELECT id, kind, file_name, drive_url, created_at FROM order_documents WHERE order_id = ${orderId} AND s3_key IS NULL AND drive_url IS NOT NULL ORDER BY id`
    ).map((d) => ({
      src: 'odd',
      id: d.id,
      folder: folderForOrderDocKind(d.kind),
      path: ['Mail documents (Drive)'],
      title: d.file_name,
      fileName: d.file_name,
      date: ymd(d.created_at),
      rev: null,
      status: null,
      href: d.drive_url,
      external: true,
    })),
  'Our offers sent': async (orderId, docketId) =>
    (await prisma.offerSend.findMany({ where: { docketId, s3Key: { not: null } }, orderBy: { id: 'asc' } })).map((o) => ({
      src: 'off',
      id: o.id,
      folder: '01_PO' as const,
      path: ['Our offer (sent)'],
      title: `${o.docketNo ?? 'Offer'} – ${o.mode} ${o.status}`,
      fileName: o.fileName,
      date: ymd(o.sentAt ?? o.createdAt),
      rev: null,
      status: null,
      href: fileHref(orderId, 'off', o.id),
    })),
  'Deviation letter': async (orderId) => {
    const s = await prisma.orderSetup.findUnique({ where: { orderId }, select: { letterS3Key: true, letterAt: true } });
    return s?.letterS3Key ? [{ src: 'dev', id: orderId, folder: '02_CONTRACT' as const, path: [], title: 'Deviation letter (contract review)', fileName: s.letterS3Key.split('/').pop() ?? null, date: ymd(s.letterAt), rev: null, status: null, href: fileHref(orderId, 'dev', orderId) }] : [];
  },
  'BOM uploads': async (orderId) =>
    (await prisma.bomUpload.findMany({ where: { orderId, s3Key: { not: null } }, orderBy: { id: 'asc' } })).map((b, i, all) => ({
      src: 'bom',
      id: b.id,
      folder: '03_APPROVED_DRG' as const,
      path: ['BOM uploads'],
      title: `${b.fileName}${b.sheetName ? ` · ${b.sheetName}` : ''} (${b.rowCount} rows, ${b.status})`,
      fileName: b.fileName,
      date: ymd(b.createdAt),
      rev: String(i + 1),
      status: i < all.length - 1 ? 'SUPERSEDED' : b.status,
      href: fileHref(orderId, 'bom', b.id),
    })),
  Drawings: async (orderId) =>
    (await prisma.drawingFile.findMany({ where: { orderId }, orderBy: { id: 'asc' } })).map((f) => {
      // Rule 247: drawing packs (PD / SA / GA) and their per-mark sheets are production documents (04).
      const pack = packMetaOf(f.meta);
      const folder: RepoFolderKey = f.kind === 'PRODUCTION' || f.kind === 'DRAWING_PACK' ? '04_PROD_DRG' : '03_APPROVED_DRG';
      // APPROVED_TO_CONFIRM (Puja 10-12-2026): a client drawing whose no. / revision is still to be confirmed.
      const group = f.kind === 'APPROVED' ? 'Approved drawings' : f.kind === 'APPROVED_TO_CONFIRM' ? 'Approved drawings – to confirm' : f.kind === 'GTP' ? 'GTP' : f.kind === 'FOR_APPROVAL' ? 'Sent for approval (GA)' : f.kind === 'DRAWING_PACK' ? 'Drawing packs (part / shop assembly / GA)' : 'Production drawings';
      const status = pack ? (f.status === 'DRAFT' ? DRAFT_LABEL : f.status === 'CURRENT' ? RELEASED_LABEL : f.status === 'REJECTED' ? 'Rejected (not released)' : f.status) : f.status;
      return {
        src: 'drg',
        id: f.id,
        folder,
        path: [group, f.drawingNo, `Rev ${f.revision}`],
        title: `${f.drawingNo}${f.sheet ? ` sh ${f.sheet}` : ''} Rev ${f.revision}${f.marks ? ` · ${f.marks}` : ''}`,
        fileName: f.fileName,
        date: ymd(f.createdAt),
        rev: f.revision,
        status,
        href: `/api/drawings/open?id=${f.id}`,
      };
    }),
  'Production drawing sets': async (orderId) =>
    (await prisma.fabDrawingSet.findMany({ where: { orderId, s3Key: { not: null } }, orderBy: { id: 'asc' } })).map((s) => ({
      src: 'fab',
      id: s.id,
      folder: '04_PROD_DRG' as const,
      path: ['Item drawing sets', s.drawingNo, `Rev ${s.rev}`],
      title: `${s.drawingNo} Rev ${s.rev} (${s.itemCode})${s.pageCount ? ` · ${s.pageCount} pages` : ''}`,
      fileName: null,
      date: ymd(s.createdAt),
      rev: String(s.rev),
      status: s.status,
      href: `/api/drawings/open?set=${s.id}`,
    })),
  'Approval register': async (orderId) => {
    const rows = await prisma.approvalRegister.findMany({ where: { orderId }, orderBy: { id: 'asc' } });
    const out: RepoDoc[] = [];
    for (const r of rows) {
      const folder: RepoFolderKey = /QAP/i.test(r.docType) ? '05_QAP' : '04_PROD_DRG';
      const path = ['Approval register', `${r.docType} ${r.docNo}`, `Rev ${r.rev}`];
      if (r.fileS3Key) out.push({ src: 'apr', id: r.id, folder, path, title: `${r.docType} ${r.docNo} Rev ${r.rev} – as sent (${r.status})`, fileName: r.fileName, date: ymd(r.dateSent ?? r.createdAt), rev: r.rev, status: null, href: fileHref(orderId, 'apr', r.id) });
      if (r.approvedCopyS3Key) out.push({ src: 'apra', id: r.id, folder, path, title: `${r.docType} ${r.docNo} Rev ${r.rev} – client approved${r.approvalRef ? ` (${r.approvalRef})` : ''}`, fileName: null, date: ymd(r.approvalDate ?? r.createdAt), rev: r.rev, status: null, href: fileHref(orderId, 'apra', r.id) });
    }
    return markSuperseded(out, (d) => `${d.src}|${d.path[1]}`);
  },
  QAP: async (orderId) =>
    (await prisma.qapParamSet.findMany({ where: { orderId, deletedAt: null, pdfKey: { not: null } }, orderBy: { id: 'asc' } })).map((q) => ({
      src: 'qap',
      id: q.id,
      folder: '05_QAP' as const,
      path: ['QAP', `${q.qapNo}`, `Rev ${q.rev}`],
      title: `${q.qapNo} Rev ${q.rev}${q.title ? ` – ${q.title}` : ''} (${q.status})`,
      fileName: null,
      date: ymd(q.approvedOn ?? q.createdAt),
      rev: q.rev,
      status: q.status,
      href: fileHref(orderId, 'qap', q.id),
    })),
  'QA records': async (orderId) =>
    (await prisma.qaRecord.findMany({ where: { orderId, voidedAt: null, fileKey: { not: null } }, orderBy: { id: 'asc' } })).map((r) => ({
      src: 'qar',
      id: r.id,
      folder: QA_FORM_FOLDER(r.form),
      path: ['QA records', r.form, ...(r.lotLabel ? [r.lotLabel] : [])],
      title: `${r.form}${r.reportNo ? ` ${r.reportNo}` : ''}${r.markNo ? ` · ${r.markNo}` : ''}${r.result ? ` – ${r.result}` : ''}`,
      fileName: r.fileName,
      date: ymd(r.recordDate),
      rev: null,
      status: null,
      href: fileHref(orderId, 'qar', r.id),
    })),
  'QAP inspection records': async (orderId) =>
    (await prisma.qapInspectionEvent.findMany({ where: { orderId, fileKey: { not: null } }, orderBy: { id: 'asc' } })).map((e) => ({
      src: 'qae',
      id: e.id,
      folder: '05_QAP' as const,
      path: ['Stage inspection records', `QAP ${e.sl}`],
      title: `${e.sl} ${e.appStage}${e.markNo ? ` · ${e.markNo}` : ''}${e.lotLabel ? ` · ${e.lotLabel}` : ''}`,
      fileName: e.fileName,
      date: ymd(e.eventDate),
      rev: null,
      status: e.status,
      href: fileHref(orderId, 'qae', e.id),
    })),
  'RM test certificates': async (orderId) => {
    const receipts = await prisma.rmReceipt.findMany({ where: { orderId }, select: { id: true, receiptNo: true } });
    if (!receipts.length) return [];
    const no = new Map(receipts.map((r) => [r.id, r.receiptNo]));
    const docs = await prisma.rmTcDoc.findMany({ where: { receiptId: { in: receipts.map((r) => r.id) }, fileKey: { not: null } }, orderBy: { id: 'asc' } });
    return docs.map((t) => ({
      src: 'tc',
      id: t.id,
      folder: '07_RM_TC' as const,
      path: [`Receipt ${no.get(t.receiptId) ?? t.receiptId}`],
      title: `TC ${t.tcNo ?? ''}${t.mill ? ` · ${t.mill}` : ''}${t.version > 1 ? ` v${t.version}` : ''} (${t.status})`.replace(/\s+/g, ' '),
      fileName: t.fileName,
      date: ymd(t.tcDate ?? t.createdAt),
      rev: String(t.version),
      status: t.supersedesId === null && docs.some((x) => x.supersedesId === t.id) ? 'SUPERSEDED' : null,
      href: fileHref(orderId, 'tc', t.id),
    }));
  },
  'Inspection calls': async (orderId) => {
    const calls = await prisma.inspectionCall.findMany({ where: { orderId, status: { not: 'CANCELLED' } }, orderBy: { id: 'asc' } });
    const out: RepoDoc[] = [];
    for (const c of calls) {
      const path = [`Call ${c.callNo ?? c.id}`];
      out.push({ src: 'call', id: c.id, folder: '08_INSPECTION', path, title: `Inspection call letter ${c.callNo ?? ''} (${c.status})`, fileName: 'letter.pdf', date: ymd(c.callDate ?? c.createdAt), rev: null, status: null, href: `/api/inspection-calls/${c.id}/letter.pdf` });
      if (c.miccFileKey) out.push({ src: 'micc', id: c.id, folder: '08_INSPECTION', path, title: `MICC ${c.miccNo ?? ''}`.trim(), fileName: c.miccFileName, date: ymd(c.miccDate), rev: null, status: null, href: fileHref(orderId, 'micc', c.id) });
    }
    return out;
  },
  'Inspection nominations': async (orderId) =>
    (await prisma.inspectionNomination.findMany({ where: { orderId, fileKey: { not: null } }, orderBy: { id: 'asc' } })).map((n) => ({
      src: 'nom',
      id: n.id,
      folder: '08_INSPECTION' as const,
      path: ['Nominations'],
      title: `Nomination – ${n.inspectorName} (${n.agency})${n.letterNo ? ` ${n.letterNo}` : ''}`,
      fileName: n.fileName,
      date: ymd(n.letterDate ?? n.createdAt),
      rev: null,
      status: null,
      href: fileHref(orderId, 'nom', n.id),
    })),
  'QC mails': async (orderId) =>
    (await prisma.qcEmailSend.findMany({ where: { orderId, fileKey: { not: null } }, orderBy: { id: 'asc' } })).map((m) => ({
      src: 'qce',
      id: m.id,
      folder: '08_INSPECTION' as const,
      path: ['Reports mailed'],
      title: m.subject,
      fileName: m.fileName,
      date: ymd(m.sentAt ?? m.createdAt),
      rev: null,
      status: m.status,
      href: fileHref(orderId, 'qce', m.id),
    })),
  'LC bills': async (orderId) =>
    (await prisma.accLcBill.findMany({ where: { orderId, deletedAt: null, packFileKey: { not: null } }, orderBy: { id: 'asc' } })).map((b) => ({
      src: 'lcb',
      id: b.id,
      folder: '10_BILLING' as const,
      path: ['LC document packs'],
      title: `LC bill ${b.billNo} (${b.state})`,
      fileName: null,
      date: ymd(b.submittedDate ?? b.createdAt),
      rev: null,
      status: b.state,
      href: fileHref(orderId, 'lcb', b.id),
    })),
  'Mail threads': async (orderId) =>
    (await prisma.orderMailThread.findMany({ where: { orderId, removed: false }, orderBy: { lastDate: 'desc' } })).map((t) => ({
      src: 'mail',
      id: t.id,
      folder: MAIL_FOLDER[t.category] ?? '11_CORRESPONDENCE',
      path: ['Mail threads'],
      title: t.subject ?? '(no subject)',
      fileName: null,
      date: ymd(t.lastDate ?? t.createdAt),
      rev: null,
      status: t.category,
      href: gmailThreadLink(t.threadId),
      external: true,
    })),
};

export interface RepositoryView {
  orderId: number;
  folders: RepoFolder[];
  total: number;
  /** Sources that could not be read (e.g. their table is not set up yet). */
  missing: string[];
}

export async function orderRepository(orderId: number, role: string): Promise<RepositoryView> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, docketId: true } });
  if (!o) return { orderId, folders: [], total: 0, missing: ['Order not found'] };
  const missing: string[] = [];
  const parts = await Promise.all(
    Object.entries(COLLECTORS).map(([name, fn]) =>
      fn(orderId, o.docketId).catch((e) => {
        console.error('[repository]', name, e);
        missing.push(name);
        return [] as RepoDoc[];
      }),
    ),
  );
  const docs = parts.flat();
  const folders = buildRepository(docs, (k) => can(role, FOLDER_CAP[k]));
  return { orderId, folders, total: folders.reduce((a, f) => a + f.count, 0), missing };
}

/** Folder of a source row – for the permission check when a file is opened. */
const SRC_FOLDER: Record<string, RepoFolderKey | 'BY_ROW'> = { od: 'BY_ROW', off: '01_PO', dev: '02_CONTRACT', bom: '03_APPROVED_DRG', apr: '04_PROD_DRG', apra: '04_PROD_DRG', qap: '05_QAP', qar: '05_QAP', qae: '05_QAP', tc: '07_RM_TC', micc: '08_INSPECTION', nom: '08_INSPECTION', qce: '08_INSPECTION', lcb: '10_BILLING' };

/** The stored file behind one repository entry, only when the row belongs to the order and the role may open its folder. */
export async function repositoryFile(orderId: number, src: string, id: number, role: string): Promise<{ key: string; name: string } | null> {
  const f = SRC_FOLDER[src];
  if (!f) return null;
  const pick = (key: string | null | undefined, name: string | null | undefined) => (key ? { key, name: name || key.split('/').pop() || 'file' } : null);
  let hit: { key: string; name: string } | null = null;
  let folder: RepoFolderKey = f === 'BY_ROW' ? '11_CORRESPONDENCE' : f;
  switch (src) {
    case 'od': {
      const r = await prisma.orderDocument.findFirst({ where: { id, orderId } });
      if (r) folder = folderForOrderDocKind(r.kind);
      hit = pick(r?.s3Key, r?.fileName);
      break;
    }
    case 'off': {
      const o = await prisma.order.findUnique({ where: { id: orderId }, select: { docketId: true } });
      const r = o ? await prisma.offerSend.findFirst({ where: { id, docketId: o.docketId } }) : null;
      hit = pick(r?.s3Key, r?.fileName);
      break;
    }
    case 'dev': {
      const r = id === orderId ? await prisma.orderSetup.findUnique({ where: { orderId }, select: { letterS3Key: true } }) : null;
      hit = pick(r?.letterS3Key, null);
      break;
    }
    case 'bom': {
      const r = await prisma.bomUpload.findFirst({ where: { id, orderId } });
      hit = pick(r?.s3Key, r?.fileName);
      break;
    }
    case 'apr':
    case 'apra': {
      const r = await prisma.approvalRegister.findFirst({ where: { id, orderId } });
      if (r && /QAP/i.test(r.docType)) folder = '05_QAP';
      hit = src === 'apr' ? pick(r?.fileS3Key, r?.fileName) : pick(r?.approvedCopyS3Key, null);
      break;
    }
    case 'qap': {
      const r = await prisma.qapParamSet.findFirst({ where: { id, orderId } });
      hit = pick(r?.pdfKey, r ? `${r.qapNo}-Rev${r.rev}.pdf` : null);
      break;
    }
    case 'qar': {
      const r = await prisma.qaRecord.findFirst({ where: { id, orderId } });
      if (r) folder = QA_FORM_FOLDER(r.form);
      hit = pick(r?.fileKey, r?.fileName);
      break;
    }
    case 'qae': {
      const r = await prisma.qapInspectionEvent.findFirst({ where: { id, orderId } });
      hit = pick(r?.fileKey, r?.fileName);
      break;
    }
    case 'tc': {
      const r = await prisma.rmTcDoc.findUnique({ where: { id } });
      const ok = r ? await prisma.rmReceipt.findFirst({ where: { id: r.receiptId, orderId }, select: { id: true } }) : null;
      hit = ok ? pick(r?.fileKey, r?.fileName) : null;
      break;
    }
    case 'micc': {
      const r = await prisma.inspectionCall.findFirst({ where: { id, orderId } });
      hit = pick(r?.miccFileKey, r?.miccFileName);
      break;
    }
    case 'nom': {
      const r = await prisma.inspectionNomination.findFirst({ where: { id, orderId } });
      hit = pick(r?.fileKey, r?.fileName);
      break;
    }
    case 'qce': {
      const r = await prisma.qcEmailSend.findFirst({ where: { id, orderId } });
      hit = pick(r?.fileKey, r?.fileName);
      break;
    }
    case 'lcb': {
      const r = await prisma.accLcBill.findFirst({ where: { id, orderId, deletedAt: null } });
      hit = pick(r?.packFileKey, r ? `LC-bill-${r.billNo}.pdf` : null);
      break;
    }
  }
  if (!hit || !can(role, FOLDER_CAP[folder])) return null;
  return hit;
}
