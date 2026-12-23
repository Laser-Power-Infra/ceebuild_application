// DRAWING_PACK_1112 (Puja 11-12-2026, rule 247): part drawings (full production-stage detailing) for every open
// order · mark and factory-stage (shop / welding) assembly drawings per order, in the layout of the LCC PO 42008150
// R1 / R2 sets (A4 landscape: title block, data box, views, HOLE SCHEDULE, PRODUCTION STAGES; shop assembly sheets
// with datum 0, parts table, weld notes, fit-up sequence, tick-sheet; one GA reference sheet per structure type).
// Pure: scope, revision, TO CONFIRM rules, stages, sub-assembly grouping, ADVANCE stamp and cross-order links. The
// PDF is drawn by packRender.ts; the maintenance job (src/modules/maintenance/server/jobDrawingPack1112.ts) loads the
// data and stores / maps the files. Nothing here guesses a value: a hole, tolerance, position or weld size that is
// not in the captured approved-drawing data is printed orange "TO CONFIRM" (or "default", for the 6 mm weld Puja
// named) and listed in the order's open points.

import { CLOSED_STATUSES } from '@/modules/orders/columns';
import { isPoAwaitedNo } from '@/lib/orders/poAwaited';
import { poNoKey } from '@/lib/orders/poNumber';
import { defaultRouting } from '@/lib/planning/machines';
import { featureLabel, type PartFeature } from '@/lib/drawingmap/partLayout';
import { notchOf, notchText, slotLengthMm } from '@/lib/drawingmap/notchShape';
import { isGalvanisedFinish, partStages, type StagePartInput } from './stageTable';
import { sectionGeom } from './standards';

export const DRAWING_PACK_JOB = 'DRAWING_PACK_1112';
export const DRAWING_PACK_KIND = 'DRAWING_PACK';
export const DRAWING_PACK_REQUEST = 'DRAWING_PACK';
export const ADVANCE_STAMP = 'ADVANCE – SUBJECT TO MC / RE-APPROVAL';
export const TO_CONFIRM = 'TO CONFIRM';
export const TOL_NOT_IN_DRAWING = 'tolerance not in drawing';
export const DEFAULT_WELD = '6 mm fillet all round';
export const DRAFT_STATUS = 'DRAFT';
export const REJECTED_STATUS = 'REJECTED';
export const DRAFT_LABEL = 'Draft – for approval';
export const RELEASED_LABEL = 'Released for production';
export const COMPANY = 'CEEBUILD COMPANY (P) LTD';
export const COMPANY_ADDRESS = 'Clipcon Complex, NH-6, Dhulagore, Sankrail, Howrah 711302';

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const normMark = (s: string | null | undefined) => up(s).replace(/\s+/g, '');
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

// ------------------------------------------------------------------ input

export interface PackInput {
  step: 0 | 3;
  /** PO nos. named in orders= (poNoKey); empty = every open order. */
  orders: string[];
  errors: string[];
}

/** Box of the job: step=0|3 (default 0 = report only) + optional orders=<PO>|<PO>. */
export function parsePackInput(input: Record<string, unknown> | null | undefined): PackInput {
  const errors: string[] = [];
  const s = input?.step ?? input?.STEP ?? 0;
  const step = Number(s) === 3 ? 3 : Number(s) === 0 ? 0 : null;
  if (step === null) errors.push(`step=${String(s)}: use step=0 (scope report) or step=3 (drawings)`);
  const raw = input?.orders ?? input?.order ?? input?.po ?? input?.pos ?? null;
  const orders = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|'))
    .map((x) => x.trim())
    .filter(Boolean);
  return { step: step ?? 0, orders, errors };
}

// ------------------------------------------------------------------ scope (STEP 0)

export interface PackOrderIn {
  id: number;
  poNumber: string;
  docketNo: string | null;
  client: string | null;
  /** Order status as on the Orders page (STATUS_SQL). */
  status: string;
  onHold: boolean;
  holdReason?: string | null;
  /** Manufacturing clearance: MC on file / found but to confirm / none; null = not readable. */
  mcState: 'MC' | 'TO_CONFIRM' | 'PENDING' | null;
  mcText?: string | null;
}

/** Orders Puja left out of this pack (11-12-2026): they have their own drawing sets. */
export const PACK_EXCLUDED: { orderId: number; label: string; match: (o: Pick<PackOrderIn, 'id' | 'poNumber' | 'client'>) => boolean }[] = [
  { orderId: 2, label: 'Lanarsy PO …/112 – own per-mark drawings (Lanarsy format, rule 216)', match: (o) => o.id === 2 || (/LANARSY/i.test(o.client ?? '') && /112\s*$/.test(o.poNumber.trim())) },
  { orderId: 5, label: 'LCC PO 42008150 – R2 drawings filed (LCC_R2_1112)', match: (o) => o.id === 5 || poNoKey(o.poNumber).includes('42008150') },
];

/** Fully dispatched / billed orders are not open for production drawings. */
export const PACK_NOT_OPEN: readonly string[] = [...CLOSED_STATUSES, 'Dispatched', 'Billed'];

export interface ScopeRow {
  orderId: number;
  po: string;
  docket: string | null;
  client: string | null;
  status: string;
  included: boolean;
  why: string;
  /** Advance / hold / MC notes of an included order. */
  notes: string[];
  advance: string | null;
}

/**
 * Open orders (not closed / fully dispatched / cancelled / superseded / supply history), including "PO awaited –
 * advance" orders and orders on hold / without MC; never the two orders Puja excluded. orders= names the orders to
 * run (any spelling); a named order is taken even when its status is closed, but never an excluded one.
 */
export function packScope(orders: PackOrderIn[], opts: { only?: string[] } = {}): ScopeRow[] {
  const want = new Set((opts.only ?? []).map(poNoKey).filter(Boolean));
  return orders.map((o) => {
    const base = { orderId: o.id, po: o.poNumber, docket: o.docketNo, client: o.client, status: o.status, notes: [] as string[], advance: null as string | null };
    const ex = PACK_EXCLUDED.find((e) => e.match(o));
    if (ex) return { ...base, included: false, why: `Excluded (Puja 11-12-2026): ${ex.label}` };
    const named = want.size > 0 && want.has(poNoKey(o.poNumber));
    if (want.size && !named) return { ...base, included: false, why: 'Not named in orders=' };
    if (!named && PACK_NOT_OPEN.includes(o.status)) return { ...base, included: false, why: `Not open (${o.status})` };
    const notes: string[] = [];
    if (isPoAwaitedNo(o.poNumber)) notes.push('PO awaited – advance');
    if (o.onHold) notes.push(`On hold${o.holdReason ? ` – ${o.holdReason}` : ''}`);
    if (o.mcState !== 'MC') notes.push(o.mcState === 'TO_CONFIRM' ? 'MC found – to confirm' : o.mcState === null ? 'MC status not readable' : 'No MC');
    return { ...base, included: true, why: named && PACK_NOT_OPEN.includes(o.status) ? `Named in orders= (status ${o.status})` : 'Open order', notes, advance: advanceStamp(o) };
  });
}

/** "ADVANCE – SUBJECT TO MC / RE-APPROVAL" on every sheet of an order without a PO or without a confirmed MC. */
export function advanceStamp(o: Pick<PackOrderIn, 'poNumber' | 'mcState'>): string | null {
  return isPoAwaitedNo(o.poNumber) || o.mcState !== 'MC' ? ADVANCE_STAMP : null;
}

// ------------------------------------------------------------------ revisions + numbers

