import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { getObject, s3Configured } from '@/lib/s3';
import type { CardView } from '../dailyPlanTypes';
import { appBaseUrl, printCards } from './dailyPlan';
import { barPatternLines } from '@/lib/planning/dailyPlan';
import { HOLD_NOTE, markLabel } from '@/lib/assembly/partNo';
import { entryUrl } from '@/lib/planning/prodStages';
import { jobLabel } from '@/lib/planning/jobAllocation';
import { encodeQr } from '@/lib/qr';
import { generatedPartPagePdf } from '@/modules/drawingValidation/server/service';
import { approvedByLetter, isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { bomStatusFor } from '@/lib/bom/statusDb';
import { bomPrintText, type BomStatus } from '@/lib/bom/chip';

// Production card PDF (Puja build guide step 4): card no. (large) + QR (opens Production Entry for the card), date, section, bar length, cutting
// pattern, then per mark: order, mark, cut length, pieces, operations with machine; a QR sheet (one QR
// per card line, opens Production Entry for that line pre-filled on the phone); the part drawing
// of each mark is appended (one copy per drawing file). No money / rates.

/** QR code (dark modules as squares) with its bottom-left corner at x, y, `size` points wide. */
function drawQr(page: PDFPage, text: string, x: number, y: number, size: number) {
  const q = encodeQr(text);
  const n = q.size + 8; // 4-module quiet zone
  const m = size / n;
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < q.size; r++)
    for (let c = 0; c < q.size; c++) if (q.modules[r][c]) page.drawRectangle({ x: x + (c + 4) * m, y: y + size - (r + 5) * m, width: m, height: m, color: rgb(0, 0, 0) });
}

// Standard PDF fonts only cover WinAnsi: replace the few typographic characters we use.
const safe = (s: string) => s.replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[→]/g, '>').replace(/[·]/g, '|').replace(/[^\x20-\x7E]/g, '?');

export async function cardPdf(q: { cardId?: number | null; planId?: number | null }): Promise<{ bytes: Uint8Array; fileName: string }> {
  const cards = await printCards(q);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const machineCodes = new Map<string, string>();
  // Puja 10-12-2026: BOM status of the cards' orders (one read for all cards), one text line per card.
  const bom = await bomStatusFor(cards.flatMap((c) => c.lines.map((l) => l.orderId))).catch(() => new Map<number, BomStatus>());
  for (const c of cards) await drawCard(doc, c, font, bold, machineCodes, bom);
  // Part drawings, then the approved drawings (each file once), after the cards.
  const approvedIds = cards.flatMap((c) => c.lines.map((l) => (l.approved.state === 'AVAILABLE' && l.approved.href ? Number(new URLSearchParams(l.approved.href.split('?')[1]).get('id')) : 0)));
  const fileIds = [...new Set([...cards.flatMap((c) => c.lines.map((l) => l.partDrawingFileId)), ...approvedIds].filter((x): x is number => !!x))];
  if (fileIds.length && s3Configured) {
    const rows = await prisma.drawingFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, s3Key: true, fileName: true } });
    const files = fileIds.map((id) => rows.find((r) => r.id === id)).filter((r): r is (typeof rows)[number] => !!r);
    // Generated part drawings: only each card mark's own page, one part per page (Puja 05-12-2026), never the whole batch.
    const partMarks = new Map<number, Set<string>>();
    for (const l of cards.flatMap((c) => c.lines)) if (l.partDrawingFileId) partMarks.set(l.partDrawingFileId, (partMarks.get(l.partDrawingFileId) ?? new Set()).add(l.markNo));
    for (const f of files) {
      if (!/\.pdf$/i.test(f.fileName)) continue;
      const own: Uint8Array[] = [];
      for (const mark of partMarks.get(f.id) ?? []) {
        const one = await generatedPartPagePdf(f.id, null, mark).catch(() => null);
        if (one) own.push(one);
      }
      if (own.length) {
        for (const b of own) {
          const src = await PDFDocument.load(b);
          for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
        }
        continue;
      }
      const obj = await getObject(f.s3Key).catch(() => null);
      if (!obj) continue;
      try {
        const src = await PDFDocument.load(obj.body, { ignoreEncryption: true });
        for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
      } catch {
        /* unreadable drawing file: the card still lists its link */
      }
    }
  }
  const name = cards.length === 1 ? cards[0].cardNo : `${cards[0]?.planNo ?? 'cards'}`;
  return { bytes: await doc.save(), fileName: `${name}.pdf` };
}

