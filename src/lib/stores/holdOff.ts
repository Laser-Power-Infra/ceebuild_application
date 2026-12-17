// Stock rows taken off "on hold" (Puja 17-12-2026: "in sabko hold se hatao", "hold bolkar koi stock nahi hoga").
// Pure – tests/holdOff.test.ts. A piece chosen for an order goes to that order only when it can be used there.

export interface ChosenPiece {
  id: number;
  orderId: number;
  markNo: string;
  bomPieceId: number | null;
  /** Length of the piece in stock / needed on the BOM (mm). */
  sourceMm: number;
  needMm: number;
  pcs: number;
}

export interface OpenLine {
  orderId: number;
  bomPieceId: number;
  markNo: string;
  /** Length on the BOM of today. */
  lengthMm: number;
  /** Pieces that can still come from stock: open + planned but not cut (the plan comes down after the allocation). */
  open: number;
}

const key = (o: number, m: string) => `${o}|${m.trim().toUpperCase()}`;

/** To the order, or free with the reason: shorter than the drawing length, or the order has no open quantity for it. */
export function settleChosen(rows: ChosenPiece[], open: OpenLine[]): { toOrder: ChosenPiece[]; toFree: (ChosenPiece & { why: string })[] } {
  const left = new Map(open.map((l) => [l.bomPieceId, l.open]));
  const n = (l: OpenLine | undefined) => (l ? (left.get(l.bomPieceId) ?? 0) : 0);
  const toOrder: ChosenPiece[] = [];
  const toFree: (ChosenPiece & { why: string })[] = [];
  for (const r of rows) {
    // The BOM line it was chosen for; after a newer BOM the same mark's line with the most open pieces.
    const line = open.find((l) => l.bomPieceId === r.bomPieceId) ?? open.filter((l) => key(l.orderId, l.markNo) === key(r.orderId, r.markNo)).sort((a, b) => n(b) - n(a))[0];
    const need = line?.lengthMm ?? r.needMm;
    if (r.sourceMm < need) toFree.push({ ...r, why: `${need - r.sourceMm} mm short (piece ${r.sourceMm}, drawing ${need})` });
    else if (!line || n(line) < r.pcs) toFree.push({ ...r, why: `order needs only ${n(line)} more of ${r.markNo}` });
    else {
      left.set(line.bomPieceId, n(line) - r.pcs);
      toOrder.push(r);
    }
  }
  return { toOrder, toFree };
}
