// HOLES_CAPTURE_1012 (Puja 10-12-2026), step 2: per-mark sheets (rule 216) and their copies (PART_DRG_COPY_1012) whose
// data has no holes while the client's approved sheet (captured – library row, item BOM or the order's approved file,
// source DRAWING) shows holes / slots / bends are re-made as a NEW revision with those features (source "approved
// sheet (captured)"). The new revision waits for Satya's validation (no same-data carry-over – the holes are new) and
// its marks go into his single open "Validate part drawings of <PO>" task as "holes captured – validate"; the old
// revision is SUPERSEDED (kept, logged). A copy whose own order has nothing captured uses the source order's captured
// features of the same mark (the copy is the same design). Nothing is ever invented: not captured = kept as it is.
// Used by the Maintenance jobs HOLES_CAPTURE_1012 and PER_MARK_DRAWINGS_1012 (apply) and the automatic part drawings
// (daily). Pure rules: src/lib/drawingmap/holesCapture.ts (tests/holesCapture.test.ts). No AI call here.
import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { prisma } from '@/lib/prisma';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { PART_DRG_TASK_SOURCE } from '@/lib/drawingmap/partDrawingsJob';
import { sheetFileFacts } from '@/lib/drawingmap/sheetKind';
import { modelGeometry, nextCopyRevision, storedPartModel } from '@/lib/drawingmap/partDrawingCopy';
import { CAPTURED_LABEL, HOLES_CAPTURE_JOB, capturedGeometry, holesRemakeDecision, holesRemark, holesSummary, holesTaskText, holesTaskTitle, remadeModel, type HolesAction } from '@/lib/drawingmap/holesCapture';
import type { DrawingData } from '@/lib/drawingValidation/data';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import type { CurrentDrawing } from '@/modules/drawingValidation/server/service';

export interface HolesUser {
  id: number | null;
  name: string;
}

export interface HolesMarkRow {
  mark: string;
  sheet: string | null;
  action: HolesAction;
  reason: string;
  /** Holes on the sheet now / captured. */
  sheetHoles: string;
  captured: string;
  from: string | null;
  newSheet: string | null;
  fileId: number | null;
}

export interface HolesOrderResult {
  orderId: number;
  po: string;
  docket: string | null;
  /** Per-mark sheets checked. */
  checked: number;
  remake: string[];
  made: string[];
  keep: number;
  skip: number;
  rows: HolesMarkRow[];
  task: { action: string; title: string; id: number | null } | null;
  errors: string[];
  note: string | null;
}

const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
type Cap = { holes: DrawingData['holes']; bends: DrawingData['bends']; features: import('@/lib/drawingmap/partLayout').PartFeature[] };
const any = (c: Cap | null | undefined) => !!c && (!!c.holes?.length || !!c.bends?.length || c.features.length > 0);

/**
 * One order. apply = false: the plan only. `pending` = features read but not stored (dry run of the capture), per
 * order id → mark. `task` = false: the caller notes Satya's task (automatic path).
 */
