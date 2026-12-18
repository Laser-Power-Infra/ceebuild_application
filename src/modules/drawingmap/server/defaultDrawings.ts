import 'server-only';
import { prisma } from '@/lib/prisma';
import { norm } from '@/lib/drawingmap/mapping';
import { normProject, pickDefaultDrawing, type DdCandidate, type DdFeature, type DdLegacy } from '@/lib/drawingmap/defaultDrawings';
import { NOT_LIVE_CANCEL_STATUSES } from '@/lib/bom/rmScope';

// Rule 264 (Puja 18-12-2026) – server side of src/lib/drawingmap/defaultDrawings.ts. For every live order with a BOM,
// a mark without a part drawing takes the drawing details of the same part from the same docket / client, else the
// legacy shop drawing of the mark; then the order's part drawings are generated (also while the indent is still a
// Draft – the drawing check would otherwise block its issue for ever). Every copy is written to edit_logs.

export const DEFAULT_DRG_BY = 'system: default drawings (rule 264)';

const dec = (v: unknown) => (v === null || v === undefined ? null : String(v));

interface MarkNeed {
  mark: string;
  sectionKey: string | null;
  lengthMm: number | null;
  approvedNo: string | null;
}

async function needsOf(orderId: number): Promise<{ po: string; needs: MarkNeed[]; rows: Awaited<ReturnType<typeof import('./load').loadMapping>>['rows'] }> {
  const { loadMapping } = await import('./load');
  const m = await loadMapping(orderId, { sync: false });
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  const needs: MarkNeed[] = [];
  const seen = new Set<string>();
  for (const r of m.rows) {
    const mk = norm(r.markNo);
    if (!mk || mk.startsWith('ROW ') || r.boughtOut || r.production || seen.has(mk)) continue;
    seen.add(mk);
    needs.push({ mark: mk, sectionKey: r.sectionKey, lengthMm: r.lengthMm, approvedNo: r.approved?.drawingNo ?? r.approvedNo ?? null });
  }
  return { po: o?.poNumber ?? `#${orderId}`, needs, rows: m.rows };
}

type FeatRow = Awaited<ReturnType<typeof prisma.drawingFeature.findMany>>[number];
const toDd = (f: FeatRow): DdFeature => ({
  kind: f.kind,
  positions: f.positions,
  diaMm: dec(f.diaMm),
  offsetMm: dec(f.offsetMm),
  face: f.face,
  count: f.count,
  bendAngle: dec(f.bendAngle),
  bendRadius: dec(f.bendRadius),
  weldType: f.weldType,
  weldSize: dec(f.weldSize),
  weldLength: dec(f.weldLength),
  weldPitch: dec(f.weldPitch),
});

/** Candidate parts (with their drawing details) on the other live orders of the same docket, else the same client. */
async function candidatesFor(orderId: number): Promise<DdCandidate[]> {
  const me = await prisma.order.findUnique({ where: { id: orderId }, select: { docketId: true, client: true } });
  if (!me) return [];
  const sibs = await prisma.order.findMany({
    where: { id: { not: orderId }, OR: [{ docketId: me.docketId }, ...(me.client ? [{ client: me.client }] : [])] },
    select: { id: true, poNumber: true, docketId: true },
  });
  const { loadMapping } = await import('./load');
  const out: DdCandidate[] = [];
  for (const s of sibs) {
    const m = await loadMapping(s.id, { sync: false }).catch(() => null);
    if (!m) continue;
    const drawingIds = [...new Set(m.rows.map((r) => r.approved?.drawingId).filter((x): x is number => !!x))];
    const bomIds = [...new Set(m.rows.map((r) => r.itemBomId).filter((x): x is number => !!x))];
    const feats = await prisma.drawingFeature.findMany({
      where: { OR: [{ orderId: s.id }, ...(drawingIds.length ? [{ drawingId: { in: drawingIds } }] : []), ...(bomIds.length ? [{ itemBomId: { in: bomIds } }] : [])], toConfirm: false },
    });
    for (const r of m.rows) {
      const mk = norm(r.markNo);
      if (!mk || r.boughtOut) continue;
      const dmark = norm(r.drawingMark) || mk;
      const mine = feats.filter(
        (f) =>
          [mk, dmark, `${mk}-${r.lengthMm ?? ''}`].includes(norm(f.markNo)) &&
          (f.orderId === s.id || (!!r.approved?.drawingId && f.drawingId === r.approved.drawingId) || (!!r.itemBomId && f.itemBomId === r.itemBomId)),
      );
      if (!mine.length) continue;
      out.push({ orderId: s.id, po: s.poNumber, sameDocket: s.docketId === me.docketId, mark: mk, sectionKey: r.sectionKey, lengthMm: r.lengthMm, features: mine.map(toDd) });
    }
  }
  return out;
}

