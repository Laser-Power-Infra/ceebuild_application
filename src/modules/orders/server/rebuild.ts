import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';

// Order Rebuild (Puja 13-12-2026): one screen, one row per live order, a button per section –
// 1 Re-BOM (AI reads the approved drawings again, cached by file hash) · 2 AD drawings · 3 Part drawings ·
// 4 Indent (DRAFT, verified by hand) · 5 Job card (stages from the drawing details, no AI) · "Run all" = 1→5.
// Every step is the existing service (same gates, same edit_logs); nothing is issued or confirmed here.

export type RebuildStep = 'BOM' | 'AD' | 'PD' | 'INDENT' | 'JOB';
export const REBUILD_STEPS: RebuildStep[] = ['BOM', 'AD', 'PD', 'INDENT', 'JOB'];

export interface RebuildRow {
  orderId: number;
  po: string;
  client: string | null;
  approvedFiles: number;
  bomStatus: string | null;
  bomLines: number;
  bomNoQty: number;
  bomNoLen: number;
  adCurrent: number;
  pdCurrent: number;
  pdHeld: number;
  cardLines: number;
  cutOnly: number;
  indentStatus: string | null;
  problems: string[];
}

const n = (v: unknown) => Number(v ?? 0);

/** Live orders (not cancelled) with a BOM or an approved drawing – what is wrong per section. */
export async function rebuildRows(opts: { orderId?: number; onlyProblems?: boolean } = {}): Promise<RebuildRow[]> {
  const only = opts.orderId ? Prisma.sql`AND o.id = ${opts.orderId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    WITH lu AS (SELECT DISTINCT ON (order_id) id, order_id, status FROM bom_uploads ORDER BY order_id, id DESC)
    SELECT o.id, o.po_number, o.client,
      (SELECT count(*) FROM drawing_files f WHERE f.order_id = o.id AND f.kind IN ('APPROVED','APPROVED_TO_CONFIRM') AND f.status = 'CURRENT') AS approved,
      lu.status AS bom_status,
      (SELECT count(*) FROM bom_pieces p WHERE p.upload_id = lu.id AND NOT p.scope_removed) AS bom_lines,
      (SELECT count(*) FROM bom_pieces p WHERE p.upload_id = lu.id AND NOT p.scope_removed AND p.qty_per_set IS NULL) AS no_qty,
      (SELECT count(*) FROM bom_pieces p WHERE p.upload_id = lu.id AND NOT p.scope_removed AND p.section_key IS NOT NULL AND p.length_mm IS NULL) AS no_len,
      (SELECT count(*) FROM drawing_files f WHERE f.order_id = o.id AND f.kind = 'ASSEMBLY' AND f.status = 'CURRENT') AS ad,
      (SELECT count(*) FROM drawing_files f WHERE f.order_id = o.id AND f.kind = 'PRODUCTION' AND f.status = 'CURRENT') AS pd,
      (SELECT count(*) FROM production_card_line l WHERE l.order_id = o.id AND l.route_hold IS NOT NULL AND l.status <> 'CLOSED') AS held,
      (SELECT count(*) FROM production_card_line l WHERE l.order_id = o.id AND l.status <> 'CLOSED') AS lines,
      (SELECT count(*) FROM production_card_line l WHERE l.order_id = o.id AND l.status <> 'CLOSED' AND jsonb_array_length(l.process_route) <= 1) AS cut_only,
      (SELECT i.status FROM rm_indents i WHERE i.order_id = o.id AND i.status <> 'CANCELLED' ORDER BY i.id DESC LIMIT 1) AS indent
    FROM orders o LEFT JOIN lu ON lu.order_id = o.id
    WHERE o.cancel_status IS NULL AND o.order_type <> 'REWORK' ${only}
      AND (lu.id IS NOT NULL OR EXISTS (SELECT 1 FROM drawing_files f WHERE f.order_id = o.id AND f.kind IN ('APPROVED','APPROVED_TO_CONFIRM') AND f.status = 'CURRENT'))
    ORDER BY o.id DESC LIMIT 300`);
  const out = rows.map((r): RebuildRow => {
    const x: RebuildRow = {
      orderId: n(r.id),
      po: String(r.po_number ?? ''),
      client: (r.client as string | null) ?? null,
      approvedFiles: n(r.approved),
      bomStatus: (r.bom_status as string | null) ?? null,
      bomLines: n(r.bom_lines),
      bomNoQty: n(r.no_qty),
      bomNoLen: n(r.no_len),
      adCurrent: n(r.ad),
      pdCurrent: n(r.pd),
      pdHeld: n(r.held),
      cardLines: n(r.lines),
      cutOnly: n(r.cut_only),
      indentStatus: (r.indent as string | null) ?? null,
      problems: [],
    };
    if (!x.approvedFiles) x.problems.push('no approved drawing uploaded');
    if (!x.bomStatus) x.problems.push('no BOM');
    else if (!x.bomLines) x.problems.push('BOM empty');
    if (x.bomNoQty) x.problems.push(`${x.bomNoQty} BOM line(s) without qty`);
    if (x.bomNoLen) x.problems.push(`${x.bomNoLen} steel line(s) without length`);
    if (x.bomStatus && !x.adCurrent) x.problems.push('no AD drawing');
    if (x.bomStatus && !x.pdCurrent) x.problems.push('no part drawing');
    if (x.pdHeld) x.problems.push(`${x.pdHeld} card line(s) on hold`);
    if (x.cutOnly) x.problems.push(`${x.cutOnly} card line(s) cutting only`);
    if (x.bomStatus && !x.indentStatus) x.problems.push('no indent');
    return x;
  });
  return opts.onlyProblems ? out.filter((x) => x.problems.length) : out;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** 1 Re-BOM: the order's drawings read by AI (cached per file hash) → new DRAFT BOM version (✓ Correct only with force). */
