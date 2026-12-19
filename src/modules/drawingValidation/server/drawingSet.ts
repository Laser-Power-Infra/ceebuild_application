import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { norm } from '@/lib/drawingmap/mapping';
import { markContexts } from './service';
import { partPage } from './itemPdf';

// Complete drawing set of an order (Puja 19-12-2026 "complete updated set with respective approved drawing ki copy de
// do with one master list of all mark nos with length and qty"): ONE PDF =
//   1. Master list – every BOM mark (removed / bought-out lines left out): full mark no., approved drawing, section,
//      length, qty/set, sets, total qty, total kg, part drawing no. + revision, validation;
//   2. per approved drawing (in drawing-no. order): the client's approved sheet (copy, never re-drawn), followed by the
//      current part drawing of each of its marks (latest revision, one per page).
// Read only, no AI. A mark without a part drawing / an approved drawing without a sheet is listed on a last page.

const MM = 72 / 25.4;
const W = 420 * MM; // A3 landscape
const H = 297 * MM;

interface SetRow {
  mark: string;
  drawingNo: string;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  totalKg: number | null;
  part: string;
  validated: string;
}

const fmt = (v: number | null, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const ascii = (s: string) => s.replace(/[–—]/g, '-').replace(/[×]/g, 'x').replace(/[Ø]/g, 'Dia ').replace(/[^\x20-\x7E]/g, '');

function fit(font: PDFFont, s: string, size: number, w: number): string {
  let t = ascii(s);
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > w) t = t.slice(0, -2) + '…'.replace('…', '.');
  return t;
}

function drawTable(out: PDFDocument, font: PDFFont, bold: PDFFont, title: string, sub: string, rows: SetRow[]) {
  const cols: { h: string; w: number; get: (r: SetRow) => string; right?: boolean }[] = [
    { h: 'Sl', w: 12, get: () => '' },
    { h: 'Mark no. (full)', w: 78, get: (r) => r.mark },
    { h: 'Approved drawing', w: 52, get: (r) => r.drawingNo },
    { h: 'Section', w: 30, get: (r) => r.section },
    { h: 'Length (mm)', w: 24, get: (r) => fmt(r.lengthMm), right: true },
    { h: 'Qty/set', w: 18, get: (r) => fmt(r.qtyPerSet), right: true },
    { h: 'Sets', w: 16, get: (r) => fmt(r.sets), right: true },
    { h: 'Total qty', w: 22, get: (r) => fmt(r.totalQty), right: true },
    { h: 'Total kg', w: 26, get: (r) => fmt(r.totalKg, 1), right: true },
    { h: 'Part drawing (rev)', w: 96, get: (r) => r.part },
    { h: 'Validated', w: 26, get: (r) => r.validated },
  ];
  const rowH = 5.2 * MM;
  const top = H - 30 * MM;
  const perPage = Math.floor((top - 18 * MM) / rowH) - 1;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const tq = rows.reduce((t, r) => t + (r.totalQty ?? 0), 0);
  const tk = rows.reduce((t, r) => t + (r.totalKg ?? 0), 0);
  for (let p = 0; p < pages; p++) {
    const page = out.addPage([W, H]);
    page.drawText(ascii(title), { x: 12 * MM, y: H - 14 * MM, size: 14, font: bold });
    page.drawText(ascii(`${sub} · page ${p + 1} of ${pages}`), { x: 12 * MM, y: H - 20 * MM, size: 8.5, font, color: rgb(0.3, 0.3, 0.3) });
    let x = 12 * MM;
    let y = top;
    page.drawRectangle({ x: 12 * MM, y: y - 1.6 * MM, width: cols.reduce((t, c) => t + c.w, 0) * MM, height: rowH, color: rgb(0.88, 0.91, 0.96) });
    for (const c of cols) {
      page.drawText(c.h, { x: x + 1 * MM, y, size: 7.5, font: bold });
      x += c.w * MM;
    }
    const slice = rows.slice(p * perPage, (p + 1) * perPage);
    slice.forEach((r, i) => {
      y -= rowH;
      x = 12 * MM;
      if (i % 2) page.drawRectangle({ x: 12 * MM, y: y - 1.6 * MM, width: cols.reduce((t, c) => t + c.w, 0) * MM, height: rowH, color: rgb(0.965, 0.965, 0.965) });
      for (const c of cols) {
        const v = c.h === 'Sl' ? String(p * perPage + i + 1) : c.get(r);
        const t = fit(font, v, 7.5, c.w * MM - 2 * MM);
        const tx = c.right ? x + c.w * MM - 1 * MM - font.widthOfTextAtSize(t, 7.5) : x + 1 * MM;
        page.drawText(t, { x: tx, y, size: 7.5, font, color: v.startsWith('NOT ') ? rgb(0.75, 0.1, 0.1) : rgb(0, 0, 0) });
        x += c.w * MM;
      }
    });
    if (p === pages - 1) {
      y -= rowH * 1.4;
      page.drawText(ascii(`Total: ${rows.length} marks · ${fmt(tq)} nos · ${fmt(tk, 1)} kg`), { x: 12 * MM, y, size: 9, font: bold });
    }
  }
}

function label(page: PDFPage, font: PDFFont, text: string) {
  const { width, height } = page.getSize();
  const t = ascii(text);
  const size = Math.max(7, Math.min(10, width / 120));
  const w = font.widthOfTextAtSize(t, size) + 8;
  page.drawRectangle({ x: 6, y: height - size - 10, width: w, height: size + 6, color: rgb(1, 1, 0.82), borderColor: rgb(0.6, 0.5, 0), borderWidth: 0.5 });
  page.drawText(t, { x: 10, y: height - size - 6, size, font });
}