/**
 * Next revision after every existing one (numeric revisions; a letter-only history = 1). No drawing yet = 0. The pack
 * takes one revision for the order: the PD / SA / GA packs and every per-mark page carry the same rN.
 */
export function nextPackRev(existing: (string | number | null | undefined)[]): number {
  const all = existing.map((x) => String(x ?? '').trim().replace(/^R(?=\d)/i, '')).filter(Boolean);
  if (!all.length) return 0;
  const nums = all.filter((x) => /^\d+$/.test(x)).map(Number);
  return nums.length ? Math.max(...nums) + 1 : 1;
}

export const packDocNo = (docket: string | null | undefined, kind: 'PD' | 'SA' | 'GA') => `CB/${(docket ?? 'NO-DOCKET').trim()}/${kind}`;
/** Same number as the app's part drawing of a mark (autoDrawings / LCC R2): CB/<docket>/PD/P-<mark>. */
export const packPartNo = (docket: string | null | undefined, mark: string) => `${packDocNo(docket, 'PD')}/P-${mark.replace(/\s+/g, '')}`;
export const packFileName = (docNo: string, rev: number, suffix = '') => `${docNo.replace(/[\\/]+/g, '_')}_r${rev}${suffix}.pdf`;

// ------------------------------------------------------------------ holes / features (never guessed)

export interface PackHole {
  diaMm: number | null;
  positionMm: number | null;
  gaugeMm?: number | null;
  face?: string | number | null;
  /** DRAWING (approved sheet) | REFERENCE (earlier approved drawing) | MANUAL (typed from the sheet) | STANDARD (rule value). */
  source?: string | null;
  note?: string | null;
  toConfirm?: boolean;
}

export interface HoleScheduleRow {
  feature: string;
  nos: string;
  dia: string;
  face: string;
  positions: string;
  source: string;
  toConfirm: boolean;
}

const SOURCE_TEXT: Record<string, string> = { DRAWING: 'approved drawing', REFERENCE: 'earlier approved drawing', MANUAL: 'entered from the sheet', STANDARD: 'standard rule value' };
const srcText = (s: string | null | undefined, note?: string | null) => `${SOURCE_TEXT[up(s) || 'DRAWING'] ?? (s || 'approved drawing')}${note ? ` (${note})` : ''}`;
/** A captured value that is not firm: flagged to confirm, a rule (STANDARD) value, or no size. */
const unsure = (h: { source?: string | null; toConfirm?: boolean }) => !!h.toConfirm || up(h.source) === 'STANDARD';
const faceText = (f: string | number | null | undefined) => (f === 1 || /\b(B|LEG\s*B|FLANGE|2)\b/i.test(String(f ?? '')) ? 'leg B / flange' : f == null || f === '' || f === 0 ? 'face A / web' : String(f));

/** Firm holes only (drawn on the view); rule values / flagged / sizeless holes stay in the schedule as TO CONFIRM. */
export function firmHoles<T extends PackHole>(holes: T[] | null): T[] | null {
  if (holes === null) return null;
  return holes.filter((h) => !unsure(h) && (h.diaMm ?? 0) > 0 && h.positionMm != null);
}
export const firmFeatures = (fs: PartFeature[]): PartFeature[] => fs.filter((f) => !unsure(f));

export interface HoleScheduleIn {
  /** null = not captured from the approved drawing; [] = captured, none. */
  holes: PackHole[] | null;
  features: PartFeature[];
  bends?: { positionMm: number; angleDeg: number }[] | null;
  approvedNo: string | null;
  /** "sheet 2" / "sheet 2, detail D1" of the approved drawing, when known. */
  sheetRef?: string | null;
}

/** HOLE SCHEDULE rows + the TO CONFIRM points behind them. Holes come only from captured data – never assumed. */
export function holeSchedule(i: HoleScheduleIn): { rows: HoleScheduleRow[]; toConfirm: string[] } {
  const rows: HoleScheduleRow[] = [];
  const tc: string[] = [];
  const ref = `${i.approvedNo ? `approved drawing ${i.approvedNo}` : 'the approved drawing'}${i.sheetRef ? ` ${i.sheetRef}` : ''}`;
  if (i.holes === null) {
    rows.push({ feature: 'Holes', nos: '?', dia: '?', face: '–', positions: `${TO_CONFIRM} – not captured from ${ref}; never assumed`, source: '–', toConfirm: true });
    tc.push(`Holes not captured from ${ref} – enter them (Drawing features) before cutting`);
  } else if (!i.holes.length) {
    rows.push({ feature: 'Holes', nos: '–', dia: '–', face: '–', positions: `none shown on ${ref}`, source: srcText('DRAWING'), toConfirm: false });
  } else {
    const groups = new Map<string, PackHole[]>();
    for (const h of i.holes) {
      const k = `${h.diaMm ?? '?'}|${faceText(h.face)}|${up(h.source)}|${unsure(h) || !(h.diaMm && h.diaMm > 0) ? 'U' : 'F'}|${h.note ?? ''}`;
      groups.set(k, [...(groups.get(k) ?? []), h]);
    }
    for (const [k, hs] of groups) {
      const h0 = hs[0];
      const bad = k.split('|')[3] === 'U';
      const pos = hs.map((h) => h.positionMm).filter((p): p is number => p != null).sort((a, b) => a - b);
      const gauges = [...new Set(hs.map((h) => h.gaugeMm).filter((g): g is number => g != null && g > 0).map(r1))];
      rows.push({
        feature: 'Hole',
        nos: String(hs.length),
        dia: h0.diaMm && h0.diaMm > 0 ? `Ø${r1(h0.diaMm)}` : '?',
        face: faceText(h0.face),
        positions: `${pos.length ? `@ ${pos.map(r1).join(', ')} from end A` : 'position not given'}${gauges.length ? `, gauge ${gauges.join(' / ')}` : ''}${bad ? ` – ${TO_CONFIRM}` : ''}`,
        source: srcText(h0.source, h0.note),
        toConfirm: bad || pos.length < hs.length,
      });
      if (bad) tc.push(`${hs.length} hole(s)${h0.diaMm ? ` Ø${r1(h0.diaMm)}` : ' (dia missing)'}${up(h0.source) === 'STANDARD' ? ' are a standard rule value, not from the drawing' : ' flagged to confirm'} – confirm from ${ref}`);
      else if (pos.length < hs.length) tc.push(`${hs.length - pos.length} hole(s) Ø${r1(h0.diaMm ?? 0)} without a position – confirm from ${ref}`);
    }
  }
  for (const f of i.features) {
    const bad = unsure(f);
    rows.push({
      feature: f.kind === 'SLOT' ? 'Slot' : f.kind === 'NOTCH' ? 'Notch / cope' : f.kind === 'FISHTAIL' ? 'Fish-tail end' : 'Weld',
      nos: '1',
      dia: f.kind === 'WELD' ? (f.sizeMm ? `${r1(f.sizeMm)} mm` : '?') : f.kind === 'NOTCH' ? notchText(notchOf(f, null)).replace(/^[A-Z ]*(NOTCH|CUT)[ –]*/, '') : f.sizeMm ? `${r1(f.sizeMm)}${slotLengthMm(f) ? ` × ${r1(slotLengthMm(f)!)}` : ''}` : '?',
      face: faceText(f.face),
      positions: `${f.positionMm != null ? `@ ${r1(f.positionMm)} from end A` : f.kind === 'WELD' ? 'along the joint' : 'position not given'}${bad ? ` – ${TO_CONFIRM}` : ''}`,
      source: srcText(f.source, f.note),
      toConfirm: bad,
    });
    if (bad) tc.push(`${featureLabel(f)} – confirm from ${ref}`);
  }
  for (const b of i.bends ?? []) rows.push({ feature: 'Bend', nos: '1', dia: `${r1(b.angleDeg)}°`, face: '–', positions: `@ ${r1(b.positionMm)} from end A`, source: srcText('DRAWING'), toConfirm: false });
  return { rows, toConfirm: tc };
}

