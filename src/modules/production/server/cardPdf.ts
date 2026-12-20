import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { getObject, s3Configured } from '@/lib/s3';
import type { CardView } from '../dailyPlanTypes';
import { printCards } from './dailyPlan';
import { barCutText, cardBarGroups } from '@/lib/planning/cutNextStep';
import { HOLD_NOTE, markLabel } from '@/lib/assembly/partNo';
import { jobLabel } from '@/lib/planning/jobAllocation';
import { generatedPartPagePdf } from '@/modules/drawingValidation/server/service';
import { approvedByLetter, isApprovedForProduction } from '@/lib/drawingmap/approvedRef';
import { orderMcHeader } from '@/modules/orders/server/mfgClearance';
import { bomStatusFor } from '@/lib/bom/statusDb';
import { bomPrintText, type BomStatus } from '@/lib/bom/chip';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Production card PDF (Puja build guide step 4; no QR on the printed card – Puja 10-12-2026): card no. (large), date, section, bar length, cutting
// pattern bar by bar (each cut: length x pcs, WO no. + mark, next step with hole count / dia – Puja 10-12-2026,
// src/lib/planning/cutNextStep.ts), then per mark: order, mark, cut length, pieces, operations with machine; the part drawing
// of each mark is appended (one copy per drawing file). No money / rates. Rule 241 (Puja 11-12-2026): the order is printed
// as its works order no. WO-<id> only – no client PO, party, project or site.

// Standard PDF fonts only cover WinAnsi: replace the few typographic characters we use. "Ø" (hole dia) and "°"
// (bend angle) are WinAnsi characters the standard Helvetica draws (checked with pdf-lib 10-12-2026), so they stay.
const safe = (s: string) => s.replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[→]/g, '>').replace(/[·]/g, '|').replace(/[^\x20-\x7EØ°]/g, '?');

