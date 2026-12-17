// Bought-out items on the indent (Puja 17-12-2026: "isme jo bought out items h indent m kyun ni dikhata h"). The RM indent
// held only bars and the bought-out purchase lines were made only by a button, so bolts / fittings showed nowhere.
// Pure – tests/boughtOutIndent.test.ts.
import type { RegisterRow, SupplyStatus } from './indentRegister';

const word = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface BoLine {
  id: number;
  orderId: number;
  markNo: string | null;
  description: string;
  spec: string | null;
}
export interface BoReceipt {
  orderId: number | null;
  item: string;
  qty: number;
}

/**
 * Qty received by hand (RM inward › manual bought-out entry) per bought-out line: same order and the item typed is the
 * line's mark, description, spec or "description spec". An item that fits several lines of the order is given to none
 * (never guessed); it stays on the stores record.
 */
export function boReceivedByLine(lines: BoLine[], receipts: BoReceipt[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const r of receipts) {
    const w = word(r.item);
    if (!w || !r.orderId) continue;
    const fit = lines.filter((l) => l.orderId === r.orderId && [l.markNo, l.description, l.spec, `${l.description}${l.spec ?? ''}`].some((x) => word(x) === w));
    if (fit.length === 1) out.set(fit[0].id, (out.get(fit[0].id) ?? 0) + r.qty);
  }
  return out;
}

export interface BoIndentIn {
  id: number;
  orderId: number;
  indentId: number;
  indentNo: string;
  indentKind: 'PRIMARY' | 'SUPPLEMENTARY';
  item: string;
  markNo: string | null;
  qty: number;
  unit: string;
  kg: number | null;
  receivedQty: number;
  /** Supplier + PO no. recorded on the line. */
  vendor: string | null;
  poRef: string | null;
  deliveryDate: string | null;
  closed: boolean;
  hold: string | null;
}

export const BOUGHT_OUT_TYPE = 'Bought-out item';

/** One register row per bought-out line of the order, under its issued indent. Its kg is shown, never added to the steel MT. */
export function boughtOutRow(b: BoIndentIn): RegisterRow {
  const left = b.closed ? 0 : Math.max(0, Math.round((b.qty - b.receivedQty) * 1000) / 1000);
  const supply: SupplyStatus = left === 0 ? 'Received' : b.poRef ? 'Ordered' : 'To buy';
  const kg = b.kg ?? 0;
  return {
    key: `${b.indentId}|BO|${b.id}`,
    boughtOut: true,
    orderId: b.orderId,
    indentId: b.indentId,
    indentNo: b.indentNo,
    indentKind: b.indentKind,
    indentStatus: 'ISSUED',
    indentStatusLabel: 'Issued',
    sectionKey: `BO:${word(b.item)}`,
    sectionLabel: b.item,
    lengthMm: 0,
    lengthType: BOUGHT_OUT_TYPE,
    marks: b.markNo ? [b.markNo] : [],
    qty: b.qty,
    qtyUnit: 'nos',
    qtyFromStock: 0,
    qtyAlreadyCut: 0,
    qtyToBuy: left,
    qtyReceived: b.receivedQty,
    requiredKg: kg,
    fromStockKg: 0,
    alreadyCutKg: 0,
    toBuyKg: b.qty > 0 ? Math.round(((kg * left) / b.qty) * 1000) / 1000 : 0,
    receivedKg: 0,
    supplyStatus: supply,
    status: b.hold ? 'Hold' : supply,
    orderedTo: b.vendor ?? (supply === 'Received' ? 'Received' : 'Not yet ordered'),
    orderedToKeys: [b.vendor ?? 'Not yet ordered'],
    poRef: b.poRef,
    deliveryDate: b.deliveryDate,
    lots: [],
    holdReason: b.hold,
    lineIds: [],
  };
}
