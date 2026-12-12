import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getObject } from '@/lib/s3';
import { norm } from '@/lib/drawingmap/mapping';
import { DRAFT_STATUS, DRAWING_PACK_JOB, DRAWING_PACK_KIND, REJECTED_STATUS, packMetaOf } from '@/lib/fabdrawing/drawingPack';
import { splitPage, stampPackStatus, type PackStatusStamp } from '@/lib/fabdrawing/packRender';

// Drawing pack release (rule 247, Puja 11-12-2026): the packs DRAWING_PACK_1112 files stay "Draft – for approval"
// (drawing_files status DRAFT – never the mark's current drawing) until Puja approves the order's approval request
// DRAWING_PACK. Approve = every file of the pack CURRENT ("Released for production"), the older production drawings
// of the same marks (per-mark sheets, combined sheets whose every mark is in the pack, generated part drawings) and the
// older PD / SA / GA packs SUPERSEDED (kept, never deleted), open production cards re-linked to the new sheets; Reject
// = remark, nothing released (files REJECTED, kept). Every change in edit_logs.

type Meta = Record<string, unknown>;
const obj = (v: unknown): Meta => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Meta) : {});
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
const ymdIst = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');

/** File ids of a pack request payload (PD / SA / GA packs + per-mark sheets, own and linked). */
export function packFileIds(p: Meta): { packs: number[]; parts: number[] } {
  const packs = [...new Set(ids(Object.values(obj(p.packFileIds))))];
  return { packs, parts: [...new Set(ids(p.partFileIds))] };
}

