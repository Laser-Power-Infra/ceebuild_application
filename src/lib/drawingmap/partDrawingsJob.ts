// PART_DRAWINGS_1012 (Puja 10-12-2026: "Part drawings … against all orders where raw material has been ordered or is
// available in stock") – pure rules of the Maintenance job (src/modules/maintenance/server/jobPartDrawings1012.ts).
//  - scope: live orders with RM ordered (ISSUED indent line / PO on an indent line), RM received and allocated to them
//    (rm_lot_allocations) or stock reserved / allocated to them (stock_allocations, rm_store_stock reservations);
//  - per mark: has a part drawing / generate / cannot generate (what is missing – never drawn with guesses) / waits for
//    the assembly drawing (the app's part-drawing gate, partDrawingGate) / bought-out;
//  - item-wise assembly drawings (AD) only where views are tagged on the client's approved sheets;
//  - one "Validate part drawings of <PO>: N marks" task per order, never a second open one.
// Tests: tests/partDrawingsJob.test.ts.
import { BOUGHT_OUT_PREFIXES, EXCLUDE, prefixOfMark } from '@/lib/assembly/core';
import { fabOverrideOf } from '@/lib/bom/fabOverride';
import { standardHoles } from '@/lib/fabdrawing/featureBasis';
import { buildPartModels, type DrawingContext } from '@/lib/fabdrawing/partAssembly';
import { featureOps, type PartFeature } from '@/lib/drawingmap/partLayout';
import { validationConfirmLabel, type ValidationConfirm } from '@/lib/drawingmap/toConfirm';

export const PART_DRG_JOB = 'PART_DRAWINGS_1012';
/** admin_tasks.source of the "Validate part drawings of <PO>" to-do (My tasks › To do, Factory). */
export const PART_DRG_TASK_SOURCE = 'PART_DRAWING_VALIDATE';

// ------------------------------------------------------------------ scope

/** What ties an order to raw material (all optional; 0 / empty = not there). */
export interface ScopeFacts {
  /** Lines of ISSUED indents (not DRAFT / LEGACY / CANCELLED) and their indent nos. */
  issuedLines?: number;
  issuedIndents?: string | null;
  /** Indent lines (indent not LEGACY / CANCELLED) with a PO placed: PO ref, or ordered to a supplier / local purchase. */
  poLines?: number;
  poRefs?: string | null;
  /** Received lots allocated to the order (rm_lot_allocations, active, lot not rejected). */
  lotBars?: number;
  lotKg?: number;
  /** stock_allocations PENDING / APPROVED (free bars, offcuts, cut pieces). */
  stockAllocs?: number;
  stockPcs?: number;
  stockKinds?: string | null;
  /** rm_store_stock bars reserved for an indent of the order. */
  storeBars?: number;
  storeIndents?: string | null;
}

const n0 = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why the order is in scope, one text per reason ([] = not in scope). */
export function scopeReasons(f: ScopeFacts): string[] {
  const out: string[] = [];
  if (n0(f.issuedLines) > 0) out.push(`RM ordered – issued indent ${f.issuedIndents || '–'} (${plural(n0(f.issuedLines), 'line')})`);
  if (n0(f.poLines) > 0) out.push(`RM ordered – PO ${f.poRefs ? f.poRefs : '(no ref typed)'} on ${plural(n0(f.poLines), 'indent line')}`);
  if (n0(f.lotBars) > 0 || n0(f.lotKg) > 0) out.push(`RM received – ${plural(n0(f.lotBars), 'bar')} / ${Math.round(n0(f.lotKg)).toLocaleString('en-IN')} kg of received lots allocated`);
  if (n0(f.stockAllocs) > 0) out.push(`Stock allocated – ${plural(n0(f.stockPcs), 'pc')} (${plural(n0(f.stockAllocs), 'allocation')}${f.stockKinds ? `: ${f.stockKinds}` : ''}, pending / approved)`);
  if (n0(f.storeBars) > 0) out.push(`Store bars reserved – ${plural(n0(f.storeBars), 'bar')} (indent ${f.storeIndents || '–'})`);
  return out;
}

/** Scope group of a reason (report columns): RM ordered / RM received / Stock. */
export function scopeGroups(f: ScopeFacts): { ordered: boolean; received: boolean; stock: boolean } {
  return {
    ordered: n0(f.issuedLines) > 0 || n0(f.poLines) > 0,
    received: n0(f.lotBars) > 0 || n0(f.lotKg) > 0,
    stock: n0(f.stockAllocs) > 0 || n0(f.storeBars) > 0,
  };
}

