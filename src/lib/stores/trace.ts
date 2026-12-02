// Backward traceability of RM stock (Puja 01-12-2026, spec 7B). Pure rules, unit-tested in tests/stores.test.ts.
//
//  - Purchase reference mapping: each line of the old indent sheet (484 lines) is matched to a PO line
//    (section + length, then section only) -> rm_purchase_refs.
//  - Every stock lot (rm_store_stock row / receipt lot) gets a grade:
//      A  purchase reference + mill TC with every heat clear + physically verified
//      B  purchase reference but TC missing / heat not clear, or not yet physically verified (the 6 known lots)
//      C  no purchase reference (untraceable) – use only on non-critical / MS items after Puja's OK
//    A manual grade (with reason) overrides the computed one.
//  - "Physical verification pending" flag until a stock take counts the lot.

export type Grade = 'A' | 'B' | 'C';

export function gradeLot(o: { hasPurchaseRef: boolean; hasTc: boolean; heatsClear: boolean; physicallyVerified: boolean }): { grade: Grade; reasons: string[] } {
  if (!o.hasPurchaseRef) return { grade: 'C', reasons: ['No purchase reference (old indent × PO)'] };
  const reasons: string[] = [];
  if (!o.hasTc) reasons.push('Mill TC not on file');
  else if (!o.heatsClear) reasons.push('Heat(s) not clear on TC');
  if (!o.physicallyVerified) reasons.push('Physical verification pending');
  return { grade: reasons.length ? 'B' : 'A', reasons };
}

export interface OldIndentLine {
  ref: string;
  sectionKey: string;
  lengthMm: number | null;
  qty: number | null;
}
export interface PoRefLine {
  poNo: string;
  sectionKey: string;
  lengthMm: number | null;
  qty: number | null;
  vendor: string | null;
  poDate: string | null;
}

/** Match each old indent line to a PO line: exact section + length first, then section only (closest length). */
export function matchPurchaseRefs(oldLines: OldIndentLine[], po: PoRefLine[]): { ref: string; po: PoRefLine | null; how: 'SECTION_LENGTH' | 'SECTION' | 'NONE' }[] {
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return oldLines.map((l) => {
    const same = po.filter((p) => norm(p.sectionKey) === norm(l.sectionKey));
    const exact = same.find((p) => l.lengthMm !== null && p.lengthMm === l.lengthMm);
    if (exact) return { ref: l.ref, po: exact, how: 'SECTION_LENGTH' as const };
    if (same.length) {
      const best = same.slice().sort((a, b) => Math.abs((a.lengthMm ?? 0) - (l.lengthMm ?? 0)) - Math.abs((b.lengthMm ?? 0) - (l.lengthMm ?? 0)))[0];
      return { ref: l.ref, po: best, how: 'SECTION' as const };
    }
    return { ref: l.ref, po: null, how: 'NONE' as const };
  });
}

export interface CountLine {
  bookQty: number;
  countedQty: number | null;
  kgPerPiece: number | null;
}
/** Stock take variance per line and totals. Uncounted lines stay "pending". */
export function stockTakeSummary(lines: CountLine[]): { counted: number; pending: number; diffQty: number; diffKg: number; matched: number } {
  let counted = 0;
  let pending = 0;
  let diffQty = 0;
  let diffKg = 0;
  let matched = 0;
  for (const l of lines) {
    if (l.countedQty === null) {
      pending++;
      continue;
    }
    counted++;
    const d = l.countedQty - l.bookQty;
    if (d === 0) matched++;
    diffQty += d;
    diffKg += d * (l.kgPerPiece ?? 0);
  }
  return { counted, pending, diffQty, diffKg: Math.round(diffKg * 1000) / 1000, matched };
}

// ---------------------------------------------------------------- rework tab

export const REWORK_KINDS = ['REASSIGN_MODIFY', 'INTERNAL_NCR', 'CLIENT_RETURN'] as const;
export type ReworkKind = (typeof REWORK_KINDS)[number];
export const REWORK_KIND_LABEL: Record<ReworkKind, string> = {
  REASSIGN_MODIFY: 'Reassign · modify',
  INTERNAL_NCR: 'Internal NCR',
  CLIENT_RETURN: 'Client return',
};
export const REWORK_COST_HEADS = ['LABOUR', 'MATERIAL', 'JOB_WORK', 'TRANSPORT', 'GALVANISING', 'OTHER'] as const;

/** Rework cost per order (the order that bears it). */
export function reworkCostByOrder(rows: { orderId: number; amount: number }[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of rows) m.set(r.orderId, Math.round(((m.get(r.orderId) ?? 0) + Math.max(0, r.amount)) * 100) / 100);
  return m;
}
