// Exceptions to clear (management 11-12-2026): the pure rules of the five resolution paths. Client-safe, tested in
// tests/exceptions.test.ts.

export const EXCEPTION_KINDS = ['LATE_ENTRY', 'NABL_STORE_LOT', 'SUPPLY_HOLD', 'INTERIM_VALUE', 'ENTRY_RESTORE'] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];
export const EXCEPTION_LABELS: Record<ExceptionKind, string> = {
  LATE_ENTRY: 'Back-entry older than 60 days',
  NABL_STORE_LOT: 'NABL report – store lot with no order',
  SUPPLY_HOLD: 'Supply hold – client confirmation',
  INTERIM_VALUE: 'Interim value not confirmed',
  ENTRY_RESTORE: 'Deleted stock entry – restore asked',
};

/** Proof documents a late entry may carry (management: kanta slip / challan / invoice). */
export const LATE_PROOF_KINDS = ['KANTA_SLIP', 'CHALLAN', 'INVOICE'] as const;
export const LATE_ENTRY_TAG = 'Late entry';

const txt = (v: unknown) => String(v ?? '').trim();

/** Problem with a late-entry request, or null. `today` / dates are yyyy-mm-dd. */
export function lateEntryProblem(p: { date?: unknown; reason?: unknown; proofKind?: unknown; proofKey?: unknown; qty?: unknown }, today: string, maxBackDays: number): string | null {
  const d = txt(p.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 'Give the production date.';
  if (d > today) return 'Production date cannot be in the future.';
  if ((Date.parse(today) - Date.parse(d)) / 86_400_000 <= maxBackDays) return `The date is within ${maxBackDays} days – enter it on Stage entry, no request needed.`;
  if (!(Number.isInteger(Number(p.qty)) && Number(p.qty) > 0)) return 'Pieces must be a whole number above 0.';
  if (txt(p.reason).length < 5) return 'Give the reason for the late entry (5+ characters).';
  if (!(LATE_PROOF_KINDS as readonly string[]).includes(txt(p.proofKind))) return 'Choose the proof: kanta slip, challan or invoice.';
  if (!txt(p.proofKey)) return 'Attach the proof document.';
  return null;
}

/** An interim value is an exception when not confirmed and its valid-till date is missing or passed. */
export function interimIsException(v: { pendingInput: boolean; validTill: string | null }, today: string): boolean {
  return v.pendingInput && (!v.validTill || v.validTill < today);
}

/**
 * Restore of a deleted stock entry is refused when the stock is there again or the row moved since the delete:
 * the row's qty / section / length differ from the delete snapshot (consumed / edited), or an active entry of the
 * same section + length was added after the delete (re-entered = would be counted twice).
 */
export function restoreProblem(
  snap: { qty: number; sectionKey: string; lengthMm: number },
  now: { qty: number; sectionKey: string; lengthMm: number; active: boolean },
  reentered: { id: number; qty: number }[],
): string | null {
  if (now.active) return 'This entry is already in stock (active).';
  if (now.qty !== snap.qty || now.sectionKey.toUpperCase() !== snap.sectionKey.toUpperCase() || now.lengthMm !== snap.lengthMm) return 'The entry changed since it was deleted (qty / section / length) – it cannot be restored as it was.';
  if (reentered.length) return `Re-entered since the delete: stock #${reentered.map((r) => `${r.id} (${r.qty} pcs)`).join(', ')} – restoring would count it twice.`;
  return null;
}

export interface PieceQty {
  totalQty: number;
  qtyPerSet: number | null;
  sets: number | null;
  totalWtKg: number | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Part of a held BOM line released for supply: the line is split into a released line (qty released, back in supply)
 * and a held line (the rest, still on hold). Sets and weight follow the qty; per-set qty stays.
 */
export function splitRelease(p: PieceQty, releaseQty: number): { released: PieceQty; held: PieceQty | null } {
  if (!(releaseQty > 0)) throw new Error('Release qty must be above 0.');
  if (releaseQty > p.totalQty + 1e-9) throw new Error(`Release qty ${releaseQty} is more than the line qty ${p.totalQty}.`);
  const part = (q: number): PieceQty => ({
    totalQty: r3(q),
    qtyPerSet: p.qtyPerSet,
    sets: p.qtyPerSet ? r3(q / p.qtyPerSet) : p.sets !== null && p.totalQty ? r3((p.sets * q) / p.totalQty) : p.sets,
    totalWtKg: p.totalWtKg !== null && p.totalQty ? r3((p.totalWtKg * q) / p.totalQty) : p.totalWtKg,
  });
  const rest = r3(p.totalQty - releaseQty);
  return { released: part(releaseQty), held: rest > 0 ? part(rest) : null };
}