// ------------------------------------------------------------------ cut length / tolerance

/** Cut length with its tolerance only from the approved drawing; else nominal + "tolerance not in drawing". */
export function cutLengthText(lengthMm: number | null, toleranceFromDrawing: string | null | undefined): { text: string; check: string; toConfirm: string | null } {
  if (!lengthMm || lengthMm <= 0) return { text: `Cut length ${TO_CONFIRM}`, check: `Cut length ${TO_CONFIRM}`, toConfirm: 'Cut length missing on the BOM line' };
  const tol = String(toleranceFromDrawing ?? '').trim();
  if (tol) return { text: `${fmt(lengthMm)} mm ${tol} (approved drawing)`, check: `Cut length ${fmt(lengthMm)} ${tol} (approved drawing); first piece by QC`, toConfirm: null };
  return { text: `${fmt(lengthMm)} mm nominal – ${TOL_NOT_IN_DRAWING}`, check: `Cut length ${fmt(lengthMm)} mm nominal – ${TOL_NOT_IN_DRAWING}; first piece by QC`, toConfirm: null };
}

// ------------------------------------------------------------------ weight check

export interface WeightCheck {
  bomKg: number | null;
  calcKg: number | null;
  diffPct: number | null;
  /** null = cannot be checked (kg/m, length, qty or tolerance missing). */
  ok: boolean | null;
  text: string;
}

/** BOM total weight vs section master kg/m × cut length × qty, within the Costing Master tolerance (never a constant). */
export function weightCheck(p: { lengthMm: number | null; totalQty: number | null; totalWtKg: number | null }, kgPerM: number | null, tolPct: number | null): WeightCheck {
  const bomKg = p.totalWtKg ?? null;
  if (!kgPerM || !p.lengthMm || !p.totalQty) return { bomKg, calcKg: null, diffPct: null, ok: null, text: !kgPerM ? 'section kg/m not in the section master' : 'length / qty missing' };
  const calcKg = r3((kgPerM * p.lengthMm * p.totalQty) / 1000);
  if (bomKg === null || calcKg <= 0) return { bomKg, calcKg, diffPct: null, ok: null, text: 'BOM weight missing' };
  const diffPct = r2(((bomKg - calcKg) / calcKg) * 100);
  if (tolPct === null) return { bomKg, calcKg, diffPct, ok: null, text: `${diffPct > 0 ? '+' : ''}${diffPct} % (tolerance not set – Costing Master BOM_CHECK)` };
  const ok = Math.abs(diffPct) <= tolPct;
  return { bomKg, calcKg, diffPct, ok, text: ok ? `OK (${diffPct > 0 ? '+' : ''}${diffPct} %)` : `BOM ${fmt(bomKg)} kg vs calc ${fmt(calcKg)} kg (${diffPct > 0 ? '+' : ''}${diffPct} %, limit ±${tolPct} %)` };
}

// ------------------------------------------------------------------ finish / material

/** Finish of the mark: galvanised / painted from the item BOM, else the order's galvanising spec; never defaulted. */
export function packFinish(i: { galvanised?: boolean | null; painted?: boolean | null; itemGalvSpec?: string | null; orderGalvSpec?: string | null }): { text: string; galvanised: boolean; toConfirm: string | null } {
  if (i.galvanised) return { text: `HDG as QAP${i.itemGalvSpec || i.orderGalvSpec ? ` (${i.itemGalvSpec || i.orderGalvSpec})` : ''}`, galvanised: true, toConfirm: null };
  if (i.painted) return { text: 'Painted as approved drawing / QAP', galvanised: false, toConfirm: null };
  const spec = String(i.orderGalvSpec ?? '').trim();
  if (spec && isGalvanisedFinish(spec)) return { text: `HDG as QAP (${spec})`, galvanised: true, toConfirm: null };
  if (spec) return { text: spec, galvanised: false, toConfirm: null };
  return { text: `Finish ${TO_CONFIRM} (not on the order / item)`, galvanised: false, toConfirm: 'Finish not stated on the order / item BOM – confirm (never defaulted to galvanised)' };
}

// ------------------------------------------------------------------ production stages

export type PackStageKey = 'RM' | 'CUT' | 'HOLES' | 'NOTCH' | 'BEND' | 'WELD' | 'ANNEAL' | 'THREAD' | 'DEBURR' | 'STAMP' | 'PAINT' | 'STAGE_QC' | 'GALV' | 'POST_GALV' | 'BUNDLE';

export interface PackStageRow {
  no: number;
  key: PackStageKey;
  stage: string;
  machine: string;
  instruction: string;
  check: string;
  /** Shown by a numbered balloon on the 3D finished-part view. */
  onView: boolean;
  /** Something to confirm on this stage (orange). */
  warn: boolean;
}

export interface MachineRef {
  code: string;
  name: string;
  /** CROPPING | SHEARING | PUNCHING | DRILLING | NOTCHING | BENDING | WELDING | NUMBERING | THREADING | ANNEALING | OTHER */
  operation: string;
  working: boolean;
}

export interface PackStageInput extends StagePartInput {
  /** Welded to a parent in a shop sub-assembly (or a parent carrying welded attachments). */
  welded?: boolean;
  parentMark?: string | null;
  /** Weld note for the part (size from the approved drawing, else the default, flagged). */
  weldText?: string | null;
  /** Shop assembly sheet the part is welded on. */
  saRef?: string | null;
  sectionKey?: string | null;
  cutCheck: string;
  cards?: string[] | null;
  /** Holes / features TO CONFIRM on this part. */
  holesToConfirm?: boolean;
  painted?: boolean;
  finishText?: string | null;
}

export interface MachineCtx {
  machines: MachineRef[];
  /** "SECTIONKEY|OPERATION" -> machine code (section_machine_map). */
  sectionMachines?: Map<string, string>;
}

const OP_LABEL: Record<string, string> = { CROPPING: 'cropping', SHEARING: 'shearing', PUNCHING: 'punching', DRILLING: 'drilling', NOTCHING: 'notching', BENDING: 'bending', WELDING: 'welding', NUMBERING: 'marking / numbering', THREADING: 'threading', ANNEALING: 'annealing' };

/** Machine(s) of an operation: the section's mapped machine, else every working machine of the operation in the master. */
export function machineFor(op: string, m: MachineCtx, sectionKey?: string | null): string {
  const mapped = sectionKey ? m.sectionMachines?.get(`${up(sectionKey)}|${op}`) : undefined;
  if (mapped) return mapped;
  const list = m.machines.filter((x) => up(x.operation) === op && x.working).map((x) => x.code);
  return list.length ? [...new Set(list)].join(' / ') : `${TO_CONFIRM} – no ${OP_LABEL[op] ?? op.toLowerCase()} machine in the master`;
}

/**
 * Production stages of one part, in shop order: RM issue & identification → cutting → holing → notching → bending →
 * fit-up / welding to parent → (annealing / threading outside) → deburring → stamping → stage inspection → HDG (job
 * work) → post-galvanising inspection → bundling & tagging. The shop stages and their what-to-do come from the app's
 * stage table (partStages: route > geometry); a stage not needed is not listed. Machines from the machine master /
 * section map.
 */
