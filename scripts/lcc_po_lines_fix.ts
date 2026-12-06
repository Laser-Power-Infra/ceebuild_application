export {};
// LCC Chheligada (order #5, PO 42008150, docket CEE-000523): the PO tab showed wrong rates (Puja 06-12-2026: "PO tab
// mein rate galat hai, planning thik hui thi"; "docket correct h, galat PO mapped h"). The PO lines are reset to the
// APPROVED PO copy "42008150 - CEEBUILD - CHELLIGARA PROJECT.pdf" (mail 06-10-2026; the draft of 01-10 has the same
// lines and rates):
//   1 GI Fabricated Structures        11,605.82 kg @  95 = 11,02,552.90
//   2 GI Pipe 50NB Medium                    61 kg @  80 =      4,880.00
//   3 GI Pipe 25NB Medium                    98 kg @  55 =      5,390.00
//   4 GI Foundation bolt M20 x 615           46 kg @  95 =      4,370.00
//   5 Fasteners                              33 kg @ 130 =      4,290.00
//   Basic 11,21,482.90 · GST 18 % 2,01,866.92 · Total 13,23,350 (rounded, as printed)
// Our quoted rate per line is matched again from the docket (as on PO confirm). Old and new lines go to edit_logs.
// Run (server): node --env-file=.env --conditions=react-server --import tsx scripts/lcc_po_lines_fix.ts --dry
//               then without --dry to apply. Idempotent: does nothing when the lines already match.
import { prisma } from '../src/lib/prisma';
import { normalizeDocketNo } from '../src/lib/dockets';
import { matchQuotedItems } from '../src/lib/po/checks';
import type { PoLineDraft } from '../src/lib/po/fields';

const ORDER_ID = 5;
const PO = '42008150';
const dry = process.argv.includes('--dry');

const LINES: { description: string; qty: number; rate: number; value: number }[] = [
  { description: 'GI Fabricated Structures', qty: 11605.82, rate: 95, value: 1102552.9 },
  { description: 'GI Pipe 50NB Medium', qty: 61, rate: 80, value: 4880 },
  { description: 'GI Pipe 25NB Medium', qty: 98, rate: 55, value: 5390 },
  { description: 'GI Foundation bolt M20 x 615', qty: 46, rate: 95, value: 4370 },
  { description: 'Fasteners', qty: 33, rate: 130, value: 4290 },
];
const BASIC = 1121482.9;
const GST_PCT = 18;
const GST = 201866.92;
const TOTAL = 1323350;