/** Input box: "po=A|B" (PO nos., any spelling) and "standardHoles=true". */
export function parsePartDrgInput(input: Record<string, unknown> | null | undefined): { pos: string[]; standardHoles: boolean } {
  const raw = input?.po ?? input?.pos ?? input?.PO ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|'))
    .map((s) => s.trim())
    .filter(Boolean);
  const sh = input?.standardHoles ?? input?.standardholes;
  return { pos, standardHoles: sh === true || /^(true|yes|1)$/i.test(String(sh ?? '')) };
}

// ------------------------------------------------------------------ per mark

/** Bought-out / junction-box / fastener line (same test as the assembly drawings): no part drawing. */
export function isBoughtOutLine(p: { markNo: string | null; section: string | null; totalWtKg: number | null; category?: string | null; fabOverride?: unknown }): boolean {
  // Rule 228: the Bought-out <-> Fabricated switch on the BOM row (raw.fabOverride value, or the raw JSON itself) wins.
  const o = fabOverrideOf(p.fabOverride);
  if (o) return o === 'BOUGHT_OUT';
  const pre = prefixOfMark(p.markNo);
  return (pre !== null && (BOUGHT_OUT_PREFIXES as readonly string[]).includes(pre)) || /BOUGHT|FASTENER|NUT|BOLT/i.test(String(p.category ?? '')) || (!p.section && !p.totalWtKg);
}

const CTX: DrawingContext = { company: '', poNumber: '', client: null, projectRef: null, state: null, parent: { drawingNo: null, revision: null, approvalRef: null }, finish: '', date: '', preparedBy: '' };

/**
 * True when the part drawing generator would have to draw the standard IS end holes for this mark (a bolted part per
 * the drawing standards, holes not captured): the same model the generator builds (member = BOM description, item =
 * item label, operations incl. the slot / notch / weld features) checked with standardHoles.
 */
export function wouldAssumeHoles(l: { mark: string; member: string | null; item: string | null; section: string; lengthMm: number }, features: PartFeature[] = []): boolean {
  const [model] = buildPartModels(
    {
      template: 'AI_TAKEOFF',
      sets: 1,
      wtPerSetKg: 0,
      totalWtKg: 0,
      openPoints: [],
      lines: [{ mark: l.mark, member: l.member ?? l.mark, item: l.item ?? '', section: l.section, kgPerM: null, lengthMm: l.lengthMm, qtyPerSet: 1, unitWtKg: null, wtPerSetKg: null, totalQty: 1, totalWtKg: null, category: 'STRUCTURE', group: '', basis: '', confidence: 1, flags: [] }],
    },
    'X',
    () => ({ drawingNo: 'X', rev: 0, status: 'DRAFT' }),
    CTX,
  );
  if (!model) return false;
  const operations = features.length ? [...model.operations, ...featureOps(features)] : model.operations;
  return standardHoles({ ...model, holes: null, operations }) !== null;
}

export type MarkAction = 'HAS' | 'GENERATE' | 'CANNOT' | 'WAIT' | 'BOUGHT_OUT' | 'PER_MARK';

export interface MarkFacts {
  mark: string;
  /** The BOM line has no mark no. (the mapping shows it as "ROW n"): a part drawing could not be linked to it. */
  markMissing?: boolean;
  section: string | null;
  lengthMm: number | null;
  member: string | null;
  item: string | null;
  boughtOut: boolean;
  /**
   * The mark's own part drawing exists (a per-mark sheet: page of its own / one part / one mark, or a generated part
   * drawing). A combined / multi-mark drawing does NOT count (rule 216) – see combinedOnly.
   */
  hasPartDrawing: boolean;
  /** Only a combined / multi-mark drawing lists the mark (rule 216): its per-mark sheet is made by perMarkSheetsForOrder. */
  combinedOnly?: boolean;
  /** Holes of the mark captured (validated drawing data / drawing features; [] = captured, none). */
  holesCaptured: boolean;
  features?: PartFeature[];
  /** Assembly-drawing gate reason (gateReason), null = not held. */
  gate: string | null;
}

