/** Weight of one piece: the card line's own weight, else standard kg/m × length; null = not known (never 0). Pure. */
export function pieceWeightKg(unitWtKg: number | null, kgPerM: number | null, lengthMm: number | null): number | null {
  if (unitWtKg !== null && unitWtKg > 0) return unitWtKg;
  return kgPerM !== null && kgPerM > 0 && lengthMm !== null && lengthMm > 0 ? (kgPerM * lengthMm) / 1000 : null;
}