export function packStages(p: PackStageInput, m: MachineCtx): PackStageRow[] {
  const base = partStages(p, { route: p.route ?? null, finish: p.ctx?.finish ?? p.finishText ?? null });
  const by = new Map(base.map((b) => [b.key, b]));
  const out: Omit<PackStageRow, 'no'>[] = [];
  const g = sectionGeom(p.section);
  const plate = g.shape === 'FLAT' && (g.a ?? 0) >= 100 && (p.lengthMm ?? 0) > 0 && (p.lengthMm ?? 0) <= 1500;
  const route = (p.route ?? []).map(up);
  const cutOp = route.includes('CROPPING') ? 'CROPPING' : route.includes('SHEARING') ? 'SHEARING' : defaultRouting(p.section).cutOp === 'CROPPING' ? 'CROPPING' : 'SHEARING';
  const cards = (p.cards ?? []).filter(Boolean);
  out.push({ key: 'RM', stage: 'RM issue and identification', machine: 'Stores', instruction: `Issue ${p.section || 'section TO CONFIRM'} against production card ${cards.length ? cards.join(', ') : '(to be issued)'}; transfer the heat no. to the card; check section and size`, check: 'Section / size as this sheet; heat no. on the card', onView: false, warn: !p.section });
  const cut = by.get('CUT');
  out.push({ key: 'CUT', stage: plate ? 'Cutting to size' : 'Cutting to length', machine: machineFor(cutOp, m, p.sectionKey), instruction: cut?.todo ?? '', check: p.cutCheck, onView: true, warn: !!cut?.warn });
  const holes = by.get('HOLES');
  if (holes) {
    const ops = route.filter((o) => o === 'PUNCHING' || o === 'DRILLING');
    const mach = ops.length === 1 ? machineFor(ops[0], m, p.sectionKey) : `${machineFor('PUNCHING', m, p.sectionKey)} (punching); ${machineFor('DRILLING', m, p.sectionKey)} (drilling over press capacity)`;
    out.push({ key: 'HOLES', stage: holes.stage === 'Punching / drilling' ? 'Hole punching / drilling' : holes.stage, machine: mach, instruction: `Holes per the HOLE SCHEDULE on this sheet: ${holes.todo}`, check: holes.check, onView: true, warn: holes.warn || !!p.holesToConfirm });
  } else if (p.holes === null) {
    // Holes not captured: never assumed – the stage is listed TO CONFIRM so nobody cuts the batch as a plain bar.
    out.push({ key: 'HOLES', stage: 'Hole punching / drilling', machine: `${machineFor('PUNCHING', m, p.sectionKey)} (punching); ${machineFor('DRILLING', m, p.sectionKey)} (drilling)`, instruction: `Holes ${TO_CONFIRM} – not captured from the approved drawing; never assumed (see HOLE SCHEDULE). No holing until confirmed.`, check: 'F-02 (QAP 2.4): hole dia, pitch, edge distance vs drawing', onView: true, warn: true });
  }
  const notch = by.get('NOTCH');
  if (notch) out.push({ key: 'NOTCH', stage: 'Notching / coping', machine: machineFor('NOTCHING', m, p.sectionKey), instruction: notch.todo, check: notch.check, onView: true, warn: notch.warn });
  // Marking before bending (Puja 15-12-2026): the straight piece is stamped, then bent / welded.
  const mark = by.get('MARK');
  out.push({ key: 'STAMP', stage: 'Hard stamping of mark no.', machine: machineFor('NUMBERING', m, p.sectionKey), instruction: mark?.todo.replace(/^Hard-stamp/, 'Stamp').replace('(spot on the view)', 'at the STAMP position on the view') ?? `Stamp ${p.mark} at the STAMP position on the view`, check: 'Legible after galvanising', onView: true, warn: false });
  const bend = by.get('BEND');
  if (bend) out.push({ key: 'BEND', stage: 'Bending', machine: machineFor('BENDING', m, p.sectionKey), instruction: bend.todo, check: bend.check, onView: true, warn: bend.warn });
  const weld = by.get('WELD');
  if (weld || p.welded) {
    const to = p.parentMark ? ` to ${p.parentMark}` : '';
    const where = p.saRef ? ` – position on shop assembly sheet ${p.saRef}` : '';
    out.push({
      key: 'WELD',
      stage: `Fit-up and welding${to}`,
      machine: machineFor('WELDING', m, p.sectionKey),
      instruction: `${(weld && weld.todo && !/^As per route/.test(weld.todo) ? weld.todo : `Tack${to}${where}; check square / diagonal, QC sign, then full weld`).replace(/\.\s*$/, '')}${p.weldText ? `; weld: ${p.weldText}` : ''}`,
      check: 'F-04 (QAP 3.1): weld size / length; no porosity, cracks, undercut',
      onView: true,
      warn: !!weld?.warn || /default|TO CONFIRM/i.test(p.weldText ?? ''),
    });
  }
  const anneal = by.get('ANNEAL');
  if (anneal) out.push({ key: 'ANNEAL', stage: 'Annealing', machine: machineFor('ANNEALING', m, p.sectionKey), instruction: anneal.todo, check: anneal.check, onView: false, warn: false });
  const thread = by.get('THREAD');
  if (thread) out.push({ key: 'THREAD', stage: 'Threading (outside job work)', machine: 'G.M. Dalui (outside job card + challan)', instruction: thread.todo, check: thread.check, onView: true, warn: false });
  out.push({ key: 'DEBURR', stage: 'Deburring and cleaning', machine: grinder(m), instruction: 'Remove burrs, spatter and sharp edges', check: 'Smooth edges, no spatter', onView: false, warn: false });
  if (p.painted) out.push({ key: 'PAINT', stage: 'Surface preparation and painting', machine: 'Paint bay', instruction: `${p.finishText ?? 'Paint'} – clean, prime and paint as the approved drawing / QAP`, check: 'DFT / coats as QAP', onView: false, warn: false });
  const galv = by.get('GALV');
  out.push({
    key: 'STAGE_QC',
    stage: `Stage inspection (before ${galv ? 'galvanising' : 'dispatch'})`,
    machine: 'QC',
    instruction: 'Check size, every hole, notch, bend and weld against the approved drawing; record on the card',
    check: galv ? 'HOLD 4.1 – release before galvanising OUT' : 'Accept / rework / reject recorded',
    onView: false,
    warn: false,
  });
  if (galv) {
    out.push({ key: 'GALV', stage: 'Hot-dip galvanising (job work)', machine: 'Galvaniser (job work, OUT challan)', instruction: `${p.finishText ?? galv.todo} – degrease, pickle, flux, dip`, check: 'Uniform coating, no bare spots', onView: true, warn: false });
    out.push({ key: 'POST_GALV', stage: 'Post-galvanising inspection', machine: 'QC lab', instruction: 'Coating thickness, uniformity, adhesion per QAP; galvanised weight recorded', check: 'Per QAP', onView: false, warn: false });
  }
  out.push({ key: 'BUNDLE', stage: 'Bundling, tagging and offer', machine: 'Stores', instruction: 'Bundle mark-wise; tag with PO, mark, qty; move to the inspection bay', check: 'Qty matches the card and the offer', onView: false, warn: false });
  return out.map((r, i) => ({ ...r, no: i + 1 }));
}

