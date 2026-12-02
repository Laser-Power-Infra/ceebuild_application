// Contractor quality (Puja 01-12-2026, checklist items 18 and 20, rule D29): scrap / rejection per
// fabrication contractor, allowed % (party master, else the D29 threshold) vs actual, plus rework orders.

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ScrapFig {
  inputKg: number;
  scrapKg: number;
  rejectionKg: number;
}
export interface ReworkFig {
  kg: number | null;
}

export interface ContractorQuality {
  inputKg: number;
  scrapKg: number;
  rejectionKg: number;
  scrapPct: number | null;
  rejectionPct: number | null;
  allowedScrapPct: number | null;
  allowedRejectionPct: number | null;
  scrapOver: boolean;
  rejectionOver: boolean;
  reworkCount: number;
  reworkKg: number;
  flags: string[];
}

export function contractorQuality(
  entries: ScrapFig[],
  reworks: ReworkFig[],
  allowed: { scrapPct: number | null; rejectionPct: number | null },
  d29ThresholdPct: number | null,
): ContractorQuality {
  const input = entries.reduce((s, e) => s + e.inputKg, 0);
  const scrap = entries.reduce((s, e) => s + e.scrapKg, 0);
  const rej = entries.reduce((s, e) => s + e.rejectionKg, 0);
  const scrapPct = input > 0 ? r2((scrap / input) * 100) : null;
  const rejPct = input > 0 ? r2((rej / input) * 100) : null;
  const allowScrap = allowed.scrapPct ?? d29ThresholdPct;
  const allowRej = allowed.rejectionPct;
  const scrapOver = scrapPct !== null && allowScrap !== null && scrapPct > allowScrap;
  const rejOver = rejPct !== null && allowRej !== null && rejPct > allowRej;
  const flags: string[] = [];
  if (!entries.length) flags.push('No scrap / rejection booked');
  if (allowed.scrapPct === null) flags.push(d29ThresholdPct === null ? 'Allowed scrap % not set' : `Allowed scrap % not set – D29 ${d29ThresholdPct} % used`);
  if (allowed.rejectionPct === null) flags.push('Allowed rejection % not set');
  if (scrapOver) flags.push(`Scrap ${scrapPct} % > allowed ${allowScrap} %`);
  if (rejOver) flags.push(`Rejection ${rejPct} % > allowed ${allowRej} %`);
  return {
    inputKg: r3(input),
    scrapKg: r3(scrap),
    rejectionKg: r3(rej),
    scrapPct,
    rejectionPct: rejPct,
    allowedScrapPct: allowScrap,
    allowedRejectionPct: allowRej,
    scrapOver,
    rejectionOver: rejOver,
    reworkCount: reworks.length,
    reworkKg: r3(reworks.reduce((s, r) => s + (r.kg ?? 0), 0)),
    flags,
  };
}
