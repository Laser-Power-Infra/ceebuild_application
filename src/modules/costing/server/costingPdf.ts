import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { normalizeDocketNo } from '@/lib/dockets';
import { finishLabel } from '@/lib/finish';
import { costingPdfName, costingSheetModel, inrFmt, legacyOffer, renderCostingSheetPdf, type DocketSummaryRow, type SheetDetail, type SheetModel } from '@/lib/costing/sheetPdf';
import { loadItem } from './itemBom';

/**
 * Costing sheet PDF from the stored costing (item_costings.detail = what the costing screen showed
 * when it was saved), so the PDF and the screen agree. Nothing is re-costed here.
 */
type CostingRow = NonNullable<Awaited<ReturnType<typeof prisma.itemCosting.findUnique>>>;

const UNIT_WORD: Record<string, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm' };
const stamp = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

async function sheetFor(c: CostingRow): Promise<{ model: SheetModel; detail: SheetDetail; docketNo: string | null }> {
  const { item, docket } = await loadItem(c.itemId);
  const [bom, lines] = await Promise.all([
    prisma.itemBom.findUnique({ where: { id: c.bomId }, select: { id: true, drawingRef: true, fileName: true } }),
    prisma.itemBomLine.findMany({ where: { bomId: c.bomId }, select: { rowNo: true, description: true, lengthMm: true } }),
  ]);
  const detail = c.detail as unknown as SheetDetail;
  if (!detail?.result?.lines) throw new UserError(`Costing #${c.id} has no stored detail.`);
  const flags = c.flags as { vaApproval?: { reason: string; by: string; at: string } | null } | null;
  const model = costingSheetModel({
    header: {
      docketNo: docket?.docketNoQtnNo ?? item.docketNoQtnNo,
      partyName: docket?.partyName ?? null,
      utility: docket?.utility ?? null,
      deliveryState: docket?.deliveryState ?? null,
      itemId: item.id,
      itemName: item.itemNameParty,
      ourItemName: item.ourItemName,
      qty: item.qty,
      uom: item.uom,
      finish: finishLabel(item.finish),
      costingId: c.id,
      status: c.applied ? 'APPLIED' : 'DRAFT',
      appliedAt: c.appliedAt?.toISOString() ?? null,
      preparedBy: c.createdByName,
      preparedAt: c.createdAt.toISOString(),
      bomId: c.bomId,
      bomRef: bom?.drawingRef || bom?.fileName || null,
      billingBasis: c.billingBasis,
      vaApproval: flags?.vaApproval ?? null,
    },
    detail,
    bomLines: lines,
  });
  return { model, detail, docketNo: docket?.docketNoQtnNo ?? item.docketNoQtnNo };
}

/** Item costing PDF: ?costing=<id> (must be this item's), else the applied costing, else the latest saved. */
export async function itemCostingPdf(itemId: number, costingId: number | null, by: string) {
  const c = costingId
    ? await prisma.itemCosting.findFirst({ where: { id: costingId, itemId } })
    : ((await prisma.itemCosting.findFirst({ where: { itemId, applied: true }, orderBy: { id: 'desc' } })) ?? (await prisma.itemCosting.findFirst({ where: { itemId }, orderBy: { id: 'desc' } })));
  if (!c) return null;
  const { model, docketNo } = await sheetFor(c);
  const pdf = await renderCostingSheetPdf([model], { title: model.title, generatedBy: by, generatedAt: stamp() });
  return { pdf, fileName: costingPdfName(docketNo, itemId, c.id) };
}

/** Docket costing PDF: summary page + one sheet per item (applied costing, else the latest saved as draft). */
export async function docketCostingPdf(docketId: number, by: string) {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) return null;
  const no = docket.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : '';
  const items = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, orderBy: { id: 'asc' } }) : [];
  const ids = items.map((i) => i.id);
  const costings = ids.length ? await prisma.itemCosting.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' } }) : [];
  const sheets: SheetModel[] = [];
  const rows: DocketSummaryRow[] = [];
  let total = 0;
  for (const i of items) {
    const c = costings.find((x) => x.itemId === i.id && x.applied) ?? costings.find((x) => x.itemId === i.id) ?? null;
    const name = (i.itemNameParty || i.ourItemName || '').slice(0, 90);
    if (!c) {
      rows.push({ itemId: i.id, item: name, qty: `${i.qty ?? ''} ${i.uom ?? ''}`.trim(), costing: 'no BOM costing', ratePerKg: null, offerRate: i.price ? `${i.price} / ${i.uomOfQtn ?? '?'} (typed)` : '–', value: null });
      continue;
    }
    const { model, detail } = await sheetFor(c);
    sheets.push(model);
    const f = detail.result.discount ? detail.result.discount.factor : 1;
    const o = detail.offer ?? legacyOffer(detail, { qty: i.qty, uom: i.uom }, f);
    if (o?.value) total += o.value;
    rows.push({
      itemId: i.id,
      item: name,
      qty: `${i.qty ?? ''} ${i.uom ?? ''}`.trim(),
      costing: `#${c.id} ${c.applied ? 'applied' : 'draft'}`,
      ratePerKg: Math.round(detail.result.structure.sellPerKg * f * 100) / 100,
      offerRate: o?.mismatch ? 'BLOCKED – unit' : o?.rate !== null && o?.rate !== undefined && o.unit ? `${inrFmt(o.rate)}/${UNIT_WORD[o.unit]}` : '–',
      value: o?.mismatch ? null : (o?.value ?? null),
    });
  }
  const title = `Costing – ${docket.docketNoQtnNo ?? `docket ${docket.id}`} (all items)`;
  const pdf = await renderCostingSheetPdf(sheets, {
    title,
    generatedBy: by,
    generatedAt: stamp(),
    summary: {
      heading: `${docket.docketNoQtnNo ?? ''} – ${docket.partyName ?? ''}${docket.utility ? ` (${docket.utility})` : ''}`,
      lines: [`Delivery: ${[docket.deliveryLocation, docket.deliveryState].filter(Boolean).join(', ') || '–'}. ${items.length} item(s), ${sheets.length} with a BOM costing (applied, else the latest saved shown as draft).`],
      rows,
      total: Math.round(total * 100) / 100,
    },
  });
  return { pdf, fileName: costingPdfName(docket.docketNoQtnNo, null, null) };
}
