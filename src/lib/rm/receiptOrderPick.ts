// Which order a hand-typed RM inward belongs to (Puja 16-12-2026: 546 bars of 15-12 – Angle 50x50x6 4720 / 4620 / 4500 and
// Flat 50x8 5370 / 5510 / 5560 / 5720 – were booked on WO-17 / WO-11 although their lengths are the lines of IND-2-4). The
// entry took the newest order with the section in its BOM. Now the issued indent lines decide: the order whose open lines
// fit most of the received bars (length as ordered, never shorter, within the supply tolerance).

import { supplyLengthStatus } from './supplyLength';

export interface PickLine { lineId: number; indentId: number; orderId: number; sectionKey: string; lengthMm: number; /** Bars ordered − received. */ balance: number }
export interface PickRow { sectionKey: string; lengthMm: number; pcs: number }

/** The indent line a received length belongs to: the longest line not longer than the bar and within tolerance. */
export function lineFor(row: PickRow, lines: PickLine[], tolPlusMm: number, stepMm = 0): PickLine | null {
  return (
    lines
      .filter((l) => l.sectionKey === row.sectionKey && supplyLengthStatus(l.lengthMm, row.lengthMm, tolPlusMm, stepMm).status === 'OK')
      .sort((a, b) => b.lengthMm - a.lengthMm || b.balance - a.balance || a.lineId - b.lineId)[0] ?? null
  );
}

/** Order with most received bars on its open lines; null when no open line fits. `lines` of the rows by index. */
export function pickReceiptOrder(rows: PickRow[], lines: PickLine[], tolPlusMm: number, stepMm = 0): { orderId: number; bars: number; lines: (PickLine | null)[] } | null {
  let best: { orderId: number; bars: number; lines: (PickLine | null)[] } | null = null;
  for (const orderId of [...new Set(lines.map((l) => l.orderId))].sort((a, b) => a - b)) {
    const own = lines.filter((l) => l.orderId === orderId);
    const open = new Map(own.map((l) => [l.lineId, Math.max(0, l.balance)]));
    const hit = rows.map((r) => lineFor(r, own, tolPlusMm, stepMm));
    let bars = 0;
    rows.forEach((r, i) => {
      const l = hit[i];
      if (!l) return;
      const n = Math.min(r.pcs, open.get(l.lineId) ?? 0);
      open.set(l.lineId, (open.get(l.lineId) ?? 0) - n);
      bars += n;
    });
    if (bars > 0 && (!best || bars > best.bars)) best = { orderId, bars, lines: hit };
  }
  return best;
}