/**
 * What the job does with a mark. Never invents: section / cut length missing, or a bolted part whose holes are not
 * captured (the generator would print the standard IS end holes) = "cannot generate – <what is missing>", unless
 * opts.standardHoles (Puja's 08-12-2026 rule: standard holes printed FOR APPROVAL) is chosen in the job's box.
 */
export function markAction(f: MarkFacts, opts: { standardHoles?: boolean } = {}): { action: MarkAction; reason: string } {
  if (f.boughtOut) return { action: 'BOUGHT_OUT', reason: 'Bought-out / fastener – no part drawing' };
  if (f.hasPartDrawing) return { action: 'HAS', reason: 'Part drawing on file' };
  // Rule 216 (Puja 10-12-2026): a combined drawing is a reference only – the mark gets its per-mark sheet (validated data
  // carried over when identical; holes never assumed), decided per mark by src/lib/drawingmap/perMarkSheets.ts.
  if (f.combinedOnly) return { action: 'PER_MARK', reason: 'only a combined drawing (reference) – per-mark sheet to make' };
  const missing: string[] = [];
  if (f.markMissing) missing.push('mark no. missing on the BOM line');
  const section = String(f.section ?? '').trim();
  const L = f.lengthMm != null && f.lengthMm > 0 ? f.lengthMm : null;
  if (!section) missing.push('section missing on the BOM line');
  if (!L) missing.push('cut length missing on the BOM line');
  if (section && L && !f.holesCaptured && !opts.standardHoles && wouldAssumeHoles({ mark: f.mark, member: f.member, item: f.item, section, lengthMm: L }, f.features ?? []))
    missing.push('hole pattern not captured (bolted part – only standard IS end holes could be drawn): capture the holes from the approved drawing');
  // Puja 13-12-2026: no plain bar for a fabricated mark – features (holes / bends / welds, or "none" recorded) must be
  // captured first, else "On hold – drawing details not captured".
  else if (section && L && !f.holesCaptured && !opts.standardHoles && !(f.features ?? []).length)
    missing.push('On hold – drawing details not captured (holes / bends / welds): capture them from the approved drawing / part drawing');
  if (missing.length) return { action: 'CANNOT', reason: `cannot generate – ${missing.join('; ')}${f.gate ? `; also ${f.gate}` : ''}` };
  if (f.gate) return { action: 'WAIT', reason: f.gate };
  return { action: 'GENERATE', reason: 'Part drawing to generate' };
}

// ------------------------------------------------------------------ assembly drawings

/**
 * Item-wise assembly drawings (AD) of an order: the prefixes the app would draw (tagged views + BOM line prefixes, not
 * EXCLUDE / bought-out BO / JB). generate = no current AD and views tagged on the approved sheets; noViews = no current
 * AD and no view tagged (never generated – an AD without the client's views would only be a guess); full = the order
 * has no AD yet and every prefix has views, so the whole set incl. the AD-00 index is made in one go.
 */
export function adPlan(i: { tagged: string[]; piecePrefixes: (string | null)[]; currentAds: string[] }): { generate: string[]; noViews: string[]; have: string[]; full: boolean } {
  const skip = new Set<string>([EXCLUDE, ...BOUGHT_OUT_PREFIXES]);
  const clean = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x && !skip.has(x)))];
  const tagged = new Set(clean(i.tagged));
  const cur = new Set(clean(i.currentAds));
  const all = clean([...tagged, ...i.piecePrefixes]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const have = all.filter((p) => cur.has(p));
  const generate = all.filter((p) => !cur.has(p) && tagged.has(p));
  const noViews = all.filter((p) => !cur.has(p) && !tagged.has(p));
  return { generate, noViews, have, full: cur.size === 0 && noViews.length === 0 && generate.length > 0 };
}

/**
 * Part-drawing gate of one BOM line (mirrors partDrawingGate, Puja 01-12-2026): with assembly drawings on the order,
 * a part drawing is made only when the line's AD is approved by the client and the line is not on a supply hold.
 * null = free. `ads` = current ADs by prefix (index AD-00 left out).
 */
export function gateReason(p: { prefix: string | null; supplyHold: boolean }, ads: Map<string, { drawingNo: string; approved: boolean }>): string | null {
  if (!ads.size) return null;
  const ad = p.prefix ? ads.get(p.prefix) : undefined;
  if (!ad) return `waits – no assembly drawing for ${p.prefix ? `assembly ${p.prefix}` : 'this line (no assembly prefix)'} (the order has assembly drawings)`;
  if (!ad.approved) return `waits – assembly drawing ${ad.drawingNo} not yet approved by the client`;
  if (p.supplyHold) return 'waits – on supply hold (DISCLAIMER) until the client confirms in writing';
  return null;
}

