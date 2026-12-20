// Part drawing double check (Puja 21-12-2026 "double validation do apps k through, revalidation mjhse krwane ki
// jrurat ni hogi"): a part drawing made from the client's approved drawing is checked against that approved sheet
// by TWO independent readers (Gemini and Claude). Each reader only reads the approved sheet; the pass / fail is
// decided here by rules – every hole / slot position and every bend size of our part drawing must match what BOTH
// readers found, within the tolerance (Costing Master BOM_CHECK LENGTH_TOL_MM). Both agree = "Validated – auto
// (double check)"; any difference or a reader that could not read = pending Puja, with the differences listed.

/** What our part drawing says (sent with the upload; positions in mm from end A along the length). */
export interface PartFeatures {
  /** How the item is named on the approved sheet, e.g. "17: CLAMP FOR BELTING ANGLE-B" (helps the readers find it). */
  itemHint: string;
  section: string;
  cutLength: number;
  /** Straight members: every hole and slot along the length. */
  holes?: { pos: number; kind: 'hole' | 'slot'; dia: number }[];
  /** Bent clamps: finished sizes. */
  bent?: { foot?: number | null; rise: number; top: number; holeCc: number; holeDia: number };
}

/** What one reader found on the approved sheet. */
export interface SheetReading {
  found: boolean;
  itemLabel: string | null;
  section: string | null;
  length: number | null;
  /** Hole / slot centres measured from one end, ascending (chain dimensions added up). */
  holePositions: number[];
  slotPositions: number[];
  holeDia: number | null;
  bent: { foot: number | null; rise: number | null; top: number | null; holeCc: number | null } | null;
  notes: string | null;
}

export const READING_SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean' },
    itemLabel: { type: 'string', nullable: true },
    section: { type: 'string', nullable: true },
    length: { type: 'number', nullable: true },
    holePositions: { type: 'array', items: { type: 'number' } },
    slotPositions: { type: 'array', items: { type: 'number' } },
    holeDia: { type: 'number', nullable: true },
    bent: {
      type: 'object',
      nullable: true,
      properties: { foot: { type: 'number', nullable: true }, rise: { type: 'number', nullable: true }, top: { type: 'number', nullable: true }, holeCc: { type: 'number', nullable: true } },
    },
    notes: { type: 'string', nullable: true },
  },
  required: ['found', 'holePositions', 'slotPositions'],
};

/** The question each reader gets. It never sees our part drawing values, so it cannot copy them. */
export function readingPrompt(f: PartFeatures): string {
  return [
    'This is a client-approved structural drawing (galvanised steel line material). Find ONE item on it:',
    `"${f.itemHint}" (section ${f.section}).`,
    'Read only what is printed on the drawing for that item. Do not guess.',
    f.bent
      ? 'It is a bent clamp: give bent.rise (clamp height), bent.top (inside width of the top), bent.foot (each foot length, end of flat to the bend, if printed: add the two foot dimensions, e.g. "30 30" = 60) and bent.holeCc (hole centre-to-centre on the elevation view). Give holeDia.'
      : 'It is a straight member: give every hole centre and every slot centre as positions in mm from the LEFT end of the elevation / plan view (add up chain dimensions, e.g. "30 | 50" = holes at 30 and 80). Holes go in holePositions, slotted holes (e.g. Ø18x36) in slotPositions. Include holes on every face. Give length and holeDia.',
    'found = false if the item is not on this drawing. notes = anything unclear.',
  ].join('\n');
}

export interface CheckDiff {
  what: string;
  ours: string;
  reader: 'A' | 'B' | 'C';
  found: string;
}
export interface CheckResult {
  result: 'PASS' | 'FAIL' | 'NO_READ';
  diffs: CheckDiff[];
  summary: string;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol + 1e-9;

/** Our positions match the reading's (either end of the member, same count) within tol. */
function positionsMatch(ours: number[], read: number[], length: number, tol: number): boolean {
  if (ours.length !== read.length) return false;
  const a = [...ours].sort((x, y) => x - y);
  const fwd = [...read].sort((x, y) => x - y);
  const rev = read.map((p) => length - p).sort((x, y) => x - y);
  const ok = (r: number[]) => a.every((p, i) => near(p, r[i], tol));
  return ok(fwd) || ok(rev);
}

const fmt = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b).join(', ') : 'none');