/** Approve: release the pack, supersede the older sheets (kept), re-link open production cards. Result text. */
export async function releaseDrawingPack(p: Meta, remark: string, admin: AuthUser, requestId: number): Promise<string> {
  const orderId = Number(p.orderId);
  if (!orderId) throw new UserError('The order of the drawing pack is missing.');
  const { packs, parts } = packFileIds(p);
  const all = [...packs, ...parts];
  if (!all.length) throw new UserError('The drawing pack has no files.');
  const files = await prisma.drawingFile.findMany({ where: { id: { in: all } } });
  const draft = files.filter((f) => f.status === DRAFT_STATUS);
  if (!draft.length) throw new UserError(`Nothing to release – the pack files are ${[...new Set(files.map((f) => f.status))].join(' / ') || 'missing'} (undone or decided already).`);
  const at = new Date();
  const released = { by: admin.name, at: at.toISOString(), requestId, remark: remark || null };
  const newMarks = new Map<string, number>();
  for (const f of draft) if (f.kind === 'PRODUCTION') for (const m of String(f.marks ?? '').split(',').map(norm).filter(Boolean)) newMarks.set(m, f.id);
  const draftIds = new Set(draft.map((f) => f.id));
  const pd = draft.find((f) => f.kind === DRAWING_PACK_KIND && packMetaOf(f.meta)?.kind === 'PD') ?? draft[0];
  const superseded: number[] = [];
  const genSuperseded: { id: number; status: string }[] = [];
  await prisma.$transaction(
    async (tx) => {
      const log = (table: string, id: number, field: string, oldValue: string | null, newValue: string) => tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue, newValue: newValue.slice(0, 4000), ...auditUser(admin) } });
      for (const f of draft) {
        const meta = obj(f.meta);
        await tx.drawingFile.update({ where: { id: f.id }, data: { status: 'CURRENT', meta: { ...meta, pack: { ...obj(meta.pack), released } } } });
        await log('drawing_files', f.id, 'status', `${DRAFT_STATUS} (Draft – for approval)`, `CURRENT – Released for production by ${admin.name} (approval request #${requestId}${remark ? `: ${remark}` : ''})`);
      }
      // Older packs of the same doc no. (PD / SA / GA) of the order.
      const packNos = new Set(draft.filter((f) => f.kind === DRAWING_PACK_KIND).map((f) => f.drawingNo));
      const oldPacks = await tx.drawingFile.findMany({ where: { orderId, kind: DRAWING_PACK_KIND, status: 'CURRENT', id: { notIn: [...draftIds] } } });
      for (const o of oldPacks.filter((x) => packNos.has(x.drawingNo))) {
        const by = draft.find((f) => f.drawingNo === o.drawingNo)!;
        await tx.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: by.id } });
        await log('drawing_files', o.id, 'status', `CURRENT (Rev ${o.revision})`, `SUPERSEDED by Rev ${by.revision} (file #${by.id}) – drawing pack released (request #${requestId})`);
        superseded.push(o.id);
      }
      // Older production drawings of the marks: own sheets, and combined sheets whose every mark is in the pack.
      const olds = await tx.drawingFile.findMany({ where: { orderId, kind: 'PRODUCTION', status: 'CURRENT', id: { notIn: [...draftIds] } }, select: { id: true, marks: true, revision: true, drawingNo: true } });
      for (const o of olds) {
        const ms = String(o.marks ?? '').split(',').map(norm).filter(Boolean);
        if (!ms.length || !ms.every((m) => newMarks.has(m))) continue;
        const by = ms.length === 1 ? newMarks.get(ms[0])! : pd.id;
        await tx.drawingFile.update({ where: { id: o.id }, data: { status: 'SUPERSEDED', supersededById: by } });
        await log('drawing_files', o.id, 'status', `CURRENT (Rev ${o.revision})`, `SUPERSEDED by drawing pack (file #${by}, request #${requestId}) – kept as history`);
        superseded.push(o.id);
      }
      // Drawing-capture part drawings (generated_drawings) of the same marks.
      const gens = await tx.generatedDrawing.findMany({ where: { orderId, kind: 'PART', status: { not: 'SUPERSEDED' } }, select: { id: true, markNo: true, status: true } });
      for (const g of gens) {
        if (!g.markNo || !newMarks.has(norm(g.markNo))) continue;
        await tx.generatedDrawing.update({ where: { id: g.id }, data: { status: 'SUPERSEDED', supersededAt: at } });
        await log('generated_drawings', g.id, 'status', g.status, `SUPERSEDED – drawing pack released (request #${requestId})`);
        genSuperseded.push({ id: g.id, status: g.status });
      }
      // Undo of the run (and the audit) reads what the release changed from the PD pack.
      const pm = obj((await tx.drawingFile.findUnique({ where: { id: pd.id }, select: { meta: true } }))?.meta);
      await tx.drawingFile.update({ where: { id: pd.id }, data: { meta: { ...pm, pack: { ...obj(pm.pack), released: { ...released, supersededFiles: superseded, supersededGenerated: genSuperseded } } } } });
    },
    { timeout: 120_000 },
  );
  // Open production cards: their lines point to the current (released) sheet of the mark.
  let relinked = 0;
  try {
    const cards = await prisma.planCard.findMany({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] }, lines: { some: { orderId } } }, select: { id: true } });
    if (cards.length) {
      const before = await prisma.planCardLine.findMany({ where: { cardId: { in: cards.map((c) => c.id) }, orderId }, select: { id: true, partDrawingFileId: true } });
      const { attachPartDrawings } = await import('@/modules/production/server/dailyPlan');
      await attachPartDrawings(cards.map((c) => c.id), [orderId], admin, false);
      const after = new Map((await prisma.planCardLine.findMany({ where: { id: { in: before.map((b) => b.id) } }, select: { id: true, partDrawingFileId: true } })).map((x) => [x.id, x.partDrawingFileId]));
      relinked = before.filter((b) => after.get(b.id) !== b.partDrawingFileId).length;
    }
  } catch (e) {
    console.error('[drawing pack] card re-link', orderId, e);
  }
  const holds = Array.isArray(p.holdMarks) ? p.holdMarks.length : 0;
  return `Released r${String(p.rev ?? '?')}: ${draft.filter((f) => f.kind === DRAWING_PACK_KIND).length} pack file(s) + ${draft.filter((f) => f.kind === 'PRODUCTION').length} part sheet(s); ${superseded.length} older drawing file(s) + ${genSuperseded.length} generated part drawing(s) superseded (kept); ${relinked} open card line(s) re-linked; ${holds} mark(s) stay On hold – drawing (TO CONFIRM). Factory validation of the new sheets as usual.`.slice(0, 1000);
}

