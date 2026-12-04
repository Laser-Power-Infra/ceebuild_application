// Sample check with every stage entry (user 04-12-2026): the sampled piece's actual LENGTH is measured (never
// auto-filled); its WEIGHT is calculated (05-12: actual kg/m averaged at incoming × length – not weighed at the stage) and checked against the mark's cut length and standard piece weight; tolerances from the
// Costing Master (BOM_CHECK LEN_TOL_MM / WT_TOL_PCT), never constants. Out of tolerance or "Not OK" = NCR. Pure.

export interface SampleIn { lengthMm: number; weightKg: number | null; weightBasis?: string | null; stdLengthMm: number | null; stdWeightKg: number | null; lenTolMm: number | null; wtTolPct: number | null; userResult: 'OK' | 'FAIL'; other?: string | null }
export interface SampleOut { lenDevMm: number | null; wtDevPct: number | null; lenOk: boolean | null; wtOk: boolean | null; result: 'OK' | 'FAIL'; text: string }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function sampleCheck(s: SampleIn): SampleOut {
  const lenDevMm = s.stdLengthMm ? s.lengthMm - s.stdLengthMm : null;
  const wtDevPct = s.stdWeightKg && s.weightKg !== null ? r2(((s.weightKg - s.stdWeightKg) / s.stdWeightKg) * 100) : null;
  // No negative tolerance on any size (Puja): a short piece is never within tolerance.
  const lenOk = lenDevMm === null || s.lenTolMm === null ? null : lenDevMm >= 0 && lenDevMm <= s.lenTolMm;
  const wtOk = wtDevPct === null || s.wtTolPct === null ? null : Math.abs(wtDevPct) <= s.wtTolPct;
  const result: 'OK' | 'FAIL' = s.userResult === 'FAIL' || lenOk === false || wtOk === false ? 'FAIL' : 'OK';
  const sg = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const parts = [
    `L ${s.lengthMm} mm${s.stdLengthMm ? ` (std ${s.stdLengthMm}, ${sg(lenDevMm!)} mm${s.lenTolMm !== null ? `, tol 0/+${s.lenTolMm}` : ''})` : ''}${lenOk === false ? ' OUT' : ''}`,
    s.weightKg === null
      ? `W ${s.stdWeightKg !== null ? `${r2(s.stdWeightKg)} kg/pc` : '–'}${s.weightBasis ? ` (${s.weightBasis})` : ''}`
      : `W ${s.weightKg} kg${s.stdWeightKg ? ` (std ${r2(s.stdWeightKg)}, ${sg(wtDevPct!)} %${s.wtTolPct !== null ? `, tol ±${s.wtTolPct} %` : ''})` : ''}${wtOk === false ? ' OUT' : ''}`,
    s.other?.trim() ? s.other.trim() : null,
  ].filter(Boolean);
  return { lenDevMm, wtDevPct, lenOk, wtOk, result, text: `Sample check: ${parts.join(' · ')} – ${result === 'OK' ? 'OK' : 'NOT OK'}` };
}
