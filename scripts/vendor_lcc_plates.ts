// LCC Chelligada (PO 42008150) plates ordered to Bineet Enterprise as cut pieces (Puja 30-11-2026).
// Recorded in the app's own indent / PO structure: one SUPPLEMENTARY RM indent of the order, one
// line per plate size and BOM orientation (FLAT <w>x<t> at length <l>), "Ordered to" Bineet
// (vendor master) at the rate contract Rs 70/kg, note "PO ref. awaited"; the lines met from stock
// are "From stock" (not ordered). Every line is mapped to its BOM marks (4-pole / 8-pole /
// Transformer LA / Lightning Spike) and the order's drawings (indent plan JSON `plateMap`).
// Idempotent: an indent with the same remarks tag is not created twice. Dry-run by default.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/vendor_lcc_plates.ts <xlsx> [--apply]

import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { PrismaClient } from './db';

const apply = process.argv.includes('--apply');
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) throw new Error('xlsx path required');
const prisma = new PrismaClient();
const PO = '42008150';
const TAG = 'PLATES-BINEET-30-11-2026';
const USER = 'vendor_lcc_plates script';
const STRUCTURE: Record<string, { name: string; ga: string }> = {
  '4P': { name: '4-Pole', ga: 'GA-4P' },
  '8P': { name: '8-Pole', ga: 'GA-8P' },
  LA: { name: 'Transformer LA', ga: 'GA-LA' },
  LS: { name: 'Lightning Spike', ga: 'GA-LS' },
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

async function main() {
  const order = await prisma.order.findUnique({ where: { poNumber: PO }, select: { id: true } });
  if (!order) throw new Error(`order ${PO} not found`);
  const vendor = await prisma.partyMaster.findFirst({ where: { vendorCode: { not: null }, name: { equals: 'Bineet Enterprise', mode: 'insensitive' } } });
  if (!vendor) throw new Error('Bineet Enterprise not in the vendor master: run scripts/vendor_master.ts --apply first');
  const rc = await prisma.vendorRateContract.findFirst({ where: { partyId: vendor.id, effectiveFrom: { lte: new Date('2026-11-30T00:00:00Z') } }, orderBy: { effectiveFrom: 'desc' } });
  if (!rc) throw new Error('No rate contract for Bineet');
  const rate = rc.rate.toNumber();
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' }, select: { id: true } });
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload!.id, sectionKey: { startsWith: 'FLAT' } }, select: { id: true, rowNo: true, markNo: true, sectionKey: true, section: true, lengthMm: true, totalQty: true } });
  const drawings = await prisma.drawingFile.findMany({ where: { orderId: order.id, status: 'CURRENT' }, select: { id: true, kind: true, drawingNo: true, revision: true } });
  const approved = drawings.find((d) => d.kind === 'APPROVED');
  const masters = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { startsWith: 'FLAT' } }, select: { sectionKey: true, kgPerM: true } })).map((m) => [m.sectionKey, m.kgPerM.toNumber()]));

  const wb = XLSX.read(fs.readFileSync(file!));
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }).filter((r) => typeof r[0] === 'number');
  type Line = Prisma.RmIndentLineCreateWithoutIndentInput;
  const lines: Line[] = [];
  const plateMap: unknown[] = [];
  const patterns: unknown[] = [];
  const problems: string[] = [];
  let orderedPcs = 0, orderedKg = 0, sizesOrdered = 0, sizesStock = 0;
  for (const r of rows) {
    const [sl, t, size, req, stock, ordered, , usedIn] = r as [number, number, string, number, number, number, number, string];
    const [a, b, th] = String(size).split(/\s*x\s*/i).map(Number);
    if (th !== Number(t)) problems.push(`Sl ${sl}: thickness ${t} vs size ${size}`);
    const hits = pieces.filter((p) => (p.sectionKey === `FLAT${a}X${th}` && p.lengthMm === b) || (p.sectionKey === `FLAT${b}X${th}` && p.lengthMm === a));
    const bomQty = hits.reduce((s, p) => s + Number(p.totalQty), 0);
    if (bomQty !== Number(req)) problems.push(`Sl ${sl} ${size}: BOM qty ${bomQty} vs list ${req}`);
    const fromStock = Number(stock) > 0 && Number(ordered) === 0;
    if (Number(stock) > 0 && Number(ordered) > 0) problems.push(`Sl ${sl}: part stock / part ordered – not expected`);
    if (fromStock) sizesStock++;
    else sizesOrdered++;
    // One indent line per BOM orientation (section + length) so receipts map straight to the BOM pieces.
    const byOrient = new Map<string, typeof hits>();
    for (const p of hits) byOrient.set(`${p.sectionKey}|${p.lengthMm}`, [...(byOrient.get(`${p.sectionKey}|${p.lengthMm}`) ?? []), p]);
    const structures = new Set<string>();
    for (const [k, ps] of byOrient) {
      const [sectionKey, len] = [k.split('|')[0], Number(k.split('|')[1])];
      const width = Number(/^FLAT(\d+)X/.exec(sectionKey)![1]);
      const kgPerM = masters.get(sectionKey) ?? r3(width * th * 0.00785);
      const qty = ps.reduce((s, p) => s + Number(p.totalQty), 0);
      const wtKg = r3((len / 1000) * qty * kgPerM);
      const marks = ps.map((p) => p.markNo ?? `row ${p.rowNo}`);
      for (const m of marks) structures.add(STRUCTURE[m.split('-')[0]]?.name ?? m);
      const label = `FLAT ${width}x${th} (plate ${size})`;
      lines.push({
        sectionKey,
        sectionLabel: label,
        barLengthMm: len,
        lineType: 'CUSTOM',
        forMark: marks.join(', ').slice(0, 200),
        piecesPerBar: 1,
        bars: qty,
        bufferBars: 0,
        kgPerM,
        wtKg,
        ...(fromStock
          ? { orderedToKind: 'STOCK', orderNote: `From stock – not ordered (list Sl ${sl})`, orderedByName: USER, orderedAt: new Date() }
          : {
              orderedToKind: 'SUPPLIER',
              orderedToName: vendor.name,
              vendorId: vendor.id,
              orderDate: new Date('2026-11-30T00:00:00Z'),
              orderRate: rate,
              orderedBars: qty,
              orderNote: `Ordered – PO ref. awaited; cut pieces, no cutting at our end (list Sl ${sl})`,
              orderedByName: USER,
              orderedAt: new Date(),
            }),
      });
      patterns.push({ sectionKey, sectionLabel: label, barLengthMm: len, lineType: 'CUSTOM', cuts: [{ markNo: marks[0], lengthMm: len }], count: qty, offcutMm: 0 });
      if (!fromStock) {
        orderedPcs += qty;
        orderedKg += wtKg;
      }
    }
    plateMap.push({
      sl,
      size,
      thicknessMm: th,
      qtyRequired: req,
      fromStock: Number(stock),
      qtyOrdered: Number(ordered),
      status: fromStock ? 'FROM_STOCK' : 'ORDERED_PO_REF_AWAITED',
      usedInList: usedIn,
      structures: [...structures],
      marks: hits.map((p) => {
        const st = STRUCTURE[(p.markNo ?? '').split('-')[0]];
        const ga = st ? drawings.find((d) => d.drawingNo.endsWith(st.ga)) : null;
        return { mark: p.markNo, bomPieceId: p.id, section: p.section, lengthMm: p.lengthMm, qty: Number(p.totalQty), structure: st?.name ?? null, gaDrawing: ga ? { id: ga.id, no: ga.drawingNo, rev: ga.revision } : null, approvedDrawing: approved ? { id: approved.id, no: approved.drawingNo } : null };
      }),
    });
  }
  const totalWt = r3(lines.reduce((s, l) => s + Number(l.wtKg), 0));
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} – order ${order.id} (${PO}), vendor ${vendor.vendorCode} ${vendor.name}, rate Rs ${rate}/kg`);
  console.log(`plate sizes: ${rows.length} (ordered ${sizesOrdered}, from stock ${sizesStock}); indent lines: ${lines.length}`);
  console.log(`ordered: ${orderedPcs} pcs, ${r2(orderedKg)} kg, est. Rs ${r2(orderedKg * rate)} before GST`);
  console.log(problems.length ? `PROBLEMS:\n  ${problems.join('\n  ')}` : 'All plate sizes match the BOM quantities.');
  const existing = await prisma.rmIndent.findFirst({ where: { orderId: order.id, remarks: { contains: TAG } } });
  if (existing) {
    console.log(`Already loaded as ${existing.indentNo} – nothing to do.`);
    return;
  }
  if (!apply) return;
  if (problems.length) throw new Error('Fix the problems first');
  const rows2 = await prisma.rmIndent.findMany({ where: { orderId: order.id }, select: { indentNo: true } });
  const n = rows2.reduce((m, r) => Math.max(m, Number(r.indentNo.split('-')[2]) || 0), 0) + 1;
  const ind = await prisma.rmIndent.create({
    data: {
      orderId: order.id,
      indentNo: `IND-${order.id}-${n}`,
      kind: 'SUPPLEMENTARY',
      strategy: 'MIXED',
      status: 'ISSUED',
      bomUploadId: upload!.id,
      settings: { source: TAG, note: 'Plates bought as cut pieces – no cutting plan' },
      plan: { patterns, warnings: ['Plates as cut pieces (Bineet Enterprise): one line per plate size and BOM orientation.'], plateMap } as unknown as Prisma.InputJsonValue,
      totalBars: lines.reduce((s, l) => s + Number(l.bars), 0),
      totalWtKg: totalWt,
      remarks: `${TAG}: LCC plates in cut pieces – Bineet Enterprise @ Rs ${rate}/kg on actual weight; PO no./date/delivery awaited from Pandeyji. At receipt: count + size per line, thickness, mill TC (standard make), weigh the lot.`,
      createdByName: USER,
      issuedByName: USER,
      issuedAt: new Date(),
      lines: { create: lines },
    },
  });
  await prisma.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ indentNo: ind.indentNo, tag: TAG, vendor: vendor.name, lines: lines.length, orderedPcs, orderedKg: r2(orderedKg), rate }), userName: USER } });
  console.log(`Created ${ind.indentNo} (id ${ind.id}).`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
