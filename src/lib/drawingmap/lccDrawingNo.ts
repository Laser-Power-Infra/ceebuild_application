// LCC PO 42008150: approval no. vs drawing no. (pure; used by jobLccFix2312.ts and its test).
export const LCC_OLD_NO = 'CV-23-2/7-2026';
export const LCC_DRAWING_NO = 'LCC-IRP-GJM-CHHELIGADA-MSDSS-RC-01';

/** Every string in a BOM raw row that is exactly the approval no. becomes the drawing no.; null = nothing to change. */
export function renameInRaw(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let hit = false;
  const out = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([k, v]) => {
      if (typeof v !== 'string' || v.trim() !== LCC_OLD_NO) return [k, v];
      hit = true;
      return [k, LCC_DRAWING_NO];
    }),
  );
  return hit ? out : null;
}
