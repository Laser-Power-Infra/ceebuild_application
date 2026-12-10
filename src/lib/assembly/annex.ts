// Assembly drawing annexure for EVERY order with a BOM (Puja 10-12-2026: "Every order will have assembly drawing
// annex."), rule 217. Pure rules (tests/assemblyAnnex.test.ts):
//  - one assembly drawing per assembly: the BOM line's assembly prefix (stored, else the mark prefix / bought-out wording,
//    suggestPrefix – as src/lib/assembly/core groups them); a line without one goes with the only assembly of the same
//    item (PO item / structure / approved drawing) when that assembly has no drawn views, else into the item's own group
//    IT<n> (n = order of the item in the BOM);
//  - an assembly whose views ARE tagged on the client's approved sheets keeps its drawn AD (generateAssemblyDrawings, as
//    before); every other assembly gets a "parts-list assembly sheet": parts table, bought-outs per set, weights, and a
//    "View: see approved drawing <no.>" box (red "approved drawing not available") – never invented geometry;
//  - AD-00 = index of every AD with parts and weight; the total must equal the BOM weight (check mark);
//  - a sheet is re-made as a new revision only when its content changed (hash): a re-run makes nothing new.
import { createHash } from 'node:crypto';
import { AD_INDEX, BOUGHT_OUT_PREFIXES, EXCLUDE, cleanPrefix, comparePartNo, partNoOf, suggestPrefix, weightCheck } from './core';
import { istDateTime } from '@/lib/drawingValidation/stamp';

export const ANNEX_JOB = 'ASSEMBLY_ANNEX_1012';
/** admin_tasks.source of Satya's "Validate assembly drawings of <PO>" to-do (My tasks › To do, Factory). */
export const AD_TASK_SOURCE = 'ASSEMBLY_DRAWING_VALIDATE';
/** drawing_validations.unit_kind of an assembly drawing validated by the factory. */
export const AD_UNIT_KIND = 'AD';

/** DRAWN = views cropped from the client's approved sheets (generateAssemblyDrawings); PARTS_LIST = parts-list sheet; INDEX = AD-00. */
export type AdType = 'DRAWN' | 'PARTS_LIST' | 'INDEX';
export const PARTS_LIST: AdType = 'PARTS_LIST';
export const INDEX_TYPE: AdType = 'INDEX';

export function adTypeOf(meta: unknown, itemKey?: string | null): AdType {
  const t = (meta as { adType?: unknown } | null)?.adType;
  if (t === 'PARTS_LIST' || t === 'INDEX') return t;
  return itemKey === `AD:${AD_INDEX}` ? 'INDEX' : 'DRAWN';
}
/** A drawn AD (views of the client's approved sheet) – the only kind that gates the part drawings (partDrawingGate). */
export const isDrawnAd = (meta: unknown, itemKey?: string | null) => adTypeOf(meta, itemKey) === 'DRAWN';
/** Parts-list sheet or the annexure's AD-00 index (status stamped at print: DRAFT until validated, superseded). */
export const isAnnexSheet = (meta: unknown) => {
  const t = (meta as { adType?: unknown } | null)?.adType;
  return t === 'PARTS_LIST' || t === 'INDEX';
};

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const BO = new Set<string>(BOUGHT_OUT_PREFIXES);

// ------------------------------------------------------------------ lines + grouping

export type ApprovedStateLite = 'AVAILABLE' | 'LETTER' | 'MISSING';

export interface AnnexLine {
  pieceId: number;
  rowNo: number;
  markNo: string | null;
  /** Stored part no. / assembly prefix of the BOM line (bom_pieces). */
  partNo: string | null;
  prefix: string | null;
  /** Description + raw "Assembly" wording (suggestPrefix input). */
  text: string;
  description: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  boughtOut: boolean;
  supplyHold: boolean;
  supplyHoldReason: string | null;
  /** Item (PO item / structure / approved drawing) of the line, from the drawing mapping. */
  itemKey: string;
  itemLabel: string;
  /** Current part drawing of the mark (per-mark sheet); combined = only a combined drawing lists it (reference). */
  partDrawing: { drawingNo: string; revision: string; combined?: boolean } | null;
  approvedNo: string | null;
  approvedRev: string | null;
  approvedState: ApprovedStateLite | null;
  approvedLetter: string | null;
}