/** Legacy shop drawings (downloaded OK) of the projects of the client's orders (this one included). */
async function legacyFor(orderId: number): Promise<(DdLegacy & { s3Key: string; contentType: string | null; bytes: number | null })[]> {
  const me = await prisma.order.findUnique({ where: { id: orderId }, select: { client: true, project: true, docketId: true } });
  if (!me) return [];
  const projects = new Set(
    (await prisma.order.findMany({ where: { OR: [{ id: orderId }, { docketId: me.docketId }, ...(me.client ? [{ client: me.client }] : [])] }, select: { project: true } }))
      .map((o) => normProject(o.project))
      .filter(Boolean),
  );
  if (!projects.size) return [];
  const rows = await prisma.legacyFileDownload.findMany({ where: { type: 'DRAWING', status: 'OK', s3Key: { not: null } }, select: { id: true, legacyId: true, project: true, mark: true, saveAs: true, s3Key: true, contentType: true, bytes: true } });
  return rows.filter((r) => projects.has(normProject(r.project))).map((r) => ({ ...r, s3Key: r.s3Key! }));
}

export interface DefaultDrawingsResult {
  orderId: number;
  po: string;
  marks: number;
  copied: string[];
  legacy: string[];
  none: string[];
  generated: number;
  note: string | null;
}