// ------------------------------------------------------------------ labels

export interface ValidationRow {
  drawingRef: string;
  status: string;
  by?: string | null;
  at?: string | null;
}

/** Factory validation of the mark's CURRENT part drawing (drawing_validations, newest first). */
export function validationLabel(currentRef: string | null, vals: ValidationRow[]): { validated: boolean; text: string } {
  if (!currentRef) return { validated: false, text: '–' };
  const v = vals.find((x) => x.drawingRef === currentRef);
  if (!v) return { validated: false, text: vals.some((x) => x.status === 'VALIDATED') ? 'Not validated (an older drawing was validated)' : 'Not validated' };
  switch (v.status) {
    case 'VALIDATED':
      return { validated: true, text: `Validated${v.by ? ` – ${v.by}` : ''}${v.at ? ` ${v.at.slice(0, 10)}` : ''}` };
    case 'CHANGE_REQUESTED':
      return { validated: false, text: 'Change requested' };
    case 'CLARIFICATION_AWAITED':
      return { validated: false, text: 'Clarification awaited (client)' };
    default:
      return { validated: false, text: 'Pending validation' };
  }
}

/**
 * Approved drawing link of a mark (Approved Drawing Library row / sheet / approval letter). Rule 210 (same as
 * APPROVED_DRG_1012 and the part drawing screens): a client file whose drawing no. is not clear (`x.toConfirm` = the
 * mark's approved sheet is such a file) is "to confirm" – not approved – unless the mark's current part drawing was
 * validated against it (`x.confirmed`, grandfather fix 10-12-2026).
 */
export function approvedLabel(
  no: string | null,
  ref: { state: string; drawingNo?: string | null; revision?: string | null; letterNo?: string | null; letterDate?: string | null; via?: string | null } | null | undefined,
  x: { confirmed?: ValidationConfirm | null; toConfirm?: { fileName: string; why: string } | null } = {},
): { ok: boolean; text: string } {
  if (x.toConfirm) {
    if (x.confirmed) return { ok: true, text: validationConfirmLabel(x.confirmed) };
    return { ok: false, text: `Approved drawing (to confirm) – ${x.toConfirm.fileName} (${x.toConfirm.why}; Confirm drawing no. / rev, or validate the part drawing against it)` };
  }
  const approved = ref?.state === 'AVAILABLE' || (ref?.state === 'AWAITING_FILE' && !!(ref.letterNo || ref.letterDate));
  if (!approved && x.confirmed) return { ok: true, text: validationConfirmLabel(x.confirmed) };
  if (!no) return { ok: false, text: 'No approved drawing no. on the BOM line' };
  if (ref?.state === 'AVAILABLE') return { ok: true, text: `${ref.drawingNo ?? no}${ref.revision ? ` Rev ${ref.revision}` : ''} – sheet linked${ref.via ? ` (via ${ref.via})` : ''}` };
  if (ref?.state === 'AWAITING_FILE' && (ref.letterNo || ref.letterDate))
    return { ok: true, text: `${ref.drawingNo ?? no} – approved by letter ${[ref.letterNo, ref.letterDate].filter(Boolean).join(' dt ')}, sheet not uploaded (upload)` };
  return { ok: false, text: `${no} – approved drawing not available (${ref?.state === 'AWAITING_FILE' ? 'in the library, no sheet / letter' : 'not in the Approved Drawing Library'})` };
}

// ------------------------------------------------------------------ task

/** One "Validate part drawings of <PO>: N marks" task per order; none when nothing waits or one is already open. */
export function taskPlan(i: { po: string; toValidate: number; openTaskId: number | null }): { create: boolean; title: string; why: string } {
  const title = `Validate part drawings of ${i.po}: ${plural(i.toValidate, 'mark')}`.slice(0, 200);
  if (i.toValidate <= 0) return { create: false, title, why: 'Nothing to validate' };
  if (i.openTaskId) return { create: false, title, why: `Already open – task #${i.openTaskId}` };
  return { create: true, title, why: 'Task for Satya' };
}
