// LOT_REMAP_1112 (Puja 11-12-2026: "map the 84 bars Angle 75 to OZ26D08-001") – pure rules of the job.
// A received lot is found by receipt / invoice no. + section + measured length (+ bars when given): exactly one lot,
// else nothing is moved (never guessed). The new shares give the target order the bars asked for; the bars it takes
// come off the other shares (Free first, then the largest share) so the total stays the lot's bars.

/** Section sizes as digits only ("Angle 75x75x6" = "ISA75X75X6" = "L75X75X6" -> "75-75-6"). */
export function sectionDigits(s: string | null | undefined): string {
  return (String(s ?? '').match(/\d+(?:\.\d+)?/g) ?? []).join('-');
}

/** Same section family word (angle / flat / channel / round / pipe …) when both sides name one. */
function family(s: string): string | null {
  const u = s.toUpperCase();
  if (/\b(ANGLE|ISA|L\d)/.test(u) || /^L\d/.test(u.replace(/\s+/g, ''))) return 'ANGLE';
  if (/\b(FLAT|FL\d)/.test(u) || /^FL\d/.test(u.replace(/\s+/g, ''))) return 'FLAT';
  if (/\b(CHANNEL|ISMC|MC\d)/.test(u)) return 'CHANNEL';
  if (/\b(ROUND|RB\d|RD\b)/.test(u)) return 'ROUND';
  if (/\bPIPE|\bNB\b/.test(u)) return 'PIPE';
  return null;
}

export function sameSection(asked: string, lotSection: string): boolean {
  if (!sectionDigits(asked) || sectionDigits(asked) !== sectionDigits(lotSection)) return false;
  const a = family(asked);
  const b = family(lotSection);
  return !a || !b || a === b;
}

export interface LotCandidate { id: number; section: string; lengthMm: number; nos: number }

/** Exactly one lot of the receipt that matches section + length (+ bars when given). */
export function pickLot(lots: LotCandidate[], q: { section: string; lengthMm: number; nos?: number | null }): { lot: LotCandidate | null; why: string } {
  const hit = lots.filter((l) => sameSection(q.section, l.section) && l.lengthMm === q.lengthMm && (!q.nos || l.nos === q.nos));
  if (hit.length === 1) return { lot: hit[0], why: 'one lot matches' };
  if (!hit.length) return { lot: null, why: `no lot of ${q.section} × ${q.lengthMm} mm${q.nos ? ` × ${q.nos}` : ''} on the receipt (${lots.map((l) => `${l.section} ${l.lengthMm} × ${l.nos}`).join(', ') || 'no lots'})` };
  return { lot: null, why: `${hit.length} lots match – not guessed; give nos= to tell them apart` };
}

export interface Share { orderId: number | null; bars: number }

/**
 * New shares: the target order gets `bars` (all of the lot when not given); those bars come off Free first, then the
 * largest other share. Total stays `lotBars`. Error text when the ask does not fit.
 */
export function remapShares(current: Share[], lotBars: number, targetOrderId: number, barsIn?: number | null): { shares: Share[]; error: string | null } {
  const want = barsIn && barsIn > 0 ? barsIn : lotBars;
  if (!Number.isInteger(want) || want <= 0) return { shares: [], error: 'bars must be a whole number above 0' };
  if (want > lotBars) return { shares: [], error: `bars ${want} is more than the lot's ${lotBars}` };
  const map = new Map<string, Share>();
  for (const s of current) {
    const k = String(s.orderId ?? 'FREE');
    const m = map.get(k) ?? { orderId: s.orderId ?? null, bars: 0 };
    m.bars += s.bars;
    map.set(k, m);
  }
  const allocated = [...map.values()].reduce((a, s) => a + s.bars, 0);
  if (allocated < lotBars) {
    const f = map.get('FREE') ?? { orderId: null, bars: 0 };
    f.bars += lotBars - allocated;
    map.set('FREE', f);
  }
  const tKey = String(targetOrderId);
  const target = map.get(tKey) ?? { orderId: targetOrderId, bars: 0 };
  let need = want - target.bars;
  if (need <= 0) return { shares: [...map.values()].filter((s) => s.bars > 0), error: null };
  const donors = [...map.entries()].filter(([k]) => k !== tKey).sort((a, b) => (a[0] === 'FREE' ? -1 : b[0] === 'FREE' ? 1 : b[1].bars - a[1].bars));
  for (const [, d] of donors) {
    if (need <= 0) break;
    const take = Math.min(d.bars, need);
    d.bars -= take;
    need -= take;
  }
  target.bars = want;
  map.set(tKey, target);
  return { shares: [...map.values()].filter((s) => s.bars > 0), error: null };
}