/** One order: fill the marks without a part drawing (apply = write), then generate its part drawings. */
export async function defaultDrawingsForOrder(orderId: number, opts: { apply: boolean; by?: string } = { apply: true }): Promise<DefaultDrawingsResult> {
  const by = opts.by ?? DEFAULT_DRG_BY;
  const { po, needs } = await needsOf(orderId);
  const res: DefaultDrawingsResult = { orderId, po, marks: needs.length, copied: [], legacy: [], none: [], generated: 0, note: null };
  if (!needs.length) return res;
  // Marks that already have drawing details on this order wait for the generator, not for a copy.
  const own = new Set((await prisma.drawingFeature.findMany({ where: { orderId }, select: { markNo: true } })).map((f) => norm(f.markNo)));
  const todo = needs.filter((n) => !own.has(n.mark));
  const [cands, legacy] = todo.length ? await Promise.all([candidatesFor(orderId), legacyFor(orderId)]) : [[], []];
  for (const n of todo) {
    const pick = pickDefaultDrawing(n, cands, legacy);
    if (pick.kind === 'NONE') {
      res.none.push(`${n.mark}: ${pick.why}`);
      continue;
    }
    if (pick.kind === 'FEATURES') {
      res.copied.push(`${n.mark} ← ${pick.why}`);
      if (!opts.apply) continue;
      await prisma.$transaction(async (tx) => {
        await tx.drawingFeature.createMany({
          data: pick.from.features.map((f) => ({
            orderId,
            markNo: n.mark,
            kind: f.kind,
            positions: f.positions,
            diaMm: f.diaMm,
            offsetMm: f.offsetMm,
            face: f.face,
            count: f.count,
            bendAngle: f.bendAngle,
            bendRadius: f.bendRadius,
            weldType: f.weldType,
            weldSize: f.weldSize,
            weldLength: f.weldLength,
            weldPitch: f.weldPitch,
            source: 'DRAWING',
            toConfirm: false,
            note: `Default (rule 264): ${pick.why}`.slice(0, 500),
            createdByName: by,
          })),
        });
        await tx.editLog.create({ data: { tableName: 'drawing_features', recordId: orderId, fieldName: `default:${n.mark}`.slice(0, 100), oldValue: null, newValue: `${pick.from.features.length} drawing detail(s) – ${pick.why}`.slice(0, 5000), userId: null, userName: by } });
      });
      continue;
    }
    const l = legacy.find((x) => x.id === pick.from.id)!;
    res.legacy.push(`${n.mark} ← ${pick.why}`);
    if (!opts.apply) continue;
    await prisma.$transaction(async (tx) => {
      const f = await tx.drawingFile.create({
        data: {
          kind: 'PRODUCTION',
          orderId,
          drawingNo: `LEGACY-${l.legacyId}`.slice(0, 120),
          basisDrawingNo: n.approvedNo,
          revision: '0',
          marks: n.mark,
          fileName: l.saveAs,
          s3Key: l.s3Key,
          mimeType: l.contentType,
          sizeBytes: l.bytes,
          source: 'LEGACY',
          uploadedByName: by,
          meta: { rule: 264, legacy: { id: l.id, legacyId: l.legacyId, project: l.project, mark: l.mark }, note: 'Legacy drawing – old order (default, rule 264)' },
        },
      });
      await tx.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: `default:${n.mark}`.slice(0, 100), oldValue: null, newValue: pick.why.slice(0, 5000), userId: null, userName: by } });
    });
  }
  if (!opts.apply) return res;
  // Generate the part drawings now – also before the indent is issued (draft indent), else the drawing check would
  // block the issue and the issue would be the only thing that starts the generation.
  const { loadRmScope } = await import('@/modules/orders/server/rmScope');
  const s = await loadRmScope({ orderIds: [orderId] });
  let scope = s.inScope.find((o) => o.id === orderId) ?? null;
  if (!scope) {
    const draft = await prisma.rmIndent.count({ where: { orderId, status: 'DRAFT' } });
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true, client: true, state: true, docketNo: true, cancelStatus: true } });
    if (!draft || !o || NOT_LIVE_CANCEL_STATUSES.includes(o.cancelStatus ?? '')) {
      res.note = 'not generated – no indent yet';
      return res;
    }
    scope = { id: o.id, poNumber: o.poNumber, client: o.client, state: o.state, docketNo: o.docketNo, cancelStatus: o.cancelStatus, stage: null, reasons: [] };
  }
  const { autoPartDrawingsForOrder, withOrderLock } = await import('./autoPartDrawings');
  const r = await withOrderLock(orderId, () => autoPartDrawingsForOrder(orderId, 'DEFAULT_DRAWINGS', { scope }));
  res.generated = r.generated.length;
  if (r.error) res.note = r.error;
  else if (r.cannot.length) res.note = `${r.cannot.length} mark(s) still cannot be drawn`;
  return res;
}

/** Live orders with a BOM and a mark without a part drawing (draft or issued indent). */
export async function defaultDrawingsAll(opts: { apply: boolean; orderIds?: number[] } = { apply: true }): Promise<{ lines: string[]; results: DefaultDrawingsResult[] }> {
  const ids = opts.orderIds?.length
    ? opts.orderIds
    : (
        await prisma.order.findMany({
          where: { OR: [{ cancelStatus: null }, { cancelStatus: { notIn: [...NOT_LIVE_CANCEL_STATUSES] } }], rmIndents: { some: { status: { in: ['DRAFT', 'ISSUED'] } } } },
          select: { id: true },
        })
      ).map((o) => o.id);
  const results: DefaultDrawingsResult[] = [];
  const lines: string[] = [];
  for (const id of ids) {
    const r = await defaultDrawingsForOrder(id, opts).catch((e: unknown) => ({ orderId: id, po: `#${id}`, marks: 0, copied: [], legacy: [], none: [], generated: 0, note: `error: ${(e as Error).message}` }) as DefaultDrawingsResult);
    results.push(r);
    if (r.copied.length || r.legacy.length || r.generated || (r.note && r.note.startsWith('error')))
      lines.push(`${r.po}: copied ${r.copied.join('; ') || '–'}; legacy ${r.legacy.join('; ') || '–'}; generated ${r.generated}${r.note ? ` (${r.note})` : ''}`);
    else if (r.none.length) lines.push(`${r.po}: nothing found – ${r.none.slice(0, 6).join('; ')}`);
  }
  return { lines: lines.length ? lines : ['no mark without a part drawing'], results };
}