export async function holesRemakeForOrder(orderId: number, user: HolesUser, opts: { apply: boolean; marks?: string[]; task?: boolean; current?: Map<string, CurrentDrawing>; pending?: Map<number, Map<string, FabFeature[]>>; replace?: boolean; from?: string } = { apply: false }): Promise<HolesOrderResult> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, docketNo: true } });
  const res: HolesOrderResult = { orderId, po: order?.poNumber ?? `#${orderId}`, docket: order?.docketNo ?? null, checked: 0, remake: [], made: [], keep: 0, skip: 0, rows: [], task: null, errors: [], note: null };
  if (!order) {
    res.note = 'order not found';
    return res;
  }
  const { currentPartDrawings, markCaptured } = await import('@/modules/drawingValidation/server/service');
  const current = opts.current ?? (await currentPartDrawings([orderId]));
  const only = opts.marks?.length ? new Set(opts.marks.map(norm)) : null;
  // Current own sheets of the order (generated DF, not a combined reference), one row per file.
  const byFile = new Map<number, { mk: string; cur: CurrentDrawing }>();
  for (const [k, c] of current) {
    if (!k.startsWith(`${orderId}|`) || c.kind !== 'DF' || c.combined) continue;
    const mk = k.slice(k.indexOf('|') + 1);
    if (only && !only.has(mk)) continue;
    if (!byFile.has(c.id)) byFile.set(c.id, { mk, cur: c });
  }
  if (!byFile.size) {
    res.note = 'no per-mark sheet';
    return res;
  }
  const files = new Map(
    (await prisma.drawingFile.findMany({ where: { id: { in: [...byFile.keys()] }, source: 'GENERATED' }, select: { id: true, drawingNo: true, revision: true, status: true, source: true, marks: true, meta: true, basisDrawingNo: true } })).map((f) => [f.id, f]),
  );
  if (!files.size) {
    res.note = 'no generated per-mark sheet';
    return res;
  }
  const [captured, vals, reqs] = await Promise.all([
    markCaptured(orderId),
    prisma.drawingValidation.findMany({ where: { orderId, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, status: true, data: true } }),
    (async () => {
      const { OPEN_ROUTE_B } = await import('@/lib/drawingValidation/gate');
      return prisma.drawingChangeRequest.findMany({ where: { orderId, deletedAt: null, status: { in: ['PROPOSED', ...OPEN_ROUTE_B] } }, select: { markNo: true } });
    })(),
  ]);
  // Copies: the source order's captured features of the same mark (same design).
  const srcCap = new Map<number, { po: string; marks: Awaited<ReturnType<typeof markCaptured>> }>();
  const pendingCap = (oid: number, mk: string): Cap | null => {
    const fs = opts.pending?.get(oid)?.get(mk);
    return fs?.length ? capturedGeometry(fs) : null;
  };

  interface Plan {
    mk: string;
    pm: string;
    perMark: boolean;
    cur: CurrentDrawing;
    f: NonNullable<ReturnType<typeof files.get>>;
    stored: NonNullable<ReturnType<typeof storedPartModel>>;
    d: ReturnType<typeof holesRemakeDecision>;
    from: string;
    out: HolesMarkRow;
  }
  const plans: Plan[] = [];
  for (const [id, { mk, cur }] of byFile) {
    const f = files.get(id);
    if (!f || f.source !== 'GENERATED') continue; // uploaded sheets are never re-drawn
    const facts = sheetFileFacts(f);
    const pm = facts.pageMarks?.[cur.page ?? 0] ?? mk;
    const stored = storedPartModel(f.meta, cur.page);
    if (!stored) continue;
    res.checked++;
    const perMark = (facts.pageMarks?.length ?? 0) === 1 || (!facts.pageMarks && facts.marks.length <= 1);
    const marks = [...new Set([mk, pm])];
    const v = vals.find((x) => marks.includes(norm(x.markNo)) && x.drawingRef === cur.ref) ?? null;
    let cap: Cap | null = null;
    let from = CAPTURED_LABEL;
    // Correction from the approved drawing (replace): the checked values given by the caller win over any capture.
    if (opts.replace) {
      for (const m of marks) {
        const p = pendingCap(orderId, m);
        if (any(p)) {
          cap = p;
          from = opts.from ?? CAPTURED_LABEL;
          break;
        }
      }
    }
    for (const m of cap ? [] : marks) {
      const c = captured.get(m)?.sheet;
      if (any(c)) {
        cap = c!;
        // Same part on another approved drawing of the order (src/lib/drawingmap/samePart.ts): say so, never "approved sheet".
        const notes = [...(c!.holes ?? []).map((h) => h.note), ...c!.features.map((x) => x.note)].map((n) => String(n ?? ''));
        const typed = notes.map((n) => /Entered by [^·]+?(?= – FOR APPROVAL|$)/.exec(n)?.[0]).find(Boolean);
        const sp = notes.map((n) => /same part as [^·]+/.exec(n)?.[0]).find(Boolean);
        if (typed) from = `holes ${typed.trim()} – FOR APPROVAL, to confirm on the first-off`;
        else if (sp) from = `${sp.trim()} – FOR APPROVAL, to confirm on the first-off`;
        break;
      }
      const p = pendingCap(orderId, m);
      if (any(p)) {
        cap = p;
        from = `${CAPTURED_LABEL} – read in this run`;
        break;
      }
    }
    const copied = (f.meta as { copiedFrom?: { orderId?: number; po?: string } } | null)?.copiedFrom;
    if (!cap && copied?.orderId) {
      const sid = Number(copied.orderId);
      if (!srcCap.has(sid)) srcCap.set(sid, { po: copied.po ?? `#${sid}`, marks: await markCaptured(sid).catch(() => new Map()) });
      const s = srcCap.get(sid)!;
      for (const m of marks) {
        const c = s.marks.get(m)?.sheet ?? pendingCap(sid, m);
        if (any(c)) {
          cap = c!;
          from = `${CAPTURED_LABEL} of ${s.po} – same design (copy)`;
          break;
        }
      }
    }
    const d = holesRemakeDecision({
      mark: mk,
      sheet: { ref: cur.ref, drawingNo: f.drawingNo, revision: f.revision, perMark, data: modelGeometry(stored)!, features: (stored.features ?? []).length },
      validation: v ? { status: v.status, data: (v.data as DrawingData | null) ?? null } : null,
      captured: cap ? { ...cap, from } : null,
      openRequests: reqs.filter((q) => marks.includes(norm(q.markNo))).length,
      replace: !!opts.replace && !!cap,
    });
    const out: HolesMarkRow = { mark: mk, sheet: `${f.drawingNo} r${f.revision}`, action: d.action, reason: d.reason, sheetHoles: holesSummary((v?.data as DrawingData | null)?.holes ?? stored.holes ?? null), captured: cap ? holesSummary(cap.holes) : 'not captured', from: cap ? from : null, newSheet: null, fileId: null };
    res.rows.push(out);
    if (d.action === 'KEEP') res.keep++;
    if (d.action === 'SKIP') res.skip++;
    if (d.action === 'REMAKE') {
      res.remake.push(mk);
      plans.push({ mk, pm, perMark, cur, f, stored, d, from, out });
    }
  }
  if (!plans.length || !opts.apply) {
    if (plans.length && opts.task !== false) res.task = await noteHolesTask(order, res.remake, user, false);
    for (const p of plans) p.out.newSheet = `${p.f.drawingNo} (next revision)`;
    return res;
  }

  // ---------------------------------------------------------------- apply
  const { s3Configured, archiveFile } = await import('@/lib/s3');
  if (!s3Configured) {
    res.errors.push('File storage (S3) is not configured on the server – no sheet re-made.');
    return res;
  }
  const { renderGeneratedDrawingPdf } = await import('@/lib/fabdrawing/partAssembly');
  const ownRevs = await prisma.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION' }, select: { drawingNo: true, revision: true } });
  const now = new Date();
  const today = ist(now).slice(0, 10);
  const log = (tx: import('@prisma/client').Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({
      data: { tableName, recordId, fieldName, oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue).slice(0, 4000), newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 5000), userId: user.id, userName: user.name },
    });
  for (const p of plans) {
    try {
      // A page of a multi-mark batch (rule 249): the mark gets its own per-mark sheet "<batch no.>/P-<mark>"; the batch file
      // is not superseded (its other marks keep their pages) – the newer own sheet is the mark's current drawing.
      const batch = !p.perMark;
      const dno = batch ? `${p.f.drawingNo}/P-${p.pm}`.slice(0, 190) : p.f.drawingNo;
      const revision = nextCopyRevision(ownRevs.filter((x) => drawingKey(x.drawingNo) === drawingKey(dno)).map((x) => x.revision));
      const model = remadeModel(p.stored, { data: p.d.data!, features: p.d.features, ref: { drawingNo: dno, rev: revision, status: 'DRAFT' }, date: today, preparedBy: user.name, from: p.from });
      const bytes = Buffer.from(await renderGeneratedDrawingPdf(model));
      const fileName = `${dno.replace(/\//g, '_')}_Rev${revision}.pdf`;
      const key = await archiveFile(`drawing-files/order-${orderId}`, fileName, bytes, 'application/pdf');
      if (!key) throw new Error('file storage is not configured on the server');
      const prev = `${p.f.drawingNo} r${p.f.revision}`;
      const oldMeta = ((p.f.meta ?? {}) as Record<string, unknown>) ?? {};
      const { pageModels: _pm, partModel: _pt, ...keep } = oldMeta;
      const fileId = await prisma.$transaction(
        async (tx) => {
          const nf = await tx.drawingFile.create({
            data: {
              kind: 'PRODUCTION', orderId, approvedDrawingId: null, drawingNo: dno, basisDrawingNo: p.f.basisDrawingNo, revision, sheet: null, marks: batch ? [...new Set([p.mk, p.pm])].join(',') : p.f.marks, fileName, s3Key: key,
              mimeType: 'application/pdf', sizeBytes: bytes.length, status: 'CURRENT', source: 'GENERATED', uploadedById: user.id, uploadedByName: user.name,
              meta: JSON.parse(JSON.stringify({ ...keep, pageMarks: [p.pm], pageModels: [model], holesFrom: { job: HOLES_CAPTURE_JOB, previous: p.cur.ref, previousRevision: p.f.revision, from: p.from, added: p.d.added }, supersedes: p.cur.ref })),
            },
          });
          await log(tx, 'drawing_files', nf.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: 'PRODUCTION', orderId, drawingNo: dno, revision, marks: batch ? p.mk : p.f.marks, remadeFrom: `${prev} (${p.cur.ref})${batch ? ' – page of a multi-mark batch' : ''}`, from: p.from, added: p.d.added, job: HOLES_CAPTURE_JOB });
          if (!batch) {
            await tx.drawingFile.update({ where: { id: p.f.id }, data: { status: 'SUPERSEDED', supersededById: nf.id } });
            await log(tx, 'drawing_files', p.f.id, 'status', `${p.f.status} (Rev ${p.f.revision})`, `SUPERSEDED by ${p.f.drawingNo} rev ${revision} (file #${nf.id}) – holes captured from the approved sheet (${HOLES_CAPTURE_JOB})`);
          }
          const remarks = holesRemark({ prev, from: p.from, added: p.d.added });
          const nv = await tx.drawingValidation.create({
            data: {
              orderId, unitKind: 'PART', markNo: p.mk, drawingRef: `DF:${nf.id}`, drawingNo: dno, revision, approvedDrawingNo: p.f.basisDrawingNo, approvedFileId: null,
              status: 'PENDING', data: JSON.parse(JSON.stringify(p.d.data)), remarks, validatedById: null, validatedByName: null, validatedAt: null, createdByName: user.name,
            },
          });
          await log(tx, 'drawing_validations', nv.id, 'ALL_FIELDS', 'NONE (New Record)', { mark: p.mk, drawingRef: `DF:${nf.id}`, status: 'PENDING (holes captured – validate)', remarks });
          return nf.id;
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
      ownRevs.push({ drawingNo: dno, revision });
      p.out.newSheet = `${dno} r${revision}`;
      p.out.fileId = fileId;
      res.made.push(p.mk);
    } catch (e) {
      res.errors.push(`${p.mk}: ${(e as Error).message}`);
      p.out.reason = `not re-made – ${(e as Error).message}`;
    }
  }
  if (res.made.length && opts.task !== false) res.task = await noteHolesTask(order, res.made, user, true);
  return res;
}

