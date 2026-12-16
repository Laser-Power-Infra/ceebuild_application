// Bars on open plans vs bars in the plant (Puja 16-12-2026, "bars do jagah gine gaye hain"): a card is written on one bar
// length (5940 x 545) while the received bars measured 5940 x 318 and 5910 x 227. Counted by exact length the 227 bars of
// 5910 looked free and were offered for a second plan. Bars of a plan that the plant does not hold at that exact length are
// taken from the nearest received length of the same section, within `maxDiffMm`.

export interface PlantBars { lengthMm: number; nos: number; /** Received new bars (a card may name another length of the same supply). */ received: boolean }

/** Bars on open plans per plant length (mm). Same order as `plant`. A plan's excess with no near length is left out. */
export function barsOnPlans(plant: PlantBars[], planned: { lengthMm: number; bars: number }[], maxDiffMm: number): number[] {
  const on = plant.map(() => 0);
  const excess: { lengthMm: number; bars: number }[] = [];
  for (const p of planned) {
    const i = plant.findIndex((x) => x.lengthMm === p.lengthMm);
    const here = i < 0 ? 0 : Math.min(p.bars, Math.max(0, plant[i].nos - on[i]));
    if (i >= 0) on[i] += here;
    if (p.bars > here) excess.push({ lengthMm: p.lengthMm, bars: p.bars - here });
  }
  for (const e of excess) {
    const near = plant
      .map((x, i) => ({ i, d: Math.abs(x.lengthMm - e.lengthMm), x }))
      .filter((n) => n.x.received && n.d > 0 && n.d <= maxDiffMm)
      .sort((a, b) => a.d - b.d || a.x.lengthMm - b.x.lengthMm);
    for (const n of near) {
      const take = Math.min(e.bars, Math.max(0, n.x.nos - on[n.i]));
      on[n.i] += take;
      e.bars -= take;
      if (!e.bars) break;
    }
  }
  return on;
}