async function reBom(orderId: number, user: AuthUser, force = false): Promise<string> {
  const { readCaptureAgain, autoBuildCapture } = await import('@/modules/drawingCapture/server/service');
  const { processArrival, draftUploadFromCapture } = await import('@/modules/drawingCapture/server/autoRead');
  const caps = await prisma.drawingCapture.findMany({ where: { orderId, supersededById: null, s3Key: { not: null }, status: { notIn: ['RELEASED', 'SUPERSEDED'] } }, select: { id: true, s3Key: true }, orderBy: { id: 'asc' } });
  const notes: string[] = [];
  // a) Approved files never read on the order: read now (capture made, AI once per file hash).
  const keys = new Set(caps.map((c) => c.s3Key));
  const files = await prisma.drawingFile.findMany({ where: { orderId, kind: { in: ['APPROVED', 'APPROVED_TO_CONFIRM', 'GTP'] }, status: 'CURRENT', source: { not: 'GENERATED' } }, select: { id: true, s3Key: true, fileName: true } });
  for (const f of files) {
    if (keys.has(f.s3Key)) continue;
    const r = await processArrival({ kind: 'DRAWING_FILE', drawingFileId: f.id, why: `Order Rebuild – Re-BOM by ${user.name}` }, { user }).catch((e) => ({ status: 'FAILED', steps: [errText(e)] }));
    notes.push(`${f.fileName}: read ${r.status}`);
  }
  // b) Every capture of the order: read if not read yet (or AI failed), draft BOM built on it.
  const all = await prisma.drawingCapture.findMany({ where: { orderId, supersededById: null, s3Key: { not: null }, status: { notIn: ['RELEASED', 'SUPERSEDED'] } }, select: { id: true, status: true, fileName: true }, orderBy: { id: 'asc' } });
  for (const c of all) {
    try {
      if (['UPLOADED', 'AI_FAILED'].includes(c.status)) await readCaptureAgain(c.id, user, { build: true, allowAi: true });
      else if (c.status === 'CAPTURED') await autoBuildCapture(c.id, user);
    } catch (e) {
      notes.push(`${c.fileName}: ${errText(e)}`);
    }
  }
  // c) Re-BOM asked by hand: a new DRAFT BOM version from the drawings (several drawings merge), whatever the earlier
  // draft's source. A ✓ Correct BOM is replaced only with force (the earlier version stays as history; validate again).
  const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (latest?.status === 'CORRECT' && !force) {
    notes.push(`BOM #${latest.id} is ✓ Correct – not replaced. Use "Re-BOM over ✓ Correct" to make a new DRAFT version from the drawings.`);
    return notes.join('\n');
  }
  const ready = await prisma.drawingCapture.findMany({ where: { orderId, supersededById: null, status: { in: ['BOM_DRAFT', 'VALIDATED'] }, bom: { not: Prisma.AnyNull } }, orderBy: { id: 'asc' } });
  if (!ready.length) throw new UserError(`${notes.length ? `${notes.join('\n')}\n` : ''}No drawing BOM could be made – the approved drawing is not uploaded or could not be read.`);
  let last: { id: number; rows: number; low: number } | null = null;
  for (const cap of ready) last = await draftUploadFromCapture(cap, user);
  notes.push(`New DRAFT BOM #${last!.id}: ${last!.rows} line(s) from ${ready.length} drawing(s), ${last!.low} low-confidence – check and validate${latest?.status === 'CORRECT' ? ` (earlier ✓ Correct BOM #${latest.id} kept as history)` : ''}`);
  return notes.join('\n');
}

async function adDrawings(orderId: number, user: AuthUser): Promise<string> {
  const { generateAssemblyDrawings } = await import('@/modules/assembly/server/service');
  const r = await generateAssemblyDrawings(orderId, user, { drawn: 'missing' });
  const txt = (p: unknown) => (typeof p === 'string' ? p : p && typeof p === 'object' ? String((p as Record<string, unknown>).message ?? (p as Record<string, unknown>).text ?? (p as Record<string, unknown>).reason ?? JSON.stringify(p)) : String(p));
  return `${r.drawings.length} AD drawing(s) made${r.problems.length ? `\n${r.problems.slice(0, 8).map(txt).join('\n')}` : ''}`;
}

/** 3 Part drawings: the part drawings uploaded on the order read once (AI, cached by file hash – PD_FEATURES_1312, only on
 *  this click since 14-12-2026, no daily run), missing marks made, then plain sheets (no holes) re-made with the holes /
 *  bends / welds read from the approved sheet. */
async function partDrawings(orderId: number, user: AuthUser): Promise<string> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!o) throw new UserError('Order not found.');
  const notes: string[] = [];
  const { runPdFeatures1312 } = await import('@/modules/maintenance/server/jobPdFeatures1312');
  const pd = await runPdFeatures1312({ apply: true, user: { id: user.id, name: `${user.name} – Order Rebuild` }, files: {}, input: { po: o.poNumber } }).catch((e) => ({ Summary: [{ 'Uploaded part drawings': errText(e) }] }));
  const pds = pd.Summary as unknown;
  if (Array.isArray(pds)) notes.push(...pds.map((x) => Object.values(x as Record<string, unknown>).join(': ')));
  const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
  const r = await generateMissingPartDrawings(orderId, user);
  notes.unshift(`${r.generated} new part drawing(s) made${r.note ? ` · ${r.note}` : ''}`);
  const { runHolesCapture1012 } = await import('@/modules/maintenance/server/jobHolesCapture1012');
  const rep = await runHolesCapture1012({ apply: true, user: { id: user.id, name: `${user.name} – Order Rebuild` }, files: {}, input: { po: o.poNumber } });
  const s = rep.Summary as unknown;
  if (Array.isArray(s)) notes.push(...s.filter((x) => /re-made|holes|AI|marks|sheet/i.test(Object.values(x as Record<string, unknown>).join(' '))).map((x) => Object.values(x as Record<string, unknown>).join(': ')));
  return notes.join('\n');
}