/** The assembly a line belongs to by its own data: stored prefix, else suggested; EXCLUDE kept; BO / JB = none. */
export function lineAssembly(l: Pick<AnnexLine, 'prefix' | 'markNo' | 'text'>): string | null {
  const stored = l.prefix ? (up(l.prefix) === EXCLUDE ? EXCLUDE : cleanPrefix(l.prefix)) : '';
  if (stored === EXCLUDE) return EXCLUDE;
  // A prefix set on the line is kept (as autoAssignParts keeps it): BO / JB set by hand = no assembly of its own.
  if (stored) return BO.has(stored) ? null : stored;
  const s = suggestPrefix(l.markNo, l.text);
  return s && !BO.has(s) ? s : null;
}

export interface AnnexGroup {
  /** Assembly prefix (4P, LA …) or item group IT<n>. */
  key: string;
  kind: 'PREFIX' | 'ITEM';
  /** Item label(s) of the group's lines. */
  label: string;
  /** Views tagged on the client's approved sheets: the drawn AD is kept (not a parts-list sheet). */
  drawn: boolean;
  lines: AnnexLine[];
}

export type AnnexProblemKind = 'NO_PREFIX' | 'WEIGHT_MISMATCH' | 'APPROVED_MISSING' | 'EXCLUDED';
export interface AnnexProblem {
  kind: AnnexProblemKind;
  group: string | null;
  mark: string | null;
  text: string;
}

export interface AnnexGrouping {
  groups: AnnexGroup[];
  /** Lines set to EXCLUDE (civil / not in supply): in no AD – listed on AD-00. */
  excluded: AnnexLine[];
  problems: AnnexProblem[];
  /** pieceId -> how the line got its group (for the Assemblies / Problems report). */
  how: Map<number, 'PREFIX' | 'SAME_ITEM' | 'ITEM'>;
}

const byRow = (a: AnnexLine, b: AnnexLine) => a.rowNo - b.rowNo || a.pieceId - b.pieceId;

/**
 * Groups the BOM lines into assemblies (see the header). `drawn` = prefixes with views tagged on the approved sheets:
 * those keep their drawn AD (stored-prefix lines only, as generateAssemblyDrawings draws them), so a line without a
 * prefix never joins them – it goes into its item group.
 */
