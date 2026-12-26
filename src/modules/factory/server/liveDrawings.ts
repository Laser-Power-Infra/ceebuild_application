import 'server-only';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { norm } from '@/lib/drawingmap/mapping';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { drawLiveMarkPages, liveMarksHash, sortLiveMarks, type LiveMark } from '@/lib/factory/liveDrawings';

// One combined PDF of all live marks with their part drawings (Puja 24-12-2026). Live = a mark of an open order's BOM that
// is not fully dispatched; bought-out, removed and client-supply lines are left out. Read only, no AI.

type Current = { kind: 'DF' | 'GD'; id: number; page: number | null; drawingNo: string; revision: string };
type Row = LiveMark & { current: Current | null };

export async function liveMarks(): Promise<{ marks: Row[]; failed: string[] }> {
  const { openOrders } = await import('@/modules/orderExec/server/common');
  const { markContexts } = await import('@/modules/drawingValidation/server/service');
  const orders = await openOrders();
  const ids = orders.map((o) => o.id);
  if (!ids.length) return { marks: [], failed: [] };
  const [pieces, disp] = await Promise.all([
    prisma.bomPiece.findMany({ where: { orderId: { in: ids } }, select: { id: true, scopeRemoved: true, clientSupply: true, supplyHold: true } }),
    prisma.$queryRaw<{ order_id: number; mark_no: string; length_mm: number | null; pcs: number }[]>`
      SELECT pl.order_id, ll.mark_no, ll.length_mm, sum(ll.pieces)::float AS pcs
        FROM packing_list_lines ll JOIN packing_lists pl ON pl.id = ll.packing_list_id JOIN dispatches d ON d.id = pl.dispatch_id
       GROUP BY 1, 2, 3`,
  ]);
  const flags = new Map(pieces.map((p) => [p.id, p]));
  const sent = new Map<string, { len: number | null; pcs: number }[]>();
  for (const d of disp) {
    const k = `${d.order_id}|${norm(d.mark_no)}`;
    sent.set(k, [...(sent.get(k) ?? []), { len: d.length_mm, pcs: Number(d.pcs) || 0 }]);
  }
  // The factory validation of the part drawing itself (latest per drawing + mark), not of the BOM line.
  const valid = new Map<string, boolean>();
  for (const v of await prisma.drawingValidation.findMany({ where: { orderId: { in: ids }, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'asc' }, select: { drawingRef: true, markNo: true, status: true } })) valid.set(`${v.drawingRef}|${norm(v.markNo ?? '')}`, v.status === 'VALIDATED');
  const out: Row[] = [];
  const failed: string[] = [];
  for (const o of orders) {
    let ctx: Awaited<ReturnType<typeof markContexts>>;
    try {
      ctx = await markContexts(o.id);
    } catch (e) {
      failed.push(`${worksOrderNo(o.id)}: ${(e as Error).message.slice(0, 120)}`);
      continue;
    }
    // One line per mark + section + length (the same mark in several items is added up).
    const by = new Map<string, Row>();
    const lengths = new Map<string, Set<number | null>>();
    for (const r of ctx.mapping.rows) {
      const k = norm(r.markNo);
      const fl = flags.get(r.pieceId);
      if (!k || r.boughtOut || fl?.scopeRemoved || fl?.clientSupply) continue;
      const cur = (ctx.marks.get(k)?.current ?? null) as Current | null;
      const section = r.section ?? r.sectionKey ?? 'Section not given';
      const key = `${k}|${r.sectionKey ?? section}|${r.lengthMm ?? ''}`;
      const x = by.get(key);
      if (x) {
        x.qty += r.totalQty ?? 0;
        x.kg += r.totalWtKg ?? 0;
        x.hold ||= !!fl?.supplyHold;
        continue;
      }
      lengths.set(k, (lengths.get(k) ?? new Set()).add(r.lengthMm));
      by.set(key, {
        orderId: o.id, order: worksOrderNo(o.id), mark: r.markNo, sectionKey: r.sectionKey ?? section, section, lengthMm: r.lengthMm,
        qty: r.totalQty ?? 0, kg: r.totalWtKg ?? 0, drawing: cur ? `${cur.drawingNo} r${cur.revision}` : null,
        validated: !!cur && (valid.get(`${cur.kind}:${cur.id}|${k}`) ?? valid.get(`${cur.kind}:${cur.id}|`) ?? false), hold: !!fl?.supplyHold, current: cur,
      });
    }
    for (const m of by.values()) {
      const one = (lengths.get(norm(m.mark))?.size ?? 0) <= 1;
      const done = (sent.get(`${o.id}|${norm(m.mark)}`) ?? []).filter((s) => one || s.len === m.lengthMm).reduce((a, s) => a + s.pcs, 0);
      if (m.qty > 0 && done >= m.qty) continue; // fully dispatched
      out.push(m);
    }
  }
  // One name per section key on the summary (the BOMs write it differently).
  const label = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, label: true } })).map((s) => [s.sectionKey, s.label]));
  for (const m of out) m.section = label.get(m.sectionKey) || m.section;
  return { marks: sortLiveMarks(out) as Row[], failed };
}

export async function liveDrawingsPdf(day: string, given?: Awaited<ReturnType<typeof liveMarks>>): Promise<{ bytes: Uint8Array; fileName: string; marks: number; drawings: number; missing: number; failed: string[]; hash: string }> {
  const { partPage } = await import('@/modules/drawingValidation/server/itemPdf');
  const { marks, failed } = given ?? (await liveMarks());
  // Drawing pages are made first: a file that cannot be read is shown as such on the summary and the list.
  const tail = await PDFDocument.create();
  const font = await tail.embedFont(StandardFonts.HelveticaBold);
  const unreadable = new Set<LiveMark>();
  let drawings = 0;
  for (const m of marks) {
    if (!m.current) continue;
    const src = await partPage({ mark: m.mark, partCode: null, member: null, qty: m.qty, current: m.current, data: null } as Parameters<typeof partPage>[0]).catch(() => null);
    if (!src) {
      unreadable.add(m);
      continue;
    }
    try {
      const [pg] = await tail.copyPages(src.doc, [src.index]);
      tail.addPage(pg);
      drawings++;
      const t = `${m.section} | ${m.order} | ${m.mark} | ${m.lengthMm ?? '-'} mm | ${m.qty} pcs${m.hold ? ' | HOLD' : m.validated ? '' : ' | NOT VALIDATED'}`.replace(/[^\x20-\x7E]/g, '-');
      const { width, height } = pg.getSize();
      const size = Math.max(7, Math.min(10, width / 90));
      pg.drawRectangle({ x: 6, y: height - size - 10, width: font.widthOfTextAtSize(t, size) + 8, height: size + 6, color: rgb(1, 1, 0.82), borderColor: rgb(0.6, 0.5, 0), borderWidth: 0.5 });
      pg.drawText(t, { x: 10, y: height - size - 6, size, font, color: m.hold || !m.validated ? rgb(0.75, 0.1, 0.1) : rgb(0, 0, 0) });
    } catch {
      unreadable.add(m);
    }
  }
  const doc = await PDFDocument.create();
  doc.setTitle(`Ceebuild live marks and part drawings ${day}`);
  await drawLiveMarkPages(doc, marks, day, unreadable);
  if (drawings) {
    const src = await PDFDocument.load(await tail.save());
    for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
  }
  return { bytes: await doc.save(), fileName: `Ceebuild_Live_Marks_Part_Drawings_${day}.pdf`, marks: marks.length, drawings, missing: marks.length - drawings, failed, hash: liveMarksHash(marks) };
}