async function indent(orderId: number, user: AuthUser): Promise<string> {
  const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
  const r = await generateIndentStockFirst(orderId, 'MIXED', 'Order Rebuild – draft for verification', user, { draftBom: true });
  if (r.indent) await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [orderId] }).catch(() => null);
  return r.indent ? `Indent ${r.indent.indentNo} made (DRAFT – verify and issue)` : (r.message ?? 'No indent made');
}

/** 5 Job card: stages (punching / drilling / bending / welding) from the saved drawing details – code rules, no AI. */
async function jobCard(orderId: number, user: AuthUser): Promise<string> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!o) throw new UserError('Order not found.');
  const { runPdFeatures1312 } = await import('@/modules/maintenance/server/jobPdFeatures1312');
  const rep = await runPdFeatures1312({ apply: true, user: { id: user.id, name: `${user.name} – Order Rebuild` }, files: {}, input: { po: o.poNumber, reopen: '1' } });
  const s = rep.Summary as unknown;
  return Array.isArray(s) ? s.map((r) => Object.values(r as Record<string, unknown>).join(': ')).join('\n') : JSON.stringify(s).slice(0, 600);
}

const RUN: Record<RebuildStep, (id: number, u: AuthUser) => Promise<string>> = { BOM: (id, u) => reBom(id, u), AD: adDrawings, PD: partDrawings, INDENT: indent, JOB: jobCard };
export const STEP_LABEL: Record<RebuildStep, string> = { BOM: 'Re-BOM (AI)', AD: 'AD drawing', PD: 'Part drawing', INDENT: 'Indent', JOB: 'Job card' };

export async function runRebuildStep(orderId: number, step: RebuildStep | 'ALL' | 'BOM_FORCE', user: AuthUser): Promise<{ step: string; ok: boolean; note: string }[]> {
  if (step === 'BOM_FORCE') {
    const one = await reBom(orderId, user, true).then((note) => ({ step: 'Re-BOM over ✓ Correct', ok: true, note }), (e) => ({ step: 'Re-BOM over ✓ Correct', ok: false, note: errText(e) }));
    await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'ORDER_REBUILD', oldValue: step, newValue: JSON.stringify([one]).slice(0, 4000), userId: user.id || null, userName: user.name } }).catch(() => null);
    return [one];
  }
  const steps = step === 'ALL' ? REBUILD_STEPS : [step];
  const out: { step: string; ok: boolean; note: string }[] = [];
  for (const s of steps) {
    if (!RUN[s]) throw new UserError('Unknown step.');
    try {
      out.push({ step: STEP_LABEL[s], ok: true, note: await RUN[s](orderId, user) });
    } catch (e) {
      out.push({ step: STEP_LABEL[s], ok: false, note: errText(e) }); if (process.env.REBUILD_DEBUG) console.error(e);
    }
  }
  await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'ORDER_REBUILD', oldValue: step, newValue: JSON.stringify(out).slice(0, 4000), userId: user.id || null, userName: user.name } }).catch(() => null);
  return out;
}