(async () => {
  const order = await prisma.order.findUnique({
    where: { id: ORDER_ID },
    select: { poNumber: true, basicValue: true, gstPct: true, gstAmount: true, totalValue: true, contractValue: true, docket: { select: { docketNoQtnNo: true } } },
  });
  if (order?.poNumber !== PO) throw new Error(`Order ${ORDER_ID} is not PO ${PO} (found ${order?.poNumber ?? 'none'}).`);
  const old = await prisma.orderPoLine.findMany({ where: { orderId: ORDER_ID }, orderBy: { lineNo: 'asc' } });
  const fmt = (l: { description: string; qty: unknown; unitRate: unknown; lineValue: unknown; unit?: string | null }) => `${l.description} | ${l.qty ?? '?'} ${l.unit ?? ''} @ ${l.unitRate ?? '?'} = ${l.lineValue ?? '?'}`;
  console.log(`Order #${ORDER_ID} PO ${PO} – current PO lines (${old.length}):`);
  old.forEach((l) => console.log(`  ${l.lineNo}. ${fmt(l)}${l.quotedRate != null ? ` (quoted ${l.quotedRate})` : ''}`));
  console.log(`  values: basic ${order.basicValue ?? '–'} · GST ${order.gstPct ?? '–'} % ${order.gstAmount ?? '–'} · total ${order.totalValue ?? '–'} · contract ${order.contractValue ?? '–'}`);

  const same =
    old.length === LINES.length &&
    LINES.every((n, i) => Number(old[i].qty) === n.qty && Number(old[i].unitRate) === n.rate && Number(old[i].lineValue) === n.value) &&
    Number(order.basicValue) === BASIC &&
    Number(order.totalValue) === TOTAL;
  if (same) {
    console.log('PO lines already match the approved PO – nothing to do.');
    process.exit(0);
  }

  const docketNo = order.docket.docketNoQtnNo;
  const items = docketNo
    ? await prisma.itemTable.findMany({
        where: { docketNoQtnNo: { equals: normalizeDocketNo(docketNo), mode: 'insensitive' } },
        select: { id: true, itemNameParty: true, uom: true, qty: true, price: true, uomOfQtn: true, weightPerPiece: true, unitWtOfMemberKg: true },
        orderBy: { id: 'asc' },
      })
    : [];
  const drafts: PoLineDraft[] = LINES.map((l) => ({ description: l.description, hsn: null, unit: 'KG', qty: l.qty, unitRate: l.rate, lineValue: l.value, qtyVarPct: null, confidence: 'high' }));
  const priced = matchQuotedItems(drafts, items.map((i) => ({ id: i.id, name: i.itemNameParty, uom: i.uom, qty: i.qty, price: i.price, qtnUom: i.uomOfQtn, wt: i.weightPerPiece || i.unitWtOfMemberKg })));
  // Keep the HSN already on a line with the same description.
  const hsnOf = (d: string) => old.find((o) => o.description.trim().toUpperCase() === d.toUpperCase())?.hsn ?? null;

  console.log(`\nNew PO lines (approved PO copy 06-10-2026, docket ${docketNo ?? '–'}):`);
  priced.forEach((l, i) => console.log(`  ${i + 1}. ${fmt(l)}${l.quotedRate != null ? ` (quoted ${l.quotedRate} – ${l.quotedItemName})` : ' (no quoted item matched)'}`));
  console.log(`  values: basic ${BASIC} · GST ${GST_PCT} % ${GST} · total ${TOTAL}`);
  if (dry) {
    console.log('\n--dry: nothing changed.');
    process.exit(0);
  }

  const u =
    (await prisma.user.findFirst({ where: { OR: [{ username: { contains: 'minmoy', mode: 'insensitive' } }, { name: { contains: 'minmoy', mode: 'insensitive' } }] } })) ??
    (await prisma.user.findFirst({ where: { role: 'Admin' }, orderBy: { id: 'asc' } }));
  if (!u) throw new Error('No user to record the change.');
  const who = { userId: u.id, userName: `${u.name ?? u.username} (LCC PO lines from the approved PO, Puja 06-12)` };

  await prisma.$transaction(async (tx) => {
    await tx.orderPoLine.deleteMany({ where: { orderId: ORDER_ID } });
    await tx.orderPoLine.createMany({
      data: priced.map((l, i) => ({
        orderId: ORDER_ID,
        lineNo: i + 1,
        description: l.description,
        hsn: hsnOf(l.description),
        unit: 'KG',
        qty: l.qty,
        unitRate: l.unitRate,
        lineValue: l.lineValue,
        qtyVarPct: null,
        quotedRate: l.quotedRate ?? null,
        quotedItemId: l.quotedItemId ?? null,
      })),
    });
    await tx.order.update({ where: { id: ORDER_ID }, data: { basicValue: BASIC, gstPct: GST_PCT, gstAmount: GST, totalValue: TOTAL, contractValue: TOTAL } });
    await tx.editLog.createMany({
      data: [
        {
          tableName: 'orders',
          recordId: ORDER_ID,
          fieldName: 'po_lines',
          oldValue: JSON.stringify(old.map((l) => [l.description, l.unit, String(l.qty), String(l.unitRate), String(l.lineValue)])).slice(0, 20000),
          newValue: JSON.stringify(priced.map((l) => [l.description, 'KG', l.qty, l.unitRate, l.lineValue])),
          ...who,
        },
        {
          tableName: 'orders',
          recordId: ORDER_ID,
          fieldName: 'po_values',
          oldValue: JSON.stringify({ basic: order.basicValue, gstPct: order.gstPct, gst: order.gstAmount, total: order.totalValue, contract: order.contractValue }),
          newValue: JSON.stringify({ basic: BASIC, gstPct: GST_PCT, gst: GST, total: TOTAL, contract: TOTAL, source: 'approved PO 42008150 (mail 06-10-2026)' }),
          ...who,
        },
      ],
    });
  });
  console.log('\nDone: PO lines and values set from the approved PO; old values kept in edit_logs.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