export function groupAnnex(lines: AnnexLine[], opts: { drawn?: Iterable<string> } = {}): AnnexGrouping {
  const drawn = new Set([...(opts.drawn ?? [])].map(up));
  const sorted = [...lines].sort(byRow);
  const itemNo = new Map<string, number>();
  for (const l of sorted) if (!itemNo.has(l.itemKey)) itemNo.set(l.itemKey, itemNo.size + 1);
  const asm = new Map(sorted.map((l) => [l.pieceId, lineAssembly(l)]));
  const itemPrefixes = new Map<string, Set<string>>();
  for (const l of sorted) {
    const a = asm.get(l.pieceId);
    if (!a || a === EXCLUDE) continue;
    const s = itemPrefixes.get(l.itemKey) ?? new Set<string>();
    s.add(a);
    itemPrefixes.set(l.itemKey, s);
  }
  const prefixes = new Set([...asm.values()].filter((x): x is string => !!x && x !== EXCLUDE));
  const groups = new Map<string, AnnexGroup>();
  const labels = new Map<string, Set<string>>();
  const how = new Map<number, 'PREFIX' | 'SAME_ITEM' | 'ITEM'>();
  const excluded: AnnexLine[] = [];
  const problems: AnnexProblem[] = [];
  const add = (key: string, kind: AnnexGroup['kind'], l: AnnexLine) => {
    let g = groups.get(key);
    if (!g) {
      g = { key, kind, label: '', drawn: kind === 'PREFIX' && drawn.has(key), lines: [] };
      groups.set(key, g);
    }
    g.lines.push(l);
    const s = labels.get(key) ?? new Set<string>();
    if (l.itemLabel) s.add(l.itemLabel);
    labels.set(key, s);
  };
  const itemKeyFor = (n: number) => {
    let k = `IT${n}`;
    while (prefixes.has(k)) k = `${k}X`;
    return k;
  };
  for (const l of sorted) {
    const a = asm.get(l.pieceId);
    const mark = l.markNo ?? `row ${l.rowNo}`;
    if (a === EXCLUDE) {
      excluded.push(l);
      problems.push({ kind: 'EXCLUDED', group: null, mark, text: `${mark}: assembly set to EXCLUDE – in no assembly drawing (${r3(l.totalWtKg ?? 0)} kg)` });
      continue;
    }
    if (a) {
      add(a, 'PREFIX', l);
      how.set(l.pieceId, 'PREFIX');
      continue;
    }
    const same = [...(itemPrefixes.get(l.itemKey) ?? [])];
    if (same.length === 1 && !drawn.has(same[0])) {
      add(same[0], 'PREFIX', l);
      how.set(l.pieceId, 'SAME_ITEM');
      problems.push({ kind: 'NO_PREFIX', group: same[0], mark, text: `${mark}: no assembly prefix – placed with assembly ${same[0]} (the only assembly of item "${l.itemLabel}"); set its assembly to confirm` });
      continue;
    }
    const key = itemKeyFor(itemNo.get(l.itemKey) ?? 0);
    add(key, 'ITEM', l);
    how.set(l.pieceId, 'ITEM');
    problems.push({
      kind: 'NO_PREFIX',
      group: key,
      mark,
      text: `${mark}: no assembly prefix – grouped under item ${key} ("${l.itemLabel}")${same.length > 1 ? ` (the item has ${same.length} assemblies: ${same.join(', ')})` : ''}; set its assembly to move it`,
    });
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.label = [...(labels.get(g.key) ?? [])].join(' · ');
    g.lines.sort((a, b) => comparePartNo(partNoText(a, g), partNoText(b, g)) || byRow(a, b));
  }
  out.sort((a, b) => (a.kind === b.kind ? (a.kind === 'ITEM' ? Number(a.key.replace(/\D/g, '')) - Number(b.key.replace(/\D/g, '')) : a.key.localeCompare(b.key, undefined, { numeric: true })) : a.kind === 'PREFIX' ? -1 : 1));
  return { groups: out, excluded, problems, how };
}

/** Part no. shown for a line: stored, else prefix + mark (its own assembly only – never invented for a joined line). */
export function partNoText(l: AnnexLine, g?: Pick<AnnexGroup, 'key' | 'kind'>): string {
  if (l.partNo) return l.partNo;
  const a = lineAssembly(l);
  if (a && a !== EXCLUDE && (!g || g.key === a)) return partNoOf(a, l.markNo) ?? '';
  return '';
}

// ------------------------------------------------------------------ parts-list sheet model

export interface PartsListRow {
  partNo: string;
  mark: string;
  description: string;
  section: string;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  partDrawing: string;
  approved: string;
  held: boolean;
  remark: string;
}

export interface ViewRef {
  drawingNo: string | null;
  text: string;
  red: boolean;
}

export interface AnnexHeader {
  company: string;
  client: string | null;
  poNumber: string | null;
  docketNo: string | null;
  project: string | null;
  state: string | null;
  /** Order setting "Our drawings need client approval" (null = not set = yes): the sheet says FOR APPROVAL. */
  forApproval: boolean;
}

export interface PartsListModel extends AnnexHeader {
  key: string;
  kind: AnnexGroup['kind'];
  title: string;
  label: string;
  drawingNo: string;
  revision: string;
  date: string;
  preparedBy: string;
  revNote: string | null;
  parts: PartsListRow[];
  boughtOut: PartsListRow[];
  views: ViewRef[];
  /** Order sets (all lines the same), null = various. */
  sets: number | null;
  perSetKg: number | null;
  orderKg: number;
  heldKg: number;
  notes: string[];
}