/**
 * Satya's single open "Validate part drawings of <PO>" task (admin_tasks source PART_DRAWING_VALIDATE): the re-made marks
 * as "Holes captured – validate" – added to the open task, else one new task; never a second open one.
 */
export async function noteHolesTask(order: { id: number; poNumber: string; docketNo: string | null }, marks: string[], user: HolesUser, apply: boolean): Promise<HolesOrderResult['task']> {
  if (!marks.length) return null;
  const text = holesTaskText(marks);
  const open = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: order.id }, orderBy: { id: 'asc' } });
  const log = (recordId: number, fieldName: string, oldValue: string | null, newValue: string) =>
    prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId, fieldName, oldValue, newValue: newValue.slice(0, 4000), userId: user.id, userName: user.name } });
  if (open) {
    if (apply) {
      // The new line is never cut off: a long old text is shortened instead.
      const details = `${open.details ? `${open.details.slice(0, Math.max(0, 3990 - text.length))}\n` : ''}${text}`.slice(0, 4000);
      await prisma.adminTask.update({ where: { id: open.id }, data: { details } });
      await log(open.id, 'details', open.details, details);
    }
    return { action: apply ? 'added to the open task' : 'would add to the open task', title: open.title, id: open.id };
  }
  const title = holesTaskTitle(order.poNumber, marks.length);
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const owner = await bomOwnerUser();
  if (!apply) return { action: `would create for ${owner?.name ?? 'Satya (login not found)'}`, title, id: null };
  const today = ist(new Date()).slice(0, 10);
  const t = await prisma.adminTask.create({
    data: { title, details: `${text}${order.docketNo ? ` (docket ${order.docketNo})` : ''}`.slice(0, 4000), assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: order.id, createdByName: user.name },
  });
  await log(t.id, 'ALL_FIELDS', 'NONE (New Record)', JSON.stringify({ title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: order.poNumber, marks: marks.length, job: HOLES_CAPTURE_JOB }));
  return { action: `created for ${owner?.name ?? 'Satya (no login)'}`, title, id: t.id };
}