/** Reject / withdraw: the pack files are REJECTED (kept, never current); the remark goes on them. */
export async function closeDrawingPack(p: Meta, user: AuthUser, remark: string | null, how: 'REJECTED' | 'WITHDRAWN'): Promise<void> {
  const { packs, parts } = packFileIds(p);
  const files = await prisma.drawingFile.findMany({ where: { id: { in: [...packs, ...parts] }, status: { in: [DRAFT_STATUS, REJECTED_STATUS] } }, select: { id: true, status: true, meta: true } });
  for (const f of files) {
    const meta = obj(f.meta);
    const closed = { how, by: user.name, at: new Date().toISOString(), remark: remark ?? obj(obj(meta.pack).closed).remark ?? null };
    await prisma.drawingFile.update({ where: { id: f.id }, data: { status: REJECTED_STATUS, meta: { ...meta, pack: { ...obj(meta.pack), closed } } } });
    await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: 'status', oldValue: f.status, newValue: `${REJECTED_STATUS} – drawing pack ${how.toLowerCase()} by ${user.name}${closed.remark ? `: ${closed.remark}` : ''} (nothing released)`.slice(0, 4000), ...auditUser(user) } });
  }
}

/** Status stamp of a pack file at open time. */
export function packStatusStamp(f: { status: string; meta: unknown }, validation: string | null = null): PackStatusStamp {
  const pk = obj(obj(f.meta).pack);
  const rel = obj(pk.released);
  const closed = obj(pk.closed);
  const hold = typeof pk.hold === 'string' && pk.hold ? pk.hold : null;
  if (f.status === 'SUPERSEDED') return { tone: 'SUPERSEDED', text: 'SUPERSEDED – DO NOT USE', sub: 'a newer revision is released' };
  if (f.status === REJECTED_STATUS) return { tone: 'REJECTED', text: 'REJECTED – NOT FOR PRODUCTION', sub: closed.remark ? String(closed.remark) : null };
  if (f.status === 'CURRENT') {
    const when = rel.at ? ymdIst(new Date(String(rel.at))) : '';
    return { tone: hold ? 'DRAFT' : 'RELEASED', text: hold ? 'RELEASED – MARK ON HOLD (drawing)' : 'RELEASED FOR PRODUCTION', sub: [`${when}${rel.by ? ` · ${String(rel.by)}` : ''}`.trim(), hold ? 'TO CONFIRM points open' : validation].filter(Boolean).join(' · ') || null };
  }
  return { tone: 'DRAFT', text: 'DRAFT – FOR APPROVAL', sub: `${DRAWING_PACK_JOB} – not for production until released by Puja` };
}

/** A per-mark pack sheet as served (one page, status stamped; outside copies without the client / project). */
export async function packSheetPdf(f: { id: number; s3Key: string; status: string; meta: unknown; marks: string | null }, pageNo: number | null, markIn: string | null, validation: string | null, outside = false): Promise<Uint8Array | null> {
  const obj0 = await getObject(f.s3Key).catch(() => null);
  if (!obj0) return null;
  let bytes: Uint8Array = obj0.body;
  const pm = obj(f.meta).pageMarks;
  const marks = Array.isArray(pm) ? pm.map((x) => norm(String(x))) : null;
  const want = markIn ? marks?.indexOf(norm(markIn)) ?? -1 : -1;
  const idx = want >= 0 ? want : pageNo ?? 0;
  try {
    const { PDFDocument } = await import('pdf-lib');
    const n = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
    if (n > 1 && idx < n) bytes = await splitPage(bytes, idx);
  } catch {
    return null;
  }
  return stampPackStatus(bytes, packStatusStamp(f, validation), { outside });
}