/** Rows of `s` (already safe) no wider than `maxW` points: broken at spaces, a word longer than a row is cut. */
function wrapRows(s: string, font: PDFFont, size: number, maxW: number): string[] {
  const rows: string[] = [];
  let cur = '';
  for (const word of s.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxW || !cur) cur = next;
    else {
      rows.push(cur);
      cur = word;
    }
    while (font.widthOfTextAtSize(cur, size) > maxW && cur.length > 1) {
      let k = cur.length - 1;
      while (k > 1 && font.widthOfTextAtSize(cur.slice(0, k), size) > maxW) k--;
      rows.push(cur.slice(0, k));
      cur = cur.slice(k);
    }
  }
  if (cur) rows.push(cur);
  return rows;
}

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
      let without = 0;
      // Rule 216: a combined drawing gives each card mark its own per-mark sheet (once made); a mark still without one
      // keeps the combined file attached as it is.
      for (const mark of partMarks.get(f.id) ?? []) {
        const one = await generatedPartPagePdf(f.id, null, mark).catch(() => null);
        if (one) own.push(one);
        else without++;
      }
      for (const b of own) {
        const src = await PDFDocument.load(b);
        for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
      }
      if (own.length && !without) continue;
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
  // Card no. in large type for the floor (no QR on the printed card – Puja 10-12-2026).
  page.drawRectangle({ x: 560, y: 548, width: 180, height: 36, borderWidth: 2, borderColor: rgb(0, 0, 0) });
  page.drawText(safe(c.cardNo), { x: 570, y: 559, size: 18, font: bold });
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
  text(await orderMcHeader({ orderIds: c.lines.map((l) => l.orderId) }), 30, 9, bold); // "MC: <no> dt <date>" / "MC pending" (Puja 10-12-2026)
  y -= 14;
  // BOM line right after the MC line, text only: "BOM: OK validated by Satya 09-12-2026 (R0 | file.xlsx)", per order
  // on the card (Puja 10-12-2026); full width (no QR on the card), wrapped when several orders share the card.
  const boms = [...new Map(c.lines.map((l) => [l.orderId, worksOrderNo(l.orderId)])).entries()].flatMap(([id, po], _i, all) => {
    const s = bom?.get(id);
    return s ? [bomPrintText(s, { ascii: true, po: all.length > 1 ? po : null })] : [];
  });
  if (boms.length) {
    for (const row of wrapRows(safe(boms.join('  |  ')), font, 9, 782).slice(0, 3)) {
      text(row, 30, 9);
      y -= 12;
    }
    y -= 2;
  }
  text(`Date ${c.cardDate} | Plan ${c.planNo} (${c.planStatus}) | Section ${c.sectionLabel} | Bar ${c.barLengthMm} mm | Bars ${c.barsUsed} | Pieces ${c.pieces} | Scrap ${c.scrapPct}% (${c.scrapMm} mm/bar)`, 30, 10);
  y -= 18;
  if (c.material) {
    for (const row of wrapRows(safe(`Material: ${c.material.material} | Location: ${c.material.location} | Received from: ${c.material.receivedFrom}`), font, 9, 782).slice(0, 2)) {
      text(row, 30, 9);
      y -= 12;
    }
    y -= 4;
  }
  text('Cutting pattern - bar by bar: cut length x pcs per bar [WO mark] > next step after cutting', 30, 10, bold);
  // Bar by bar, one row per distinct cut with its order tag (WO no. + mark) and the next step (holes with dia) from the
  // mark's route (Puja 10-12-2026), so pieces of different orders / marks are not mixed up.
  const newPage = () => {
    page = doc.addPage([842, 595]);
    y = 560;
  };
  /** One text block at x, wrapped to the right margin (continuation rows indented), new page when full. */
  const block = (s: string, x: number, f: PDFFont, size = 9) => {
    wrapRows(safe(s), f, size, 812 - x - 14).forEach((r, k) => {
      y -= size + 4;
      if (y < 40) newPage();
      page.drawText(r, { x: k ? x + 14 : x, y, size, font: f, color: rgb(0, 0, 0) });
    });
  };
  for (const g of cardBarGroups(c)) {
    // Keep a bar head with its first cut on the same page.
    if (y - 26 < 40) newPage();
    block(`${g.head}${g.scrapMm !== null ? `  |  scrap ${g.scrapMm} mm (${g.scrapPct}%)` : ''}`, 40, bold);
    if (!g.cuts.length) block('no cut recorded on this bar pattern', 56, font);
    for (const cut of g.cuts) block(barCutText(cut), 56, font);
  }
  if (y - 16 - 13 < 40) newPage();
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
  const head = ['Works order', 'Part No | Mark (code)', 'BOM line', 'Cut mm', 'Pcs', 'Route', 'Part drawing'];
  head.forEach((h, k) => text(h, cols[k], 9, bold));
  for (const l of c.lines) {
    y -= 14;
    if (y < 40) {
      page = doc.addPage([842, 595]);
      y = 560;
    }
    text(worksOrderNo(l.orderId), cols[0], 8);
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
    if (approvedByLetter(a)) page.drawText(safe(`Approved drawing: ${a.drawingNo} rev ${a.revision ?? '-'} | ${a.ref ?? ''} | approved sheet not uploaded yet - see the approval register`.slice(0, 160)), { x: cols[0] + 6, y, size: 7, font: bold, color: rgb(0.7, 0.4, 0) });
    else if (a.state === 'AVAILABLE') text(`Approved drawing: ${a.drawingNo} rev ${a.revision ?? '-'}${a.ref ? ` | ${a.ref}` : ''}${a.confirmed ? ` (${a.confirmed})` : ''} | attached after the part drawings`.slice(0, 190), cols[0] + 6, 7);
    else page.drawText(safe(`Approved drawing not available${a.drawingNo ? ` (${a.drawingNo}${a.state === 'AWAITING_FILE' ? `, rev ${a.revision ?? '-'} approved${a.ref ? ` ${a.ref}` : ''} - sheet not uploaded` : ''})` : ' (no drawing no. on the BOM line)'} - upload the approved sheet (Approved Drawing Library)`.slice(0, 170)), { x: cols[0] + 6, y, size: 7, font: bold, color: red });
    if (l.supplyHold) {
      y -= 11;
      page.drawText(safe(`${HOLD_NOTE} - this BOM line is excluded from supply (DISCLAIMER on the assembly drawing)`), { x: cols[0] + 6, y, size: 7, font: bold, color: red });
    }
    if (l.routeHold) {
      y -= 11;
      text(`! ${l.routeHold}`.slice(0, 160), cols[0] + 6, 7);
    }
  }
}