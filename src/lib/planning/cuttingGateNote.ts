/**
 * Cutting entry while the fabrication drawing is not confirmed by production: the entry is saved, the open drawing is only
 * noted on it (Puja 25-12-2026; the same as the daily stage entry since 07-12-2026). Pure.
 */
export function cuttingGateNote(reasons: string[], why = ''): string {
  const r = reasons.map((x) => x.trim()).filter(Boolean).join('; ');
  return `${r} Not blocking (Puja 25-12-2026)${why.trim() ? ` – reason: ${why.trim()}` : ''}`.trim().slice(0, 1000);
}

/** The line shown on the entry screens instead of the earlier "Cutting held". */
export const drawingOpenText = (reasons: string[]) => `Drawing not confirmed yet – the entry is saved, please confirm the drawing: ${reasons.join('; ')}`;
