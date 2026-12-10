// APPROVED_DRG_1012 – client-approved drawings of every live order into the Approved Drawing Library and onto the
// marks (Puja 10-12-2026: "I see the production drawings attached, however the approved drawings appear to be
// missing" – UPCL NC26Y-00008 / CEE-000414: GA drawings received by mail on 04-12, every BOM line showed only our
// CB/CEE-000414/PD-2 production drawing with "Approved drawing not available"; Badarpur OZ26826-003: RDSS/ASSAM/22).
//  1. Mail threads of the order: drawing / GA attachments (also PDFs read as "PO" on a mail about drawings) stored
//     as order documents (src/modules/drawingmap/server/mailDrawings.ts).
//  2. Order / PO documents (incl. drawing-capture uploads): DRAWING documents filed as drawing files (syncOrderDocuments);
//     PDFs of another kind that are client drawings filed too.
//  3. Approval register: approved drawings (doc no. + rev + letter / date; the approved copy as the sheet).
//  4. Drawing no. / revision read by rules from the file name (library / BOM no. in the name, "Drg No …");
//     the AI title-block reading only through the existing cached path (once per file hash, exact BOM match,
//     exec_settings APPROVED_DWG_AI_MAX per run, counted). Unclear = attached "to confirm" to the marks the file covers
//     (assembly sheet / drawing capture), else order-level – never a drawing no. invented, never counted approved.
//  5. Approved Drawing Library row (drawing no. + rev + sheet in S3, or letter no. / date) where missing.
//  6. BOM lines linked: approved no. on the line > assembly sheet > the order's only approved drawing set. A mark whose
//     current part drawing was validated against a file "to confirm" is "linked – confirmed by validation" (grandfather
//     of rule 210, fix 10-12-2026, LCC PO 42008150; sheet "Confirmed by validation"), never "drawing no. unclear".
//  7. Apply: one admin_tasks "To do" for Puja per order still without approved drawings (no duplicate of an open one).
// Undo: rows the run made deleted, drawing files / library rows / BOM lines it changed back from the run's copy.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import type { AuthUser } from '@/lib/auth/server';
import type { ValidationConfirm } from '@/lib/drawingmap/toConfirm';

export const APPROVED_DRG_LABEL =
  'Approved drawings of live orders (Puja 10-12-2026, UPCL NC26Y-00008 / CEE-000414, OZ26826-003): client drawings / GA / GTP / approval letters already in the app (order / PO documents, mail-thread attachments, drawing-capture uploads, approval register) filed as approved drawings, drawing no. / rev read by rules from the file name (AI title read only via the cached path, counted); Approved Drawing Library rows added where missing; BOM lines linked (no. on the line > assembly sheet > the order\'s only approved set); unclear files attached "to confirm" to their marks (never approved until confirmed); report per order; apply adds one "upload approved drawing" task for Puja per order still missing';
export const APPROVED_DRG_INPUT_HELP = 'po=<PO no.> – one order only; ai=off – rules only (no AI title reading); mail=off – do not read the order mail threads. Empty = all live orders, rules + cached / budgeted AI, mail threads read.';
export const APPROVED_DRG_TASK_SOURCE = 'APPROVED_DRG';

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const key = (s: unknown) => up(s).replace(/[^A-Z0-9]/g, '');
const off = (v: unknown) => /^(off|no|false|0)$/i.test(String(v ?? '').trim());

interface Planned {
  /** Clear approved drawing nos. of the order after the run (files + register). */
  clear: Map<string, { drawingNo: string; revision: string | null; file: boolean; letter: string | null }>;
}