const fmtRev = (r: string | null | undefined) => (r ? ` Rev ${r}` : '');

function partDrawingText(l: AnnexLine): string {
  if (l.boughtOut) return 'bought-out – no part drawing';
  if (!l.partDrawing) return 'not made yet';
  return l.partDrawing.combined ? `${l.partDrawing.drawingNo} r${l.partDrawing.revision} (combined – reference; per-mark sheet not made)` : `${l.partDrawing.drawingNo} r${l.partDrawing.revision}`;
}

function approvedText(l: AnnexLine): string {
  if (!l.approvedNo) return '– (no drawing no.)';
  const base = `${l.approvedNo}${fmtRev(l.approvedRev)}`;
  if (l.approvedState === 'AVAILABLE') return base;
  if (l.approvedState === 'LETTER') return `${base} (letter${l.approvedLetter ? ` ${l.approvedLetter}` : ''})`;
  return `${base} – not available`;
}

/**
 * The view box: one entry per approved drawing of the assembly – "View: see approved drawing <no.> (sheet / views not
 * tagged)", approved by letter (sheet not uploaded), or red "Approved drawing not available". Nothing is drawn.
 */
export function viewRefs(lines: AnnexLine[]): ViewRef[] {
  const by = new Map<string, AnnexLine>();
  let noNo = 0;
  for (const l of lines) {
    if (!l.approvedNo) {
      if (!l.boughtOut) noNo++;
      continue;
    }
    const k = up(l.approvedNo).replace(/[^A-Z0-9]/g, '');
    const cur = by.get(k);
    if (!cur || (cur.approvedState !== 'AVAILABLE' && l.approvedState === 'AVAILABLE')) by.set(k, l);
  }
  const out: ViewRef[] = [];
  for (const l of [...by.values()].sort((a, b) => String(a.approvedNo).localeCompare(String(b.approvedNo), undefined, { numeric: true }))) {
    const no = `${l.approvedNo}${fmtRev(l.approvedRev)}`;
    if (l.approvedState === 'AVAILABLE') out.push({ drawingNo: l.approvedNo, text: `View: see approved drawing ${no} (sheet on file – views not tagged)`, red: false });
    else if (l.approvedState === 'LETTER') out.push({ drawingNo: l.approvedNo, text: `View: see approved drawing ${no} (approved by letter${l.approvedLetter ? ` ${l.approvedLetter}` : ''} – sheet not uploaded; views not tagged)`, red: false });
    else out.push({ drawingNo: l.approvedNo, text: `Approved drawing not available – ${no} (sheet / approval letter not on file)`, red: true });
  }
  if (noNo) out.push({ drawingNo: null, text: `Approved drawing not available – ${noNo} line(s) without an approved drawing no.`, red: true });
  if (!out.length) out.push({ drawingNo: null, text: 'Approved drawing not available', red: true });
  return out;
}

/** Weight per set: Σ unit wt × qty per set when every weighed line has both, else order kg ÷ sets when the sets are the same. */
export function perSetWeight(lines: AnnexLine[]): { sets: number | null; perSetKg: number | null; orderKg: number } {
  const orderKg = r3(lines.reduce((s, l) => s + (l.totalWtKg ?? 0), 0));
  const setVals = [...new Set(lines.map((l) => l.sets).filter((x): x is number => x !== null && x > 0))];
  const sets = setVals.length === 1 ? setVals[0] : null;
  const weighed = lines.filter((l) => (l.totalWtKg ?? 0) > 0 || (l.unitWtKg ?? 0) > 0);
  if (weighed.length && weighed.every((l) => l.unitWtKg !== null && l.qtyPerSet !== null)) return { sets, perSetKg: r3(weighed.reduce((s, l) => s + l.unitWtKg! * l.qtyPerSet!, 0)), orderKg };
  return { sets, perSetKg: sets ? r3(orderKg / sets) : null, orderKg };
}