function checkOne(f: PartFeatures, r: SheetReading, who: 'A' | 'B', tol: number): CheckDiff[] {
  const d: CheckDiff[] = [];
  if (!r.found) return [{ what: 'item', ours: f.itemHint, reader: who, found: 'not found on the sheet' }];
  if (f.bent) {
    const b = r.bent;
    const pairs: [string, number | null | undefined, number | null | undefined][] = [
      ['height (rise)', f.bent.rise, b?.rise],
      ['top width', f.bent.top, b?.top],
      ['hole c/c after bending', f.bent.holeCc, b?.holeCc],
    ];
    // Foot is not compared (Puja 21-12-2026 run): readers add the two foot dimensions differently ("15 55" read as 55,
    // 70 or 140); rise, top and hole c/c fix the clamp and the foot follows from the BOM blank length.
    for (const [what, ours, got] of pairs) {
      if (ours == null) continue;
      if (got == null) d.push({ what, ours: String(ours), reader: who, found: 'not read' });
      else if (!near(ours, got, tol)) d.push({ what, ours: String(ours), reader: who, found: String(got) });
    }
    if (r.holeDia != null && !near(f.bent.holeDia, r.holeDia, 0.5)) d.push({ what: 'hole dia', ours: String(f.bent.holeDia), reader: who, found: String(r.holeDia) });
    return d;
  }
  const holes = (f.holes ?? []).filter((h) => h.kind === 'hole').map((h) => h.pos);
  const slots = (f.holes ?? []).filter((h) => h.kind === 'slot').map((h) => h.pos);
  const len = r.length ?? f.cutLength;
  if (!positionsMatch(holes, r.holePositions, len, tol)) d.push({ what: 'hole positions', ours: fmt(holes), reader: who, found: fmt(r.holePositions) });
  if (!positionsMatch(slots, r.slotPositions, len, tol)) d.push({ what: 'slot positions', ours: fmt(slots), reader: who, found: fmt(r.slotPositions) });
  return d;
}

/**
 * Rules only: PASS when both readings match our drawing; NO_READ when a reader is missing (AI down / item not
 * read) – never a pass; FAIL otherwise. Length is not compared (the cut length follows the client's BOM).
 */
export function compareReadings(f: PartFeatures, a: SheetReading | null, b: SheetReading | null, tolMm: number): CheckResult {
  if (!a || !b) return { result: 'NO_READ', diffs: [], summary: `Pending – ${!a && !b ? 'both readers' : !a ? 'reader A (Gemini)' : 'reader B (Claude)'} could not read the approved sheet` };
  const diffs = [...checkOne(f, a, 'A', tolMm), ...checkOne(f, b, 'B', tolMm)];
  if (!a.found || !b.found) return { result: 'NO_READ', diffs, summary: 'Pending – item not found on the approved sheet by a reader' };
  if (diffs.length) return { result: 'FAIL', diffs, summary: `Pending – ${diffs.length} difference(s) vs the approved drawing` };
  return { result: 'PASS', diffs, summary: 'Validated – auto (double check: both readers agree with the approved drawing)' };
}

/**
 * Tie-break (Puja 21-12-2026 "is scenario m fable se krwao"): when the two readers differ or one could not read,
 * a third, stronger reader (Claude Fable) reads the same sheet. Its reading alone is compared with our drawing:
 * match = PASS ("Fable tie-break"), else the mark stays pending for Puja with Fable's differences.
 */
export function tieBreak(f: PartFeatures, first: CheckResult, c: SheetReading | null, tolMm: number): CheckResult {
  if (first.result === 'PASS') return first;
  if (!c) return { ...first, summary: `${first.summary}; Fable tie-break could not read the sheet` };
  const r = compareReadings(f, c, c, tolMm);
  const diffs = r.diffs.filter((d) => d.reader === 'A').map((d) => ({ ...d, reader: 'C' as const }));
  if (r.result === 'PASS') return { result: 'PASS', diffs: first.diffs, summary: 'Validated – auto (Fable tie-break: the A / B readers differed, Fable agrees with our drawing)' };
  return { result: r.result === 'NO_READ' ? 'NO_READ' : 'FAIL', diffs: [...first.diffs, ...diffs], summary: `Pending – Fable tie-break also differs (${diffs.length} difference(s))` };
}
