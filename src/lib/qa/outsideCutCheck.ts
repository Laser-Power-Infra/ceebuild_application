// Receipt check of pieces cut outside (Puja 08-12-2026 brief PART F: "Job-work / outside-cut material received back
// (Fabrication job work IN or inward marked 'cut pieces') can pass hold point 4.1 by a simple receipt check (mark, pcs,
// kg, dimension check) and become eligible for galvanising OUT"; backlog 3.10). Pure (tests/outsideCutCheck.test.ts).
//
// The sample comes from the QAP check line for cut length (qa_check_lines CUT_LEN: sampling rule + tolerance), never a
// constant; the kg is compared with the BOM standard within Costing Master BOM_CHECK RECEIPT_WT_PCT (a flag, not a
// refusal). A check that is not OK is kept as a record and releases nothing.

export interface CutCheckLine {
  sampling: string;
  sampleN: number | null;
  sampleM: number | null;
  tolMinus: number | null;
  tolPlus: number | null;
}

/** Pieces to measure for a receipt of `pcs` pieces (QAP check line rule; no rule = 1 piece). */
export function receiptSample(pcs: number, line: CutCheckLine | null): number {
  if (!(pcs > 0)) return 0;
  if (!line) return 1;
  const n = Math.max(1, line.sampleN ?? 1);
  switch (line.sampling) {
    case 'ALL':
      return pcs;
    case 'PER_LOT':
    case 'PER_HEAT':
      return Math.min(n, pcs);
    case 'N_PER_M':
      return Math.min(pcs, Math.ceil(pcs / Math.max(1, line.sampleM ?? 1)) * n);
    default:
      return 1;
  }
}

export interface OutsideCutCheckIn {
  markNo: string;
  pcs: number;
  kg: number;
  samplePcs: number;
  dimensionOk: boolean;
  /** Smallest / largest length deviation found on the sample (mm, − = short); optional. */
  minDevMm?: number | null;
  maxDevMm?: number | null;
  /** QAP check line for cut length (null = none active). */
  line: CutCheckLine | null;
  /** Pieces of the mark still open on the BOM for galvanising (BOM − sent − already checked, not sent); null = unknown. */
  bomOpen: number | null;
  /** Standard kg of one piece (BOM) and the weight tolerance %; null = no comparison. */
  unitWtKg?: number | null;
  wtTolPct?: number | null;
}

export interface OutsideCutCheckOut {
  /** Refused – nothing is saved. */
  problems: string[];
  /** Saved as a check that is NOT passed (no 4.1 release, not ready for galvanising). */
  fails: string[];
  /** Shown with the check, never a refusal. */
  flags: string[];
  pass: boolean;
  requiredSample: number;
  stdKg: number | null;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function checkOutsideCut(i: OutsideCutCheckIn): OutsideCutCheckOut {
  const problems: string[] = [];
  const fails: string[] = [];
  const flags: string[] = [];
  const pcs = Number(i.pcs);
  const requiredSample = Number.isInteger(pcs) && pcs > 0 ? receiptSample(pcs, i.line) : 0;
  if (!String(i.markNo ?? '').trim()) problems.push('Give the mark no.');
  if (!Number.isInteger(pcs) || pcs <= 0) problems.push('Pieces received must be a whole number above 0.');
  if (!(Number(i.kg) > 0)) problems.push('Give the weight received (kg).');
  const sample = Number(i.samplePcs);
  if (!Number.isInteger(sample) || sample <= 0) problems.push('Give the pieces measured (sample).');
  else if (Number.isInteger(pcs) && pcs > 0 && sample > pcs) problems.push(`Pieces measured cannot be more than the ${pcs} received.`);
  else if (sample < requiredSample) problems.push(`Sample as per the QAP: measure at least ${requiredSample} pc(s) of ${pcs}${i.line ? ' (QA check line "Cut length vs drawing")' : ''}.`);
  if (i.bomOpen != null && Number.isInteger(pcs) && pcs > i.bomOpen)
    problems.push(i.bomOpen <= 0 ? `BOM balance 0 – no piece of mark ${i.markNo} is left open on the BOM.` : `Only ${i.bomOpen} pc(s) of mark ${i.markNo} are open on the BOM.`);
  if (!i.dimensionOk) fails.push('Dimension check not OK – the pieces stay out of galvanising (raise an NCR / send back).');
  const tm = i.line?.tolMinus;
  const tp = i.line?.tolPlus;
  if (i.minDevMm != null && Number.isFinite(i.minDevMm) && tm != null && i.minDevMm < -tm) fails.push(`Length ${i.minDevMm} mm short – outside the QAP tolerance −${tm} mm.`);
  if (i.maxDevMm != null && Number.isFinite(i.maxDevMm) && tp != null && i.maxDevMm > tp) fails.push(`Length +${i.maxDevMm} mm long – outside the QAP tolerance +${tp} mm.`);
  const stdKg = i.unitWtKg && Number.isInteger(pcs) && pcs > 0 ? r3(i.unitWtKg * pcs) : null;
  if (stdKg && Number(i.kg) > 0 && i.wtTolPct != null) {
    const d = ((Number(i.kg) - stdKg) / stdKg) * 100;
    if (Math.abs(d) > i.wtTolPct) flags.push(`Weight ${i.kg} kg is ${d > 0 ? '+' : ''}${r1(d)} % from the BOM standard ${stdKg} kg (limit ${i.wtTolPct} %).`);
  }
  return { problems, fails, flags, pass: !problems.length && !fails.length, requiredSample, stdKg };
}