export const PARTS_LIST_NOTES = [
  'Parts-list assembly sheet: the views of this assembly are not tagged on the client\'s approved sheets, so no view is drawn here – the arrangement, dimensions and hole details are as the approved drawing named in the View box. Nothing is assumed or invented.',
  'Part drawing no. = the per-mark part drawing of the mark (latest revision); "not made yet" = to be generated / uploaded.',
  'Bought-out items (bolts, nuts, junction boxes …) are supplied as listed, quantity per set.',
  'Items marked DISCLAIMER are excluded from supply until the client confirms in writing.',
  'Weights are standard (IS 808 / plate formula) as the order BOM.',
];

export function partsListModel(
  g: AnnexGroup,
  h: AnnexHeader & { drawingNo: string; revision: string; date: string; preparedBy: string; revNote: string | null },
  how?: Map<number, 'PREFIX' | 'SAME_ITEM' | 'ITEM'>,
): PartsListModel {
  const row = (l: AnnexLine): PartsListRow => {
    const remark = [
      l.supplyHold ? 'DISCLAIMER – excluded from supply until the client confirms' : '',
      how?.get(l.pieceId) === 'SAME_ITEM' ? 'no prefix – with this assembly (same item)' : how?.get(l.pieceId) === 'ITEM' ? 'no assembly prefix' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return {
      partNo: partNoText(l, g),
      mark: l.markNo ?? `row ${l.rowNo}`,
      description: l.description ?? '',
      section: l.section ?? '',
      lengthMm: l.lengthMm,
      qtyPerSet: l.qtyPerSet,
      sets: l.sets,
      totalQty: l.totalQty,
      unitWtKg: l.unitWtKg ?? (l.totalWtKg !== null && l.totalQty ? r3(l.totalWtKg / l.totalQty) : null),
      totalWtKg: l.totalWtKg,
      partDrawing: partDrawingText(l),
      approved: approvedText(l),
      held: l.supplyHold,
      remark,
    };
  };
  const w = perSetWeight(g.lines);
  const kindText = g.kind === 'ITEM' ? `ITEM ${g.key}` : `ASSEMBLY ${g.key}`;
  return {
    ...h,
    key: g.key,
    kind: g.kind,
    title: `${kindText} – parts-list assembly sheet`,
    label: g.label,
    parts: g.lines.filter((l) => !l.boughtOut).map(row),
    boughtOut: g.lines.filter((l) => l.boughtOut).map(row),
    views: viewRefs(g.lines),
    sets: w.sets,
    perSetKg: w.perSetKg,
    orderKg: w.orderKg,
    heldKg: r3(g.lines.filter((l) => l.supplyHold).reduce((s, l) => s + (l.totalWtKg ?? 0), 0)),
    notes: PARTS_LIST_NOTES,
  };
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** Content hash of a parts-list sheet: everything printed except date, prepared by and revision (a re-run = same hash). */
export function partsListHash(m: PartsListModel): string {
  return sha({
    v: 1,
    key: m.key,
    kind: m.kind,
    title: m.title,
    label: m.label,
    order: [m.company, m.client, m.poNumber, m.docketNo, m.project, m.state, m.forApproval],
    parts: m.parts,
    boughtOut: m.boughtOut,
    views: m.views,
    w: [m.sets, m.perSetKg, m.orderKg, m.heldKg],
  });
}

// ------------------------------------------------------------------ revisions

export type AdAction = 'DRAWN' | 'UNCHANGED' | 'NEW' | 'REVISION';

/**
 * What happens to one assembly's sheet: DRAWN = views tagged (the drawn AD path, unchanged); NEW = no AD yet (R0);
 * UNCHANGED = the current parts-list sheet has the same content hash (re-run: nothing new); REVISION = content changed
 * (BOM / part drawings / approved drawing) or the current AD is not a parts-list sheet – next revision, the old one
 * superseded and kept.
 */
export function adAction(drawn: boolean, current: { meta: unknown; itemKey?: string | null } | null, hash: string, force = false): AdAction {
  if (drawn) return 'DRAWN';
  if (!current) return 'NEW';
  const m = (current.meta ?? {}) as { hash?: unknown };
  if (!force && adTypeOf(current.meta, current.itemKey) === 'PARTS_LIST' && m.hash === hash) return 'UNCHANGED';
  return 'REVISION';
}

// ------------------------------------------------------------------ AD-00 index

/** Order of the sheets: AD-00 first, assembly prefixes (natural), then item groups IT1, IT2 … */
export function compareAdKeys(a: string, b: string): number {
  if (a === AD_INDEX || b === AD_INDEX) return a === b ? 0 : a === AD_INDEX ? -1 : 1;
  const ia = /^IT\d/.test(a);
  const ib = /^IT\d/.test(b);
  if (ia !== ib) return ia ? 1 : -1;
  return ia ? Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')) || a.localeCompare(b) : a.localeCompare(b, undefined, { numeric: true });
}

export interface AnnexIndexRow {
  key: string;
  drawingNo: string;
  revision: string;
  title: string;
  type: 'DRAWN' | 'PARTS_LIST';
  sheets: number;
  parts: number;
  weightKg: number;
  heldKg: number;
  disclaimers: number;
}

export interface AnnexIndexModel extends AnnexHeader {
  drawingNo: string;
  revision: string;
  date: string;
  preparedBy: string;
  revNote: string | null;
  rows: AnnexIndexRow[];
  bomKg: number;
  totalKg: number;
  diffKg: number;
  ok: boolean;
  unassigned: { partNo: string; description: string | null; weightKg: number }[];
  notes: string[];
}

export const INDEX_NOTES = [
  'The total of the assembly drawings must equal the order BOM weight (check mark when equal).',
  'Drawn = views cropped from the client\'s approved drawing; parts-list sheet = views not tagged, the approved drawing named on the sheet is the reference (nothing drawn).',
  'Each assembly drawing is validated by the factory and, where applicable, approved by the client; the latest revision of every sheet is listed.',
];

/** The AD-00 weight check: rows vs BOM (tolerance 0.5 kg, core.weightCheck). */
export function indexCheck(rows: Pick<AnnexIndexRow, 'weightKg'>[], bomKg: number) {
  return weightCheck(
    rows.map((r) => r.weightKg),
    bomKg,
  );
}

export function indexHash(m: Pick<AnnexIndexModel, 'rows' | 'bomKg' | 'unassigned' | 'company' | 'client' | 'poNumber' | 'docketNo' | 'project' | 'state' | 'forApproval'>): string {
  return sha({ v: 1, rows: m.rows, bomKg: r3(m.bomKg), u: m.unassigned, order: [m.company, m.client, m.poNumber, m.docketNo, m.project, m.state, m.forApproval] });
}

// ------------------------------------------------------------------ factory validation + task

/**
 * Status printed on a parts-list sheet / AD-00 when opened or put in the annexure (the stored PDF says DRAFT): DRAFT until
 * Satya validates it; validated – awaiting the client when the order's drawings need client approval and the register
 * has no approval; approved by the client; superseded (a newer revision is issued).
 */
export function annexStamp(i: { superseded: boolean; validation: { status: string; by: string | null; at: Date | string | null } | null; forApproval: boolean; clientApproved: boolean }): {
  text: string;
  tone: 'green' | 'amber' | 'red';
  superseded: boolean;
} {
  if (i.superseded) return { text: 'SUPERSEDED – do not use, a newer revision is issued', tone: 'red', superseded: true };
  const v = i.validation;
  if (v && v.status === 'VALIDATED' && v.by) {
    const who = `${v.by}${v.at ? `, ${istDateTime(v.at)}` : ''}`;
    if (i.clientApproved) return { text: `APPROVED BY CLIENT – validated by ${who}`, tone: 'green', superseded: false };
    if (i.forApproval) return { text: `VALIDATED BY FACTORY (${who}) – awaiting client approval`, tone: 'amber', superseded: false };
    return { text: `VALIDATED – ${who} (internal, no client approval needed)`, tone: 'green', superseded: false };
  }
  return { text: 'DRAFT – not validated by the factory (Satya)', tone: 'red', superseded: false };
}

export interface AdValidationState {
  key: string;
  drawingNo: string;
  revision: string;
  validated: boolean;
}

/** The ADs still to validate (current revision without a VALIDATED factory validation). */
export function adsToValidate(ads: AdValidationState[]): AdValidationState[] {
  return ads.filter((a) => !a.validated).sort((a, b) => (a.key === AD_INDEX ? -1 : b.key === AD_INDEX ? 1 : a.key.localeCompare(b.key, undefined, { numeric: true })));
}

export type AdTaskAction = 'CREATE' | 'REFRESH' | 'NONE';

/** One "Validate assembly drawings of <PO>" task per order: never a second open one; refreshed when its text changes. */
export function adTaskPlan(i: { po: string; toValidate: AdValidationState[]; open: { id: number; details: string | null } | null; details: string }): { action: AdTaskAction; title: string; why: string } {
  const title = `Validate assembly drawings of ${i.po}`.slice(0, 200);
  if (!i.toValidate.length) return { action: 'NONE', title, why: i.open ? `Nothing to validate – task #${i.open.id} stays for Satya to close` : 'Nothing to validate' };
  if (i.open) return i.open.details === i.details ? { action: 'NONE', title, why: `Already open – task #${i.open.id}` } : { action: 'REFRESH', title, why: `Open task #${i.open.id} refreshed` };
  return { action: 'CREATE', title, why: 'Task for Satya' };
}

export function adTaskDetails(po: string, docket: string | null, toValidate: AdValidationState[]): string {
  const list = toValidate.map((a) => `${a.drawingNo} ${a.revision}`);
  return `Assembly drawing annexure of ${po}${docket ? ` (docket ${docket})` : ''}: validate ${list.length} assembly drawing(s) – ${list.slice(0, 40).join(', ')}${list.length > 40 ? ` … (+${list.length - 40})` : ''}. Open the order › Drawings & mapping › Item-wise assembly drawings (Validate), or the annexure PDF.`.slice(0, 4000);
}

/** Input box of ASSEMBLY_ANNEX_1012: "po=A|B" (PO nos., any spelling); force=true re-makes every parts-list sheet. */
export function parseAnnexInput(input: Record<string, unknown> | null | undefined): { pos: string[]; force: boolean } {
  const raw = input?.po ?? input?.pos ?? input?.PO ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|'))
    .map((s) => s.trim())
    .filter(Boolean);
  const f = input?.force;
  return { pos, force: f === true || /^(true|yes|1)$/i.test(String(f ?? '')) };
}

/** Annexure readiness of an order: every assembly has a current AD, the AD-00 index is there and its weight check is OK. */
export function annexReady(i: { groups: number; withAd: number; index: boolean; weightOk: boolean }): { ready: boolean; why: string } {
  if (!i.groups) return { ready: false, why: 'no assembly (BOM without lines?)' };
  if (i.withAd < i.groups) return { ready: false, why: `${i.groups - i.withAd} assembly(ies) without a drawing` };
  if (!i.index) return { ready: false, why: 'AD-00 index missing' };
  if (!i.weightOk) return { ready: false, why: 'AD-00 weight check: total ≠ BOM weight' };
  return { ready: true, why: 'ready' };
}

/** File name of the annexure PDF. */
export const annexFileName = (po: string | null | undefined) => `Assembly_and_part_drawing_annexure_${String(po ?? 'order').replace(/[^A-Za-z0-9._-]+/g, '_')}.pdf`;
export const annexTitle = (po: string | null | undefined) => `Assembly & part drawing annexure – ${po ?? 'order'}`;
