// Yard approval by Satya (rule 258, Puja 16-12-2026: "indent against from stock – approval Satya ke end pr dikhao, aur jo bhi
// uske approval ke liye jaye uska auto WhatsApp"). Pure part – tests/yardCheck.test.ts. Server: src/modules/satya/server/yardApprovals.ts.
import { keepForOf } from '@/lib/factory/galvReuse1112';

export interface HeldRow { id: number; sectionKey: string; lengthMm: number; pcs: number; note: string | null }
export interface OpenPiece { bomPieceId: number; markNo: string; sectionKey: string; lengthMm: number; open: number; drawing: string | null }
export interface YardLine { rowId: number; bomPieceId: number; markNo: string; pcs: number }

/** PO key the recheck hold names ([RECHECK] [KEEP FOR <po>] …) – the first tag is the hold's own. */
export const heldForKeys = (note: string | null) => keepForOf(note);

/**
 * Held pieces → the order's open marks of the same section and length; marks with an approved drawing first. The pieces
 * are finished (holes made, galvanised): a mark without an approved drawing takes them too for now (Puja 16-12-2026 "jod
 * do abhi ke liye, purchase blocked rahegi tab tak"), listed in `noDrawing` – the order's indent is not issued until then.
 */
export function matchYardPieces(rows: HeldRow[], open: OpenPiece[]): { lines: YardLine[]; noDrawing: string[] } {
  const lines: YardLine[] = [];
  const noDrawing = new Set<string>();
  const left = new Map(rows.map((r) => [r.id, r.pcs]));
  for (const p of [...open].sort((a, b) => Number(!a.drawing) - Number(!b.drawing))) {
    let need = Math.floor(p.open);
    const fit = rows.filter((r) => r.sectionKey === p.sectionKey && r.lengthMm === p.lengthMm);
    if (need <= 0 || !fit.length) continue;
    for (const r of fit) {
      const n = Math.min(need, left.get(r.id) ?? 0);
      if (n <= 0) continue;
      if (!p.drawing) noDrawing.add(p.markNo);
      lines.push({ rowId: r.id, bomPieceId: p.bomPieceId, markNo: p.markNo, pcs: n });
      left.set(r.id, (left.get(r.id) ?? 0) - n);
      need -= n;
    }
  }
  return { lines, noDrawing: [...noDrawing] };
}

/** One message for everything new that waits for Satya. */
export function factoryApprovalText(items: string[], link: string): string {
  const shown = items.slice(0, 12).map((t, i) => `${i + 1}. ${t}`);
  const more = items.length > 12 ? [`+ ${items.length - 12} more in the app`] : [];
  return [`Satya, app mein aapke approval ke liye ${items.length} naya kaam hai:`, ...shown, ...more, `Please yahan dekh kar approve kijiye: ${link}`].join('\n');
}