function grinder(m: MachineCtx): string {
  const g = m.machines.filter((x) => x.working && /GRIND/i.test(`${x.name} ${x.code}`)).map((x) => x.code);
  return g.length ? [...new Set(g)].join(' / ') : 'Grinder (hand)';
}

// ------------------------------------------------------------------ part page model

export interface PackMarkIn {
  mark: string;
  description: string | null;
  itemKey: string;
  itemLabel: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  kgPerM: number | null;
  approvedNo: string | null;
  approvedRev: string | null;
  approvedSheet: string | null;
  /** Approved sheet / letter on file for production (approvedRef AVAILABLE or approved by letter). */
  approvedOnFile: boolean;
  approvalRef: string | null;
  holes: PackHole[] | null;
  bends: { positionMm: number; angleDeg: number }[] | null;
  features: PartFeature[];
  toleranceText: string | null;
  route: string[] | null;
  routeSource: string | null;
  /** Weld record: route WELDING, WELD feature or BOM category WELDED. */
  weldRecord: boolean;
  /** Sub-assembly / welding by the fencing rule (Puja 11-12-2026 brief). */
  cards: string[];
  partCode: string | null;
  assemblyPrefix: string | null;
  assembly: string | null;
  supplyHold: string | null;
  boughtOut: boolean;
  /** Number of BOM lines of the mark (same mark on several items); conflicting = section / length differ. */
  bomLines: number;
  conflictingLines: boolean;
  finish: { text: string; galvanised: boolean; painted?: boolean; toConfirm: string | null };
}

export interface OpenPoint {
  mark: string;
  point: string;
  who: string;
  /** Keeps the mark "On hold – drawing" until confirmed (re-run with the data, or an Admin override). */
  hold: boolean;
}

export interface PackPartPage {
  mark: string;
  docNo: string;
  rev: number;
  title: string;
  subtitle: string;
  approvedLine: string;
  approvedOnFile: boolean;
  data: [string, string][];
  section: string;
  lengthMm: number | null;
  holes: PackHole[] | null;
  firmHoles: PackHole[] | null;
  bends: { positionMm: number; angleDeg: number }[] | null;
  features: PartFeature[];
  holeRows: HoleScheduleRow[];
  stages: PackStageRow[];
  open: OpenPoint[];
  hold: string | null;
  weight: WeightCheck;
  stamp: string;
  usedBy: string[];
  finish: string;
}

export interface PackCtx {
  docket: string | null;
  poNumber: string;
  rev: number;
  materialText: string;
  tolPct: number | null;
  machines: MachineCtx;
  /** Mark (normalised) -> sub-assembly it is welded in (from groupSubAssemblies). */
  subOf?: Map<string, { key: string; parent: string | null; weld: string; welded: boolean }>;
}

const TAPER = /\b(TAPER\w*|PROFILE|TRAPEZ\w*|TRIANG\w*|CURVED|RADIUS|SKEW\w*|SLOPED?)\b/i;