export async function runApprovedDrg1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { drawingKey, norm } = await import('@/lib/drawingmap/mapping');
  const { parseApprovedFileName, classifyApprovedFile, isClientDrawingDoc, docRole, linkApprovedDrawing, lineApprovedNo, clientNo, missingWhy, TO_CONFIRM_KIND } = await import('@/lib/drawingmap/approvedLink');
  const { cleanRevision, isFileNameFallback, normRevision } = await import('@/lib/drawingmap/titleLink');
  const { approvedByLetter, approvalRefText } = await import('@/lib/drawingmap/approvedRef');
  const { fileLink } = await import('@/lib/drawingmap/links');
  const { knownDrawingNosFor } = await import('@/modules/drawingmap/server/titleRules');
  const { orderLinkCtx, toConfirmState, EMPTY_TO_CONFIRM, toConfirmMeta, ensureLibraryRow, logRow, libraryHeaderFor } = await import('@/modules/drawingmap/server/approvedLink');
  const { approvedRefs } = await import('@/modules/drawingmap/server/approvedRefs');
  const who = user ? { userId: user.id, userName: user.name } : { userId: null, userName: 'dry run' };
  const au = (user ? { id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } : null) as unknown as AuthUser | null;

  const onlyPo = String(ctx.input?.po ?? '').trim();
  const allowAi = !off(ctx.input?.ai);
  const readMail = !off(ctx.input?.mail);
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null, ...(onlyPo ? { poNumber: { contains: onlyPo, mode: 'insensitive' as const } } : {}) },
    orderBy: { id: 'asc' },
    select: { id: true, poNumber: true, docketNo: true, client: true, endClient: true },
  });
  const { aiMaxPerRun, linkSheetsForOrder } = await import('@/modules/drawingmap/server/titleLink');
  const budget = { left: allowAi ? await aiMaxPerRun().catch(() => 0) : 0 };
  const puja = await prisma.user.findFirst({ where: { isActive: true, name: { contains: 'Puja', mode: 'insensitive' } }, orderBy: { id: 'asc' }, select: { id: true, name: true } });
  const openTasks = new Set((await prisma.adminTask.findMany({ where: { status: 'OPEN', source: APPROVED_DRG_TASK_SOURCE, refTable: 'orders' }, select: { refId: true } })).map((t) => t.refId));

  const orderSheet: Row[] = [];
  const markSheet: Row[] = [];
  const confirmSheet: Row[] = [];
  const validatedSheet: Row[] = [];
  const libSheet: Row[] = [];
  const fileSheet: Row[] = [];
  const mailSheet: Row[] = [];
  const taskSheet: Row[] = [];
  const flags: Row[] = [];
  let aiReadings = 0;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  for (const o of orders) {
    try {
      const po = o.poNumber;
      const planned: Planned = { clear: new Map() };
      const head = await libraryHeaderFor(o.id);
      const known = await knownDrawingNosFor(o.id);
      const lib = new Map<string, { drawingNo: string; revision: string }>();
      for (const d of (await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { drawingNo: true, revision: true } })).sort((a, b) => (normRevision(b.revision) ?? '').localeCompare(normRevision(a.revision) ?? '', undefined, { numeric: true })))
        if (!lib.has(drawingKey(d.drawingNo))) lib.set(drawingKey(d.drawingNo), d);
      let added = 0;
      let found = 0;

      // ---- 1. mail threads
      if (readMail) {
        const { pullDrawingsFromMail } = await import('@/modules/drawingmap/server/mailDrawings');
        const r = await pullDrawingsFromMail(o.id, { byName: user?.name, dryRun: !apply }).catch((e) => ({ threads: 0, stored: [], skipped: [{ file: '–', reason: (e as Error).message }] }));
        for (const s of r.stored) mailSheet.push({ PO: po, file: s.file, action: apply ? 'stored as order document (drawing)' : 'would be stored', from: s.from });
        for (const s of r.skipped) if (s.reason && !/not configured/i.test(s.reason)) mailSheet.push({ PO: po, file: s.file, action: 'skipped', from: s.reason });
        if (r.skipped.some((s) => /not configured/i.test(s.reason))) flags.push({ PO: po, flag: 'Mail archive not configured (MAIL_API_URL) – mail threads not read' });
      }

      // ---- 2. order documents
      const docs = await prisma.orderDocument.findMany({ where: { orderId: o.id, s3Key: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, kind: true, fileName: true, s3Key: true, mimeType: true, sizeBytes: true } });
      const filed = await prisma.drawingFile.findMany({ where: { orderId: o.id }, select: { orderDocumentId: true, s3Key: true } });
      const filedDoc = new Set(filed.map((f) => f.orderDocumentId).filter(Boolean));
      const filedKey = new Set(filed.map((f) => f.s3Key));
      const clientDocs = docs.filter((d) => isClientDrawingDoc(d) && !filedDoc.has(d.id) && !filedKey.has(d.s3Key!));
      if (apply && clientDocs.some((d) => d.kind === 'DRAWING')) {
        const { syncOrderDocuments } = await import('@/modules/drawingmap/server/files');
        await syncOrderDocuments(o.id, au);
      }
      for (const d of clientDocs) {
        const role = docRole(d.fileName);
        const p = parseApprovedFileName(d.fileName, known);
        const v = classifyApprovedFile(p, p.drawingNo ? (lib.get(drawingKey(p.drawingNo)) ?? null) : null);
        found++;
        if (role === 'GTP') {
          fileSheet.push({ PO: po, file: d.fileName, source: `order document (${d.kind})`, action: 'GTP – a client document, not a drawing sheet of a mark (listed only)' });
          continue;
        }
        if (d.kind === 'DRAWING') {
          // Filed by syncOrderDocuments (step 2): rows under the file name are handled with the fallback rows below.
          if (!apply) {
            if (v.status === 'CLEAR') planned.clear.set(drawingKey(v.drawingNo), { drawingNo: v.drawingNo, revision: v.revision, file: true, letter: null });
            fileSheet.push({ PO: po, file: d.fileName, source: 'order document (DRAWING)', action: v.status === 'CLEAR' ? `to file as approved drawing ${v.drawingNo} rev ${v.revision} (${v.how})` : `to attach "to confirm" – ${v.why}` });
          }
          continue;
        }
        // Client drawing filed under another kind (PO / Other): filed here.
        if (v.status === 'CLEAR' && role === 'DRAWING') {
          planned.clear.set(drawingKey(v.drawingNo), { drawingNo: v.drawingNo, revision: v.revision, file: true, letter: null });
          if (apply) {
            const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
            await saveDrawingFile({ kind: 'APPROVED', orderId: o.id, approvedDrawingId: null, drawingNo: v.drawingNo, basisDrawingNo: null, revision: v.revision, sheet: v.sheet, marks: [], fileName: d.fileName, s3Key: d.s3Key!, mimeType: d.mimeType, sizeBytes: d.sizeBytes, source: 'ORDER_DOCUMENT', orderDocumentId: d.id }, au);
          }
          fileSheet.push({ PO: po, file: d.fileName, source: `order document (${d.kind})`, action: `${apply ? 'filed' : 'to file'} as approved drawing ${v.drawingNo} rev ${v.revision} (${v.how})` });
        } else {
          const why = role === 'LETTER' ? 'approval letter – the drawing nos. / letter no. it approves are to confirm' : v.status === 'TO_CONFIRM' ? v.why : 'not clear';
          if (apply) {
            const row = await prisma.drawingFile.create({
              data: { kind: TO_CONFIRM_KIND, orderId: o.id, drawingNo: d.fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 150), revision: '0', fileName: d.fileName.slice(0, 255), s3Key: d.s3Key!, mimeType: d.mimeType, sizeBytes: d.sizeBytes, status: 'CURRENT', source: 'ORDER_DOCUMENT', orderDocumentId: d.id, uploadedById: user!.id, uploadedByName: user!.name, meta: { toConfirm: { scope: 'ORDER', marks: [], why, hint: p.drawingNo ? `${p.drawingNo}${p.revision ? ` rev ${p.revision}` : ''} (file name)` : null, from: `order document #${d.id} (${d.kind})` } } },
            });
            await logRow(prisma, who, 'drawing_files', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: TO_CONFIRM_KIND, orderId: o.id, file: d.fileName, why });
          }
          fileSheet.push({ PO: po, file: d.fileName, source: `order document (${d.kind})`, action: `${apply ? 'attached' : 'to attach'} "to confirm" – ${why}` });
        }
      }

      // ---- 3. approval register (approved drawings of the order)
      const reg = await prisma.approvalRegister.findMany({ where: { orderId: o.id, docType: { in: ['DRAWING', 'OTHER'] }, status: { in: ['Approved', 'Approved with comments'] } }, orderBy: { id: 'asc' } }).catch(() => []);
      const allFiles = await prisma.drawingFile.findMany({ where: { orderId: o.id }, select: { s3Key: true } });
      const haveKey = new Set(allFiles.map((f) => f.s3Key));
      for (const r of reg) {
        const no = clientNo(r.docNo);
        found++;
        if (!no) {
          fileSheet.push({ PO: po, file: r.approvedCopyName ?? r.fileName ?? r.docNo, source: 'approval register', action: `not used – ${r.docNo} is our production / assembly drawing no.` });
          continue;
        }
        const rev = cleanRevision(r.rev) ?? '0';
        const letter = approvalRefText({ letterNo: r.approvalRef, letterDate: r.approvalDate ? r.approvalDate.toISOString().slice(0, 10) : null });
        planned.clear.set(drawingKey(no), { drawingNo: no, revision: rev, file: !!r.approvedCopyS3Key, letter });
        if (r.approvedCopyS3Key && !haveKey.has(r.approvedCopyS3Key)) {
          if (apply) {
            const { saveDrawingFile } = await import('@/modules/drawingmap/server/files');
            await saveDrawingFile({ kind: 'APPROVED', orderId: o.id, approvedDrawingId: null, drawingNo: no, basisDrawingNo: null, revision: rev, sheet: null, marks: [], fileName: (r.approvedCopyName ?? `${no}_approved.pdf`).slice(0, 255), s3Key: r.approvedCopyS3Key, mimeType: null, sizeBytes: null, source: 'UPLOAD', orderDocumentId: null }, au);
          }
          fileSheet.push({ PO: po, file: r.approvedCopyName ?? '(approved copy)', source: `approval register #${r.id}`, action: `${apply ? 'filed' : 'to file'} as approved drawing ${no} rev ${rev}${letter ? ` (${letter})` : ''}` });
        }
        const lr = { drawingNo: no, revision: rev, utility: head.utility, state: head.state, itemType: head.itemType, letterNo: r.approvalRef, letterDate: r.approvalDate, remarks: `From the approval register of PO ${po} (${r.docType} ${r.docNo} rev ${r.rev}, ${r.status}) – APPROVED_DRG_1012` };
        if (apply) {
          const res = await prisma.$transaction((tx) => ensureLibraryRow(tx, lr, who));
          if (res.created) added++;
          libSheet.push({ PO: po, drawing: no, rev, letter: letter ?? '–', sheet: r.approvedCopyS3Key ? 'approved copy' : 'letter only (sheet to upload)', result: res.note });
        } else libSheet.push({ PO: po, drawing: no, rev, letter: letter ?? '–', sheet: r.approvedCopyS3Key ? 'approved copy' : 'letter only (sheet to upload)', result: lib.has(drawingKey(no)) ? 'in the library' : 'to add' });
      }

      // ---- 4. approved files of the order stored under their file name: rules, then the cached AI title read
      const libKeys = new Set([...(await prisma.approvedDrawing.findMany({ select: { drawingNo: true } })).map((d) => drawingKey(d.drawingNo)), ...known.map(drawingKey)]);
      const apprRows = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: { in: ['APPROVED', TO_CONFIRM_KIND] }, status: 'CURRENT' }, orderBy: { id: 'asc' } });
      // Marks the file covers: assembly views tagged on it, else the BOM of its drawing capture.
      const regions = await prisma.assemblyRegion.findMany({ where: { orderId: o.id }, select: { prefix: true, sheet: { select: { drawingFileId: true } } } }).catch(() => []);
      const u = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      const pieces = u ? await prisma.bomPiece.findMany({ where: { uploadId: u.id }, orderBy: { rowNo: 'asc' }, select: { id: true, markNo: true, raw: true, lengthMm: true, assemblyPrefix: true, description: true } }) : [];
      const { prefixOfMark } = await import('@/lib/assembly/core');
      const marksOfPrefix = (p: string) => [...new Set(pieces.filter((x) => norm(x.assemblyPrefix) === p || (!x.assemblyPrefix && prefixOfMark(x.markNo) === p)).map((x) => norm(x.markNo)).filter(Boolean))];
      const caps = await prisma.drawingCapture.findMany({ where: { orderId: o.id, documentId: { not: null } }, select: { id: true, documentId: true, bom: true, capture: true } }).catch(() => []);
      const scopeOf = (f: { id: number; orderDocumentId: number | null }) => {
        const pre = [...new Set(regions.filter((r) => r.sheet.drawingFileId === f.id).map((r) => norm(r.prefix)).filter((x) => x && x !== 'EXCLUDE'))];
        if (pre.length) return { scope: 'MARKS' as const, marks: pre.flatMap(marksOfPrefix), from: `assembly views ${pre.join(', ')} tagged on the sheet` };
        const cap = caps.find((c) => c.documentId && c.documentId === f.orderDocumentId);
        const capMarks = ((cap?.bom as { lines?: { mark?: string }[] } | null)?.lines ?? []).map((l) => norm(l.mark)).filter(Boolean);
        if (capMarks.length) return { scope: 'MARKS' as const, marks: [...new Set(capMarks)], from: `BOM of drawing capture #${cap!.id}` };
        return { scope: 'ORDER' as const, marks: [] as string[], from: 'order-level (marks not known from the document)' };
      };
      const capHint = (f: { orderDocumentId: number | null }) => {
        const cap = caps.find((c) => c.documentId && c.documentId === f.orderDocumentId);
        const h = (cap?.capture as { header?: { drawingNo?: { value?: string | null; confidence?: number }; revision?: { value?: string | null } } } | null)?.header;
        return h?.drawingNo?.value ? `${h.drawingNo.value}${h.revision?.value ? ` rev ${h.revision.value}` : ''} (AI capture #${cap!.id}, cached – to confirm)` : null;
      };
      for (const f of apprRows) {
        const fallback = f.kind === TO_CONFIRM_KIND || (f.source === 'ORDER_DOCUMENT' && isFileNameFallback(f, libKeys));
        if (!fallback) {
          if (!isFileNameFallback(f, libKeys)) {
            found++;
            const p = parseApprovedFileName(f.fileName, known);
            const revClear = p.revision !== null || f.source === 'UPLOAD';
            planned.clear.set(drawingKey(f.drawingNo), { drawingNo: f.drawingNo, revision: revClear ? f.revision : null, file: true, letter: null });
          }
          continue;
        }
        const m = toConfirmMeta(f.meta);
        if (m?.confirmed) continue;
        const p = parseApprovedFileName(f.fileName, known);
        const v = classifyApprovedFile(p, p.drawingNo ? (lib.get(drawingKey(p.drawingNo)) ?? null) : null);
        if (v.status === 'CLEAR' && docRole(f.fileName) === 'DRAWING') {
          planned.clear.set(drawingKey(v.drawingNo), { drawingNo: v.drawingNo, revision: v.revision, file: true, letter: null });
          if (apply) {
            await prisma.drawingFile.update({ where: { id: f.id }, data: { kind: 'APPROVED', drawingNo: v.drawingNo, revision: v.revision, sheet: v.sheet ?? f.sheet } });
            await logRow(prisma, who, 'drawing_files', f.id, 'drawing_no', { kind: f.kind, drawingNo: f.drawingNo, revision: f.revision, sheet: f.sheet }, { drawingNo: v.drawingNo, revision: v.revision, sheet: v.sheet ?? f.sheet, rule: v.how, file: f.fileName });
          }
          fileSheet.push({ PO: po, file: f.fileName, source: `drawing file #${f.id}`, action: `${apply ? 'relabelled' : 'to relabel'} as ${v.drawingNo} rev ${v.revision} (${v.how})` });
          continue;
        }
        const sc = m ? { scope: m.scope, marks: m.marks, from: m.from ?? '' } : scopeOf(f);
        const why = docRole(f.fileName) === 'LETTER' ? 'approval letter – the drawing nos. / letter no. it approves are to confirm' : v.status === 'TO_CONFIRM' ? v.why : 'not clear';
        const hint = capHint(f) ?? (p.drawingNo ? `${p.drawingNo}${p.revision ? ` rev ${p.revision}` : ''} (file name)` : null);
        if (apply && !m) {
          const meta = { ...((f.meta ?? {}) as Record<string, unknown>), toConfirm: { scope: sc.scope, marks: sc.marks, why, hint, from: sc.from } };
          await prisma.drawingFile.update({ where: { id: f.id }, data: { meta: meta as import('@prisma/client').Prisma.InputJsonValue } });
          await logRow(prisma, who, 'drawing_files', f.id, 'meta.toConfirm', null, meta.toConfirm);
        }
      }
      if (apply && allowAi) {
        const r = await linkSheetsForOrder(o.id, au, budget, { allowAi }).catch((e) => ({ aiReadings: 0, linked: [] as string[], notes: [`AI title link failed: ${(e as Error).message}`] }));
        aiReadings += r.aiReadings;
        for (const l of r.linked) fileSheet.push({ PO: po, file: l, source: 'approved-sheet link (file name / cached AI title read, exact BOM no.)', action: 'linked' });
        for (const n of r.notes) if (!/not read yet|AI not used/.test(n)) flags.push({ PO: po, flag: n });
      }

      // ---- 5. library rows for the clear approved files (revision clear only – never assumed)
      if (apply) {
        const cur = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'APPROVED', status: 'CURRENT' }, select: { id: true, drawingNo: true, revision: true, fileName: true, source: true } });
        for (const f of cur) {
          if (isFileNameFallback(f, libKeys) || clientNo(f.drawingNo) === null) continue;
          const pl = planned.clear.get(drawingKey(f.drawingNo));
          const p = parseApprovedFileName(f.fileName, known);
          if (!pl?.revision && p.revision === null && f.source !== 'UPLOAD' && !lib.has(drawingKey(f.drawingNo))) {
            confirmSheet.push({ PO: po, file: f.fileName, 'attached to marks': '(already linked as approved sheet)', why: `drawing no. ${f.drawingNo} clear, revision not in the file name – library row not added (revision is never assumed)`, hint: `rev on file ${f.revision}`, link: fileLink(f.id) });
            continue;
          }
          const res = await prisma.$transaction((tx) => ensureLibraryRow(tx, { drawingNo: f.drawingNo, revision: f.revision, utility: head.utility, state: head.state, itemType: head.itemType, remarks: `Sheet ${f.fileName} of PO ${po} (drawing file #${f.id}) – APPROVED_DRG_1012` }, who));
          if (res.created) {
            added++;
            libSheet.push({ PO: po, drawing: f.drawingNo, rev: f.revision, letter: '–', sheet: f.fileName, result: res.note });
          }
        }
      } else
        for (const pl of planned.clear.values())
          if (!lib.has(drawingKey(pl.drawingNo)) && pl.file && pl.revision !== null && !libSheet.some((l) => l.PO === po && key(l.drawing) === key(pl.drawingNo))) libSheet.push({ PO: po, drawing: pl.drawingNo, rev: pl.revision, letter: pl.letter ?? '–', sheet: 'order file', result: 'to add' });

      // ---- 6. BOM lines linked by the rule
      const lc = await orderLinkCtx(o.id);
      if (!apply) for (const pl of planned.clear.values()) lc.orderSets.push(pl.drawingNo);
      const linkedMarks: string[] = [];
      const links = new Map<number, { drawingNo: string | null; source: string | null; why: string }>();
      for (const p of pieces) {
        const l = linkApprovedDrawing(p, lc);
        links.set(p.id, l);
        if (!l.drawingNo || l.source === 'LINE' || lineApprovedNo(p.markNo, p.raw, p.lengthMm)) continue;
        linkedMarks.push(norm(p.markNo));
        if (apply) {
          const raw = { ...((p.raw ?? {}) as Record<string, unknown>), approvedDrawingNo: l.drawingNo, approvedDrawingSource: l.source, approvedDrawingSetBy: who.userName };
          await prisma.bomPiece.update({ where: { id: p.id }, data: { raw: raw as import('@prisma/client').Prisma.InputJsonValue } });
          await logRow(prisma, who, 'bom_pieces', p.id, 'raw.approvedDrawingNo', null, { drawingNo: l.drawingNo, source: l.source, why: l.why });
        }
      }

      // ---- 7. marks still without an approved drawing (after the run)
      // Grandfather of rule 210 (fix 10-12-2026): a mark whose current part drawing was validated against a file "to
      // confirm" has it confirmed – "linked – confirmed by validation", never "drawing no. unclear".
      const tcs = await toConfirmState(o.id).catch(() => EMPTY_TO_CONFIRM);
      const tcf = apply ? tcs.files : [];
      const tcPlanned = apply ? tcf : fileSheet.filter((x) => x.PO === po && /to confirm/.test(String(x.action))).map((x) => ({ fileName: String(x.file), scope: 'ORDER' as const, marks: [] as string[], confirmedMarks: [] as string[] }));
      const existingTc = !apply ? tcs.files : [];
      const allTc = [...tcPlanned, ...existingTc.map((t) => ({ fileName: t.fileName, scope: t.scope, marks: t.marks, confirmedMarks: t.confirmedMarks ?? [] }))];
      const refs = await approvedRefs([...links.values()].map((l) => l.drawingNo), o.id);
      const byMark = new Map<string, { mark: string; drawingNo: string | null; why: string; state: string; confirmed: ValidationConfirm | null }>();
      for (const p of pieces) {
        const m = norm(p.markNo);
        if (!m || byMark.has(m)) continue;
        const l = links.get(p.id)!;
        const r = l.drawingNo ? refs.get(drawingKey(l.drawingNo)) : undefined;
        const pl = l.drawingNo ? planned.clear.get(drawingKey(l.drawingNo)) : undefined;
        const available = r?.state === 'AVAILABLE' || (!apply && !!pl?.file);
        const letter = !available && (approvedByLetter(r ? { ...r, ref: approvalRefText(r) } : null) || (!apply && !!pl?.letter));
        const conf = !available && !letter ? (tcs.confirms.get(m) ?? null) : null;
        const tcN = allTc.filter((t) => (t.scope === 'ORDER' || t.marks.includes(m)) && !(t.confirmedMarks ?? []).includes(m)).length;
        byMark.set(m, { mark: p.markNo!.trim(), drawingNo: l.drawingNo, state: available ? 'OK' : letter ? 'LETTER' : conf ? 'CONFIRMED' : 'MISSING', why: available || conf ? '' : missingWhy({ letterOnly: letter, toConfirm: tcN }), confirmed: conf });
      }
      const missing = [...byMark.values()].filter((x) => x.state !== 'OK' && x.state !== 'CONFIRMED');
      const confirmedMarks = [...byMark.values()].filter((x) => x.state === 'CONFIRMED');
      for (const x of missing) markSheet.push({ PO: po, mark: x.mark, 'approved drawing no.': x.drawingNo ?? '–', missing: x.why, ...(x.why === 'letter only' ? { note: 'approved by letter – production may go on; upload the sheet' } : {}) });
      for (const x of confirmedMarks)
        validatedSheet.push({ PO: po, mark: x.mark, 'approved drawing': `${x.confirmed!.drawingNo}${x.confirmed!.revision ? ` r${x.confirmed!.revision}` : ''}`, file: x.confirmed!.fileName, status: 'linked – confirmed by validation', 'validated by': x.confirmed!.by, on: x.confirmed!.at ?? '–', validation: `#${x.confirmed!.validationId}`, link: x.confirmed!.href });
      for (const t of apply ? tcf : existingTc)
        confirmSheet.push({ PO: po, file: t.fileName, 'attached to marks': t.scope === 'ORDER' ? 'all marks (order-level, to confirm)' : t.marks.join(', '), 'confirmed by validation (marks)': t.confirmedMarks?.length ? `${t.confirmedMarks.length}: ${t.confirmedMarks.slice(0, 20).join(', ')}${t.confirmedMarks.length > 20 ? ' …' : ''}` : '–', why: t.why, hint: t.hint ?? '–', link: t.href });
      if (!apply) for (const t of tcPlanned) confirmSheet.push({ PO: po, file: t.fileName, 'attached to marks': 'to decide on apply (assembly sheet / drawing capture, else order-level)', why: 'see sheet Files', hint: '–', link: '–' });

      // ---- 8. task for Puja
      let task = '–';
      const needs = missing.filter((x) => x.why !== 'letter only');
      if (needs.length) {
        const nos = [...new Set(needs.map((x) => x.drawingNo).filter((x): x is string => !!x))];
        const title = `Upload approved drawing ${nos.length ? nos.slice(0, 3).join(', ') + (nos.length > 3 ? ' …' : '') : '(GA / approved drawing set)'} for ${po}`.slice(0, 200);
        if (openTasks.has(o.id)) task = 'open task already there';
        else if (apply) {
          const details = `APPROVED_DRG_1012: ${needs.length} mark(s) of ${po} without an approved drawing – ${[...new Set(needs.map((x) => x.why))].join(' / ')}. Marks: ${needs.slice(0, 30).map((x) => x.mark).join(', ')}${needs.length > 30 ? ' …' : ''}. Upload on Admin › Approved Drawing Library (upload link beside the drawing no.) or confirm the files attached "to confirm" on the order's BOM / part drawings.`;
          const t = await prisma.adminTask.create({ data: { title, details: details.slice(0, 4000), assignedToUserId: puja?.id ?? null, assignedToName: puja?.name ?? 'Puja', dueDate: new Date(`${today}T00:00:00Z`), source: APPROVED_DRG_TASK_SOURCE, refTable: 'orders', refId: o.id, createdByName: who.userName } });
          await logRow(prisma, who, 'admin_tasks', t.id, 'ALL_FIELDS', 'NONE (New Record)', { title, order: po, marks: needs.length });
          openTasks.add(o.id);
          task = `task #${t.id}`;
          taskSheet.push({ PO: po, task: title, id: t.id, for: puja?.name ?? 'Puja (login not found)' });
        } else {
          task = 'to add';
          taskSheet.push({ PO: po, task: title, id: '–', for: puja?.name ?? 'Puja (login not found)' });
        }
      }
      if (!pieces.length && !found) continue;
      orderSheet.push({
        PO: po,
        docket: o.docketNo ?? '–',
        'BOM marks': byMark.size,
        'approved drawings found': found,
        added: apply ? added : libSheet.filter((l) => l.PO === po && l.result === 'to add').length,
        'linked marks': linkedMarks.length,
        'linked – confirmed by validation': confirmedMarks.length,
        'marks without approved drawing': missing.length,
        'no approved drawing received': missing.filter((x) => x.why === 'no approved drawing received').length,
        'received but drawing no. unclear': missing.filter((x) => x.why === 'received but drawing no. unclear').length,
        'letter only': missing.filter((x) => x.why === 'letter only').length,
        'files to confirm': confirmSheet.filter((c) => c.PO === po).length,
        task,
      });
    } catch (e) {
      flags.push({ PO: o.poNumber, flag: `failed: ${(e as Error).message}`.slice(0, 500) });
    }
  }

  const sum = (k: string) => orderSheet.reduce((t, r) => t + Number(r[k] ?? 0), 0);
  const summary: Row[] = [
    { item: apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${orders.length} live order(s)${onlyPo ? ` matching "${onlyPo}"` : ''}; ${orderSheet.length} with a BOM or client drawings` },
    { item: 'Approved drawings found', value: sum('approved drawings found') },
    { item: 'Library rows added', value: apply ? libSheet.filter((l) => /^added/.test(String(l.result))).length : libSheet.filter((l) => l.result === 'to add').length },
    { item: 'Marks linked (assembly sheet / order set)', value: sum('linked marks') },
    { item: 'Marks linked – confirmed by validation (part drawing validated against a client file to confirm)', value: sum('linked – confirmed by validation') },
    { item: 'Marks still without an approved drawing', value: `${sum('marks without approved drawing')} (no drawing received ${sum('no approved drawing received')}, drawing no. unclear ${sum('received but drawing no. unclear')}, letter only ${sum('letter only')})` },
    { item: 'Files attached "to confirm"', value: confirmSheet.length },
    { item: 'AI title readings (cached path, once per file hash)', value: apply ? `${aiReadings} new reading(s); ${budget.left} left of the run budget` : allowAi ? 'only on apply (cached readings reused; new ones within exec_settings APPROVED_DWG_AI_MAX)' : 'off (ai=off)' },
    { item: 'Tasks for Puja', value: apply ? `${taskSheet.length} added (no duplicate of an open one)` : `${taskSheet.length} to add` },
    { item: 'Rule', value: 'BOM line → approved drawing: no. on the line > assembly sheet > the order\'s only approved drawing set; our CB/…/PD production drawing is never the approved drawing; unclear no. / rev = "to confirm", never approved until an Admin / the BOM owner confirms it – except for the marks whose current part drawing was validated against that file (confirmed by the validation); the release hold stays as is.' },
  ];
  return { Summary: summary, Orders: orderSheet, 'Marks without approved drawing': markSheet, 'Confirmed by validation': validatedSheet, 'Attached – to confirm': confirmSheet, 'Library rows': libSheet, Files: fileSheet, 'Mail threads': mailSheet, Tasks: taskSheet, Flags: flags };
}