/** The approved sheet pages of a file: the tagged sheet (page no.) only, else the whole file (up to 6 pages). */
async function approvedPages(fileId: number): Promise<{ doc: PDFDocument; idx: number[] } | null> {
  const f = await prisma.drawingFile.findUnique({ where: { id: fileId }, select: { s3Key: true, sheet: true } });
  if (!f?.s3Key) return null;
  const { getObject } = await import('@/lib/s3');
  const obj = await getObject(f.s3Key).catch(() => null);
  if (!obj) return null;
  const doc = await PDFDocument.load(obj.body, { ignoreEncryption: true }).catch(() => null);
  if (!doc) return null;
  const n = doc.getPageCount();
  const sh = Number(String(f.sheet ?? '').match(/\d+/)?.[0]);
  if (Number.isInteger(sh) && sh >= 1 && sh <= n && n > 1) return { doc, idx: [sh - 1] };
  return { doc, idx: [...Array(Math.min(n, 6)).keys()] };
}

export async function orderDrawingSetPdf(orderId: number): Promise<{ bytes: Uint8Array; fileName: string }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, docketNo: true } });
  if (!order) throw new UserError('Order not found.');
  const { marks, mapping } = await markContexts(orderId);
  const rowsAll = mapping.rows.filter((r) => !r.boughtOut && norm(r.markNo));
  if (!rowsAll.length) throw new UserError('This order has no BOM marks yet.');
  const byMark = new Map<string, typeof rowsAll>();
  for (const r of rowsAll) byMark.set(norm(r.markNo), [...(byMark.get(norm(r.markNo)) ?? []), r]);

  const list: (SetRow & { key: string; approvedFile: number | null })[] = [];
  for (const [k, rs] of byMark) {
    const r = rs[0];
    const c = marks.get(k);
    const cur = c?.current ?? null;
    const dno = r.approved?.drawingNo ?? r.approvedNo ?? '';
    const vs = r.validation as { status?: string } | null;
    list.push({
      key: k,
      mark: r.markNo,
      drawingNo: dno || 'NOT LINKED',
      section: r.section ?? r.sectionKey ?? '–',
      lengthMm: r.lengthMm,
      qtyPerSet: r.qtyPerSet,
      sets: r.sets ?? (r.qtyPerSet && r.totalQty ? Math.round((r.totalQty / r.qtyPerSet) * 100) / 100 : null),
      totalQty: rs.reduce((t, x) => t + (x.totalQty ?? 0), 0) || null,
      totalKg: rs.reduce((t, x) => t + (x.totalWtKg ?? 0), 0) || null,
      part: cur ? `${cur.drawingNo} r${cur.revision}` : 'NOT GENERATED',
      validated: String(vs?.status ?? r.validationState ?? '–').replace('VALIDATED', 'Yes').replace('PENDING', 'Pending'),
      approvedFile: rs.find((x) => x.approved?.file)?.approved?.file?.id ?? null,
    });
  }
  list.sort((a, b) => a.drawingNo.localeCompare(b.drawingNo, undefined, { numeric: true }) || a.mark.localeCompare(b.mark, undefined, { numeric: true }));

  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  out.setTitle(`Drawing set – ${order.poNumber}`);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
  drawTable(out, font, bold, `Master list of marks – PO ${order.poNumber}`, `${order.docketNo ?? ''} · drawing set as on ${today} (approved drawing copy + latest part drawings follow, drawing-wise)`, list);

  const missing: string[] = [];
  const groups = new Map<string, typeof list>();
  for (const r of list) groups.set(r.drawingNo, [...(groups.get(r.drawingNo) ?? []), r]);
  for (const [dno, rs] of groups) {
    const fid = rs.find((r) => r.approvedFile)?.approvedFile ?? null;
    const ap = fid ? await approvedPages(fid).catch(() => null) : null;
    if (ap) {
      const copies = await out.copyPages(ap.doc, ap.idx);
      for (const pg of copies) {
        out.addPage(pg);
        label(pg, bold, `APPROVED DRAWING (client copy) – ${dno} – marks: ${rs.map((r) => r.mark.split('/').pop()).join(', ')}`);
      }
    } else missing.push(`${dno}: approved drawing sheet not on file`);
    for (const r of rs) {
      const c = marks.get(r.key);
      const cur = c?.current ?? null;
      if (!cur) {
        missing.push(`${r.mark}: part drawing not generated`);
        continue;
      }
      const src = await partPage({ mark: r.mark, partCode: null, member: null, qty: r.totalQty, current: { kind: cur.kind, id: cur.id, page: cur.page, drawingNo: cur.drawingNo, revision: cur.revision }, data: null }).catch(() => null);
      if (!src) {
        missing.push(`${r.mark}: part drawing file could not be read`);
        continue;
      }
      const [pg] = await out.copyPages(src.doc, [src.index]);
      out.addPage(pg);
      label(pg, font, `PART DRAWING – ${r.mark} – ${fmt(r.lengthMm)} mm – ${fmt(r.qtyPerSet)}/set x ${fmt(r.sets)} = ${fmt(r.totalQty)} nos`);
    }
  }
  if (missing.length) {
    let page = out.addPage([W, H]);
    let y = H - 16 * MM;
    page.drawText('Not in this set', { x: 12 * MM, y, size: 13, font: bold });
    for (const m of missing) {
      y -= 5 * MM;
      if (y < 12 * MM) {
        page = out.addPage([W, H]);
        y = H - 16 * MM;
      }
      page.drawText(fit(font, m, 8.5, W - 24 * MM), { x: 12 * MM, y, size: 8.5, font });
    }
  }
  const bytes = await out.save();
  const fileName = `Drawing_Set_${order.poNumber.replace(/[^A-Za-z0-9]+/g, '_').slice(-40)}.pdf`;
  return { bytes, fileName };
}