/** One part page (data box, hole schedule, stages, open points) for a mark. */
export function buildPartPage(p: PackMarkIn, c: PackCtx, usedBy: string[] = []): PackPartPage {
  const docNo = packPartNo(c.docket, p.mark);
  const open: OpenPoint[] = [];
  const add = (point: string, who: string, hold: boolean) => open.push({ mark: p.mark, point, who, hold });
  const ref = p.approvedNo ? `${p.approvedNo}${p.approvedRev ? ` rev ${p.approvedRev}` : ''}` : null;
  const sheetRef = p.approvedSheet ? `sheet ${p.approvedSheet}` : null;
  const hs = holeSchedule({ holes: p.holes, features: p.features, bends: p.bends, approvedNo: ref, sheetRef });
  for (const t of hs.toConfirm) add(t, 'Office (drawing) / Satya', true);
  const cut = cutLengthText(p.lengthMm, p.toleranceText);
  if (cut.toConfirm) add(cut.toConfirm, 'Office (BOM owner)', true);
  if (!p.section) add('Section missing on the BOM line', 'Office (BOM owner)', true);
  if (TAPER.test(p.description ?? '')) add(`Tapered / profile cut – true shape not captured from ${ref ? `approved drawing ${ref}` : 'the approved drawing'}${sheetRef ? ` ${sheetRef}` : ''}`, 'Office (drawing) / Satya', true);
  if (p.conflictingLines) add(`Mark on ${p.bomLines} BOM lines with a different section / length – one part drawing cannot cover both`, 'Office (BOM owner)', true);
  if (!p.approvedNo) add('No approved drawing no. on the BOM line – link it (Drawings & mapping)', 'Office', false);
  else if (!p.approvedOnFile) add(`Approved drawing ${ref} – sheet / approval letter not on file`, 'Office', false);
  if (p.finish.toConfirm) add(p.finish.toConfirm, 'Office', false);
  if (p.supplyHold) add(`Supply hold (client confirmation): ${p.supplyHold}`, 'Office / client', false);
  const weight = weightCheck(p, p.kgPerM, c.tolPct);
  if (weight.ok === false) add(`Weight: ${weight.text} – correct the BOM line or the section`, 'Office (BOM owner)', false);
  const sub = c.subOf?.get(normMark(p.mark)) ?? null;
  if (sub?.welded && /default/i.test(sub.weld)) add(`Weld size not on the approved drawing – ${DEFAULT_WELD} used as the default (shop assembly ${sub.key})`, 'Office (drawing) / Satya', false);
  const stages = packStages(
    {
      mark: p.mark,
      member: p.description,
      item: p.itemLabel,
      section: p.section ?? '',
      lengthMm: p.lengthMm,
      totalQty: p.totalQty,
      holes: firmHoles(p.holes)?.map((h) => ({ diaMm: h.diaMm!, positionMm: h.positionMm!, gaugeMm: h.gaugeMm ?? null })) ?? (p.holes === null ? null : []),
      bends: p.bends,
      features: firmFeatures(p.features),
      partCode: p.partCode,
      route: p.route,
      ctx: { finish: p.finish.galvanised ? p.finish.text : null, parent: { drawingNo: p.approvedNo, available: p.approvedOnFile, sheet: p.approvedOnFile } },
      welded: !!sub?.welded || p.weldRecord,
      parentMark: sub && sub.parent && normMark(sub.parent) !== normMark(p.mark) ? sub.parent : null,
      weldText: sub?.welded ? sub.weld : null,
      saRef: sub?.welded ? sub.key : null,
      sectionKey: p.sectionKey,
      cutCheck: cut.check,
      cards: p.cards,
      holesToConfirm: hs.rows.some((r) => r.toConfirm),
      painted: !!p.finish.painted,
      finishText: p.finish.text,
    },
    c.machines,
  );
  for (const s of stages) if (/NOT ON THE MARK'S ROUTE/.test(s.instruction)) add(`Stage "${s.stage}" is not on the mark's route – add it to the route`, 'Tanmay', false);
  for (const s of stages) if (s.machine.startsWith(TO_CONFIRM)) add(`${s.stage}: ${s.machine}`, 'Tanmay', false);
  const holdReasons = open.filter((o) => o.hold).map((o) => o.point);
  const hold = holdReasons.length ? holdReasons.join('; ').slice(0, 500) : null;
  const qty = p.qtyPerSet && p.sets ? `${r3(p.qtyPerSet)} / set × ${r3(p.sets)} sets = ${p.totalQty ?? '?'} nos` : `${p.totalQty ?? '?'} nos`;
  const firm = firmHoles(p.holes);
  return {
    mark: p.mark,
    docNo,
    rev: c.rev,
    title: `PART DRAWING  ${p.approvedNo ?? 'APPROVED DRG NOT LINKED'} / ${p.mark}`,
    subtitle: [p.description ?? p.mark, p.section ?? 'section TO CONFIRM', p.lengthMm ? `${fmt(p.lengthMm)} mm` : 'length TO CONFIRM'].join(' · '),
    approvedLine: ref ? `Approved drawing ${ref}${sheetRef ? ` – ${sheetRef}` : ''}${p.approvalRef ? ` · ${p.approvalRef}` : ''}${p.approvedOnFile ? '' : ' – sheet not on file'}` : 'Approved drawing not linked on the BOM line',
    approvedOnFile: !!ref && p.approvedOnFile,
    data: [
      ['Mark / member', `${p.partCode && p.partCode !== p.mark ? `${p.partCode} · ` : ''}${p.mark} · ${p.description ?? '–'}`],
      ['Structure', `${p.itemLabel}${sub ? ` · shop assembly ${sub.key}` : ''}`],
      ['Section / size', `${p.section ?? TO_CONFIRM} · ${cut.text}`],
      ['Qty (per set × sets)', `${qty}${p.bomLines > 1 ? ` (${p.bomLines} BOM lines)` : ''}`],
      ['Unit / total wt black', `${p.unitWtKg != null ? `${r3(p.unitWtKg)} kg` : '–'} / ${p.totalWtKg != null ? `${fmt(p.totalWtKg)} kg` : '–'}${weight.ok === false ? ' – CHECK' : ''}`],
      ['Material', c.materialText],
      ['Finish', p.finish.text],
      ['Production card', p.cards.length ? p.cards.join(', ') : 'To be issued'],
      ['Rev / status', `r${c.rev} · ${hold ? `ON HOLD – drawing (${holdReasons.length} point${holdReasons.length > 1 ? 's' : ''} to confirm)` : DRAFT_LABEL}`],
    ],
    section: p.section ?? '',
    lengthMm: p.lengthMm,
    holes: p.holes,
    firmHoles: firm,
    bends: p.bends,
    features: firmFeatures(p.features),
    holeRows: hs.rows,
    stages,
    open,
    hold,
    weight,
    stamp: `STAMP ${p.partCode && p.partCode !== p.mark ? `${p.partCode} ` : ''}${p.mark}`,
    usedBy,
    finish: p.finish.text,
  };
}

// ------------------------------------------------------------------ shop sub-assemblies

export type SubKind = 'WELDED' | 'BOLTED' | 'LOOSE';
export type FencingGroup = 'POST' | 'GATE' | 'LATCH' | 'BELTING' | 'MESH_CLAMP' | 'PANEL';

export const FENCING_TITLE: Record<FencingGroup, string> = {
  POST: 'Post + hinge pin',
  GATE: 'Gate frame + infill',
  LATCH: 'K1 / latch',
  BELTING: 'Belting',
  MESH_CLAMP: 'Mesh clamp',
  PANEL: 'KESCo panel frame',
};
/** Welded in the factory (Puja 11-12-2026 fencing list); belting / mesh clamp only with a weld record. */
const FENCING_WELDED: Record<FencingGroup, boolean> = { POST: true, GATE: true, LATCH: true, BELTING: false, MESH_CLAMP: false, PANEL: true };

export interface SubMarkIn {
  mark: string;
  description: string | null;
  itemKey: string;
  itemLabel: string;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  assemblyPrefix: string | null;
  assembly: string | null;
  weldRecord: boolean;
  /** Weld size from the approved drawing (WELD feature), mm. */
  weldSizeMm: number | null;
  /** Captured positions on the parent naming this mark (ordinates from datum 0), mm. */
  positionsOnParent?: number[] | null;
  boughtOut?: boolean;
}

export interface SubMember {
  mark: string;
  part: string;
  role: 'PARENT' | 'ATTACHMENT' | 'LOOSE';
  qtyPerAssy: number | null;
  total: number | null;
  kgPc: number | null;
  kgAssy: number | null;
  ordinates: number[] | null;
}

export interface SubAssembly {
  key: string;
  title: string;
  kind: SubKind;
  group: string;
  itemLabel: string;
  parent: string | null;
  parentLengthMm: number | null;
  nos: number | null;
  datum: string;
  members: SubMember[];
  kgAssy: number | null;
  weld: { text: string; isDefault: boolean };
  toConfirm: string[];
}

/** DTR fencing / KESCo panel order: by the BOM items / descriptions. */
export function isFencingOrder(marks: Pick<SubMarkIn, 'description' | 'itemLabel'>[]): boolean {
  const text = marks.map((m) => `${m.itemLabel} ${m.description ?? ''}`).join(' ');
  return /FENC|\bDTR\b|PANEL\s*FRAME|KESCO/i.test(text);
}

/** Fencing sub-assembly of a mark (Puja 11-12-2026: post + hinge pin, gate frame + infill, K1 / latch, belting, mesh clamp, KESCo panel frame). */
export function fencingGroup(m: Pick<SubMarkIn, 'mark' | 'description'>): FencingGroup | null {
  const d = `${m.description ?? ''}`;
  const mk = normMark(m.mark);
  if (/\bK1\b|LATCH|LOCK|STOPPER|HASP/i.test(d) || /^K\d/.test(mk)) return 'LATCH';
  if (/MESH|CLAMP/i.test(d) || /^M\d+$/.test(mk)) return 'MESH_CLAMP';
  if (/BELT/i.test(d)) return 'BELTING';
  if (/PANEL/i.test(d)) return 'PANEL';
  // A gate post carries the hinge pins: post before gate.
  if (/POST|POLE|HINGE|\bPIN\b|COLUMN/i.test(d) || /^A1-KIT/.test(mk)) return 'POST';
  if (/GATE|INFILL/i.test(d)) return 'GATE';
  return null;
}

const PARENT_RANK: Record<string, number> = { CHANNEL: 5, PIPE: 4, ANGLE: 3, ROUND: 2, FLAT: 1, OTHER: 0 };
const POSTISH = /\b(POSTS?|POLES?|COLUMNS?|FRAMES?)\b/i;

function memberOf(m: SubMarkIn, role: SubMember['role'], parentQty: number | null): SubMember {
  const per = role === 'LOOSE' ? null : m.qtyPerSet != null && parentQty ? m.qtyPerSet / parentQty : role === 'PARENT' ? 1 : null;
  const qtyPerAssy = per != null && Number.isInteger(r3(per)) && per > 0 ? r3(per) : null;
  return {
    mark: m.mark,
    part: `${m.description ?? m.mark}${m.section ? ` · ${m.section}` : ''}${m.lengthMm ? ` × ${fmt(m.lengthMm)}` : ''}`,
    role,
    qtyPerAssy,
    total: m.totalQty,
    kgPc: m.unitWtKg,
    kgAssy: m.unitWtKg != null && qtyPerAssy != null ? r3(m.unitWtKg * qtyPerAssy) : null,
    ordinates: m.positionsOnParent && m.positionsOnParent.length ? m.positionsOnParent : null,
  };
}

function pickParent(ms: SubMarkIn[]): SubMarkIn {
  return [...ms].sort((a, b) => {
    const pa = POSTISH.test(a.description ?? '') ? 1 : 0;
    const pb = POSTISH.test(b.description ?? '') ? 1 : 0;
    if (pa !== pb) return pb - pa;
    const ra = PARENT_RANK[sectionGeom(a.section).shape] ?? 0;
    const rb = PARENT_RANK[sectionGeom(b.section).shape] ?? 0;
    if (ra !== rb) return rb - ra;
    return (b.lengthMm ?? 0) - (a.lengthMm ?? 0) || (b.unitWtKg ?? 0) - (a.unitWtKg ?? 0);
  })[0];
}

function weldOf(ms: SubMarkIn[]): { text: string; isDefault: boolean } {
  const sizes = [...new Set(ms.map((m) => m.weldSizeMm).filter((x): x is number => !!x && x > 0))];
  if (sizes.length) return { text: `${sizes.map((s) => `${r1(s)} mm`).join(' / ')} fillet as the approved drawing`, isDefault: false };
  return { text: `${DEFAULT_WELD} – default (weld size not on the approved drawing)`, isDefault: true };
}

function buildSub(key: string, title: string, kind: SubKind, group: string, ms: SubMarkIn[]): SubAssembly {
  const parent = kind === 'LOOSE' ? null : pickParent(ms);
  const pq = parent?.qtyPerSet ?? null;
  const members = kind === 'LOOSE' ? ms.map((m) => memberOf(m, 'LOOSE', null)) : [memberOf(parent!, 'PARENT', pq), ...ms.filter((m) => m !== parent).map((m) => memberOf(m, 'ATTACHMENT', pq))];
  const toConfirm: string[] = [];
  const weld = kind === 'WELDED' ? weldOf(ms) : { text: kind === 'BOLTED' ? 'Bolted in the factory – no weld' : 'Loose supply – no weld', isDefault: false };
  if (kind !== 'LOOSE') {
    for (const mm of members) {
      if (mm.role === 'ATTACHMENT' && mm.qtyPerAssy === null) toConfirm.push(`${mm.mark}: qty per assembly ${TO_CONFIRM} (BOM qty per set not a whole multiple of ${parent!.mark})`);
      if (mm.role === 'ATTACHMENT' && !mm.ordinates) toConfirm.push(`${mm.mark}: position on ${parent!.mark} ${TO_CONFIRM} – not captured from the approved drawing`);
    }
    if (ms.length === 1) toConfirm.push(`${parent!.mark}: welded per record but no other mark of the group on the BOM – parent / attachments ${TO_CONFIRM}`);
    if (weld.isDefault && kind === 'WELDED') toConfirm.push(`Weld: ${DEFAULT_WELD} used as the default – confirm the size on the approved drawing`);
  }
  const kgAssy = members.every((x) => x.role === 'LOOSE' || x.kgAssy != null) && kind !== 'LOOSE' ? r3(members.reduce((a, x) => a + (x.kgAssy ?? 0), 0)) : null;
  const nos = parent && parent.totalQty != null ? parent.totalQty : null;
  const isPost = parent && /POST|POLE|COLUMN/i.test(parent.description ?? '');
  return {
    key,
    title,
    kind,
    group,
    itemLabel: ms[0]?.itemLabel ?? '',
    parent: parent?.mark ?? null,
    parentLengthMm: parent?.lengthMm ?? null,
    nos,
    datum: parent ? `datum 0 = ${isPost ? 'bottom end' : 'end A'} of ${parent.mark}${isPost ? ' (underside of the base / bottom of the post)' : ''}` : 'loose – bundle by mark',
    members,
    kgAssy,
    weld,
    toConfirm,
  };
}

/**
 * Shop sub-assemblies of an order (welded / bolted in the factory), one sheet each, + one "loose – bundle by mark"
 * sheet. Fencing orders: Puja's groups (post + hinge pin, gate frame + infill, K1 / latch, belting, mesh clamp, KESCo
 * panel frame). Other orders: marks with a weld record (route WELDING, WELD feature, BOM category WELDED – rule 221,
 * never from wording) grouped by assembly prefix / BOM assembly / structure; the parent is the main member (post /
 * column / frame, then channel > pipe > angle, longest). Everything else is loose.
 */
export function groupSubAssemblies(marks: SubMarkIn[], opts: { fencing?: boolean; prefix?: string } = {}): SubAssembly[] {
  const fencing = opts.fencing ?? isFencingOrder(marks);
  const ms = marks.filter((m) => !m.boughtOut);
  const out: SubAssembly[] = [];
  const loose: SubMarkIn[] = [];
  const pre = opts.prefix ?? 'SA';
  if (fencing) {
    const groups = new Map<FencingGroup, SubMarkIn[]>();
    for (const m of ms) {
      const g = fencingGroup(m);
      if (!g) loose.push(m);
      else groups.set(g, [...(groups.get(g) ?? []), m]);
    }
    let n = 0;
    for (const g of Object.keys(FENCING_TITLE) as FencingGroup[]) {
      const list = groups.get(g);
      if (!list?.length) continue;
      const welded = FENCING_WELDED[g] || list.some((x) => x.weldRecord);
      out.push(buildSub(`${pre}-${String(++n).padStart(2, '0')}`, FENCING_TITLE[g], welded ? 'WELDED' : 'BOLTED', g, list));
    }
  } else {
    const groups = new Map<string, SubMarkIn[]>();
    for (const m of ms) {
      if (!m.weldRecord) {
        loose.push(m);
        continue;
      }
      const k = up(m.assemblyPrefix) || up(m.assembly) || up(m.itemLabel) || 'WELDED';
      groups.set(k, [...(groups.get(k) ?? []), m]);
    }
    let n = 0;
    for (const [k, list] of [...groups].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
      out.push(buildSub(`${pre}-${String(++n).padStart(2, '0')}`, `${k} – welded`, 'WELDED', k, list));
    }
  }
  if (loose.length) out.push(buildSub(`${pre}-L`, 'Loose – bundle by mark', 'LOOSE', 'LOOSE', loose));
  return out;
}

/**
 * Ordinates of the attachments from captured data only: a feature of the parent (weld / hole / slot with a position)
 * whose note names the attachment's mark. parent mark -> attachment mark -> positions from the parent's end A.
 */
export function mentionsFrom(marks: { mark: string; features: { positionMm: number | null; note?: string | null }[] }[]): Map<string, Map<string, number[]>> {
  const out = new Map<string, Map<string, number[]>>();
  const all = marks.map((m) => normMark(m.mark)).filter(Boolean);
  for (const m of marks) {
    const pm = normMark(m.mark);
    for (const f of m.features) {
      if (f.positionMm == null || !f.note) continue;
      const note = up(f.note).replace(/\s*-\s*/g, '-');
      for (const other of all) {
        if (other === pm) continue;
        const re = new RegExp(`(^|[^A-Z0-9])${other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Z0-9])`);
        if (!re.test(note)) continue;
        const inner = out.get(pm) ?? new Map<string, number[]>();
        inner.set(other, [...(inner.get(other) ?? []), f.positionMm]);
        out.set(pm, inner);
      }
    }
  }
  return out;
}

/** Puts the captured ordinates on the attachments of each sub-assembly (positions still missing stay TO CONFIRM). */
export function applyOrdinates(subs: SubAssembly[], mentions: Map<string, Map<string, number[]>>): SubAssembly[] {
  return subs.map((s) => {
    if (s.kind === 'LOOSE' || !s.parent) return s;
    const pm = mentions.get(normMark(s.parent));
    if (!pm) return s;
    const members = s.members.map((m) => {
      const ps = m.role === 'ATTACHMENT' && !m.ordinates ? pm.get(normMark(m.mark)) : undefined;
      return ps && ps.length ? { ...m, ordinates: [...new Set(ps)].sort((a, b) => a - b) } : m;
    });
    const placed = new Set(members.filter((m) => m.ordinates).map((m) => m.mark));
    return { ...s, members, toConfirm: s.toConfirm.filter((t) => ![...placed].some((mk) => t.startsWith(`${mk}: position on`))) };
  });
}

/** Mark -> its sub-assembly (for the part page: parent, weld note, sheet). */
export function subIndex(subs: SubAssembly[]): Map<string, { key: string; parent: string | null; weld: string; welded: boolean }> {
  const m = new Map<string, { key: string; parent: string | null; weld: string; welded: boolean }>();
  for (const s of subs) for (const x of s.members) m.set(normMark(x.mark), { key: s.key, parent: s.parent, weld: s.weld.text, welded: s.kind === 'WELDED' });
  return m;
}

// ------------------------------------------------------------------ cross-order links (order 29 uses order 9's sheets)

export interface LinkMarkIn {
  mark: string;
  section: string | null;
  lengthMm: number | null;
  approvedNo: string | null;
  description: string | null;
}
export interface LinkOrderIn {
  id: number;
  poNumber: string;
  client: string | null;
  marks: LinkMarkIn[];
}
export interface MarkLink {
  sourceOrderId: number;
  sourcePo: string;
  mark: string;
  basis: string;
}

const secKey = (s: string | null) => up(s).replace(/\s+/g, '').replace(/[×*]/g, 'X');
const drgKey = (s: string | null) => up(s).replace(/[^A-Z0-9]/g, '');

/**
 * Marks of a later order that are the same part as a mark of an earlier order in the run (same mark, section and cut
 * length on the same approved drawing; or, with no approved drawing no. on either line, the same client and the same
 * description): the later order links to the earlier order's part page – never a duplicate sheet; quantities stay per
 * order. Order id -> mark (normalised) -> link.
 */
export function packLinks(orders: LinkOrderIn[]): Map<number, Map<string, MarkLink>> {
  const out = new Map<number, Map<string, MarkLink>>();
  const sorted = [...orders].sort((a, b) => a.id - b.id);
  for (const [i, b] of sorted.entries()) {
    const links = new Map<string, MarkLink>();
    for (const m of b.marks) {
      for (const a of sorted.slice(0, i)) {
        const hit = a.marks.find((x) => normMark(x.mark) === normMark(m.mark) && secKey(x.section) === secKey(m.section) && x.lengthMm === m.lengthMm && x.lengthMm != null);
        if (!hit) continue;
        const sameDrg = !!m.approvedNo && !!hit.approvedNo && drgKey(m.approvedNo) === drgKey(hit.approvedNo);
        const noDrg = !m.approvedNo && !hit.approvedNo && up(a.client) === up(b.client) && !!a.client && up(hit.description) === up(m.description);
        if (!sameDrg && !noDrg) continue;
        // Link to the earliest source (a source never links on – sorted by id, the first hit is the root sheet).
        const src = out.get(a.id)?.get(normMark(m.mark));
        links.set(normMark(m.mark), src ?? { sourceOrderId: a.id, sourcePo: a.poNumber, mark: hit.mark, basis: sameDrg ? `same part on approved drawing ${hit.approvedNo}` : 'identical BOM line (same client, no approved drawing no. on the line)' });
        break;
      }
    }
    if (links.size) out.set(b.id, links);
  }
  return out;
}

// ------------------------------------------------------------------ GA reference

export interface GaRow {
  mark: string;
  member: string;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number | null;
  total: number | null;
  joint: string;
  position: string;
}
export interface GaSheet {
  key: string;
  title: string;
  approved: string[];
  sets: number | null;
  rows: GaRow[];
}

/** One GA reference sheet per structure type (BOM item): marks, joint (shop weld / bolted / loose), position on the approved drawing. */
export function gaSheets(marks: (PackMarkIn & { saKey?: string | null; saKind?: SubKind | null })[]): GaSheet[] {
  const by = new Map<string, typeof marks>();
  for (const m of marks) if (!m.boughtOut) by.set(m.itemKey, [...(by.get(m.itemKey) ?? []), m]);
  let n = 0;
  return [...by.values()].map((list) => {
    const approved = [...new Set(list.map((m) => (m.approvedNo ? `${m.approvedNo}${m.approvedRev ? ` rev ${m.approvedRev}` : ''}${m.approvedSheet ? ` sheet ${m.approvedSheet}` : ''}` : null)).filter((x): x is string => !!x))];
    const sets = list.map((m) => m.sets).find((s) => s != null) ?? null;
    return {
      key: `GA-${String(++n).padStart(2, '0')}`,
      title: list[0].itemLabel,
      approved,
      sets,
      rows: list.map((m) => ({
        mark: m.mark,
        member: m.description ?? m.mark,
        section: m.section ?? TO_CONFIRM,
        lengthMm: m.lengthMm,
        qtyPerSet: m.qtyPerSet,
        total: m.totalQty,
        joint: m.saKind === 'WELDED' ? `Shop weld – ${m.saKey}` : m.saKind === 'BOLTED' ? `Bolted in the factory – ${m.saKey}` : 'Loose – bolted at site / bundle by mark',
        position: m.approvedNo ? `as approved drawing ${m.approvedNo}${m.approvedSheet ? ` sheet ${m.approvedSheet}` : ''} (reference)` : `${TO_CONFIRM} – approved drawing not linked`,
      })),
    };
  });
}

// ------------------------------------------------------------------ stored meta (drawing_files.meta.pack)

export interface PackMeta {
  kind: 'PD' | 'SA' | 'GA' | 'PART';
  job: string;
  rev: number;
  /** "On hold – drawing" reason of a per-mark sheet (TO CONFIRM points), null = none. */
  hold?: string | null;
  linkedFrom?: { orderId: number; po: string; fileId: number } | null;
}

/** The pack part of a drawing file's meta, or null for every other drawing file. */
export function packMetaOf(meta: unknown): PackMeta | null {
  const p = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as { pack?: unknown }).pack : null;
  return p && typeof p === 'object' && !Array.isArray(p) && typeof (p as { kind?: unknown }).kind === 'string' ? (p as PackMeta) : null;
}

/** "On hold – drawing" reason of a released per-mark pack sheet (the production gate holds the mark). */
export const packHoldOf = (meta: unknown): string | null => {
  const h = packMetaOf(meta)?.hold;
  return typeof h === 'string' && h.trim() ? h.trim() : null;
};

// ------------------------------------------------------------------ approval request text

/** Approval request summary (requestSummary of DRAWING_PACK in src/lib/approvalRequests.ts gives the same text). */
export function packRequestSummary(p: { poNumber?: unknown; docketNo?: unknown; rev?: unknown; parts?: unknown; sa?: unknown; ga?: unknown; openCount?: unknown; holdMarks?: unknown; advance?: unknown }): string {
  const holds = Array.isArray(p.holdMarks) ? p.holdMarks.length : Number(p.holdMarks) || 0;
  const t = (v: unknown) => String(v ?? '').trim();
  return `PO ${t(p.poNumber)}${t(p.docketNo) ? ` (${t(p.docketNo)})` : ''}: drawing pack r${t(p.rev) || '?'} – ${Number(p.parts) || 0} part page(s), ${Number(p.sa) || 0} shop assembly sheet(s), ${Number(p.ga) || 0} GA sheet(s); ${Number(p.openCount) || 0} open point(s) TO CONFIRM; ${holds} mark(s) on hold – drawing${p.advance ? ' · ADVANCE (no MC / PO)' : ''}`.slice(0, 300);
}
