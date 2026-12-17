// Material supplied already galvanised (Puja 17-12-2026, Bihar UA25Y-00013 pipe earthing: "pipe GI hi aaya tha" – GI
// pipe bought galvanised, only drilled here). Stored on the BOM row's raw JSON under PRE_GALV_KEY; such a mark is never
// sent to the galvaniser, so on an inspection call its stage-accepted pieces count as galvanised. No imports.

export const PRE_GALV_KEY = 'preGalvanised';

/** True when the BOM row (raw JSON) is marked as made from material supplied already galvanised. */
export function isPreGalvanised(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const v = (raw as Record<string, unknown>)[PRE_GALV_KEY];
  return v === true || String(v ?? '').trim().toLowerCase() === 'true';
}
