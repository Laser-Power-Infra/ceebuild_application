import 'server-only';
import { prisma } from '@/lib/prisma';
import { purchaseLines } from '@/modules/purchase/server/section';

// RM indent line view (Minmoy 11-12-2026): item | qty | length | ordered to | order status (Pending / Overdue / Hold).
// One row per open RM indent line (received, from-stock and closed lines are left out).

export type IndentLineStatus = 'Pending' | 'Overdue' | 'Hold';

/** Purchase screen row – tracked by the indent no. only (Puja 11-12-2026, rule 240): no order id / client PO no. */
export interface IndentLineRow {
  id: number;
  indentNo: string | null;
  item: string;
  markNo: string | null;
  qty: number;
  qtyUnit: string;
  kg: number | null;
  lengthMm: number | null;
  orderedTo: string; // vendor / "Not ordered" / "Quote awaited"
  ordered: boolean;
  tallyPo: string | null;
  deliveryDate: string | null;
  status: IndentLineStatus;
  holdReason: string | null;
}

const ORDERED_TO: Record<string, string> = { NOT_ORDERED: 'Not ordered', QUOTE_AWAITED: 'Quote awaited', LOCAL_PURCHASE: 'Local purchase', SUPPLIER: 'Supplier', HELD: 'Held – below 2 MT' };

/** `notOrdered` = only lines not yet allotted to any vendor (RM purchase plan). */
export async function indentLineRows(opts: { notOrdered?: boolean } = {}): Promise<IndentLineRow[]> {
  // 12-12-2026: lines met "From stock" (ordered-to STOCK) are not bought – left out (they showed as "Not ordered").
  const lines = (await purchaseLines()).filter((l) => l.src === 'RM' && !l.orderCancelled && l.orderedToKind !== 'STOCK' && ['TO_ORDER', 'QUOTE_AWAITED', 'ORDERED'].includes(l.status));
  const held = new Set(
    (await prisma.order.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.orderId))] }, onHold: true }, select: { id: true } })).map((o) => o.id),
  );
  // Purchase split (rev 4 §5): a section below the small-purchase minimum is HELD until its cumulative need crosses it –
  // shown as Hold with the note ("section 379 kg, cumulative 758 kg of 2,000 kg"), never as "Not ordered / Pending".
  const heldIds = lines.filter((l) => l.orderedToKind === 'HELD').map((l) => l.id);
  const heldNote = new Map(
    heldIds.length ? (await prisma.rmIndentLine.findMany({ where: { id: { in: heldIds } }, select: { id: true, orderNote: true } })).map((x) => [x.id, x.orderNote]) : [],
  );
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const rows: IndentLineRow[] = [];
  for (const l of lines) {
    const ordered = l.ordered;
    if (opts.notOrdered && ordered) continue;
    const holdReason = held.has(l.orderId) ? 'Order on hold' : l.orderedToKind === 'HELD' ? `Held – below 2 MT: ${heldNote.get(l.id) ?? 'waiting for the section total'}` : l.state.closeReq ? `Close request: ${l.state.closeReq.kind}` : l.state.alt && l.state.alt.status === 'PROPOSED' ? 'Alternate size awaiting approval' : null;
    const status: IndentLineStatus = holdReason ? 'Hold' : ordered && l.deliveryDate && l.deliveryDate < today ? 'Overdue' : 'Pending';
    rows.push({
      id: l.id,
      indentNo: l.indentNo,
      item: l.section,
      markNo: l.markNo,
      qty: l.qty,
      qtyUnit: l.qtyUnit,
      kg: l.kg,
      lengthMm: l.lengthMm,
      orderedTo: ordered ? l.vendorName || ORDERED_TO[l.orderedToKind] || l.orderedToKind : ORDERED_TO[l.orderedToKind] ?? 'Not ordered',
      ordered,
      tallyPo: l.tallyPo,
      deliveryDate: l.deliveryDate,
      status,
      holdReason,
    });
  }
  return rows;
}