async function drawCard(doc: PDFDocument, c: CardView, font: PDFFont, bold: PDFFont, _m: Map<string, string>, bom?: Map<number, BomStatus>) {
  let page: PDFPage = doc.addPage([842, 595]); // A4 landscape
  let y = 560;
  const text = (s: string, x: number, size = 9, f = font) => page.drawText(safe(s), { x, y, size, font: f, color: rgb(0, 0, 0) });
  // Card no. in large type for the floor + QR of the card (Production Entry, every stage of the card).
  const base = appBaseUrl();
  page.drawRectangle({ x: 560, y: 548, width: 180, height: 36, borderWidth: 2, borderColor: rgb(0, 0, 0) });
  page.drawText(safe(c.cardNo), { x: 570, y: 559, size: 18, font: bold });
  drawQr(page, entryUrl(base, { card: c.cardNo }), 752, 508, 80);
  text(`PRODUCTION CARD ${c.cardNo}`, 30, 16, bold);
  y -= 20;
  const red = rgb(0.8, 0, 0);
  const gaps = c.lines.filter((l) => !isApprovedForProduction(l.approved)).length;
  if (gaps) {
    page.drawText(safe(c.drawingOverride ? `Approved drawing not available for ${gaps} item(s) - released on Admin override by ${c.drawingOverride.by} (${c.drawingOverride.at.slice(0, 10)}): ${c.drawingOverride.reason ?? ''}`.slice(0, 150) : `Approved drawing not available for ${gaps} item(s) - card cannot be released without Admin override`), { x: 30, y, size: 9, font: bold, color: red });
    y -= 14;
  }
  text(c.validated ? `Validated by ${c.validated.by} ${c.validated.at.slice(0, 10)}` : 'NOT validated by Satya', 30, 9);
  y -= 14;
  // BOM line, text only: "BOM: OK validated by Satya 09-12-2026 (R0 | file.xlsx)", per order on the card.
  const boms = [...new Map(c.lines.map((l) => [l.orderId, l.poNumber])).entries()].flatMap(([id, po], _i, all) => {
    const s = bom?.get(id);
    return s ? [bomPrintText(s, { ascii: true, po: all.length > 1 ? po : null })] : [];
  });
  if (boms.length) {
    text(boms.join('  |  ').slice(0, 140), 30, 9); // 140 characters stay clear of the QR (x 752)
    y -= 14;
  }
  text(`Date ${c.cardDate} | Plan ${c.planNo} (${c.planStatus}) | Section ${c.sectionLabel} | Bar ${c.barLengthMm} mm | Bars ${c.barsUsed} | Pieces ${c.pieces} | Scrap ${c.scrapPct}% (${c.scrapMm} mm/bar)`, 30, 10);
  y -= 18;
  text('Cutting pattern:', 30, 10, bold);
  // Per bar with the order tag (PO + mark) of every cut, so pieces of different orders are not mixed up.
  const barLines = barPatternLines(c.pattern, c.barLengthMm);
  c.pattern.forEach((p, k) => {
    const full = `${barLines[k]}  | scrap ${p.scrapMm} mm (${p.scrapPct}%)`;
    // Wrap long patterns at " + " (about 150 characters a line at 9 pt).
    const rows: string[] = [];
    let cur = '';
    for (const part of full.split(' + ')) {
      const next = cur ? `${cur} + ${part}` : part;
      if (cur && next.length > 150) {
        rows.push(`${cur} +`);
        cur = `    ${part}`;
      } else cur = next;
    }
    rows.push(cur);
    for (const r of rows) {
      y -= 13;
      if (y < 40) {
        page = doc.addPage([842, 595]);
        y = 560;
      }
      text(r, 40, 9);
    }
  });
  y -= 16;
  text('Operations:', 30, 10, bold);
  // One line per stage with its job allocation (Puja 07-12-2026): "Job to: In-house" / "Job to: Contractor - <name>".
  for (const o of c.ops) {
    y -= 13;
    if (y < 40) {
      page = doc.addPage([842, 595]);
      y = 560;
    }
    text(`${o.sequence}. ${o.opLabel} @ ${o.machineCode ?? '-'} (${o.plannedPcs} pcs)${c.jobSetUp ? `   |   Job to: ${jobLabel(o.job)}` : ''}`, 40, 9);
  }
  y -= 20;
  const cols = [30, 170, 335, 385, 425, 460, 700];
  const head = ['Order / client', 'Part No | Mark (code)', 'BOM line', 'Cut mm', 'Pcs', 'Route', 'Part drawing'];
  head.forEach((h, k) => text(h, cols[k], 9, bold));
  for (const l of c.lines) {
    y -= 14;
    if (y < 40) {
      page = doc.addPage([842, 595]);
      y = 560;
    }
    text(`${l.poNumber}`.slice(0, 27), cols[0], 8);
    // Part No. (4P-5 / BO-n) is the shop key: printed first, in bold, when set.
    text(`${markLabel(l.markNo, l.partNo)}${l.partCode ? ` (${l.partCode})` : ''}`.slice(0, 34), cols[1], 8, l.partNo ? bold : font);
    text(l.bomLineId ? `#${l.bomLineId}` : '-', cols[2], 8);
    text(String(l.cutLengthMm), cols[3], 8);
    text(String(l.plannedPcs), cols[4], 8);
    const labels = l.route.map((r) => r.label);
    // Outside job work after cutting (threading at G.M. Dalui): the next stages wait for the fit check.
    if (l.outsideProcess) labels.splice(1, 0, `OUTSIDE ${l.outsideProcess}`);
    text(labels.join(' > ').slice(0, 55), cols[5], 8);
    text(l.partDrawingFileId ? 'attached (after cards)' : 'MISSING', cols[6], 8);
    y -= 11;
    const a = l.approved;
    if (approvedByLetter(a)) page.drawText(safe(`Approved drawing: ${a.drawingNo} rev ${a.revision ?? '-'} | ${a.ref ?? ''} | approved sheet not uploaded yet - open the link / QR for the approval`.slice(0, 160)), { x: cols[0] + 6, y, size: 7, font: bold, color: rgb(0.7, 0.4, 0) });
    else if (a.state === 'AVAILABLE') text(`Approved drawing: ${a.drawingNo} rev ${a.revision ?? '-'}${a.ref ? ` | ${a.ref}` : ''} | attached after the part drawings`.slice(0, 160), cols[0] + 6, 7);
    else page.drawText(safe(`Approved drawing not available${a.drawingNo ? ` (${a.drawingNo}${a.state === 'AWAITING_FILE' ? `, rev ${a.revision ?? '-'} approved${a.ref ? ` ${a.ref}` : ''} - sheet not uploaded` : ''})` : ' (no drawing no. on the BOM line)'}`.slice(0, 160)), { x: cols[0] + 6, y, size: 7, font: bold, color: red });
    if (l.supplyHold) {
      y -= 11;
      page.drawText(safe(`${HOLD_NOTE} - this BOM line is excluded from supply (DISCLAIMER on the assembly drawing)`), { x: cols[0] + 6, y, size: 7, font: bold, color: red });
    }
    if (l.client || l.routeHold) {
      y -= 11;
      text(`${(l.client ?? '').slice(0, 60)}${l.routeHold ? `   ! ${l.routeHold}` : ''}`.slice(0, 160), cols[0] + 6, 7);
    }
  }
  // QR sheet: one QR per card line (scan on the phone -> Production Entry for that line, pre-filled).
  const per = 5;
  const cell = { w: 156, h: 170 };
  c.lines.forEach((l, k) => {
    const slot = k % (per * 3);
    if (slot === 0) {
      page = doc.addPage([842, 595]);
      page.drawText(safe(`${c.cardNo} - QR per mark (scan to enter production)`), { x: 30, y: 565, size: 12, font: bold });
    }
    const x = 30 + (slot % per) * cell.w;
    const top = 545 - Math.floor(slot / per) * cell.h;
    drawQr(page, entryUrl(base, { card: c.cardNo, line: l.id }), x + 18, top - 120, 120);
    page.drawText(safe(`${l.markNo}${l.partCode ? ` (${l.partCode})` : ''}`.slice(0, 26)), { x, y: top - 134, size: 9, font: bold });
    page.drawText(safe(`${l.poNumber}`.slice(0, 30)), { x, y: top - 145, size: 7, font });
    page.drawText(safe(`${l.cutLengthMm} mm x ${l.plannedPcs} pcs | ${l.route.map((r) => r.label).join(' > ')}`.slice(0, 40)), { x, y: top - 155, size: 7, font });
  });
}